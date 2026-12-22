-- JON-208: avaliação do cliente depois do pedido (uma por pedido concluído, vista só pelo dono da loja).
--
-- PENDENTE: não aplicada em produção. Ordem: este arquivo antes do app novo.
-- Rollback (apaga as avaliações):
--   drop function public.submit_order_review(text, uuid, integer, text), public.get_public_review_state(text, uuid);
--   drop table public.order_reviews;

create table public.order_reviews (
  order_id uuid primary key references public.orders (id) on delete cascade,
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  comment text check (char_length(comment) <= 500),
  created_at timestamptz not null default now()
);
create index order_reviews_restaurant_idx on public.order_reviews (restaurant_id, created_at desc);
alter table public.order_reviews enable row level security;
revoke all on public.order_reviews from public, anon, authenticated;
grant select on public.order_reviews to authenticated;
create policy "order_reviews_select_owner" on public.order_reviews
  for select to authenticated using (public.is_restaurant_owner(restaurant_id));

-- O pedido é achado por slug + identificador público: o de outra loja não casa.
create or replace function public.submit_order_review(p_slug text, p_public_id uuid, p_rating integer, p_comment text default null)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_order record;
begin
  select o.id, o.restaurant_id, o.status into v_order
    from public.orders o join public.restaurants r on r.id = o.restaurant_id
   where r.slug = lower(trim(p_slug)) and o.public_id = p_public_id and o.fulfillment_type <> 'counter';
  if v_order.id is null then
    raise exception 'order_not_found' using errcode = '22023';
  end if;
  if v_order.status not in ('delivered', 'picked_up') then
    raise exception 'order_not_completed' using errcode = '22023';
  end if;
  if p_rating is null or p_rating not between 1 and 5 then
    raise exception 'invalid_rating' using errcode = '22023';
  end if;
  insert into public.order_reviews (order_id, restaurant_id, rating, comment)
  values (v_order.id, v_order.restaurant_id, p_rating, nullif(trim(p_comment), ''))
  on conflict (order_id) do nothing;
  if not found then
    raise exception 'already_reviewed' using errcode = '23505';
  end if;
end;
$$;

-- 'open' (pode avaliar), 'done' (já avaliou) ou nada (pedido não concluído, cancelado ou de outra loja).
create or replace function public.get_public_review_state(p_slug text, p_public_id uuid)
returns text
language sql
stable
security definer
set search_path to 'public'
as $$
  select case when exists (select 1 from public.order_reviews v where v.order_id = o.id) then 'done' else 'open' end
    from public.orders o join public.restaurants r on r.id = o.restaurant_id
   where r.slug = lower(trim(p_slug)) and o.public_id = p_public_id and o.fulfillment_type <> 'counter'
     and o.status in ('delivered', 'picked_up');
$$;

revoke all on function public.submit_order_review(text, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.submit_order_review(text, uuid, integer, text) to service_role;
revoke all on function public.get_public_review_state(text, uuid) from public, anon, authenticated;
grant execute on function public.get_public_review_state(text, uuid) to service_role;
