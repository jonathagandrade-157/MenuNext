-- Rollback de supabase/pending/20261222050000_order_reviews.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- APAGA DADOS: tabela public.order_reviews.
-- Aplicar uma única vez.

set local check_function_bodies = off;
set local search_path = '';

drop policy order_reviews_select_owner on public.order_reviews;
alter table public.order_reviews drop constraint order_reviews_order_id_fkey;
alter table public.order_reviews drop constraint order_reviews_restaurant_id_fkey;
drop table public.order_reviews;
drop function public.get_public_review_state(text,uuid);
drop function public.submit_order_review(text,uuid,integer,text);
