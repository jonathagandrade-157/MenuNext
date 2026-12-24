-- Rollback de supabase/pending/20261223020000_kds_stations.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- APAGA DADOS: coluna public.categories.station, coluna public.order_items.station, coluna public.orders.stations_done.
-- Aplicar uma única vez.

set local check_function_bodies = off;
set local search_path = '';

drop trigger order_items_station on public.order_items;
alter table public.categories drop constraint categories_station_check;
alter table public.order_items drop constraint order_items_station_check;
alter table public.categories drop column station;
alter table public.order_items drop column station;
alter table public.orders drop column stations_done;
drop function public.mark_station_ready(uuid,text);
drop function public.set_order_item_station();
