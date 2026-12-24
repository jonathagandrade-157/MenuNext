-- JON-205: pedido na mesa por QR Code, com conta por mesa fechada no caixa.
--
-- PENDENTE: não aplicada em produção. Depende de 20261212020000 (caixa) e 20261222000000 (prazo de pico).
-- Ordem: este arquivo antes do app novo. Sem mesas cadastradas nada muda para a loja.
--
-- Dinheiro: o pedido de mesa NUNCA recebe cash_session_id. Só a conta fechada é ligada ao caixa aberto, então o
-- valor entra uma única vez.
--
-- Rollback (só com zero pedidos de mesa: `select count(*) from orders where fulfillment_type = 'dine_in'`):
--   reaplicar _cash_session_sales (20261212020000), orders_set_promised_time (20261222000000) e a definição de
--   create_order guardada com pg_get_functiondef antes de aplicar; drop trigger orders_c_table_bill e
--   orders_table_link_immutable on public.orders; recriar as restrições de orders sem 'dine_in'/'tab';
--   alter table public.orders drop column table_id, drop column table_bill_id, drop column table_label;
--   drop function public.create_table_order(text,uuid,text,jsonb,text,text), public.get_public_table(text,uuid),
--     public.table_create(text), public.table_set_active(uuid,boolean), public.table_new_code(uuid),
--     public.table_bill_close(uuid,text), public.orders_assign_table_bill(), public.orders_guard_table_link(),
--     public.table_bills_guard_closed();
--   drop table public.table_bills, public.restaurant_tables;

create table public.restaurant_tables (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  label text not null check (length(trim(label)) between 1 and 30),
  -- Segredo do QR: trocar o código invalida os QRs impressos antes.
  code uuid not null unique default gen_random_uuid(),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index restaurant_tables_label_idx on public.restaurant_tables (restaurant_id, lower(label));

create table public.table_bills (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  table_id uuid not null references public.restaurant_tables (id) on delete cascade,
  opened_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz,
  closed_by uuid references auth.users (id) on delete set null,
  payment_method text check (payment_method in ('pix', 'cash', 'card')),
  total numeric(12, 2),
  cash_session_id uuid references public.cash_sessions (id),
  constraint table_bills_closed_complete check (
    closed_at is null or (total is not null and (total = 0 or (payment_method is not null and cash_session_id is not null)))
  )
);
create unique index table_bills_open_idx on public.table_bills (table_id) where closed_at is null;
create index table_bills_session_idx on public.table_bills (cash_session_id) where cash_session_id is not null;

alter table public.restaurant_tables enable row level security;
alter table public.table_bills enable row level security;
revoke all on public.restaurant_tables, public.table_bills from public, anon, authenticated;
grant select on public.restaurant_tables, public.table_bills to authenticated;
create policy "restaurant_tables_select_members" on public.restaurant_tables
  for select to authenticated using (public.is_restaurant_member(restaurant_id));
create policy "table_bills_select_members" on public.table_bills
  for select to authenticated using (public.is_restaurant_member(restaurant_id));

alter table public.orders
  add column table_id uuid references public.restaurant_tables (id),
  add column table_bill_id uuid references public.table_bills (id),
  add column table_label text;
create index orders_table_bill_idx on public.orders (table_bill_id) where table_bill_id is not null;

-- Restrições de orders: passam a aceitar o tipo 'dine_in' e a forma 'tab' (na conta, a pagar no caixa).
alter table public.orders
  drop constraint orders_fulfillment_type_check,
  drop constraint orders_payment_method_check,
  drop constraint orders_customer_phone_check,
  drop constraint orders_check1,
  drop constraint orders_check5;
alter table public.orders
  add constraint orders_fulfillment_type_check
    check (fulfillment_type in ('delivery', 'pickup', 'counter', 'dine_in')),
  add constraint orders_payment_method_check
    check (payment_method in ('pix', 'cash', 'card', 'tab')),
  add constraint orders_tab_only_dine_in
    check (payment_method <> 'tab' or fulfillment_type = 'dine_in'),
  add constraint orders_customer_phone_check
    check (fulfillment_type in ('counter', 'dine_in')
           or length(regexp_replace(customer_phone, '\D', '', 'g')) between 10 and 11),
  add constraint orders_check1 check (
    (fulfillment_type in ('pickup', 'counter', 'dine_in') and delivery_street is null and delivery_number is null
     and delivery_neighborhood is null and delivery_city is null)
    or (fulfillment_type = 'delivery'
        and delivery_street is not null and length(trim(delivery_street)) > 0
        and delivery_number is not null and length(trim(delivery_number)) > 0
        and delivery_neighborhood is not null and length(trim(delivery_neighborhood)) > 0
        and delivery_city is not null and length(trim(delivery_city)) > 0)
  ),
  add constraint orders_check5 check (
    (fulfillment_type = 'delivery'
     and status in ('received', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'cancelled'))
    or (fulfillment_type in ('pickup', 'counter', 'dine_in')
        and status in ('received', 'confirmed', 'preparing', 'ready', 'picked_up', 'cancelled'))
  );

-- create_order: mesmas regras de preço, adicionais e disponibilidade; só passa a aceitar 'dine_in'.
-- Trocas exatas sobre a definição viva: se o trecho esperado não existir uma única vez, nada é alterado.
do $patch$
declare
  v_oid oid;
  v_def text;
  v_pair text[];
  v_n integer;
  v_pairs text[][] := array[
    array[
      $f$if p_fulfillment_type <> 'counter'
     and length(regexp_replace$f$,
      $t$if p_fulfillment_type not in ('counter', 'dine_in')
     and length(regexp_replace$t$
    ],
    array[
      $f$p_fulfillment_type not in ('delivery', 'pickup', 'counter')$f$,
      $t$p_fulfillment_type not in ('delivery', 'pickup', 'counter', 'dine_in')$t$
    ],
    array[
      $f$elsif p_fulfillment_type = 'counter' then$f$,
      $t$elsif p_fulfillment_type = 'dine_in' then
    v_delivery_fee := 0;
  elsif p_fulfillment_type = 'counter' then$t$
    ],
    array[
      $f$p_payment_method not in ('pix', 'cash', 'card')$f$,
      $t$p_payment_method not in ('pix', 'cash', 'card') and not (p_fulfillment_type = 'dine_in' and p_payment_method = 'tab')$t$
    ]
  ];
begin
  select p.oid into strict v_oid
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'create_order';
  v_def := replace(pg_get_functiondef(v_oid), chr(13), '');

  foreach v_pair slice 1 in array v_pairs loop
    v_n := (length(v_def) - length(replace(v_def, replace(v_pair[1], chr(13), ''), ''))) / length(replace(v_pair[1], chr(13), ''));
    if v_n <> 1 then
      raise exception 'create_order mudou: trecho "%" aparece % vez(es) (esperado 1); nada foi alterado', v_pair[1], v_n
        using errcode = '55000';
    end if;
    v_def := replace(v_def, replace(v_pair[1], chr(13), ''), replace(v_pair[2], chr(13), ''));
  end loop;

  execute v_def;
end
$patch$;

-- Todo pedido de mesa entra na conta aberta da mesa (cria se não houver). A mesa vem de um parâmetro local da
-- transação, definido só por create_table_order. O bloqueio da linha da mesa serializa pedido e fechamento.
create or replace function public.orders_assign_table_bill()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_table public.restaurant_tables;
  v_bill uuid;
  v_pending integer;
begin
  if new.fulfillment_type is distinct from 'dine_in' then
    if new.table_id is not null or new.table_bill_id is not null or new.table_label is not null then
      raise exception 'table_only_dine_in' using errcode = '23514';
    end if;
    return new;
  end if;

  select * into v_table
    from public.restaurant_tables t
   where t.id = nullif(current_setting('menunext.table_id', true), '')::uuid
     and t.restaurant_id = new.restaurant_id
   for update;
  if v_table.id is null or not v_table.is_active then
    raise exception 'table_not_found' using errcode = '22023';
  end if;
  if new.payment_method <> 'tab' then
    raise exception 'table_payment_at_cashier' using errcode = '22023';
  end if;

  select b.id into v_bill from public.table_bills b where b.table_id = v_table.id and b.closed_at is null;
  if v_bill is null then
    insert into public.table_bills (restaurant_id, table_id) values (new.restaurant_id, v_table.id)
    returning id into v_bill;
  end if;

  -- Freio contra enxurrada: até 3 pedidos da mesma mesa esperando a loja confirmar.
  select count(*) into v_pending from public.orders o where o.table_bill_id = v_bill and o.status = 'received';
  if v_pending >= 3 then
    raise exception 'table_pending_limit' using errcode = '54000';
  end if;

  new.table_id := v_table.id;
  new.table_bill_id := v_bill;
  new.table_label := v_table.label;
  return new;
end;
$$;
create trigger orders_c_table_bill
  before insert on public.orders
  for each row execute function public.orders_assign_table_bill();

create or replace function public.orders_guard_table_link()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if new.table_id is distinct from old.table_id or new.table_bill_id is distinct from old.table_bill_id then
    raise exception 'table_link_immutable' using errcode = '55000';
  end if;
  return new;
end;
$$;
create trigger orders_table_link_immutable
  before update on public.orders
  for each row execute function public.orders_guard_table_link();

create or replace function public.table_bills_guard_closed()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if old.closed_at is not null and (
       new.closed_at is distinct from old.closed_at
    or new.total is distinct from old.total
    or new.payment_method is distinct from old.payment_method
    or new.cash_session_id is distinct from old.cash_session_id
    or new.table_id is distinct from old.table_id
  ) then
    raise exception 'bill_already_closed' using errcode = '55000';
  end if;
  return new;
end;
$$;
create trigger table_bills_closed_immutable
  before update on public.table_bills
  for each row execute function public.table_bills_guard_closed();

-- Caixa: vendas do turno = balcão do turno + pedidos das contas de mesa fechadas no turno.
create or replace function public._cash_session_sales(p_session uuid)
returns table (orders_count bigint, total_sales numeric, cash_sales numeric, pix_sales numeric, card_sales numeric)
language sql
stable
security definer
set search_path to 'public'
as $$
  select count(*),
         coalesce(sum(s.total), 0),
         coalesce(sum(s.total) filter (where s.payment_method = 'cash'), 0),
         coalesce(sum(s.total) filter (where s.payment_method = 'pix'), 0),
         coalesce(sum(s.total) filter (where s.payment_method = 'card'), 0)
    from (
      select o.total, o.payment_method
        from public.orders o
       where o.cash_session_id = p_session and o.status <> 'cancelled'
      union all
      select o.total, o.payment_method
        from public.table_bills b
        join public.orders o on o.table_bill_id = b.id
       where b.cash_session_id = p_session and o.status <> 'cancelled'
    ) s;
$$;

-- Prazo prometido é de entrega/retirada: mesa (como balcão) não recebe.
create or replace function public.orders_set_promised_time()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_min integer;
  v_max integer;
  v_extra integer;
begin
  new.promised_min_minutes := null;
  new.promised_max_minutes := null;
  if new.fulfillment_type in ('counter', 'dine_in') then return new; end if;

  select r.estimated_delivery_min_minutes, r.estimated_delivery_max_minutes into v_min, v_max
  from public.restaurants r where r.id = new.restaurant_id;
  select d.extra_minutes into v_extra
  from public.restaurant_delays d where d.restaurant_id = new.restaurant_id and d.expires_at > now();

  new.promised_min_minutes := v_min + coalesce(v_extra, 0);
  new.promised_max_minutes := v_max + coalesce(v_extra, 0);
  return new;
end;
$$;

-- Cliente na mesa (chamada só pelo servidor, depois dos limites e do anti-robô).
create or replace function public.create_table_order(
  p_slug text,
  p_table_code uuid,
  p_customer_name text,
  p_items jsonb,
  p_idempotency_key text,
  p_observation text default null
)
returns table (public_id uuid, order_number integer)
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_table_id uuid;
  v_label text;
begin
  select t.id, t.label into v_table_id, v_label
    from public.restaurant_tables t
    join public.restaurants r on r.id = t.restaurant_id
   where r.slug = lower(trim(p_slug)) and t.code = p_table_code and t.is_active;
  if v_table_id is null then
    raise exception 'table_not_found' using errcode = '22023';
  end if;

  perform set_config('menunext.table_id', v_table_id::text, true);
  return query
    select c.public_id, c.order_number
    from public.create_order(
      p_slug, coalesce(nullif(trim(p_customer_name), ''), 'Mesa ' || v_label), '', 'dine_in', 'tab', p_items,
      p_idempotency_key, null, null, null, null, null, null, null, null, null, p_observation, null, null
    ) c;
  perform set_config('menunext.table_id', '', true);
end;
$$;

create or replace function public.get_public_table(p_slug text, p_table_code uuid)
returns table (label text)
language sql
stable
security definer
set search_path to 'public'
as $$
  select t.label
    from public.restaurant_tables t
    join public.restaurants r on r.id = t.restaurant_id
   where r.slug = lower(trim(p_slug)) and r.onboarding_completed and t.code = p_table_code and t.is_active;
$$;

-- Cadastro de mesas: só o dono.
create or replace function public.table_create(p_label text)
returns public.restaurant_tables
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_restaurant uuid;
  v_label text := trim(coalesce(p_label, ''));
  v_row public.restaurant_tables;
begin
  select rm.restaurant_id into v_restaurant
    from public.restaurant_members rm
   where rm.user_id = auth.uid() and rm.role = 'OWNER'
   order by rm.restaurant_id limit 1;
  if v_restaurant is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if length(v_label) not between 1 and 30 then
    raise exception 'invalid_table_label' using errcode = '22023';
  end if;
  perform 1 from public.restaurants r where r.id = v_restaurant for no key update;
  if (select count(*) from public.restaurant_tables t where t.restaurant_id = v_restaurant) >= 100 then
    raise exception 'table_limit' using errcode = '54000';
  end if;
  insert into public.restaurant_tables (restaurant_id, label) values (v_restaurant, v_label) returning * into v_row;
  return v_row;
exception when unique_violation then
  raise exception 'table_label_taken' using errcode = '23505';
end;
$$;

create or replace function public.table_set_active(p_table_id uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  update public.restaurant_tables t set is_active = p_active
   where t.id = p_table_id and public.is_restaurant_owner(t.restaurant_id);
  if not found then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.table_new_code(p_table_id uuid)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_code uuid;
begin
  update public.restaurant_tables t set code = gen_random_uuid()
   where t.id = p_table_id and public.is_restaurant_owner(t.restaurant_id)
  returning code into v_code;
  if v_code is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return v_code;
end;
$$;

-- Fechar a conta (dono ou equipe). Recusa com pedido ainda na cozinha; com valor a receber, exige caixa aberto.
create or replace function public.table_bill_close(p_bill_id uuid, p_payment_method text)
returns numeric
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_bill public.table_bills;
  v_session uuid;
  v_total numeric(12, 2);
  v_count integer;
  v_now timestamptz := clock_timestamp();
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  select * into v_bill from public.table_bills b where b.id = p_bill_id;
  if v_bill.id is null or not public.is_restaurant_member(v_bill.restaurant_id) then
    raise exception 'bill_not_found' using errcode = '22023';
  end if;
  -- Mesma ordem de bloqueio do pedido novo (mesa primeiro): ou o pedido entra antes e é visto aqui, ou abre outra conta.
  perform 1 from public.restaurant_tables t where t.id = v_bill.table_id for update;
  select * into v_bill from public.table_bills b where b.id = p_bill_id for update;
  if v_bill.closed_at is not null then
    raise exception 'bill_already_closed' using errcode = '55000';
  end if;
  perform 1 from public.orders o where o.table_bill_id = v_bill.id order by o.id for update;
  if exists (select 1 from public.orders o
              where o.table_bill_id = v_bill.id and o.status not in ('ready', 'picked_up', 'cancelled')) then
    raise exception 'bill_has_open_orders' using errcode = '55000';
  end if;

  select count(*), coalesce(sum(o.total), 0) into v_count, v_total
    from public.orders o where o.table_bill_id = v_bill.id and o.status <> 'cancelled';

  if v_count > 0 then
    if p_payment_method is null or p_payment_method not in ('pix', 'cash', 'card') then
      raise exception 'invalid_payment_method' using errcode = '22023';
    end if;
    select s.id into v_session from public.cash_sessions s
     where s.restaurant_id = v_bill.restaurant_id and s.closed_at is null
     for share;
    if v_session is null then
      raise exception 'cash_not_open' using errcode = '55000';
    end if;
  end if;

  insert into public.order_status_history (restaurant_id, order_id, from_status, to_status, changed_by)
  select o.restaurant_id, o.id, o.status, 'picked_up', auth.uid()
    from public.orders o where o.table_bill_id = v_bill.id and o.status = 'ready';
  update public.orders set status = 'picked_up', picked_up_at = v_now
   where table_bill_id = v_bill.id and status = 'ready';
  update public.orders set payment_method = p_payment_method
   where table_bill_id = v_bill.id and status <> 'cancelled' and v_count > 0;

  update public.table_bills
     set closed_at = v_now, closed_by = auth.uid(), total = v_total,
         payment_method = case when v_count > 0 then p_payment_method end,
         cash_session_id = v_session
   where id = v_bill.id;
  return v_total;
end;
$$;

revoke all on function public.orders_assign_table_bill() from public, anon, authenticated;
revoke all on function public.orders_guard_table_link() from public, anon, authenticated;
revoke all on function public.table_bills_guard_closed() from public, anon, authenticated;
revoke all on function public.create_table_order(text, uuid, text, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.create_table_order(text, uuid, text, jsonb, text, text) to service_role;
revoke all on function public.get_public_table(text, uuid) from public, anon, authenticated;
grant execute on function public.get_public_table(text, uuid) to service_role;
revoke all on function public.table_create(text) from public, anon, authenticated;
grant execute on function public.table_create(text) to authenticated;
revoke all on function public.table_set_active(uuid, boolean) from public, anon, authenticated;
grant execute on function public.table_set_active(uuid, boolean) to authenticated;
revoke all on function public.table_new_code(uuid) from public, anon, authenticated;
grant execute on function public.table_new_code(uuid) to authenticated;
revoke all on function public.table_bill_close(uuid, text) from public, anon, authenticated;
grant execute on function public.table_bill_close(uuid, text) to authenticated;
