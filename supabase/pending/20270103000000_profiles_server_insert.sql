-- JON-118, controle 4: privilégio mínimo em profiles.
--
-- A linha de perfil é criada pelo gatilho de cadastro (handle_new_user, SECURITY DEFINER). Nenhum código do app, nem o
-- da versão publicada, insere perfil pelo cliente, então a API não precisa dessa permissão. Leitura e alteração do
-- próprio perfil (nome e telefone) continuam como estavam.

drop policy if exists "profiles_insert_own" on public.profiles;
revoke insert on public.profiles from anon, authenticated;
