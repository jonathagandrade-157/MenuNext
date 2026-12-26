-- Rollback de supabase/pending/20261230000000_purge_expired_data.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- Não remove tabelas nem colunas.
-- Pode ser aplicado mais de uma vez.

set local check_function_bodies = off;
set local search_path = '';

drop function if exists public.purge_expired_data(integer);
