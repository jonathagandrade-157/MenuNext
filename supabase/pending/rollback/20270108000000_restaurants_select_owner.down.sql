-- Reverte 20270108000000_restaurants_select_owner.sql: qualquer membro volta a ler a linha da loja.

drop policy if exists restaurants_select_owner on public.restaurants;
drop policy if exists restaurants_select_members on public.restaurants;
create policy restaurants_select_members on public.restaurants
  for select to authenticated using (public.is_restaurant_member(id));
