-- Rollback de supabase/pending/20261212090000_revoke_public_checkout_rpcs.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- Não remove tabelas nem colunas.
-- Pode ser aplicado mais de uma vez.

set local check_function_bodies = off;
set local search_path = '';

revoke all on function public.create_order(text,text,text,text,text,jsonb,text,text,text,text,text,text,text,text,text,numeric,text,numeric,text) from public, anon, authenticated, service_role;
grant execute on function public.create_order(text,text,text,text,text,jsonb,text,text,text,text,text,text,text,text,text,numeric,text,numeric,text) to anon;
grant execute on function public.create_order(text,text,text,text,text,jsonb,text,text,text,text,text,text,text,text,text,numeric,text,numeric,text) to authenticated;
grant execute on function public.create_order(text,text,text,text,text,jsonb,text,text,text,text,text,text,text,text,text,numeric,text,numeric,text) to public;
grant execute on function public.create_order(text,text,text,text,text,jsonb,text,text,text,text,text,text,text,text,text,numeric,text,numeric,text) to service_role;
revoke all on function public.is_document_eligible(text) from public, anon, authenticated, service_role;
grant execute on function public.is_document_eligible(text) to anon;
grant execute on function public.is_document_eligible(text) to authenticated;
grant execute on function public.is_document_eligible(text) to service_role;
revoke all on function public.preview_promotion(text,numeric) from public, anon, authenticated, service_role;
grant execute on function public.preview_promotion(text,numeric) to anon;
grant execute on function public.preview_promotion(text,numeric) to authenticated;
grant execute on function public.preview_promotion(text,numeric) to service_role;
revoke all on function public.validate_coupon(text,text,numeric) from public, anon, authenticated, service_role;
grant execute on function public.validate_coupon(text,text,numeric) to anon;
grant execute on function public.validate_coupon(text,text,numeric) to authenticated;
grant execute on function public.validate_coupon(text,text,numeric) to service_role;
