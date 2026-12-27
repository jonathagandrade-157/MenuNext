-- JON-118, controle 11: as funções do webhook de cobrança só pelo servidor.
--
-- ORDEM DE IMPLANTAÇÃO: entra em "restantes", DEPOIS do app novo no ar. O app antigo chama as duas funções com a
-- chave pública; o novo usa a chave de servidor (SUPABASE_SERVICE_ROLE_KEY) e funciona antes e depois desta migration.
-- O token do provedor continua sendo conferido dentro das funções e a idempotência por evento não muda.
-- Rollback: rollback/20270104000000_billing_webhook_server_only.down.sql (antes de voltar o app antigo).

revoke all on function public.billing_webhook_token_valid(text) from public, anon, authenticated;
grant execute on function public.billing_webhook_token_valid(text) to service_role;

revoke all on function public.process_asaas_webhook(text, text, text, timestamptz, text, text, text, numeric, date, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.process_asaas_webhook(text, text, text, timestamptz, text, text, text, numeric, date, timestamptz, text)
  to service_role;
