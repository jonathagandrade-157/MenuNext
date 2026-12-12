-- F06: ensaio da migração sobre dados LEGADOS (Supabase local). Desfaz a F06 dentro de uma transação, insere vendas
-- como produção teria, reaplica a migration e mostra as ligações e o congelado. Termina em ROLLBACK (nada muda).
-- Uso: psql "$DATABASE_URL_LOCAL" -X -A -t -q -f scripts/homologacao/f06-backfill.sql   (depois do seed local)
-- Esperado: legado-1/2/3=fechada, legado-aberta=aberta, legado-antes=sem, legado-online=sem; congelado 2|56.00|31.00|25.00;
--           restricao_not_valid|f (vendas antigas sem sessão não reprovam a regra nova).
\set ON_ERROR_STOP 1
begin;
-- desfaz a F06 (rollback documentado no cabeçalho), só dentro desta transação
drop trigger orders_b_cash_session on public.orders;
drop trigger orders_cash_immutable on public.orders;
drop trigger cash_sessions_closed_immutable on public.cash_sessions;
drop trigger order_status_history_cash_cancel on public.order_status_history;
drop table public.cash_cancellations;
alter table public.cash_sessions drop constraint cash_sessions_frozen_when_closed,
  drop column frozen_orders_count, drop column frozen_total_sales, drop column frozen_cash_sales, drop column frozen_pix_sales,
  drop column frozen_card_sales, drop column frozen_supplies, drop column frozen_withdrawals;
alter table public.orders drop column cash_session_id cascade;
-- dados legados (como produção teria): sessão fechada com 3 vendas (1 cancelada), venda antes de qualquer caixa,
-- sessão aberta com 1 venda
do $$
declare r uuid; u uuid; s_closed uuid; s_open uuid;
begin
  select id into r from public.restaurants where slug = 'lanchonete-teste';
  select id into u from auth.users where email = 'owner-a@homologacao.invalid';
  insert into public.cash_sessions (restaurant_id, opened_by, opened_at, opening_amount, closed_by, closed_at, counted_cash, expected_cash)
  values (r, u, now() - interval '5 hours', 100, u, now() - interval '3 hours', 131, 131) returning id into s_closed;
  insert into public.cash_sessions (restaurant_id, opened_by, opened_at, opening_amount)
  values (r, u, now() - interval '1 hour', 50) returning id into s_open;
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, status, idempotency_key, created_at) values
    (r, 8001, 'B', '', 'counter', 'cash', 31, 31, 'received', 'legado-1', now() - interval '4 hours'),
    (r, 8002, 'B', '', 'counter', 'card', 25, 25, 'received', 'legado-2', now() - interval '4 hours'),
    (r, 8003, 'B', '', 'counter', 'cash', 9, 9, 'cancelled', 'legado-3', now() - interval '4 hours'),
    (r, 8004, 'B', '', 'counter', 'cash', 7, 7, 'received', 'legado-antes', now() - interval '9 hours'),
    (r, 8005, 'B', '', 'counter', 'pix', 6, 6, 'received', 'legado-aberta', now() - interval '30 minutes'),
    (r, 8006, 'C', '11999990000', 'pickup', 'cash', 40, 40, 'received', 'legado-online', now() - interval '4 hours');
end $$;
\i supabase/pending/20261212020000_cash_session_consistency.sql
select 'ligacoes', string_agg(o.idempotency_key || '=' || case when s.id is null then 'sem' when s.closed_at is null then 'aberta' else 'fechada' end, ' ' order by o.idempotency_key)
  from public.orders o left join public.cash_sessions s on s.id = o.cash_session_id where o.idempotency_key like 'legado-%';
select 'congelado', frozen_orders_count, frozen_total_sales, frozen_cash_sales, frozen_card_sales from public.cash_sessions where closed_at is not null;
select 'restricao_not_valid', convalidated from pg_constraint where conname = 'orders_counter_requires_cash_session';
rollback;
