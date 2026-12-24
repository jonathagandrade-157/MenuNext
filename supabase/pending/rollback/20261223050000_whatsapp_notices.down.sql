-- Rollback de supabase/pending/20261223050000_whatsapp_notices.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- APAGA DADOS: coluna public.orders.whatsapp_opt_in_at, tabela public.whatsapp_notices.
-- Aplicar uma única vez.

set local check_function_bodies = off;
set local search_path = '';

drop trigger orders_enqueue_whatsapp on public.orders;
alter table public.whatsapp_notices drop constraint whatsapp_notices_order_id_fkey;
alter table public.orders drop column whatsapp_opt_in_at;
drop table public.whatsapp_notices;
drop function public.claim_whatsapp_notices(integer);
drop function public.finish_whatsapp_notice(uuid,boolean);
drop function public.orders_enqueue_whatsapp();
drop function public.set_whatsapp_opt_in(uuid);
