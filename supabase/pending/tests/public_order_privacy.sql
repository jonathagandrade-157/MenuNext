-- JON-118: o que o link público do pedido devolve (pendente 20270106000000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO (local ou branch). Tudo numa transação que SEMPRE termina com
-- `raise exception` (nada persiste). Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".
--
-- Regras: telefone sempre mascarado; endereço completo só enquanto o pedido está em andamento; depois de entregue,
-- retirado ou cancelado, só o bairro. Itens, totais e status não mudam.

do $$
declare
  r_a uuid;
  ids uuid[] := '{}';
  status text[] := array['received', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'cancelled'];
  o record; v_public uuid; i int;
  fails text[] := '{}'; total int := 0;
begin
  insert into public.restaurants (name, slug) values ('Privacidade', 'priv-loja') returning id into r_a;
  for i in 1 .. array_length(status, 1) loop
    insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method,
                               status, subtotal, total, idempotency_key, delivery_zip, delivery_street, delivery_number,
                               delivery_complement, delivery_neighborhood, delivery_city, delivery_state, delivery_reference,
                               delivery_distance_km)
      values (r_a, i, 'Cliente', '(11) 98765-4321', 'delivery', 'cash', status[i], 10, 10, 'priv-' || i,
              '01001000', 'Rua Sintética', '10', 'ap 2', 'Centro', 'São Paulo', 'SP', 'portão azul', 1.5)
      returning public_id into v_public;
    ids := ids || v_public;
  end loop;

  set local role anon;
  for i in 1 .. array_length(status, 1) loop
    select * into o from public.get_public_order('priv-loja', ids[i]);
    total := total + 1;
    if o.status is distinct from status[i] or o.total <> 10 then fails := fails || format('%s: pedido nao veio', status[i]); end if;
    total := total + 1;
    if o.customer_phone is distinct from '•••• 4321' then fails := fails || format('%s: telefone %s', status[i], o.customer_phone); end if;
    total := total + 1;
    if o.delivery_neighborhood is distinct from 'Centro' then fails := fails || format('%s: sem o bairro', status[i]); end if;
    total := total + 1;
    if status[i] in ('delivered', 'cancelled') then
      if coalesce(o.delivery_zip, o.delivery_street, o.delivery_number, o.delivery_complement, o.delivery_city,
                  o.delivery_state, o.delivery_reference, o.delivery_distance_km::text) is not null then
        fails := fails || format('%s: endereco alem do bairro', status[i]);
      end if;
    elsif o.delivery_street is distinct from 'Rua Sintética' or o.delivery_number is distinct from '10'
          or o.delivery_reference is distinct from 'portão azul' then
      fails := fails || format('%s: em andamento sem o endereco', status[i]);
    end if;
  end loop;
  reset role;

  -- pedido de canal externo encerrado (o telefone pode vir curto)
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, status, subtotal, total, idempotency_key, channel)
    values (r_a, 100, 'Cliente', '12', 'pickup', 'ifood', 'picked_up', 10, 10, 'priv-100', 'ifood') returning public_id into v_public;
  set local role anon;
  select * into o from public.get_public_order('priv-loja', v_public);
  total := total + 1;
  if o.customer_phone is distinct from '••••' then fails := fails || format('telefone curto: %s', o.customer_phone); end if;
  reset role;

  if cardinality(fails) = 0 then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  end if;
  raise exception E'RESULTADO: FALHOU (%) | % verificacoes\n%', cardinality(fails), total, array_to_string(fails, E'\n');
end $$;
