-- JON-118: parte 2 de 2. A linha da loja, com todas as colunas, só para o OWNER; a equipe lê por
-- get_my_staff_restaurant() (20270107000000).
--
-- ORDEM DE IMPLANTAÇÃO: entra em "restantes", DEPOIS do app novo no ar. O app atual lê a tabela também com a sessão
-- da equipe e, sem a linha, mandaria a pessoa para a criação de loja.
-- Rollback: rollback/20270108000000_restaurants_select_owner.down.sql (antes de voltar o app antigo).

drop policy if exists restaurants_select_members on public.restaurants;
drop policy if exists restaurants_select_owner on public.restaurants;
create policy restaurants_select_owner on public.restaurants
  for select to authenticated using (public.is_restaurant_owner(id));
