-- JON-221: "Entrega no meu endereço?" na vitrine, ainda sem sacola.
--
-- PENDENTE: não aplicada em produção. Ordem: depois de 20261226000000 e antes do app novo (sem ela, a vitrine não
-- mostra a consulta). Rollback: supabase/pending/rollback/20261228000000_delivery_lookup.down.sql.
--
-- Nenhuma regra de taxa nova: a função só chama _delivery_charge, a mesma do pedido e da cotação. Com sacola, a
-- vitrine usa a própria quote_checkout. Só lê: nada é gravado, nem o bairro.

create or replace function public.quote_delivery(p_slug text, p_neighborhood text, p_distance_km numeric)
returns table (delivery_fee numeric, minimum_order_value numeric, to_agree boolean, free_delivery_threshold numeric)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_restaurant uuid;
  v_free numeric;
  v_charge record;
begin
  select r.id, r.free_delivery_threshold into v_restaurant, v_free from public.restaurants r
   where r.slug = lower(trim(p_slug)) and r.onboarding_completed is true and r.status = 'active'
     and r.service_delivery is true;
  if v_restaurant is null then
    raise exception 'restaurant_unavailable' using errcode = '22023';
  end if;
  if nullif(trim(coalesce(p_neighborhood, '')), '') is null then
    raise exception 'invalid_neighborhood' using errcode = '22023';
  end if;
  select * into v_charge from public._delivery_charge(v_restaurant, p_neighborhood, p_distance_km, 0);
  return query select v_charge.delivery_fee::numeric, v_charge.minimum_order_value::numeric, v_charge.to_agree::boolean, v_free;
end;
$$;

revoke all on function public.quote_delivery(text, text, numeric) from public, anon, authenticated;
grant execute on function public.quote_delivery(text, text, numeric) to service_role;
