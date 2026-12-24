-- Rollback de supabase/pending/20261223010000_order_funnel.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- APAGA DADOS: tabela public.funnel_events.
-- Aplicar uma única vez.

set local check_function_bodies = off;
set local search_path = '';

alter table public.funnel_events drop constraint funnel_events_restaurant_id_fkey;
drop table public.funnel_events;
drop function public.get_order_funnel(uuid,integer);
drop function public.record_funnel_event(text,uuid,text);
