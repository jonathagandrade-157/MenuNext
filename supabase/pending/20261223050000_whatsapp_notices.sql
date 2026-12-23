-- JON-215: fila de avisos de status por WhatsApp, só com consentimento. BASE DESLIGADA: não há envio real; o app só
-- usa a fila com WHATSAPP_NOTICES=simulado. O telefone NÃO é copiado para a fila (é lido do pedido no envio).
--
-- PENDENTE: não aplicada em produção. Ordem: este arquivo antes do app que o usar.
-- Rollback: drop trigger orders_enqueue_whatsapp on public.orders;
--           drop function public.orders_enqueue_whatsapp(), public.set_whatsapp_opt_in(uuid),
--             public.claim_whatsapp_notices(integer), public.finish_whatsapp_notice(uuid, boolean);
--           drop table public.whatsapp_notices; alter table public.orders drop column whatsapp_opt_in_at;

alter table public.orders add column whatsapp_opt_in_at timestamptz;

create table public.whatsapp_notices (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  status text not null,
  state text not null default 'pending' check (state in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (order_id, status)
);
create index whatsapp_notices_due_idx on public.whatsapp_notices (next_attempt_at) where state in ('pending', 'sending');
alter table public.whatsapp_notices enable row level security;
revoke all on public.whatsapp_notices from public, anon, authenticated;

-- Um aviso por status, só para pedido com consentimento. Vale para todo caminho que muda o status.
create or replace function public.orders_enqueue_whatsapp()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if new.whatsapp_opt_in_at is not null then
    insert into public.whatsapp_notices (order_id, status) values (new.id, new.status::text) on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.orders_enqueue_whatsapp() from public, anon, authenticated;
create trigger orders_enqueue_whatsapp
  after insert or update of status, whatsapp_opt_in_at on public.orders
  for each row execute function public.orders_enqueue_whatsapp();

-- Consentimento marcado no checkout: só logo depois de o pedido ser criado.
create or replace function public.set_whatsapp_opt_in(p_public_id uuid)
returns void
language sql
security definer
set search_path to 'public'
as $$
  update public.orders set whatsapp_opt_in_at = now()
   where public_id = p_public_id and whatsapp_opt_in_at is null and created_at > now() - interval '10 minutes';
$$;

-- Reserva avisos para enviar (dois processos nunca pegam o mesmo). Aviso com mais de 1 hora não sai atrasado.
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

create or replace function public.finish_whatsapp_notice(p_id uuid, p_ok boolean)
returns void
language sql
security definer
set search_path to 'public'
as $$
  update public.whatsapp_notices
     set state = case when p_ok then 'sent' when attempts >= 3 then 'failed' else 'pending' end,
         sent_at = case when p_ok then now() end,
         next_attempt_at = now() + attempts * interval '1 minute'
   where id = p_id and state = 'sending';
$$;

revoke all on function public.set_whatsapp_opt_in(uuid) from public, anon, authenticated;
grant execute on function public.set_whatsapp_opt_in(uuid) to service_role;
revoke all on function public.claim_whatsapp_notices(integer) from public, anon, authenticated;
grant execute on function public.claim_whatsapp_notices(integer) to service_role;
revoke all on function public.finish_whatsapp_notice(uuid, boolean) from public, anon, authenticated;
grant execute on function public.finish_whatsapp_notice(uuid, boolean) to service_role;
