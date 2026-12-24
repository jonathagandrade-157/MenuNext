-- Rollback de supabase/pending/20261222040000_loyalty.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- APAGA DADOS: coluna public.orders.loyalty_card_id, coluna public.orders.loyalty_discount, tabela public.loyalty_cards, tabela public.loyalty_settings.
-- Aplicar uma única vez.

set local check_function_bodies = off;
set local search_path = '';

drop policy loyalty_settings_select_members on public.loyalty_settings;
drop trigger orders_e_loyalty on public.orders;
drop index public.orders_loyalty_card_idx;
alter table public.loyalty_cards drop constraint loyalty_cards_restaurant_id_fkey;
alter table public.loyalty_settings drop constraint loyalty_settings_restaurant_id_fkey;
alter table public.orders drop constraint orders_loyalty_card_id_fkey;
alter table public.orders drop constraint orders_check6;
alter table public.orders drop column loyalty_card_id;
alter table public.orders drop column loyalty_discount;
drop table public.loyalty_cards;
drop table public.loyalty_settings;
drop function public._loyalty_counts(uuid);
drop function public.create_loyalty_order(text,boolean,text,text,text,text,text,jsonb,text,text,text,text,text,text,text,text,text,numeric,text,numeric,text);
drop function public.get_public_loyalty(text,text);
drop function public.get_public_order_loyalty(text,uuid);
drop function public.orders_apply_loyalty();
drop function public.set_loyalty_settings(boolean,integer,numeric,numeric);
