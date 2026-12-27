-- JON-118: a equipe recebe só as colunas da loja que as telas dela usam.
--
-- Parte 1 de 2 (entra na "janela"): a função de leitura da equipe. Sozinha não muda nada no app atual; a parte 2
-- (20270108000000, em "restantes") é que deixa a tabela só para o OWNER.
-- Ficam de fora a chave Pix e os dados de recebimento, o plano, a assinatura e os identificadores de cobrança.
-- Rollback: rollback/20270107000000_staff_restaurant_read.down.sql.

create or replace function public.get_my_staff_restaurant()
returns table(
  id uuid, name text, slug text, status text, onboarding_completed boolean, onboarding_step integer,
  address_zip text, address_street text, address_number text, address_complement text, address_neighborhood text,
  address_city text, address_state text, service_delivery boolean, service_pickup boolean, delivery_fee numeric,
  delivery_radius_km numeric, delivery_fee_method text, latitude numeric, longitude numeric,
  minimum_order_value numeric, estimated_delivery_min_minutes integer, estimated_delivery_max_minutes integer,
  payment_pix boolean, payment_cash boolean, payment_card boolean, logo_path text, cover_path text,
  contact_whatsapp text, contact_email text, bio text, free_delivery_threshold numeric, theme_primary_color text,
  created_at timestamp with time zone, updated_at timestamp with time zone)
language sql
stable security definer
set search_path to 'public'
as $$
  select r.id, r.name, r.slug, r.status, r.onboarding_completed, r.onboarding_step,
    r.address_zip, r.address_street, r.address_number, r.address_complement, r.address_neighborhood,
    r.address_city, r.address_state, r.service_delivery, r.service_pickup, r.delivery_fee,
    r.delivery_radius_km, r.delivery_fee_method, r.latitude, r.longitude,
    r.minimum_order_value, r.estimated_delivery_min_minutes, r.estimated_delivery_max_minutes,
    r.payment_pix, r.payment_cash, r.payment_card, r.logo_path, r.cover_path,
    r.contact_whatsapp, r.contact_email, r.bio, r.free_delivery_threshold, r.theme_primary_color,
    r.created_at, r.updated_at
  from public.restaurants r
  where auth.uid() is not null and public.is_restaurant_member(r.id);
$$;

revoke all on function public.get_my_staff_restaurant() from public, anon;
grant execute on function public.get_my_staff_restaurant() to authenticated;
