-- Rollback de supabase/pending/20270102000000_counter_expected_total.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- Não remove tabelas nem colunas.
-- Pode ser aplicado mais de uma vez.

set local check_function_bodies = off;
set local search_path = '';

drop function if exists public.create_counter_checkout_order(numeric,jsonb);
