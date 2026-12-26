-- JON-28: a venda de balcão também só grava o total que a tela mostrou.
--
-- O checkout do site, da mesa e do agendamento já passam o total visto ao banco (20261226000000); o balcão não
-- passava, e uma mudança de preço ou de promoção durante a venda gravava um valor diferente do cobrado. Este
-- invólucro só informa o total esperado ao gatilho orders_f_expected_total e chama o create_counter_order de
-- sempre, com as mesmas permissões. `differs` = a chave de idempotência já tinha um pedido com outro total.
create function public.create_counter_checkout_order(p_expected_total numeric, p_order jsonb)
returns table (public_id uuid, order_number integer, total numeric, differs boolean)
language plpgsql
set search_path to 'public'
as $$
#variable_conflict use_column
declare
  v_public_id uuid;
begin
  if p_order is null or jsonb_typeof(p_order) <> 'object' or p_expected_total is null then
    raise exception 'invalid_items' using errcode = '22023';
  end if;
  perform set_config('menunext.expected_total', p_expected_total::text, true);

  select c.public_id into v_public_id from public.create_counter_order(
    p_slug => p_order ->> 'p_slug', p_customer_name => p_order ->> 'p_customer_name',
    p_customer_phone => p_order ->> 'p_customer_phone', p_payment_method => p_order ->> 'p_payment_method',
    p_items => p_order -> 'p_items', p_idempotency_key => p_order ->> 'p_idempotency_key',
    p_change_for => (p_order ->> 'p_change_for')::numeric, p_observation => p_order ->> 'p_observation',
    p_coupon_code => p_order ->> 'p_coupon_code'
  ) c;

  perform set_config('menunext.expected_total', '', true);

  return query
    select o.public_id, o.order_number, o.total, o.total is distinct from p_expected_total
      from public.orders o
     where o.public_id = v_public_id;
end;
$$;

revoke all on function public.create_counter_checkout_order(numeric, jsonb) from public, anon;
grant execute on function public.create_counter_checkout_order(numeric, jsonb) to authenticated;
