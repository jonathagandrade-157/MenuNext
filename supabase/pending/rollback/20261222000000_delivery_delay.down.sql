-- Rollback de supabase/pending/20261222000000_delivery_delay.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- APAGA DADOS: coluna public.orders.promised_max_minutes, coluna public.orders.promised_min_minutes, tabela public.restaurant_delays.
-- Aplicar uma única vez.

set local check_function_bodies = off;
set local search_path = '';

drop policy restaurant_delays_select_members on public.restaurant_delays;
drop trigger orders_set_promised_time on public.orders;
alter table public.restaurant_delays drop constraint restaurant_delays_restaurant_id_fkey;
alter table public.orders drop column promised_max_minutes;
alter table public.orders drop column promised_min_minutes;
drop table public.restaurant_delays;
drop function public.get_public_delivery_delay(text);
drop function public.get_public_order_promise(text,uuid);
drop function public.orders_set_promised_time();
drop function public.set_delivery_delay(uuid,integer,integer);
