-- Rollback de supabase/pending/20261227000000_menu_import.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- APAGA DADOS: tabela public.menu_import_keys.
-- Aplicar uma única vez.

set local check_function_bodies = off;
set local search_path = '';

alter table public.menu_import_keys drop constraint menu_import_keys_product_id_fkey;
alter table public.menu_import_keys drop constraint menu_import_keys_restaurant_id_fkey;
drop table public.menu_import_keys;
drop function public._menu_key(text);
drop function public.import_menu(uuid,jsonb,boolean);
