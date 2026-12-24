-- Rollback de supabase/pending/20261212010000_checkout_counter_wrapper_and_flood_guard.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- Não remove tabelas nem colunas.
-- Aplicar uma única vez.

set local check_function_bodies = off;
set local search_path = '';

drop trigger orders_a_flood_guard on public.orders;
drop index public.orders_restaurant_created_idx;
drop function public.create_counter_order(text,text,text,text,jsonb,text,numeric,text,text);
drop function public.guard_online_order_flood();
