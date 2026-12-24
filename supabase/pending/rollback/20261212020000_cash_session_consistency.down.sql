-- Rollback de supabase/pending/20261212020000_cash_session_consistency.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- APAGA DADOS: coluna public.cash_sessions.frozen_card_sales, coluna public.cash_sessions.frozen_cash_sales, coluna public.cash_sessions.frozen_orders_count, coluna public.cash_sessions.frozen_pix_sales, coluna public.cash_sessions.frozen_supplies, coluna public.cash_sessions.frozen_total_sales, coluna public.cash_sessions.frozen_withdrawals, coluna public.orders.cash_session_id, tabela public.cash_cancellations.
-- Aplicar uma única vez.

set local check_function_bodies = off;
set local search_path = '';

drop trigger cash_cancellations_append_only on public.cash_cancellations;
drop trigger cash_sessions_closed_immutable on public.cash_sessions;
drop trigger order_status_history_cash_cancel on public.order_status_history;
drop trigger orders_b_cash_session on public.orders;
drop trigger orders_cash_immutable on public.orders;
drop index public.orders_cash_session_idx;
alter table public.cash_cancellations drop constraint cash_cancellations_cancelled_by_fkey;
alter table public.cash_cancellations drop constraint cash_cancellations_order_id_fkey;
alter table public.cash_cancellations drop constraint cash_cancellations_restaurant_id_fkey;
alter table public.cash_cancellations drop constraint cash_cancellations_session_id_fkey;
alter table public.orders drop constraint orders_cash_session_id_fkey;
alter table public.cash_sessions drop constraint cash_sessions_frozen_when_closed;
alter table public.orders drop constraint orders_cash_session_only_counter;
alter table public.orders drop constraint orders_counter_requires_cash_session;
alter table public.cash_sessions drop column frozen_card_sales;
alter table public.cash_sessions drop column frozen_cash_sales;
alter table public.cash_sessions drop column frozen_orders_count;
alter table public.cash_sessions drop column frozen_pix_sales;
alter table public.cash_sessions drop column frozen_supplies;
alter table public.cash_sessions drop column frozen_total_sales;
alter table public.cash_sessions drop column frozen_withdrawals;
alter table public.orders drop column cash_session_id;
drop table public.cash_cancellations;
drop function public._cash_session_movements(uuid);
drop function public._cash_session_sales(uuid);
drop function public.cash_cancellations_guard();
drop function public.cash_cancellations_list(uuid);
drop function public.cash_sessions_guard_closed();
drop function public.order_history_record_cash_cancel();
drop function public.orders_assign_cash_session();
drop function public.orders_guard_cash_fields();
CREATE OR REPLACE FUNCTION public.cash_close(p_counted_cash numeric, p_notes text DEFAULT NULL::text)
 RETURNS TABLE(opened_at timestamp with time zone, closed_at timestamp with time zone, opening_amount numeric, orders_count bigint, total_sales numeric, cash_sales numeric, pix_sales numeric, card_sales numeric, expected_cash numeric, counted_cash numeric, difference numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_restaurant uuid;
  v_session public.cash_sessions;
  v_closed_at timestamptz := clock_timestamp();
  v_notes text := nullif(left(btrim(coalesce(p_notes, '')), 300), '');
  t record;
  mv record;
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

  select * into v_session
    from public.cash_sessions s
   where s.restaurant_id = v_restaurant and s.closed_at is null
   for update;
  if not found then
    raise exception 'cash_not_open' using errcode = '55000';
  end if;

  select * into t from public._cash_totals(v_restaurant, v_session.opened_at, v_closed_at);
  select * into mv from public._cash_movement_totals(v_session.id);
  v_expected := v_session.opening_amount + t.cash_sales + mv.supplies - mv.withdrawals;

  update public.cash_sessions s
     set closed_at = v_closed_at,
         closed_by = auth.uid(),
         counted_cash = p_counted_cash,
         expected_cash = v_expected,
         notes = v_notes
   where s.id = v_session.id;

  return query
    select v_session.opened_at, v_closed_at, v_session.opening_amount,
           t.orders_count, t.total_sales, t.cash_sales, t.pix_sales, t.card_sales,
           v_expected, p_counted_cash, p_counted_cash - v_expected;
end;
$function$;
CREATE OR REPLACE FUNCTION public.cash_current()
 RETURNS TABLE(session_id uuid, opened_at timestamp with time zone, opened_by_name text, opening_amount numeric, orders_count bigint, total_sales numeric, cash_sales numeric, pix_sales numeric, card_sales numeric, expected_cash numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select s.id,
         s.opened_at,
         coalesce(nullif(p.name, ''), 'Usuário'),
         s.opening_amount,
         t.orders_count,
         t.total_sales,
         t.cash_sales,
         t.pix_sales,
         t.card_sales,
         s.opening_amount + t.cash_sales + mv.supplies - mv.withdrawals
    from public.cash_sessions s
    join public.restaurant_members rm on rm.restaurant_id = s.restaurant_id and rm.user_id = auth.uid()
    left join public.profiles p on p.user_id = s.opened_by
    cross join lateral public._cash_totals(s.restaurant_id, s.opened_at, null) t
    cross join lateral public._cash_movement_totals(s.id) mv
   where s.closed_at is null;
$function$;
CREATE OR REPLACE FUNCTION public.cash_history(p_limit integer DEFAULT 20)
 RETURNS TABLE(session_id uuid, opened_at timestamp with time zone, closed_at timestamp with time zone, opened_by_name text, closed_by_name text, opening_amount numeric, counted_cash numeric, expected_cash numeric, difference numeric, orders_count bigint, total_sales numeric, notes text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select s.id,
         s.opened_at,
         s.closed_at,
         coalesce(nullif(po.name, ''), 'Usuário'),
         coalesce(nullif(pc.name, ''), case when s.closed_by is null then null else 'Usuário' end),
         s.opening_amount,
         s.counted_cash,
         s.expected_cash,
         s.counted_cash - s.expected_cash,
         t.orders_count,
         t.total_sales,
         s.notes
    from public.cash_sessions s
    join public.restaurant_members rm
      on rm.restaurant_id = s.restaurant_id and rm.user_id = auth.uid() and rm.role = 'OWNER'
    left join public.profiles po on po.user_id = s.opened_by
    left join public.profiles pc on pc.user_id = s.closed_by
    cross join lateral public._cash_totals(s.restaurant_id, s.opened_at, s.closed_at) t
   order by s.opened_at desc
   limit least(greatest(coalesce(p_limit, 20), 1), 100);
$function$;
