-- JON-204: pizza meio a meio. O lojista liga por categoria (quantos sabores e a regra: maior valor ou média); os
-- sabores são produtos da mesma categoria. Nada ligado por padrão. O preço sai do banco, nunca do navegador.
--
-- Não usa variações de produto (JON-128): o tamanho é a categoria (ex.: "Pizzas grandes").
--
-- PENDENTE: não aplicada em produção. Ordem: este arquivo antes do app; depende de 20261226000000 (conferência de
-- reenvio e cotação do checkout) e de 20261222010000 (repetir pedido).

create table public.category_half_rules (
  category_id uuid primary key references public.categories (id) on delete cascade,
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  max_flavors smallint not null check (max_flavors between 2 and 4),
  price_rule text not null check (price_rule in ('highest', 'average'))
);
alter table public.category_half_rules enable row level security;
revoke all on public.category_half_rules from public, anon, authenticated;
grant select on public.category_half_rules to anon, authenticated;
grant insert, update, delete on public.category_half_rules to authenticated;

create policy category_half_rules_select_public on public.category_half_rules
  for select using (public.is_restaurant_publicly_visible(restaurant_id));
create policy category_half_rules_select_members on public.category_half_rules
  for select to authenticated using (public.is_restaurant_member(restaurant_id));
create policy category_half_rules_insert_owner on public.category_half_rules
  for insert to authenticated with check (
    public.is_restaurant_owner(restaurant_id)
    and exists (select 1 from public.categories c where c.id = category_id and c.restaurant_id = category_half_rules.restaurant_id));
create policy category_half_rules_update_owner on public.category_half_rules
  for update to authenticated using (public.is_restaurant_owner(restaurant_id)) with check (
    public.is_restaurant_owner(restaurant_id)
    and exists (select 1 from public.categories c where c.id = category_id and c.restaurant_id = category_half_rules.restaurant_id));
create policy category_half_rules_delete_owner on public.category_half_rules
  for delete to authenticated using (public.is_restaurant_owner(restaurant_id));

alter table public.order_items add column flavor_ids uuid[];

-- Nome, preço e sabores de um item com `flavor_ids` (os sabores além do produto do item). Lista vazia = item comum.
create or replace function public._half_and_half(
  p_restaurant_id uuid, p_product_id uuid, p_flavors jsonb,
  out o_name text, out o_price numeric, out o_flavor_ids uuid[]
)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_base record;
  v_rule record;
  v_ids uuid[];
  v_total integer;
  v_found integer;
  v_other integer;
  v_unavailable integer;
  v_max numeric;
  v_sum numeric;
  v_names text;
begin
  select p.name, p.price, p.category_id into v_base
    from public.products p where p.id = p_product_id and p.restaurant_id = p_restaurant_id;
  if p_flavors is null or jsonb_typeof(p_flavors) <> 'array' or jsonb_array_length(p_flavors) > 3 then
    raise exception 'invalid_flavors' using errcode = '22023';
  end if;
  o_name := v_base.name;
  o_price := v_base.price;
  if jsonb_array_length(p_flavors) = 0 then return; end if;

  begin
    select array_agg(x.id::uuid order by x.n) into v_ids
      from jsonb_array_elements_text(p_flavors) with ordinality x(id, n);
  exception when others then
    raise exception 'invalid_flavors' using errcode = '22023';
  end;
  v_total := cardinality(v_ids) + 1;
  if (select count(distinct f) from unnest(p_product_id || v_ids) f) <> v_total then
    raise exception 'invalid_flavors' using errcode = '22023';
  end if;

  select r.max_flavors, r.price_rule into v_rule from public.category_half_rules r where r.category_id = v_base.category_id;
  if not found then
    raise exception 'half_not_allowed' using errcode = '22023';
  end if;
  if v_total > v_rule.max_flavors then
    raise exception 'too_many_flavors' using errcode = '22023';
  end if;

  select count(*), count(*) filter (where p.category_id is distinct from v_base.category_id),
         count(*) filter (where p.is_available is not true), max(p.price), sum(p.price), string_agg(p.name, ' / ' order by x.n)
    into v_found, v_other, v_unavailable, v_max, v_sum, v_names
    from unnest(v_ids) with ordinality x(id, n)
    join public.products p on p.id = x.id and p.restaurant_id = p_restaurant_id;
  if v_found <> v_total - 1 then
    raise exception 'flavor_not_found' using errcode = '22023';
  end if;
  if v_other > 0 then
    raise exception 'flavor_category_mismatch' using errcode = '22023';
  end if;
  if v_unavailable > 0 then
    raise exception 'flavor_unavailable' using errcode = '22023';
  end if;

  -- média: meio centavo arredonda para cima
  o_price := case v_rule.price_rule when 'highest' then greatest(v_base.price, v_max)
                  else round((v_base.price + v_sum) / v_total, 2) end;
  o_name := case when v_total = 2 then 'Meio a meio: ' else v_total || ' sabores: ' end || v_base.name || ' / ' || v_names;
  o_flavor_ids := v_ids;
end;
$$;
revoke all on function public._half_and_half(uuid, uuid, jsonb) from public, anon, authenticated;

-- Remendos nas funções existentes (mesma técnica das pendentes anteriores). Âncora ausente = erro, nada muda.
create function pg_temp.remendar(p_function regprocedure, p_old text, p_new text) returns void language plpgsql as $f$
declare v_def text := replace(pg_get_functiondef(p_function), chr(13), '');
begin
  p_old := replace(p_old, chr(13), '');
  p_new := replace(p_new, chr(13), '');
  if (length(v_def) - length(replace(v_def, p_old, ''))) <> length(p_old) then
    raise exception 'ancora_nao_encontrada em %: %', p_function, p_old;
  end if;
  execute replace(v_def, p_old, p_new);
end $f$;

do $patch$
declare
  v_order regprocedure := 'public.create_order(text,text,text,text,text,jsonb,text,text,text,text,text,text,text,text,text,numeric,text,numeric,text)'::regprocedure;
begin
  perform pg_temp.remendar(v_order,
    $x$  v_item_id uuid;
$x$,
    $x$  v_item_id uuid;
  v_half_flavors uuid[];
$x$);
  perform pg_temp.remendar(v_order,
    $x$    v_item_subtotal := v_product.price * v_quantity;
$x$,
    $x$    v_half_flavors := null;
    if v_item ? 'flavor_ids' then
      select h.o_name, h.o_price, h.o_flavor_ids into v_product.name, v_product.price, v_half_flavors
        from public._half_and_half(v_restaurant.id, v_product.id, v_item -> 'flavor_ids') h;
    end if;
    v_item_subtotal := v_product.price * v_quantity;
$x$);
  perform pg_temp.remendar(v_order,
    $x$    insert into public.order_items (restaurant_id, order_id, product_id, product_name, unit_price, quantity, observation, subtotal)
    values (v_restaurant.id, v_order_id, v_product.id, v_product.name, v_product.price, v_quantity, v_item_observation, v_product.price * v_quantity)
    $x$,
    $x$    v_half_flavors := null;
    if v_item ? 'flavor_ids' then
      select h.o_name, h.o_price, h.o_flavor_ids into v_product.name, v_product.price, v_half_flavors
        from public._half_and_half(v_restaurant.id, v_product.id, v_item -> 'flavor_ids') h;
    end if;
    insert into public.order_items (restaurant_id, order_id, product_id, product_name, unit_price, quantity, observation, subtotal, flavor_ids)
    values (v_restaurant.id, v_order_id, v_product.id, v_product.name, v_product.price, v_quantity, v_item_observation, v_product.price * v_quantity, v_half_flavors)
    $x$);
  perform pg_temp.remendar('public._checkout_order_differs(uuid,jsonb,numeric)'::regprocedure,
    $x$select jsonb_build_array(i.product_id, $x$,
    $x$select jsonb_build_array(i.product_id, array(select f from unnest(i.flavor_ids) f order by 1), $x$);
  perform pg_temp.remendar('public._checkout_order_differs(uuid,jsonb,numeric)'::regprocedure,
    $x$select jsonb_build_array((r.item ->> 'product_id')::uuid, $x$,
    $x$select jsonb_build_array((r.item ->> 'product_id')::uuid, array(
                  select f.id::uuid from jsonb_array_elements_text(
                    case when jsonb_typeof(r.item -> 'flavor_ids') = 'array' then r.item -> 'flavor_ids' else '[]'::jsonb end) f(id)
                   order by 1), $x$);
  perform pg_temp.remendar('public.get_public_order_repeat(text,uuid)'::regprocedure,
    $x$'observation', oi.observation,$x$,
    $x$'observation', oi.observation,
      'flavor_ids', coalesce(to_jsonb(oi.flavor_ids), '[]'::jsonb),$x$);
  -- a cotação da tela usa a mesma conta, senão o total mostrado nunca bate com o do pedido
  perform pg_temp.remendar('public.quote_checkout(text,text,jsonb,text,numeric,text,text,boolean)'::regprocedure,
    $x$    v_line := v_product.price * v_quantity;
$x$,
    $x$    if v_item ? 'flavor_ids' then
      select h.o_price into v_product.price from public._half_and_half(v_restaurant, v_product.id, v_item -> 'flavor_ids') h;
    end if;
    v_line := v_product.price * v_quantity;
$x$);
end $patch$;
