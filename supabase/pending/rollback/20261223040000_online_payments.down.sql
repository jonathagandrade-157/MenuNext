-- Rollback de supabase/pending/20261223040000_online_payments.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- APAGA DADOS: coluna public.orders.online_payment_status, tabela public.order_payments, tabela public.payment_events.
-- Aplicar uma única vez.

set local check_function_bodies = off;
set local search_path = '';

drop policy order_payments_select_members on public.order_payments;
alter table public.order_payments drop constraint order_payments_order_id_fkey;
alter table public.order_payments drop constraint order_payments_restaurant_id_fkey;
alter table public.payment_events drop constraint payment_events_payment_id_fkey;
alter table public.orders drop constraint orders_online_payment_status_check;
alter table public.orders drop column online_payment_status;
drop function public.create_online_payment(uuid,text,text);
drop table public.order_payments;
drop table public.payment_events;
drop function public.apply_payment_event(text,text,text,uuid,text,numeric);
drop function public.payment_status_rank(text);
