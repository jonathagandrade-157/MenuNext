-- JON-214: estados do pagamento online por cartão. BASE DESLIGADA: nenhum provedor está integrado e o app não cria
-- pagamento nenhum; só o servidor (service_role) consegue chamar estas funções.
--
-- Nunca há dado de cartão aqui: o cliente paga na página do provedor e o MenuNext guarda só a referência e o estado.
--
-- PENDENTE: não aplicada em produção. Ordem: este arquivo antes do app que o usar.
-- Rollback: drop function public.create_online_payment(uuid, text, text),
--             public.apply_payment_event(text, text, text, uuid, text, numeric), public.payment_status_rank(text);
--           drop table public.payment_events, public.order_payments; alter table public.orders drop column online_payment_status;

create table public.order_payments (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  order_id uuid not null unique references public.orders (id) on delete cascade,
  provider text not null check (provider ~ '^[a-z_]{2,30}$'),
  provider_ref text not null check (char_length(provider_ref) between 1 and 120),
  amount numeric(12, 2) not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending', 'declined', 'expired', 'paid', 'refunded')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, provider_ref)
);
create index order_payments_restaurant_idx on public.order_payments (restaurant_id);

create table public.payment_events (
  provider text not null,
  event_id text not null check (char_length(event_id) between 1 and 120),
  payment_id uuid not null references public.order_payments (id) on delete cascade,
  status text not null,
  received_at timestamptz not null default now(),
  primary key (provider, event_id)
);

alter table public.order_payments enable row level security;
alter table public.payment_events enable row level security;
revoke all on public.order_payments, public.payment_events from public, anon, authenticated;
grant select on public.order_payments to authenticated;
create policy "order_payments_select_members" on public.order_payments
  for select to authenticated using (public.is_restaurant_member(restaurant_id));

alter table public.orders add column online_payment_status text
  check (online_payment_status in ('pending', 'declined', 'expired', 'paid', 'refunded'));

-- O estado só anda para a frente: aviso atrasado não desfaz pagamento nem estorno.
create or replace function public.payment_status_rank(p_status text)
returns integer
language sql
immutable
as $$
  select case p_status when 'pending' then 0 when 'declined' then 1 when 'expired' then 2 when 'paid' then 3 when 'refunded' then 4 end;
$$;

-- O valor vem do pedido no banco, nunca de quem chama.
create or replace function public.create_online_payment(p_order_id uuid, p_provider text, p_provider_ref text)
returns public.order_payments
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_order public.orders;
  v_payment public.order_payments;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if v_order.id is null or v_order.status = 'cancelled' or v_order.total <= 0 then
    raise exception 'order_not_payable' using errcode = '22023';
  end if;
  insert into public.order_payments (restaurant_id, order_id, provider, provider_ref, amount)
  values (v_order.restaurant_id, v_order.id, p_provider, p_provider_ref, v_order.total)
  returning * into v_payment;
  update public.orders set online_payment_status = 'pending' where id = v_order.id;
  return v_payment;
end;
$$;

-- Aviso do provedor, já conferido pelo servidor na API dele. Devolve: applied, duplicate, ignored, unknown,
-- store_mismatch ou amount_mismatch.
create or replace function public.apply_payment_event(
  p_provider text, p_event_id text, p_provider_ref text, p_restaurant_id uuid, p_status text, p_amount numeric
)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_payment public.order_payments;
  v_rank integer := public.payment_status_rank(p_status);
begin
  if v_rank is null or coalesce(p_event_id, '') = '' then
    raise exception 'invalid_payment_event' using errcode = '22023';
  end if;
  select * into v_payment from public.order_payments
   where provider = p_provider and provider_ref = p_provider_ref for update;
  -- Sem registrar o aviso: se chegou antes do pagamento ser gravado, a nova tentativa do provedor ainda vale.
  if v_payment.id is null then return 'unknown'; end if;
  if v_payment.restaurant_id is distinct from p_restaurant_id then return 'store_mismatch'; end if;
  -- Dinheiro só conta com o valor exato (estorno parcial fica para conferência manual).
  if p_status in ('paid', 'refunded') and p_amount is distinct from v_payment.amount then return 'amount_mismatch'; end if;

  insert into public.payment_events (provider, event_id, payment_id, status)
  values (p_provider, p_event_id, v_payment.id, p_status)
  on conflict do nothing;
  if not found then return 'duplicate'; end if;

  if v_rank <= public.payment_status_rank(v_payment.status) then return 'ignored'; end if;
  update public.order_payments set status = p_status, updated_at = now() where id = v_payment.id;
  update public.orders set online_payment_status = p_status where id = v_payment.order_id;
  return 'applied';
end;
$$;

revoke all on function public.payment_status_rank(text) from public, anon, authenticated;
revoke all on function public.create_online_payment(uuid, text, text) from public, anon, authenticated;
grant execute on function public.create_online_payment(uuid, text, text) to service_role;
revoke all on function public.apply_payment_event(text, text, text, uuid, text, numeric) from public, anon, authenticated;
grant execute on function public.apply_payment_event(text, text, text, uuid, text, numeric) to service_role;
