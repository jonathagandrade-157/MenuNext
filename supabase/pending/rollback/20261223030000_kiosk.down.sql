-- Rollback de supabase/pending/20261223030000_kiosk.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- APAGA DADOS: coluna public.restaurant_tables.is_kiosk, coluna public.table_bills.single_order.
-- Aplicar uma única vez.

set local check_function_bodies = off;
set local search_path = '';

drop index public.table_bills_open_idx;
alter table public.restaurant_tables drop column is_kiosk;
alter table public.table_bills drop column single_order;
drop function public.get_public_kiosk(text,uuid);
drop function public.table_set_kiosk(uuid,boolean);
CREATE OR REPLACE FUNCTION public.orders_assign_table_bill()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  select b.id into v_bill from public.table_bills b where b.table_id = v_table.id and b.closed_at is null;
  if v_bill is null then
    insert into public.table_bills (restaurant_id, table_id) values (new.restaurant_id, v_table.id)
    returning id into v_bill;
  end if;

  -- Freio contra enxurrada: até 3 pedidos da mesma mesa esperando a loja confirmar.
  select count(*) into v_pending from public.orders o where o.table_bill_id = v_bill and o.status = 'received';
  if v_pending >= 3 then
    raise exception 'table_pending_limit' using errcode = '54000';
  end if;

  new.table_id := v_table.id;
  new.table_bill_id := v_bill;
  new.table_label := v_table.label;
  return new;
end;
$function$;
CREATE UNIQUE INDEX table_bills_open_idx ON public.table_bills USING btree (table_id) WHERE (closed_at IS NULL);
