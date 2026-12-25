-- JON-225: avisos por WhatsApp e lembrete de carrinho ligados por restaurante no piloto. Padrão DESLIGADO (sem linha =
-- desligado). Só a plataforma altera. O recurso exige a variável geral do app E o restaurante ligado.
--
-- PENDENTE: não aplicada em produção. Depende de 20261223050000 e 20261223060000.

create table public.restaurant_features (
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  feature text not null check (feature in ('whatsapp_notices', 'cart_reminders')),
  enabled boolean not null,
  updated_at timestamptz not null default now(),
  updated_by uuid not null,
  primary key (restaurant_id, feature)
);
alter table public.restaurant_features enable row level security;
revoke all on public.restaurant_features from public, anon, authenticated;

create or replace function public.restaurant_has_feature(p_restaurant_id uuid, p_feature text)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (
    select 1 from public.restaurant_features f
     where f.restaurant_id = p_restaurant_id and f.feature = p_feature and f.enabled
  );
$$;
revoke all on function public.restaurant_has_feature(uuid, text) from public, anon, authenticated;

-- Para o app montar as telas públicas (só o servidor chama).
create or replace function public.get_store_features(p_slug text)
returns text[]
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce(array_agg(f.feature order by f.feature), '{}')
    from public.restaurant_features f
    join public.restaurants r on r.id = f.restaurant_id
   where r.slug = p_slug and f.enabled;
$$;
revoke all on function public.get_store_features(text) from public, anon, authenticated;
grant execute on function public.get_store_features(text) to service_role;

create or replace function public.master_set_restaurant_feature(p_restaurant_id uuid, p_feature text, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_label text := case p_feature
    when 'whatsapp_notices' then 'Avisos por WhatsApp'
    when 'cart_reminders' then 'Lembrete de carrinho'
  end;
begin
  if not public.is_platform_admin() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if v_label is null or p_enabled is null then
    raise exception 'invalid_feature' using errcode = '22023';
  end if;
  -- trava a linha da loja: duas mudanças ao mesmo tempo não se atravessam
  perform 1 from public.restaurants where id = p_restaurant_id for no key update;
  if not found then
    raise exception 'restaurant_not_found' using errcode = 'P0002';
  end if;
  if public.restaurant_has_feature(p_restaurant_id, p_feature) = p_enabled then
    return;
  end if;

  insert into public.restaurant_features (restaurant_id, feature, enabled, updated_by)
  values (p_restaurant_id, p_feature, p_enabled, auth.uid())
  on conflict (restaurant_id, feature)
    do update set enabled = excluded.enabled, updated_at = now(), updated_by = excluded.updated_by;

  insert into public.audit_log (restaurant_id, actor_user_id, actor_role, action, entity, entity_id, summary)
  values (p_restaurant_id, auth.uid(), 'MASTER', 'update', 'restaurant_features', p_restaurant_id,
          'Recurso "' || v_label || '" ' || case when p_enabled then 'ligado' else 'desligado' end);

  -- Ao desligar, nada que já esperava na fila pode sair depois.
  if not p_enabled and p_feature = 'whatsapp_notices' then
    update public.whatsapp_notices n set state = 'skipped'
      from public.orders o
     where o.id = n.order_id and o.restaurant_id = p_restaurant_id and n.state in ('pending', 'sending');
  elsif not p_enabled then
    update public.cart_reminders set phone = null where restaurant_id = p_restaurant_id and phone is not null;
  end if;
end;
$$;
revoke all on function public.master_set_restaurant_feature(uuid, text, boolean) from public, anon;
grant execute on function public.master_set_restaurant_feature(uuid, text, boolean) to authenticated;

create or replace function public.master_restaurant_features(p_restaurant_id uuid)
returns table (feature text, enabled boolean, updated_at timestamptz, updated_by_name text)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
#variable_conflict use_column
begin
  if not public.is_platform_admin() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return query
    select f.feature, f.enabled, f.updated_at, coalesce(nullif(p.name, ''), 'Usuário')
      from public.restaurant_features f
      left join public.profiles p on p.user_id = f.updated_by
     where f.restaurant_id = p_restaurant_id;
end;
$$;
revoke all on function public.master_restaurant_features(uuid) from public, anon;
grant execute on function public.master_restaurant_features(uuid) to authenticated;

-- As funções abaixo são as das duas pendentes anteriores, agora exigindo o recurso ligado na loja.

create or replace function public.orders_enqueue_whatsapp()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if new.whatsapp_opt_in_at is not null and public.restaurant_has_feature(new.restaurant_id, 'whatsapp_notices') then
    insert into public.whatsapp_notices (order_id, status) values (new.id, new.status::text) on conflict do nothing;
  end if;
  return new;
end;
$$;

create or replace function public.set_whatsapp_opt_in(p_public_id uuid)
returns void
language sql
security definer
set search_path to 'public'
as $$
  update public.orders set whatsapp_opt_in_at = now()
   where public_id = p_public_id and whatsapp_opt_in_at is null and created_at > now() - interval '10 minutes'
     and public.restaurant_has_feature(restaurant_id, 'whatsapp_notices');
$$;

create or replace function public.claim_whatsapp_notices(p_limit integer)
returns table (
  id uuid, status text, order_number bigint, public_id uuid, customer_name text, customer_phone text,
  fulfillment_type text, total numeric, store_name text, store_slug text
)
language plpgsql
security definer
set search_path to 'public'
as $$
#variable_conflict use_column
begin
  -- Loja com o recurso desligado não envia, nem o que já esperava na fila.
  update public.whatsapp_notices n set state = 'skipped'
    from public.orders o
   where o.id = n.order_id and n.state in ('pending', 'sending')
     and not public.restaurant_has_feature(o.restaurant_id, 'whatsapp_notices');
  update public.whatsapp_notices n set state = 'skipped'
   where n.state in ('pending', 'sending') and n.created_at < now() - interval '1 hour';
  -- O pedido já saiu daquela etapa: mandar agora (1ª vez ou reenvio) só confundiria o cliente.
  update public.whatsapp_notices n set state = 'skipped'
    from public.orders o
   where o.id = n.order_id and o.status::text <> n.status
     and (n.state = 'pending' or (n.state = 'sending' and n.next_attempt_at <= now()));
  return query
  with due as (
    select n.id from public.whatsapp_notices n
     where n.state in ('pending', 'sending') and n.next_attempt_at <= now() and n.attempts < 3
     order by n.created_at
     limit least(greatest(p_limit, 1), 50)
     for update skip locked
  ), claimed as (
    -- "sending" parado há 5 minutos (processo morreu) volta a ser elegível.
    update public.whatsapp_notices n
       set state = 'sending', attempts = n.attempts + 1, next_attempt_at = now() + interval '5 minutes'
      from due where n.id = due.id
    returning n.id, n.order_id, n.status
  )
  select c.id, c.status, o.order_number::bigint, o.public_id, o.customer_name::text, o.customer_phone::text,
         o.fulfillment_type::text, o.total, r.name::text, r.slug::text
    from claimed c
    join public.orders o on o.id = c.order_id
    join public.restaurants r on r.id = o.restaurant_id;
end;
$$;

create or replace function public.save_cart_reminder(p_slug text, p_phone text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare
  v_store uuid;
  v_phone text := public.cart_phone(p_phone);
  v_hash text := public.cart_phone_hash(p_phone);
  v_id uuid;
begin
  select id into v_store from public.restaurants where slug = p_slug;
  if v_store is null or v_phone is null or not public.restaurant_has_feature(v_store, 'cart_reminders') then return; end if;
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

create or replace function public.claim_cart_reminders(p_limit integer)
returns table (phone text, token uuid, store_name text, store_slug text)
language plpgsql security definer set search_path to 'public' as $$
#variable_conflict use_column
begin
  -- Loja com o recurso desligado: o telefone sai do banco sem lembrete.
  update public.cart_reminders set phone = null
   where phone is not null and not public.restaurant_has_feature(restaurant_id, 'cart_reminders');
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

create or replace function public.get_cart_reminder_stats(p_restaurant_id uuid)
returns table (sent bigint, recovered bigint)
language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.is_restaurant_owner(p_restaurant_id) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if not public.restaurant_has_feature(p_restaurant_id, 'cart_reminders') then return; end if;
  return query
  select count(*) filter (where c.reminded_at is not null), count(*) filter (where c.recovered)
    from public.cart_reminders c
   where c.restaurant_id = p_restaurant_id and c.created_at > now() - interval '30 days';
end;
$$;
