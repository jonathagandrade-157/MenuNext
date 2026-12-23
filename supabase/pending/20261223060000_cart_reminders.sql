-- JON-216: um lembrete de carrinho não concluído, só com consentimento. BASE DESLIGADA: sem envio real; o app só usa
-- com CART_REMINDERS=simulado.
--
-- O telefone fica apenas enquanto o lembrete pode sair (some no envio, no pedido concluído ou em 24h). Para a recusa
-- valer para sempre guarda-se o resumo (sha256) do telefone por loja: é pseudônimo, não anônimo.
--
-- PENDENTE: não aplicada em produção. Ordem: este arquivo antes do app que o usar.
-- Rollback: drop trigger orders_close_cart_reminder on public.orders;
--           drop function public.orders_close_cart_reminder(), public.cart_phone(text), public.cart_phone_hash(text),
--             public.save_cart_reminder(text, text), public.forget_cart_reminder(text, text),
--             public.claim_cart_reminders(integer), public.optout_cart_reminder(uuid), public.get_cart_reminder_stats(uuid);
--           drop table public.cart_reminders, public.cart_optouts;

create table public.cart_reminders (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  phone text,
  phone_hash text not null,
  token uuid not null default gen_random_uuid() unique,
  created_at timestamptz not null default now(),
  last_activity_at timestamptz not null default now(),
  reminded_at timestamptz,
  ordered_at timestamptz,
  recovered boolean not null default false
);
create index cart_reminders_store_phone_idx on public.cart_reminders (restaurant_id, phone_hash, created_at desc);

create table public.cart_optouts (
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  phone_hash text not null,
  created_at timestamptz not null default now(),
  primary key (restaurant_id, phone_hash)
);

alter table public.cart_reminders enable row level security;
alter table public.cart_optouts enable row level security;
revoke all on public.cart_reminders, public.cart_optouts from public, anon, authenticated;

-- Só os dígitos, sem 55/0 na frente; nulo quando não é telefone com DDD.
create or replace function public.cart_phone(p_phone text)
returns text language sql immutable as $$
  with d as (select regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') as v),
       s as (select case when char_length(v) in (12, 13) and v like '55%' then substr(v, 3)
                         when char_length(v) in (11, 12) and v like '0%' then substr(v, 2) else v end as v from d)
  select case when char_length(v) in (10, 11) then v end from s;
$$;

create or replace function public.cart_phone_hash(p_phone text)
returns text language sql immutable as $$
  select encode(sha256(convert_to(public.cart_phone(p_phone), 'UTF8')), 'hex');
$$;

-- No máximo um lembrete por telefone e loja a cada 24 horas: conta a criação da linha E o envio.
create or replace function public.save_cart_reminder(p_slug text, p_phone text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare
  v_store uuid;
  v_phone text := public.cart_phone(p_phone);
  v_hash text := public.cart_phone_hash(p_phone);
  v_id uuid;
begin
  select id into v_store from public.restaurants where slug = p_slug;
  if v_store is null or v_phone is null then return; end if;
  if exists (select 1 from public.cart_optouts where restaurant_id = v_store and phone_hash = v_hash) then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_store::text || v_hash, 0));
  select id into v_id from public.cart_reminders
   where restaurant_id = v_store and phone_hash = v_hash
     and (created_at > now() - interval '24 hours' or reminded_at > now() - interval '24 hours')
   order by created_at desc limit 1;
  if v_id is null then
    insert into public.cart_reminders (restaurant_id, phone, phone_hash) values (v_store, v_phone, v_hash);
  else
    update public.cart_reminders set last_activity_at = now(), phone = v_phone
     where id = v_id and reminded_at is null and ordered_at is null;
  end if;
end;
$$;

-- Cliente desmarcou antes de qualquer envio.
create or replace function public.forget_cart_reminder(p_slug text, p_phone text)
returns void language sql security definer set search_path to 'public' as $$
  delete from public.cart_reminders c using public.restaurants r
   where r.slug = p_slug and c.restaurant_id = r.id and c.phone_hash = public.cart_phone_hash(p_phone)
     and c.reminded_at is null and c.ordered_at is null;
$$;

-- Pedido criado (qualquer canal): quem concluiu não recebe; se concluiu até 24h depois do lembrete, foi recuperado.
create or replace function public.orders_close_cart_reminder()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if public.cart_phone(new.customer_phone) is not null then
    update public.cart_reminders
       set ordered_at = now(), phone = null, recovered = coalesce(reminded_at > now() - interval '24 hours', false)
     where restaurant_id = new.restaurant_id and phone_hash = public.cart_phone_hash(new.customer_phone) and ordered_at is null;
  end if;
  return new;
end;
$$;
create trigger orders_close_cart_reminder
  after insert on public.orders
  for each row execute function public.orders_close_cart_reminder();

-- Reserva para envio: no máximo uma tentativa (sem repetição) e o telefone sai do banco aqui.
create or replace function public.claim_cart_reminders(p_limit integer)
returns table (phone text, token uuid, store_name text, store_slug text)
language plpgsql security definer set search_path to 'public' as $$
#variable_conflict use_column
begin
  delete from public.cart_reminders where created_at < now() - interval '90 days';
  update public.cart_reminders set phone = null where phone is not null and created_at < now() - interval '24 hours';
  return query
  with due as (
    select c.id, c.phone, c.token, c.restaurant_id from public.cart_reminders c
     where c.phone is not null and c.reminded_at is null and c.ordered_at is null
       and c.last_activity_at < now() - interval '30 minutes'
       and not exists (select 1 from public.cart_optouts o where o.restaurant_id = c.restaurant_id and o.phone_hash = c.phone_hash)
     order by c.last_activity_at
     limit least(greatest(p_limit, 1), 50)
     for update of c skip locked
  ), done as (
    update public.cart_reminders c set reminded_at = now(), phone = null from due where c.id = due.id returning c.id
  )
  select d.phone, d.token, r.name::text, r.slug::text
    from due d join done on done.id = d.id join public.restaurants r on r.id = d.restaurant_id;
end;
$$;

-- "Não quero mais": vale para sempre naquela loja.
create or replace function public.optout_cart_reminder(p_token uuid)
returns boolean language plpgsql security definer set search_path to 'public' as $$
declare v public.cart_reminders;
begin
  select * into v from public.cart_reminders where token = p_token;
  if v.id is null then return false; end if;
  insert into public.cart_optouts (restaurant_id, phone_hash) values (v.restaurant_id, v.phone_hash) on conflict do nothing;
  update public.cart_reminders set phone = null where restaurant_id = v.restaurant_id and phone_hash = v.phone_hash;
  return true;
end;
$$;

create or replace function public.get_cart_reminder_stats(p_restaurant_id uuid)
returns table (sent bigint, recovered bigint)
language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.is_restaurant_owner(p_restaurant_id) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return query
  select count(*) filter (where c.reminded_at is not null), count(*) filter (where c.recovered)
    from public.cart_reminders c
   where c.restaurant_id = p_restaurant_id and c.created_at > now() - interval '30 days';
end;
$$;

revoke all on function public.cart_phone(text), public.cart_phone_hash(text), public.orders_close_cart_reminder() from public, anon, authenticated;
revoke all on function public.save_cart_reminder(text, text), public.forget_cart_reminder(text, text),
  public.claim_cart_reminders(integer), public.optout_cart_reminder(uuid) from public, anon, authenticated;
grant execute on function public.save_cart_reminder(text, text), public.forget_cart_reminder(text, text),
  public.claim_cart_reminders(integer), public.optout_cart_reminder(uuid) to service_role;
revoke all on function public.get_cart_reminder_stats(uuid) from public, anon;
grant execute on function public.get_cart_reminder_stats(uuid) to authenticated;
