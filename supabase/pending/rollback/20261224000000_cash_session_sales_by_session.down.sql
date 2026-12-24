-- Rollback de supabase/pending/20261224000000_cash_session_sales_by_session.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- Não remove tabelas nem colunas.
-- Pode ser aplicado mais de uma vez.

set local check_function_bodies = off;
set local search_path = '';

drop function if exists public.cash_session_totals(uuid);
CREATE OR REPLACE FUNCTION public.cash_session_sales(p_session uuid DEFAULT NULL::uuid)
 RETURNS TABLE(order_id uuid, order_number integer, created_at timestamp with time zone, payment_method text, status text, total numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select o.id, o.order_number, o.created_at, o.payment_method, o.status, o.total
    from public.cash_sessions s
    join public.restaurant_members rm on rm.restaurant_id = s.restaurant_id and rm.user_id = auth.uid()
    join public.orders o
      on o.restaurant_id = s.restaurant_id
     and o.fulfillment_type = 'counter'
     and o.created_at >= s.opened_at
     and (s.closed_at is null or o.created_at <= s.closed_at)
   where (p_session is null and s.closed_at is null)
      or (p_session is not null and s.id = p_session and rm.role = 'OWNER')
   order by o.created_at desc, o.order_number desc
   limit 500;
$function$;
