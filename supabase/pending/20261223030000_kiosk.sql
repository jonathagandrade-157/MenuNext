-- JON-213: totem de autoatendimento, sobre o pedido na mesa (JON-205).
--
-- O totem é uma "mesa" marcada pelo dono. Diferença: cada pedido tem a SUA conta (clientes diferentes pagam
-- separado no caixa). Desligado por padrão: nenhuma mesa é totem até o dono marcar.
--
-- PENDENTE: não aplicada em produção. Depende de 20261222020000 (mesas). Ordem: este arquivo antes do app novo.
-- Rollback (só com zero contas de totem abertas: `select count(*) from table_bills where single_order and closed_at is null`):
--   reaplicar public.orders_assign_table_bill() da migration de mesas;
--   drop function public.table_set_kiosk(uuid, boolean), public.get_public_kiosk(text, uuid);
--   drop index public.table_bills_open_idx;
--   create unique index table_bills_open_idx on public.table_bills (table_id) where closed_at is null;
--     (só funciona se nenhuma mesa tiver duas contas abertas)
--   alter table public.restaurant_tables drop column is_kiosk; alter table public.table_bills drop column single_order;

alter table public.restaurant_tables add column is_kiosk boolean not null default false;
alter table public.table_bills add column single_order boolean not null default false;

drop index public.table_bills_open_idx;
create unique index table_bills_open_idx on public.table_bills (table_id) where closed_at is null and not single_order;

create or replace function public.orders_assign_table_bill()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_table public.restaurant_tables;
  v_bill uuid;
  v_pending integer;
begin
  if new.fulfillment_type is distinct from 'dine_in' then
    if new.table_id is not null or new.table_bill_id is not null or new.table_label is not null then
      raise exception 'table_only_dine_in' using errcode = '23514';
    end if;
    return new;
  end if;

  select * into v_table
    from public.restaurant_tables t
   where t.id = nullif(current_setting('menunext.table_id', true), '')::uuid
     and t.restaurant_id = new.restaurant_id
   for update;
  if v_table.id is null or not v_table.is_active then
    raise exception 'table_not_found' using errcode = '22023';
  end if;
  if new.payment_method <> 'tab' then
    raise exception 'table_payment_at_cashier' using errcode = '22023';
  end if;

  if v_table.is_kiosk then
    -- Freio do totem: até 20 pedidos esperando a loja confirmar (vários clientes usam o mesmo aparelho).
    select count(*) into v_pending from public.orders o where o.table_id = v_table.id and o.status = 'received';
    if v_pending >= 20 then
      raise exception 'table_pending_limit' using errcode = '54000';
    end if;
    insert into public.table_bills (restaurant_id, table_id, single_order) values (new.restaurant_id, v_table.id, true)
    returning id into v_bill;
  else
    select b.id into v_bill from public.table_bills b where b.table_id = v_table.id and b.closed_at is null and not b.single_order;
    if v_bill is null then
      insert into public.table_bills (restaurant_id, table_id) values (new.restaurant_id, v_table.id)
      returning id into v_bill;
    end if;
    -- Freio contra enxurrada: até 3 pedidos da mesma mesa esperando a loja confirmar.
    select count(*) into v_pending from public.orders o where o.table_bill_id = v_bill and o.status = 'received';
    if v_pending >= 3 then
      raise exception 'table_pending_limit' using errcode = '54000';
    end if;
  end if;

  new.table_id := v_table.id;
  new.table_bill_id := v_bill;
  new.table_label := v_table.label;
  return new;
end;
$$;
revoke all on function public.orders_assign_table_bill() from public, anon, authenticated;

create or replace function public.table_set_kiosk(p_table_id uuid, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  update public.restaurant_tables t set is_kiosk = coalesce(p_enabled, false)
   where t.id = p_table_id and public.is_restaurant_owner(t.restaurant_id);
  if not found then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.get_public_kiosk(p_slug text, p_table_code uuid)
returns table (label text)
language sql
stable
security definer
set search_path to 'public'
as $$
  select t.label
    from public.restaurant_tables t
    join public.restaurants r on r.id = t.restaurant_id
   where r.slug = lower(trim(p_slug)) and r.onboarding_completed and t.code = p_table_code and t.is_active and t.is_kiosk;
$$;

revoke all on function public.table_set_kiosk(uuid, boolean) from public, anon;
grant execute on function public.table_set_kiosk(uuid, boolean) to authenticated;
revoke all on function public.get_public_kiosk(text, uuid) from public, anon, authenticated;
grant execute on function public.get_public_kiosk(text, uuid) to service_role;
