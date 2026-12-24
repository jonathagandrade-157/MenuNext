-- Rollback de supabase/pending/20261223070000_ifood.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- APAGA DADOS: coluna public.orders.channel, coluna public.orders.channel_reference, tabela public.ifood_events, tabela public.ifood_merchants, tabela public.ifood_orders.
-- Aplicar uma única vez.

set local check_function_bodies = off;
set local search_path = '';

alter table public.ifood_events drop constraint ifood_events_restaurant_id_fkey;
alter table public.ifood_merchants drop constraint ifood_merchants_restaurant_id_fkey;
alter table public.ifood_orders drop constraint ifood_orders_order_id_fkey;
alter table public.ifood_orders drop constraint ifood_orders_restaurant_id_fkey;
alter table public.orders drop constraint orders_channel_check;
alter table public.orders drop constraint orders_channel_reference_check;
alter table public.orders drop constraint orders_ifood_payment_only_channel;
alter table public.orders drop constraint orders_customer_phone_check;
alter table public.orders drop constraint orders_payment_method_check;
alter table public.orders drop column channel;
alter table public.orders drop column channel_reference;
drop table public.ifood_events;
drop table public.ifood_merchants;
drop table public.ifood_orders;
drop function public.apply_ifood_event(text,text,text,text,timestamp with time zone,jsonb);
CREATE OR REPLACE FUNCTION public.guard_online_order_flood()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_since timestamptz := now() - interval '10 minutes';
  v_total integer;
  v_phone integer;
  v_digits text;
begin
  if new.fulfillment_type = 'counter' then
    return new;
  end if;

  select count(*) into v_total
  from public.orders o
  where o.restaurant_id = new.restaurant_id and o.fulfillment_type <> 'counter' and o.created_at >= v_since;
  if v_total >= 300 then
    raise exception 'order_rate_limited' using errcode = '54000';
  end if;

  v_digits := regexp_replace(coalesce(new.customer_phone, ''), '\D', '', 'g');
  if length(v_digits) >= 10 then
    select count(*) into v_phone
    from public.orders o
    where o.restaurant_id = new.restaurant_id and o.fulfillment_type <> 'counter' and o.created_at >= v_since
      and regexp_replace(coalesce(o.customer_phone, ''), '\D', '', 'g') = v_digits;
    if v_phone >= 15 then
      raise exception 'order_rate_limited' using errcode = '54000';
    end if;
  end if;

  return new;
end;
$function$;
alter table public.orders add constraint orders_customer_phone_check CHECK (((fulfillment_type = ANY (ARRAY['counter'::text, 'dine_in'::text])) OR ((length(regexp_replace(customer_phone, '\D'::text, ''::text, 'g'::text)) >= 10) AND (length(regexp_replace(customer_phone, '\D'::text, ''::text, 'g'::text)) <= 11)))) not valid;
do $v$ begin alter table public.orders validate constraint orders_customer_phone_check;
exception when check_violation or foreign_key_violation then raise notice 'restrição orders_customer_phone_check ficou NOT VALID: há linhas criadas com a regra nova'; end $v$;
alter table public.orders add constraint orders_payment_method_check CHECK ((payment_method = ANY (ARRAY['pix'::text, 'cash'::text, 'card'::text, 'tab'::text]))) not valid;
do $v$ begin alter table public.orders validate constraint orders_payment_method_check;
exception when check_violation or foreign_key_violation then raise notice 'restrição orders_payment_method_check ficou NOT VALID: há linhas criadas com a regra nova'; end $v$;
