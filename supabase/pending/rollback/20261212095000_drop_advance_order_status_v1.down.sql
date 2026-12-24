-- Rollback de supabase/pending/20261212095000_drop_advance_order_status_v1.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- Não remove tabelas nem colunas.
-- Pode ser aplicado mais de uma vez.

set local check_function_bodies = off;
set local search_path = '';

CREATE OR REPLACE FUNCTION public.advance_order_status(p_order_id uuid)
 RETURNS public.orders
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_order public.orders;
  v_next text;
  v_now timestamptz := now();
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;

  if v_order.id is null then
    raise exception 'order_not_found' using errcode = '22023';
  end if;

  if not public.is_restaurant_member(v_order.restaurant_id) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if v_order.fulfillment_type = 'delivery' then
    v_next := case v_order.status
      when 'received' then 'confirmed'
      when 'confirmed' then 'preparing'
      when 'preparing' then 'ready'
      when 'ready' then 'out_for_delivery'
      when 'out_for_delivery' then 'delivered'
      else null
    end;
  else
    v_next := case v_order.status
      when 'received' then 'confirmed'
      when 'confirmed' then 'preparing'
      when 'preparing' then 'ready'
      when 'ready' then 'picked_up'
      else null
    end;
  end if;

  if v_next is null then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;

  insert into public.order_status_history (restaurant_id, order_id, from_status, to_status, changed_by)
  values (v_order.restaurant_id, v_order.id, v_order.status, v_next, auth.uid());

  update public.orders set
    status = v_next,
    confirmed_at = case when v_next = 'confirmed' then v_now else confirmed_at end,
    preparing_at = case when v_next = 'preparing' then v_now else preparing_at end,
    ready_at = case when v_next = 'ready' then v_now else ready_at end,
    out_for_delivery_at = case when v_next = 'out_for_delivery' then v_now else out_for_delivery_at end,
    delivered_at = case when v_next = 'delivered' then v_now else delivered_at end,
    picked_up_at = case when v_next = 'picked_up' then v_now else picked_up_at end
  where id = v_order.id
  returning * into v_order;

  return v_order;
end;
$function$;
revoke all on function public.advance_order_status(uuid) from public, anon, authenticated, service_role;
grant execute on function public.advance_order_status(uuid) to authenticated;
grant execute on function public.advance_order_status(uuid) to service_role;
