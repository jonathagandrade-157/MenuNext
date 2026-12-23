-- JON-210: funil de pedidos, contagem própria e anônima.
--
-- Cada aba do navegador gera um código aleatório POR LOJA (não identifica a pessoa nem liga uma loja a outra). Guarda
-- só loja, código, etapa e dia: uma linha por etapa (recarregar não conta de novo). Sem IP, sem dados do pedido.
-- Limites: teto de 5.000 códigos novos por loja por dia (além do limite por IP no servidor) e retenção de 90 dias.
--
-- PENDENTE: não aplicada em produção. Ordem: este arquivo antes do app novo (sem ele a contagem falha em silêncio).
-- Rollback: drop function public.record_funnel_event(text, uuid, text), public.get_order_funnel(uuid, integer);
--           drop table public.funnel_events;

create table public.funnel_events (
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  session_id uuid not null,
  step text not null check (step in ('visit', 'bag', 'checkout', 'order', 'out_of_area', 'unavailable', 'failure')),
  day date not null default ((now() at time zone 'America/Sao_Paulo')::date),
  primary key (restaurant_id, session_id, step)
);
create index funnel_events_day_idx on public.funnel_events (restaurant_id, day);
alter table public.funnel_events enable row level security;
revoke all on public.funnel_events from public, anon, authenticated;

create or replace function public.record_funnel_event(p_slug text, p_session uuid, p_step text)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_restaurant uuid;
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  select id into v_restaurant from public.restaurants where slug = p_slug;
  if v_restaurant is null or p_session is null
     or p_step is null or p_step not in ('visit', 'bag', 'checkout', 'order', 'out_of_area', 'unavailable', 'failure') then
    return false;
  end if;

  if not exists (select 1 from public.funnel_events where restaurant_id = v_restaurant and session_id = p_session) then
    if (select count(distinct session_id) from public.funnel_events where restaurant_id = v_restaurant and day = v_today) >= 5000 then
      return false;
    end if;
    delete from public.funnel_events where restaurant_id = v_restaurant and day < v_today - 90;
  end if;

  insert into public.funnel_events (restaurant_id, session_id, step, day)
  values (v_restaurant, p_session, p_step, v_today)
  on conflict do nothing;
  return true;
end;
$$;

-- Só o dono. Cada etapa conta as sessões que chegaram a ela ou além (o funil nunca "cresce"). Motivos contam só as
-- sessões que não viraram pedido; quem saiu sem motivo conhecido fica sem classificação.
create or replace function public.get_order_funnel(p_restaurant_id uuid, p_days integer default 30)
returns table (visits bigint, bags bigint, checkouts bigint, orders bigint,
               out_of_area bigint, unavailable bigint, failure bigint, unclassified bigint)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_from date := (now() at time zone 'America/Sao_Paulo')::date - (least(greatest(coalesce(p_days, 30), 1), 90) - 1);
begin
  if not public.is_restaurant_owner(p_restaurant_id) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  return query
    with s as (
      select e.session_id,
             bool_or(e.step = 'bag') as b, bool_or(e.step = 'checkout') as c, bool_or(e.step = 'order') as o,
             bool_or(e.step = 'out_of_area') as fa, bool_or(e.step = 'unavailable') as ind, bool_or(e.step = 'failure') as fl
        from public.funnel_events e
       where e.restaurant_id = p_restaurant_id and e.day >= v_from
       group by e.session_id
    )
    select count(*), count(*) filter (where b or c or o), count(*) filter (where c or o), count(*) filter (where o),
           count(*) filter (where not o and fa), count(*) filter (where not o and ind), count(*) filter (where not o and fl),
           count(*) filter (where not o and not fa and not ind and not fl)
      from s;
end;
$$;

revoke all on function public.record_funnel_event(text, uuid, text) from public, anon, authenticated;
grant execute on function public.record_funnel_event(text, uuid, text) to service_role;
revoke all on function public.get_order_funnel(uuid, integer) from public, anon, authenticated;
grant execute on function public.get_order_funnel(uuid, integer) to authenticated;
