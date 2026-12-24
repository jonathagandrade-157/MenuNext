-- Rollback de supabase/pending/20261223060000_cart_reminders.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- APAGA DADOS: tabela public.cart_optouts, tabela public.cart_reminders.
-- Aplicar uma única vez.

set local check_function_bodies = off;
set local search_path = '';

drop trigger orders_close_cart_reminder on public.orders;
alter table public.cart_optouts drop constraint cart_optouts_restaurant_id_fkey;
alter table public.cart_reminders drop constraint cart_reminders_restaurant_id_fkey;
drop table public.cart_optouts;
drop table public.cart_reminders;
drop function public.cart_phone(text);
drop function public.cart_phone_hash(text);
drop function public.claim_cart_reminders(integer);
drop function public.forget_cart_reminder(text,text);
drop function public.get_cart_reminder_stats(uuid);
drop function public.optout_cart_reminder(uuid);
drop function public.orders_close_cart_reminder();
drop function public.save_cart_reminder(text,text);
