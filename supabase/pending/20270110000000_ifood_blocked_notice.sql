-- MenuNext — JON-121: o painel sabe se a própria loja usa o iFood, para avisar quando o acesso está bloqueado.
--
-- Só leitura, só sobre a loja de quem chama (mesmo vínculo de get_my_access_state). A tabela ifood_merchants
-- continua sem acesso direto. Entra na janela: o app atual não chama a função.

create or replace function public.my_restaurant_uses_ifood()
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (
    select 1 from public.ifood_merchants m
    where m.restaurant_id = (select rm.restaurant_id from public.restaurant_members rm where rm.user_id = auth.uid() limit 1)
  );
$$;

revoke all on function public.my_restaurant_uses_ifood() from public, anon;
grant execute on function public.my_restaurant_uses_ifood() to authenticated;
