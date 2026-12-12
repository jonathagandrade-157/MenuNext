-- MenuNext — F12: avanço de status com "status esperado" (concorrência entre operadores / telas desatualizadas).
--
-- PENDENTE: não aplicada em produção. ADITIVA: cria a sobrecarga advance_order_status(uuid, text); a versão antiga
-- advance_order_status(uuid) continua existindo até o app novo estar no ar e só então é removida por
-- 20261212095000_drop_advance_order_status_v1.sql.
--
-- Problema: a versão antiga calcula o próximo passo a partir do status ATUAL do banco. Ela nunca duplica nem pula
-- etapa dentro de uma chamada, mas um clique dado numa tela desatualizada (outro operador já avançou, ou o KDS não
-- recebeu o evento) avança o pedido MAIS UM passo — o que o operador viu como "Confirmar" vira "Pronto".
--
-- Regra nova: o app manda o status que a tela mostrava (p_expected_status). Com a linha travada (FOR UPDATE), só
-- avança se o status atual for exatamente esse; senão recusa com `status_conflict` (DETAIL = status atual), sem
-- gravar nada. Dois operadores clicando ao mesmo tempo: o primeiro avança e grava UMA linha de histórico; o segundo
-- espera o lock, vê o status novo e recebe status_conflict (SQLSTATE PT409: o PostgREST responde HTTP 409).
-- O Kanban/KDS reconhece o erro e recarrega o pedido.
--
-- Rollback: drop function public.advance_order_status(uuid, text) (a versão de 1 argumento segue intacta até o
-- passo de remoção).

create or replace function public.advance_order_status(p_order_id uuid, p_expected_status text)
returns public.orders
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_order public.orders;
  v_next text;
  v_now timestamptz := now();
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_expected_status is null or p_expected_status not in
     ('received', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'picked_up', 'cancelled') then
    raise exception 'invalid_expected_status' using errcode = '22023';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;

  if v_order.id is null then
    raise exception 'order_not_found' using errcode = '22023';
  end if;

  if not public.is_restaurant_member(v_order.restaurant_id) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  -- Tela desatualizada ou outro operador chegou antes: nada muda, o app recarrega.
  if v_order.status <> p_expected_status then
    raise exception 'status_conflict' using errcode = 'PT409', detail = v_order.status,
      hint = 'o pedido mudou de status; recarregue antes de avançar';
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
$$;

revoke all on function public.advance_order_status(uuid, text) from public, anon;
grant execute on function public.advance_order_status(uuid, text) to authenticated;
