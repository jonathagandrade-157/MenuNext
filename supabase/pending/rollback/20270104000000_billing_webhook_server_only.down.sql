-- Reverte 20270104000000_billing_webhook_server_only.sql: o visitante volta a executar as duas funções do webhook.

grant execute on function public.billing_webhook_token_valid(text) to anon;
grant execute on function public.process_asaas_webhook(text, text, text, timestamptz, text, text, text, numeric, date, timestamptz, text)
  to anon;
