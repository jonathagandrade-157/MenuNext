-- Rollback de supabase/pending/20261229000000_restaurant_features.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- APAGA DADOS: tabela public.restaurant_features.
-- Aplicar uma única vez.

set local check_function_bodies = off;
set local search_path = '';

alter table public.restaurant_features drop constraint restaurant_features_restaurant_id_fkey;
drop table public.restaurant_features;
drop function public.get_store_features(text);
drop function public.master_restaurant_features(uuid);
drop function public.master_set_restaurant_feature(uuid,text,boolean);
drop function public.restaurant_has_feature(uuid,text);
CREATE OR REPLACE FUNCTION public.claim_cart_reminders(p_limit integer)
 RETURNS TABLE(phone text, token uuid, store_name text, store_slug text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  delete from public.cart_reminders where created_at < now() - interval '90 days';
  update public.cart_reminders set phone = null where phone is not null and created_at < now() - interval '24 hours';
  return query
  with due as (
    select c.id, c.phone, c.token, c.restaurant_id from public.cart_reminders c
     where c.phone is not null and c.reminded_at is null and c.ordered_at is null
       and c.last_activity_at < now() - interval '30 minutes'
       and not exists (select 1 from public.cart_optouts o where o.restaurant_id = c.restaurant_id and o.phone_hash = c.phone_hash)
     order by c.last_activity_at
     limit least(greatest(p_limit, 1), 50)
     for update of c skip locked
  ), done as (
    update public.cart_reminders c set reminded_at = now(), phone = null from due where c.id = due.id returning c.id
  )
  select d.phone, d.token, r.name::text, r.slug::text
    from due d join done on done.id = d.id join public.restaurants r on r.id = d.restaurant_id;
end;
$function$;
CREATE OR REPLACE FUNCTION public.claim_whatsapp_notices(p_limit integer)
 RETURNS TABLE(id uuid, status text, order_number bigint, public_id uuid, customer_name text, customer_phone text, fulfillment_type text, total numeric, store_name text, store_slug text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
begin
  update public.whatsapp_notices n set state = 'skipped'
   where n.state in ('pending', 'sending') and n.created_at < now() - interval '1 hour';
  -- O pedido já saiu daquela etapa: mandar agora (1ª vez ou reenvio) só confundiria o cliente.
  update public.whatsapp_notices n set state = 'skipped'
    from public.orders o
   where o.id = n.order_id and o.status::text <> n.status
     and (n.state = 'pending' or (n.state = 'sending' and n.next_attempt_at <= now()));
  return query
  with due as (
    select n.id from public.whatsapp_notices n
     where n.state in ('pending', 'sending') and n.next_attempt_at <= now() and n.attempts < 3
     order by n.created_at
     limit least(greatest(p_limit, 1), 50)
     for update skip locked
  ), claimed as (
    -- "sending" parado há 5 minutos (processo morreu) volta a ser elegível.
    update public.whatsapp_notices n
       set state = 'sending', attempts = n.attempts + 1, next_attempt_at = now() + interval '5 minutes'
      from due where n.id = due.id
    returning n.id, n.order_id, n.status
  )
  select c.id, c.status, o.order_number::bigint, o.public_id, o.customer_name::text, o.customer_phone::text,
         o.fulfillment_type::text, o.total, r.name::text, r.slug::text
    from claimed c
    join public.orders o on o.id = c.order_id
    join public.restaurants r on r.id = o.restaurant_id;
end;
$function$;
CREATE OR REPLACE FUNCTION public.get_cart_reminder_stats(p_restaurant_id uuid)
 RETURNS TABLE(sent bigint, recovered bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.is_restaurant_owner(p_restaurant_id) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return query
  select count(*) filter (where c.reminded_at is not null), count(*) filter (where c.recovered)
    from public.cart_reminders c
   where c.restaurant_id = p_restaurant_id and c.created_at > now() - interval '30 days';
end;
$function$;
CREATE OR REPLACE FUNCTION public.orders_enqueue_whatsapp()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.whatsapp_opt_in_at is not null then
    insert into public.whatsapp_notices (order_id, status) values (new.id, new.status::text) on conflict do nothing;
  end if;
  return new;
end;
$function$;
CREATE OR REPLACE FUNCTION public.save_cart_reminder(p_slug text, p_phone text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_store uuid;
  v_phone text := public.cart_phone(p_phone);
  v_hash text := public.cart_phone_hash(p_phone);
  v_id uuid;
begin
  select id into v_store from public.restaurants where slug = p_slug;
  if v_store is null or v_phone is null then return; end if;
  if exists (select 1 from public.cart_optouts where restaurant_id = v_store and phone_hash = v_hash) then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_store::text || v_hash, 0));
  select id into v_id from public.cart_reminders
   where restaurant_id = v_store and phone_hash = v_hash
     and (created_at > now() - interval '24 hours' or reminded_at > now() - interval '24 hours')
   order by created_at desc limit 1;
  if v_id is null then
    insert into public.cart_reminders (restaurant_id, phone, phone_hash) values (v_store, v_phone, v_hash);
  else
    update public.cart_reminders set last_activity_at = now(), phone = v_phone
     where id = v_id and reminded_at is null and ordered_at is null;
  end if;
end;
$function$;
CREATE OR REPLACE FUNCTION public.set_whatsapp_opt_in(p_public_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  update public.orders set whatsapp_opt_in_at = now()
   where public_id = p_public_id and whatsapp_opt_in_at is null and created_at > now() - interval '10 minutes';
$function$;
