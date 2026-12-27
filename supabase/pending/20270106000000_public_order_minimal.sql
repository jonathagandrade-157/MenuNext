-- JON-118: o link público do pedido devolve o mínimo.
--
-- Telefone sempre mascarado (quatro últimos dígitos). Endereço completo só enquanto o pedido está em andamento;
-- depois de entregue, retirado ou cancelado, só o bairro. Mesma assinatura: o app atual continua funcionando
-- (num pedido encerrado ele mostra a linha do endereço só com o bairro e a pontuação).
-- Rollback: rollback/20270106000000_public_order_minimal.down.sql.

create or replace function public.get_public_order(p_slug text, p_public_id uuid)
returns table(public_id uuid, order_number integer, status text, fulfillment_type text, payment_method text, change_for numeric,
  customer_name text, customer_phone text, delivery_zip text, delivery_street text, delivery_number text,
  delivery_complement text, delivery_neighborhood text, delivery_city text, delivery_state text, delivery_reference text,
  delivery_distance_km numeric, observation text, subtotal numeric, delivery_fee numeric, discount_amount numeric,
  coupon_code text, total numeric, created_at timestamp with time zone, restaurant_name text, pix_key text, items jsonb)
language sql
stable security definer
set search_path to 'public'
as $function$
  select
    o.public_id, o.order_number, o.status, o.fulfillment_type, o.payment_method, o.change_for,
    o.customer_name,
    case
      when o.customer_phone is null then null
      when length(regexp_replace(o.customer_phone, '\D', '', 'g')) >= 8
        then '•••• ' || right(regexp_replace(o.customer_phone, '\D', '', 'g'), 4)
      else '••••'
    end as customer_phone,
    case when a.aberto then o.delivery_zip end,
    case when a.aberto then o.delivery_street end,
    case when a.aberto then o.delivery_number end,
    case when a.aberto then o.delivery_complement end,
    o.delivery_neighborhood,
    case when a.aberto then o.delivery_city end,
    case when a.aberto then o.delivery_state end,
    case when a.aberto then o.delivery_reference end,
    case when a.aberto then o.delivery_distance_km end,
    o.observation, o.subtotal, o.delivery_fee, o.discount_amount, o.coupon_code, o.total, o.created_at,
    r.name as restaurant_name,
    case when o.payment_method = 'pix' then r.payment_pix_key else null end as pix_key,
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'product_name', oi.product_name,
        'unit_price', oi.unit_price,
        'quantity', oi.quantity,
        'observation', oi.observation,
        'subtotal', oi.subtotal,
        'addons', coalesce((
          select jsonb_agg(jsonb_build_object(
            'addon_name', oia.addon_name,
            'unit_price', oia.unit_price,
            'subtotal', oia.subtotal
          ) order by oia.created_at)
          from public.order_item_addons oia
          where oia.order_item_id = oi.id
        ), '[]'::jsonb)
      ) order by oi.created_at)
      from public.order_items oi
      where oi.order_id = o.id
    ), '[]'::jsonb) as items
  from public.orders o
  join public.restaurants r on r.id = o.restaurant_id
  cross join lateral (select o.status not in ('delivered', 'picked_up', 'cancelled') as aberto) a
  where r.slug = p_slug and o.public_id = p_public_id;
$function$;
