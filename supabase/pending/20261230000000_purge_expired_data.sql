-- JON-224: limpeza agendada do que já passou do prazo, em todas as lojas, sem depender de movimento.
--
-- Só entram prazos que o projeto já promete ou aplica: telefone do lembrete de carrinho (24 h), registro do lembrete
-- (90 dias), etapas do funil (90 dias) e janelas do limitador (1 dia). A recusa de lembrete não vence.
--
-- PENDENTE: não aplicada em produção. Depende de 20261223010000 e 20261223060000. Ordem: este arquivo antes do app.

-- Cada chamada apaga no máximo `p_limit` linhas de cada tipo, para a transação não crescer sem fim; quem chama repete.
-- `skip locked`: duas chamadas ao mesmo tempo não esperam uma pela outra nem contam a mesma linha.
create or replace function public.purge_expired_data(p_limit integer default 5000)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_reminders bigint;
  v_phones bigint;
  v_funnel bigint;
  v_limits bigint;
begin
  if p_limit is null or p_limit not between 1 and 10000 then
    raise exception 'invalid_limit' using errcode = '22023';
  end if;

  delete from public.cart_reminders where ctid = any(array(
    select ctid from public.cart_reminders where created_at < now() - interval '90 days' limit p_limit for update skip locked));
  get diagnostics v_reminders = row_count;
  update public.cart_reminders set phone = null where ctid = any(array(
    select ctid from public.cart_reminders where phone is not null and created_at < now() - interval '24 hours'
     limit p_limit for update skip locked));
  get diagnostics v_phones = row_count;
  delete from public.funnel_events where ctid = any(array(
    select ctid from public.funnel_events where day < (now() at time zone 'America/Sao_Paulo')::date - 90
     limit p_limit for update skip locked));
  get diagnostics v_funnel = row_count;
  -- a maior janela do limitador é de 1 dia: o que começou antes disso já acabou
  delete from public.rate_limits where ctid = any(array(
    select ctid from public.rate_limits where window_start < now() - interval '1 day' limit p_limit for update skip locked));
  get diagnostics v_limits = row_count;

  -- só quantidades: o retorno vai para o registro do servidor
  return jsonb_build_object('cart_phones', v_phones, 'cart_reminders', v_reminders, 'funnel_events', v_funnel, 'rate_limits', v_limits);
end;
$$;

revoke all on function public.purge_expired_data(integer) from public, anon, authenticated;
grant execute on function public.purge_expired_data(integer) to service_role;
