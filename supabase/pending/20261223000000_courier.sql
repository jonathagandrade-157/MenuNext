-- JON-209: entregador por LINK TEMPORÁRIO (sem conta).
--
-- Por que não um papel novo: toda a RLS trata "membro da loja" como acesso aos pedidos, clientes e caixa; um papel
-- "entregador" exigiria rever cada política, e um erro exporia tudo. O link só alcança, por duas funções do servidor,
-- as entregas atribuídas àquele entregador e ainda não finalizadas. Sem entrega em aberto (ou 24 h sem nova
-- atribuição) o link não mostra nada e nunca é reaproveitado.
--
-- PENDENTE: não aplicada em produção. Ordem: este arquivo antes do app novo.
-- Rollback:
--   drop function public.assign_courier(uuid, text), public.get_courier_deliveries(uuid),
--     public.courier_advance(uuid, uuid, text), public._courier_run_open(uuid);
--   alter table public.orders drop column courier_run_id, drop column courier_name;
--   drop table public.courier_runs;
--   (as linhas de order_status_history gravadas pelo entregador permanecem, com changed_by nulo.)

create table public.courier_runs (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  courier_name text not null check (char_length(courier_name) between 1 and 40),
  token uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now(),
  last_assigned_at timestamptz not null default now()
);
create index courier_runs_restaurant_idx on public.courier_runs (restaurant_id, last_assigned_at desc);
alter table public.courier_runs enable row level security;
revoke all on public.courier_runs from public, anon, authenticated;
grant select on public.courier_runs to authenticated;
create policy "courier_runs_select_members" on public.courier_runs
  for select to authenticated using (public.is_restaurant_member(restaurant_id));

alter table public.orders
  add column courier_run_id uuid references public.courier_runs (id) on delete set null,
  add column courier_name text;
create index orders_courier_run_idx on public.orders (courier_run_id) where courier_run_id is not null;

create or replace function public._courier_run_open(p_run uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (
    select 1 from public.courier_runs c
     where c.id = p_run and c.last_assigned_at > now() - interval '24 hours'
       and exists (select 1 from public.orders o where o.courier_run_id = c.id and o.status not in ('delivered', 'cancelled')));
$$;

-- Equipe ou dono. Nome vazio tira o entregador do pedido. Devolve o código do link (nulo ao tirar).
create or replace function public.assign_courier(p_order_id uuid, p_courier_name text)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_order public.orders;
  v_name text := left(regexp_replace(trim(coalesce(p_courier_name, '')), '\s+', ' ', 'g'), 40);
  v_run public.courier_runs;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if v_order.id is null or not public.is_restaurant_member(v_order.restaurant_id) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if v_order.fulfillment_type <> 'delivery' or v_order.status in ('delivered', 'cancelled') then
    raise exception 'courier_not_allowed' using errcode = '22023';
  end if;
  if v_name = '' then
    update public.orders set courier_run_id = null, courier_name = null where id = v_order.id;
    return null;
  end if;

  -- Duas atribuições ao mesmo tempo para o mesmo nome não podem abrir dois links.
  perform pg_advisory_xact_lock(hashtextextended(v_order.restaurant_id::text || ':' || lower(v_name), 209));
  select * into v_run from public.courier_runs c
   where c.restaurant_id = v_order.restaurant_id and lower(c.courier_name) = lower(v_name) and public._courier_run_open(c.id)
   order by c.last_assigned_at desc limit 1;
  if v_run.id is null then
    insert into public.courier_runs (restaurant_id, courier_name) values (v_order.restaurant_id, v_name) returning * into v_run;
  else
    update public.courier_runs set last_assigned_at = now() where id = v_run.id;
  end if;
  update public.orders set courier_run_id = v_run.id, courier_name = v_run.courier_name where id = v_order.id;
  return v_run.token;
end;
$$;

-- Só o necessário para entregar, só do que ainda está em aberto. Link encerrado ou inexistente: nenhuma linha.
create or replace function public.get_courier_deliveries(p_token uuid)
returns table (
  courier_name text, restaurant_name text, order_id uuid, order_number integer, status text,
  customer_name text, customer_phone text, street text, number text, complement text, neighborhood text,
  city text, state text, reference text, payment_method text, change_for numeric, total numeric, observation text
)
language sql
stable
security definer
set search_path to 'public'
as $$
  select c.courier_name, r.name, o.id, o.order_number, o.status, o.customer_name, o.customer_phone,
         o.delivery_street, o.delivery_number, o.delivery_complement, o.delivery_neighborhood,
         o.delivery_city, o.delivery_state, o.delivery_reference, o.payment_method, o.change_for, o.total, o.observation
    from public.courier_runs c
    join public.restaurants r on r.id = c.restaurant_id
    join public.orders o on o.courier_run_id = c.id and o.restaurant_id = c.restaurant_id
   where c.token = p_token and public._courier_run_open(c.id) and o.status not in ('delivered', 'cancelled')
   order by o.order_number;
$$;

-- O entregador só faz "saí para entrega" e "entreguei", a partir do status que a tela mostrava.
create or replace function public.courier_advance(p_token uuid, p_order_id uuid, p_expected_status text)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_run uuid;
  v_order public.orders;
  v_next text;
begin
  select c.id into v_run from public.courier_runs c where c.token = p_token;
  select * into v_order from public.orders where id = p_order_id for update;
  if v_run is null or v_order.id is null or v_order.courier_run_id is distinct from v_run
     or not public._courier_run_open(v_run) then
    raise exception 'courier_link_closed' using errcode = '42501';
  end if;
  if v_order.status is distinct from p_expected_status then
    raise exception 'status_conflict' using errcode = 'PT409', detail = v_order.status;
  end if;
  v_next := case v_order.status when 'ready' then 'out_for_delivery' when 'out_for_delivery' then 'delivered' end;
  if v_next is null then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  insert into public.order_status_history (restaurant_id, order_id, from_status, to_status, changed_by)
  values (v_order.restaurant_id, v_order.id, v_order.status, v_next, null);
  update public.orders set
    status = v_next,
    out_for_delivery_at = case when v_next = 'out_for_delivery' then now() else out_for_delivery_at end,
    delivered_at = case when v_next = 'delivered' then now() else delivered_at end
  where id = v_order.id;
  return v_next;
end;
$$;

revoke all on function public._courier_run_open(uuid) from public, anon, authenticated;
revoke all on function public.assign_courier(uuid, text) from public, anon, authenticated;
grant execute on function public.assign_courier(uuid, text) to authenticated;
revoke all on function public.get_courier_deliveries(uuid) from public, anon, authenticated;
grant execute on function public.get_courier_deliveries(uuid) to service_role;
revoke all on function public.courier_advance(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.courier_advance(uuid, uuid, text) to service_role;
