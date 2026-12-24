-- JON-231: endereço da loja para o cliente que escolhe retirar no local.
-- Só leitura, só para loja publicada com retirada ligada, e só o servidor do app executa (como as demais leituras
-- públicas do checkout).
create or replace function public.get_public_pickup_address(p_slug text)
returns table (
  address_street text,
  address_number text,
  address_complement text,
  address_neighborhood text,
  address_city text,
  address_state text,
  address_zip text
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.address_street, r.address_number, r.address_complement, r.address_neighborhood,
         r.address_city, r.address_state, r.address_zip
  from public.restaurants r
  where r.slug = lower(trim(p_slug))
    and r.onboarding_completed = true
    and r.service_pickup = true;
$$;

revoke all on function public.get_public_pickup_address(text) from public, anon, authenticated;
grant execute on function public.get_public_pickup_address(text) to service_role;
