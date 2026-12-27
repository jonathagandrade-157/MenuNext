-- MenuNext — F06: consistência do caixa garantida NO BANCO (não só na Server Action).
--
-- PENDENTE: não aplicada em produção. Pode ir antes ou depois do F05; não depende do app novo (o PDV atual já
-- confere o caixa aberto antes de vender — agora o banco também confere, e é ele quem vale).
--
-- Antes: a venda de balcão não apontava para a sessão de caixa; os totais eram recalculados AO VIVO por janela de
-- tempo (opened_at..closed_at). Resultado: (a) dava para registrar venda de balcão sem caixa aberto chamando a RPC
-- direto; (b) uma venda no meio do fechamento podia ficar fora do caixa; (c) cancelar depois do fechamento mudava o
-- histórico (o total "fechado" encolhia), sem registro de quem/quando/por quê no caixa.
--
-- Depois:
--   1. orders.cash_session_id: toda venda de balcão nova aponta para a sessão aberta DA MESMA LOJA. Quem decide é
--      o gatilho orders_b_cash_session (BEFORE INSERT), que trava a sessão com FOR SHARE: o fechamento (cash_close,
--      FOR UPDATE) e a venda se serializam — ou a venda entra antes e é contada, ou espera e é recusada com
--      cash_not_open. Sem sessão aberta: cash_not_open. Sessão de outra loja: cash_session_mismatch.
--   2. Totais congelados em cash_sessions no fechamento (orders_count, total_sales, cash/pix/card_sales,
--      supplies, withdrawals). cash_history usa os congelados; cash_current soma pela sessão (não pelo relógio).
--   3. Sessão fechada é imutável (gatilho). Venda de balcão não muda sessão, total nem forma de pagamento depois
--      de gravada (gatilho).
--   4. Todo cancelamento de venda de balcão vira linha em cash_cancellations (autor, horário, motivo, valor,
--      forma de pagamento, e se foi DEPOIS do fechamento). Cancelar depois do fechamento não altera o congelado.
--   5. Suprimento/sangria (PR #13): o caixa soma _cash_movement_totals(sessão) SE essa função existir. Este
--      arquivo não cria cash_movements; o PR #13 precisa ser rebaseado para NÃO redefinir cash_current/cash_close
--      (o gancho _cash_session_movements já o inclui) e para usar _cash_session_sales no saldo disponível.
--
-- Vendas antigas: recebem a sessão por janela de tempo (melhor informação disponível). As que não caem em nenhuma
-- sessão (anteriores ao caixa) ficam sem sessão; por isso a regra "balcão exige sessão" é NOT VALID (vale para
-- toda linha nova ou alterada, não reprova o passado). Sessões já fechadas recebem os totais congelados calculados
-- agora, pela janela, uma única vez.
--
-- Rollback: drop triggers orders_b_cash_session, orders_cash_immutable, cash_sessions_closed_immutable,
--   order_status_history_cash_cancel, cash_cancellations_append_only; drop table cash_cancellations; reaplicar
--   cash_current/cash_close/cash_history de 20261024020000; alter table orders drop column cash_session_id;
--   alter table cash_sessions drop column frozen_* / closed_* congelados. (Nenhum pedido é apagado.)

-- ---------- 1. colunas ----------
alter table public.orders
  add column cash_session_id uuid references public.cash_sessions (id);

create index orders_cash_session_idx on public.orders (cash_session_id) where cash_session_id is not null;

alter table public.orders
  add constraint orders_cash_session_only_counter
  check (cash_session_id is null or fulfillment_type = 'counter');

alter table public.cash_sessions
  add column frozen_orders_count bigint,
  add column frozen_total_sales numeric(12, 2),
  add column frozen_cash_sales numeric(12, 2),
  add column frozen_pix_sales numeric(12, 2),
  add column frozen_card_sales numeric(12, 2),
  add column frozen_supplies numeric(12, 2),
  add column frozen_withdrawals numeric(12, 2),
  add constraint cash_sessions_frozen_when_closed check (
    closed_at is null or frozen_total_sales is not null
  ) not valid;

-- ---------- 2. vendas antigas: sessão por janela (uma vez) ----------
-- A ligação é um dado novo: a data de alteração dos pedidos antigos não muda (gatilho desligado só neste UPDATE).
alter table public.orders disable trigger set_updated_at;
update public.orders o
   set cash_session_id = s.id
  from public.cash_sessions s
 where o.fulfillment_type = 'counter'
   and o.cash_session_id is null
   and s.restaurant_id = o.restaurant_id
   and o.created_at >= s.opened_at
   and (s.closed_at is null or o.created_at <= s.closed_at);
alter table public.orders enable trigger set_updated_at;

-- A partir daqui toda venda de balcão nova ou alterada precisa de sessão.
alter table public.orders
  add constraint orders_counter_requires_cash_session
  check (fulfillment_type <> 'counter' or cash_session_id is not null) not valid;

-- ---------- 3. somas por sessão ----------
-- Vendas de balcão NÃO canceladas de uma sessão (pela ligação, não pelo relógio). Interna.
create or replace function public._cash_session_sales(p_session uuid)
returns table (orders_count bigint, total_sales numeric, cash_sales numeric, pix_sales numeric, card_sales numeric)
language sql
stable
security definer
set search_path to 'public'
as $$
  select count(o.id),
         coalesce(sum(o.total), 0),
         coalesce(sum(o.total) filter (where o.payment_method = 'cash'), 0),
         coalesce(sum(o.total) filter (where o.payment_method = 'pix'), 0),
         coalesce(sum(o.total) filter (where o.payment_method = 'card'), 0)
    from public.orders o
   where o.cash_session_id = p_session
     and o.status <> 'cancelled';
$$;

-- Suprimentos e sangrias da sessão, se a funcionalidade do PR #13 existir no banco; senão zero.
create or replace function public._cash_session_movements(p_session uuid)
returns table (supplies numeric, withdrawals numeric)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  if to_regprocedure('public._cash_movement_totals(uuid)') is null then
    return query select 0::numeric, 0::numeric;
  else
    return query execute 'select supplies, withdrawals from public._cash_movement_totals($1)' using p_session;
  end if;
end;
$$;

revoke all on function public._cash_session_sales(uuid) from public, anon, authenticated;
revoke all on function public._cash_session_movements(uuid) from public, anon, authenticated;

-- Sessões já fechadas: congela agora, pela janela antiga (é o que o histórico mostrava até hoje).
update public.cash_sessions s
   set frozen_orders_count = t.orders_count,
       frozen_total_sales = t.total_sales,
       frozen_cash_sales = t.cash_sales,
       frozen_pix_sales = t.pix_sales,
       frozen_card_sales = t.card_sales,
       frozen_supplies = m.supplies,
       frozen_withdrawals = m.withdrawals
  from public.cash_sessions s2
  cross join lateral public._cash_totals(s2.restaurant_id, s2.opened_at, s2.closed_at) t
  cross join lateral public._cash_session_movements(s2.id) m
 where s.id = s2.id
   and s.closed_at is not null
   and s.frozen_total_sales is null;

alter table public.cash_sessions validate constraint cash_sessions_frozen_when_closed;

-- ---------- 4. registro de cancelamentos (append-only) ----------
create table public.cash_cancellations (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  session_id uuid not null references public.cash_sessions (id) on delete cascade,
  order_id uuid not null references public.orders (id) on delete cascade,
  amount numeric(10, 2) not null,
  payment_method text not null,
  reason text,
  after_close boolean not null,
  cancelled_by uuid references auth.users (id) on delete set null,
  cancelled_at timestamptz not null default clock_timestamp(),
  unique (order_id)
);

create index cash_cancellations_session_idx on public.cash_cancellations (session_id, cancelled_at);
alter table public.cash_cancellations enable row level security;
revoke all on public.cash_cancellations from public, anon, authenticated;

-- ---------- 5. gatilhos ----------
-- 5a. Venda de balcão nova: liga à sessão aberta da MESMA loja, serializando com o fechamento.
create or replace function public.orders_assign_cash_session()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_session uuid;
begin
  if new.fulfillment_type is distinct from 'counter' then
    if new.cash_session_id is not null then
      raise exception 'cash_session_only_counter' using errcode = '23514';
    end if;
    return new;
  end if;

  -- FOR SHARE conflita com o FOR UPDATE de cash_close: se o fechamento chegou antes, esperamos ele terminar e,
  -- com a sessão já fechada, a linha deixa de casar (closed_at is null) e a venda é recusada.
  select s.id into v_session
    from public.cash_sessions s
   where s.restaurant_id = new.restaurant_id
     and s.closed_at is null
   for share;

  if v_session is null then
    raise exception 'cash_not_open' using errcode = '55000';
  end if;
  if new.cash_session_id is not null and new.cash_session_id <> v_session then
    raise exception 'cash_session_mismatch' using errcode = '42501';
  end if;
  new.cash_session_id := v_session;
  return new;
end;
$$;

-- "b": depois de orders_a_flood_guard (F05), quando existir; gatilhos BEFORE rodam em ordem alfabética.
create trigger orders_b_cash_session
  before insert on public.orders
  for each row execute function public.orders_assign_cash_session();

-- 5b. Venda de balcão gravada: sessão, valores e forma de pagamento não mudam mais. Status pode mudar.
create or replace function public.orders_guard_cash_fields()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if new.cash_session_id is distinct from old.cash_session_id then
    raise exception 'cash_session_immutable' using errcode = '55000';
  end if;
  if old.fulfillment_type = 'counter' and (
       new.fulfillment_type is distinct from old.fulfillment_type
    or new.total is distinct from old.total
    or new.subtotal is distinct from old.subtotal
    or new.discount_amount is distinct from old.discount_amount
    or new.payment_method is distinct from old.payment_method
    or new.restaurant_id is distinct from old.restaurant_id
  ) then
    raise exception 'counter_order_immutable' using errcode = '55000';
  end if;
  return new;
end;
$$;

create trigger orders_cash_immutable
  before update on public.orders
  for each row execute function public.orders_guard_cash_fields();

-- 5c. Sessão fechada não muda (nem reabre). Exclusão segue em cascata com a loja.
create or replace function public.cash_sessions_guard_closed()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if old.closed_at is not null then
    raise exception 'cash_session_closed' using errcode = '55000';
  end if;
  return new;
end;
$$;

create trigger cash_sessions_closed_immutable
  before update on public.cash_sessions
  for each row execute function public.cash_sessions_guard_closed();

-- 5d. Cancelamento de venda de balcão: registra autor, horário e motivo (vem do histórico de status).
create or replace function public.order_history_record_cash_cancel()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_order public.orders;
  v_closed timestamptz;
begin
  if new.to_status <> 'cancelled' then
    return new;
  end if;
  select * into v_order from public.orders where id = new.order_id;
  if v_order.cash_session_id is null then
    return new;
  end if;
  select closed_at into v_closed from public.cash_sessions where id = v_order.cash_session_id;
  insert into public.cash_cancellations (restaurant_id, session_id, order_id, amount, payment_method, reason,
                                         after_close, cancelled_by)
  values (v_order.restaurant_id, v_order.cash_session_id, v_order.id, v_order.total, v_order.payment_method,
          new.reason, v_closed is not null, new.changed_by)
  on conflict (order_id) do nothing;
  return new;
end;
$$;

create trigger order_status_history_cash_cancel
  after insert on public.order_status_history
  for each row execute function public.order_history_record_cash_cancel();

-- 5e. cash_cancellations: só inserção.
create or replace function public.cash_cancellations_guard()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  raise exception 'cash_cancellations_append_only' using errcode = '55000';
end;
$$;

create trigger cash_cancellations_append_only
  before update on public.cash_cancellations
  for each row execute function public.cash_cancellations_guard();

revoke all on function public.orders_assign_cash_session() from public, anon, authenticated;
revoke all on function public.orders_guard_cash_fields() from public, anon, authenticated;
revoke all on function public.cash_sessions_guard_closed() from public, anon, authenticated;
revoke all on function public.order_history_record_cash_cancel() from public, anon, authenticated;
revoke all on function public.cash_cancellations_guard() from public, anon, authenticated;

-- ---------- 6. RPCs do caixa (mesmas assinaturas e retornos) ----------
create or replace function public.cash_current()
returns table (
  session_id uuid,
  opened_at timestamptz,
  opened_by_name text,
  opening_amount numeric,
  orders_count bigint,
  total_sales numeric,
  cash_sales numeric,
  pix_sales numeric,
  card_sales numeric,
  expected_cash numeric
)
language sql
stable
security definer
set search_path to 'public'
as $$
  select s.id,
         s.opened_at,
         coalesce(nullif(p.name, ''), 'Usuário'),
         s.opening_amount,
         t.orders_count,
         t.total_sales,
         t.cash_sales,
         t.pix_sales,
         t.card_sales,
         s.opening_amount + t.cash_sales + m.supplies - m.withdrawals
    from public.cash_sessions s
    join public.restaurant_members rm on rm.restaurant_id = s.restaurant_id and rm.user_id = auth.uid()
    left join public.profiles p on p.user_id = s.opened_by
    cross join lateral public._cash_session_sales(s.id) t
    cross join lateral public._cash_session_movements(s.id) m
   where s.closed_at is null;
$$;

create or replace function public.cash_close(p_counted_cash numeric, p_notes text default null)
returns table (
  opened_at timestamptz,
  closed_at timestamptz,
  opening_amount numeric,
  orders_count bigint,
  total_sales numeric,
  cash_sales numeric,
  pix_sales numeric,
  card_sales numeric,
  expected_cash numeric,
  counted_cash numeric,
  difference numeric
)
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_restaurant uuid;
  v_session public.cash_sessions;
  v_closed_at timestamptz;
  v_notes text := nullif(left(btrim(coalesce(p_notes, '')), 300), '');
  t record;
  m record;
  v_expected numeric;
begin
  select rm.restaurant_id into v_restaurant
    from public.restaurant_members rm
   where rm.user_id = auth.uid()
   limit 1;
  if v_restaurant is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_counted_cash is null or p_counted_cash < 0 or p_counted_cash > 99999999.99 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;

  -- Trava a sessão: vendas novas (FOR SHARE no gatilho) esperam; vendas em andamento terminam antes.
  select * into v_session
    from public.cash_sessions s
   where s.restaurant_id = v_restaurant and s.closed_at is null
   for update;
  if not found then
    raise exception 'cash_not_open' using errcode = '55000';
  end if;

  v_closed_at := clock_timestamp();
  select * into t from public._cash_session_sales(v_session.id);
  select * into m from public._cash_session_movements(v_session.id);
  v_expected := v_session.opening_amount + t.cash_sales + m.supplies - m.withdrawals;

  update public.cash_sessions s
     set closed_at = v_closed_at,
         closed_by = auth.uid(),
         counted_cash = p_counted_cash,
         expected_cash = v_expected,
         notes = v_notes,
         frozen_orders_count = t.orders_count,
         frozen_total_sales = t.total_sales,
         frozen_cash_sales = t.cash_sales,
         frozen_pix_sales = t.pix_sales,
         frozen_card_sales = t.card_sales,
         frozen_supplies = m.supplies,
         frozen_withdrawals = m.withdrawals
   where s.id = v_session.id;

  return query
    select v_session.opened_at, v_closed_at, v_session.opening_amount,
           t.orders_count, t.total_sales, t.cash_sales, t.pix_sales, t.card_sales,
           v_expected, p_counted_cash, p_counted_cash - v_expected;
end;
$$;

-- Histórico: sessão fechada mostra o CONGELADO no fechamento; a aberta, o parcial pela ligação. Só o OWNER.
create or replace function public.cash_history(p_limit integer default 20)
returns table (
  session_id uuid,
  opened_at timestamptz,
  closed_at timestamptz,
  opened_by_name text,
  closed_by_name text,
  opening_amount numeric,
  counted_cash numeric,
  expected_cash numeric,
  difference numeric,
  orders_count bigint,
  total_sales numeric,
  notes text
)
language sql
stable
security definer
set search_path to 'public'
as $$
  select s.id,
         s.opened_at,
         s.closed_at,
         coalesce(nullif(po.name, ''), 'Usuário'),
         coalesce(nullif(pc.name, ''), case when s.closed_by is null then null else 'Usuário' end),
         s.opening_amount,
         s.counted_cash,
         s.expected_cash,
         s.counted_cash - s.expected_cash,
         case when s.closed_at is null then t.orders_count else s.frozen_orders_count end,
         case when s.closed_at is null then t.total_sales else s.frozen_total_sales end,
         s.notes
    from public.cash_sessions s
    join public.restaurant_members rm
      on rm.restaurant_id = s.restaurant_id and rm.user_id = auth.uid() and rm.role = 'OWNER'
    left join public.profiles po on po.user_id = s.opened_by
    left join public.profiles pc on pc.user_id = s.closed_by
    cross join lateral public._cash_session_sales(s.id) t
   order by s.opened_at desc
   limit least(greatest(coalesce(p_limit, 20), 1), 100);
$$;

-- Cancelamentos de uma sessão (antes e depois do fechamento), com autor e motivo. Só o OWNER da loja da sessão.
create or replace function public.cash_cancellations_list(p_session_id uuid)
returns table (
  order_id uuid,
  order_number integer,
  amount numeric,
  payment_method text,
  reason text,
  after_close boolean,
  cancelled_by_name text,
  cancelled_at timestamptz
)
language sql
stable
security definer
set search_path to 'public'
as $$
  select c.order_id, o.order_number, c.amount, c.payment_method, c.reason, c.after_close,
         coalesce(nullif(p.name, ''), 'Usuário'), c.cancelled_at
    from public.cash_cancellations c
    join public.restaurant_members rm
      on rm.restaurant_id = c.restaurant_id and rm.user_id = auth.uid() and rm.role = 'OWNER'
    join public.orders o on o.id = c.order_id
    left join public.profiles p on p.user_id = c.cancelled_by
   where c.session_id = p_session_id
   order by c.cancelled_at;
$$;

revoke all on function public.cash_current() from public, anon;
revoke all on function public.cash_close(numeric, text) from public, anon;
revoke all on function public.cash_history(integer) from public, anon;
revoke all on function public.cash_cancellations_list(uuid) from public, anon;
grant execute on function public.cash_current() to authenticated;
grant execute on function public.cash_close(numeric, text) to authenticated;
grant execute on function public.cash_history(integer) to authenticated;
grant execute on function public.cash_cancellations_list(uuid) to authenticated;
