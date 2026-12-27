-- Reverte 20270103000000_profiles_server_insert.sql: devolve a permissão e a política como eram.

grant insert on public.profiles to anon, authenticated;
drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated with check (user_id = (select auth.uid()));
