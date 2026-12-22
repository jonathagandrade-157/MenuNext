-- JON-202: "repetir pedido". Devolve os ids dos itens do PRÓPRIO pedido (mesma chave do get_public_order:
-- slug + public_id). Sem dado pessoal e sem preço atual: o app lê preço e disponibilidade na hora.
--
-- Rollback: drop function public.get_public_order_repeat(text, uuid);

create or replace function public.get_public_order_repeat(p_slug text, p_public_id uuid)
returns table (items jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select jsonb_agg(jsonb_build_object(
      'product_id', oi.product_id,
      'product_name', oi.product_name,
      'unit_price', oi.unit_price,
      'quantity', oi.quantity,
      'observation', oi.observation,
      'addons', coalesce((
        select jsonb_agg(jsonb_build_object(
          'addon_id', oia.addon_id, 'addon_name', oia.addon_name, 'unit_price', oia.unit_price
        ) order by oia.created_at)
        from public.order_item_addons oia where oia.order_item_id = oi.id
      ), '[]'::jsonb)
    ) order by oi.created_at)
    from public.order_items oi where oi.order_id = o.id
  ), '[]'::jsonb)
  from public.orders o
  join public.restaurants r on r.id = o.restaurant_id
  where r.slug = p_slug and o.public_id = p_public_id;
$$;

revoke all on function public.get_public_order_repeat(text, uuid) from public, anon, authenticated;
grant execute on function public.get_public_order_repeat(text, uuid) to service_role;
