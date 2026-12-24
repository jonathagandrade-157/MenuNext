-- JON-211: cozinha por estação.
--
-- Cada categoria pode apontar para uma estação (cozinha, bar, outra). O item grava a estação no momento da venda.
-- O pedido em preparo só vira "pronto" quando todas as estações dos seus itens marcarem. Loja sem nenhuma categoria
-- com estação continua exatamente como antes (itens sem estação). O avanço manual do painel de Pedidos continua
-- existindo como recurso do operador.
--
-- PENDENTE: não aplicada em produção. ADITIVA. Ordem: este arquivo antes do app novo.
-- Rollback: drop function public.mark_station_ready(uuid, text);
--           drop trigger order_items_station on public.order_items; drop function public.set_order_item_station();
--           alter table public.order_items drop column station; alter table public.orders drop column stations_done;
--           alter table public.categories drop column station;

alter table public.categories add column station text check (station in ('kitchen', 'bar', 'other'));
alter table public.order_items add column station text check (station in ('kitchen', 'bar', 'other'));
alter table public.orders add column stations_done text[] not null default '{}';

create or replace function public.set_order_item_station()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  -- Quem decide a estação é o cadastro, nunca quem insere o item.
  new.station := null;
  if exists (select 1 from public.categories c where c.restaurant_id = new.restaurant_id and c.station is not null) then
    select coalesce(c.station, 'kitchen') into new.station
      from public.products p join public.categories c on c.id = p.category_id
     where p.id = new.product_id and p.restaurant_id = new.restaurant_id;
    new.station := coalesce(new.station, 'kitchen');
  end if;
  return new;
end;
$$;
revoke all on function public.set_order_item_station() from public, anon, authenticated;

create trigger order_items_station before insert on public.order_items
  for each row execute function public.set_order_item_station();

create or replace function public.mark_station_ready(p_order_id uuid, p_station text)
returns public.orders
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_order public.orders;
  v_required text[];
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  -- A linha travada faz duas telas simultâneas entrarem em fila: o histórico sai uma vez só.
  select * into v_order from public.orders where id = p_order_id for update;
  if v_order.id is null or not public.is_restaurant_member(v_order.restaurant_id) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  select array_agg(distinct i.station) into v_required
    from public.order_items i where i.order_id = v_order.id and i.station is not null;
  if v_required is null or p_station is null or not p_station = any (v_required) then
    raise exception 'invalid_station' using errcode = '22023';
  end if;

  if p_station = any (v_order.stations_done) then
    return v_order;
  end if;
  if v_order.status <> 'preparing' then
    raise exception 'status_conflict' using errcode = 'PT409', detail = v_order.status;
  end if;

  v_order.stations_done := v_order.stations_done || p_station;
  if v_required <@ v_order.stations_done then
    insert into public.order_status_history (restaurant_id, order_id, from_status, to_status, changed_by)
    values (v_order.restaurant_id, v_order.id, 'preparing', 'ready', auth.uid());
    update public.orders set stations_done = v_order.stations_done, status = 'ready', ready_at = now()
     where id = v_order.id returning * into v_order;
  else
    update public.orders set stations_done = v_order.stations_done where id = v_order.id returning * into v_order;
  end if;
  return v_order;
end;
$$;

revoke all on function public.mark_station_ready(uuid, text) from public, anon;
grant execute on function public.mark_station_ready(uuid, text) to authenticated;
