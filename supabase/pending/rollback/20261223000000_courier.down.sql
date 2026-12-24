-- Rollback de supabase/pending/20261223000000_courier.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- APAGA DADOS: coluna public.orders.courier_name, coluna public.orders.courier_run_id, tabela public.courier_runs.
-- Aplicar uma única vez.

set local check_function_bodies = off;
set local search_path = '';

drop policy courier_runs_select_members on public.courier_runs;
drop index public.orders_courier_run_idx;
alter table public.courier_runs drop constraint courier_runs_restaurant_id_fkey;
alter table public.orders drop constraint orders_courier_run_id_fkey;
alter table public.orders drop column courier_name;
alter table public.orders drop column courier_run_id;
drop table public.courier_runs;
drop function public._courier_run_open(uuid);
drop function public.assign_courier(uuid,text);
drop function public.courier_advance(uuid,uuid,text);
drop function public.get_courier_deliveries(uuid);
