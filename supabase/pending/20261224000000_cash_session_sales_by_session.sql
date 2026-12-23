-- MenuNext — vendas da sessão (PR #18) listadas pela sessão, não pelo relógio.
--
-- PENDENTE: aplicar depois de 20261212020000 (F06) e só se o PR #18 entrar. O F06 congela os totais por
-- orders.cash_session_id; listar por janela de horário pode mostrar uma lista diferente do total fechado.
-- Também cria cash_session_totals: o detalhe mostra os totais CONGELADOS da sessão fechada (a lista é limitada a 500
-- e marca cancelamentos feitos depois do fechamento, então não serve para somar).
-- Rollback: drop function cash_session_totals(uuid); reaplicar a função de 20261106000000_cash_session_sales.sql.

create or replace function public.cash_session_sales(p_session uuid default null)
returns table (
  order_id uuid,
  order_number integer,
  created_at timestamptz,
  payment_method text,
  status text,
  total numeric
)
language sql
stable
security definer
set search_path to 'public'
as $$
  select o.id, o.order_number, o.created_at, o.payment_method, o.status, o.total
    from public.cash_sessions s
    join public.restaurant_members rm on rm.restaurant_id = s.restaurant_id and rm.user_id = auth.uid()
    join public.orders o
      on o.restaurant_id = s.restaurant_id
     and o.cash_session_id = s.id
   where (p_session is null and s.closed_at is null)
      or (p_session is not null and s.id = p_session and rm.role = 'OWNER')
   order by o.created_at desc, o.order_number desc
   limit 500;
$$;


create or replace function public.cash_session_totals(p_session uuid)
returns table (orders_count bigint, total_sales numeric, cash_sales numeric, pix_sales numeric, card_sales numeric)
language sql
stable
security definer
set search_path to 'public'
as $$
  select case when s.closed_at is null then t.orders_count else s.frozen_orders_count end,
         case when s.closed_at is null then t.total_sales else s.frozen_total_sales end,
         case when s.closed_at is null then t.cash_sales else s.frozen_cash_sales end,
         case when s.closed_at is null then t.pix_sales else s.frozen_pix_sales end,
         case when s.closed_at is null then t.card_sales else s.frozen_card_sales end
    from public.cash_sessions s
    join public.restaurant_members rm
      on rm.restaurant_id = s.restaurant_id and rm.user_id = auth.uid() and rm.role = 'OWNER'
    cross join lateral public._cash_session_sales(s.id) t
   where s.id = p_session;
$$;

revoke all on function public.cash_session_totals(uuid) from public, anon;
grant execute on function public.cash_session_totals(uuid) to authenticated;
