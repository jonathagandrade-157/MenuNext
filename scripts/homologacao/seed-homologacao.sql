-- Seed 100% sintético do Supabase de HOMOLOGAÇÃO do MenuNext. NUNCA rodar na produção.
--
-- Pré-requisitos (docs/operacao/homologacao-plano.md):
--   1. node scripts/homologacao/check-target.mjs passou (as URLs apontam para o ref da homologação).
--   2. Os 3 usuários sintéticos existem (node scripts/homologacao/create-users.mjs --apply):
--        owner-a@homologacao.invalid (OWNER A), staff-b@homologacao.invalid (STAFF B), owner-z@homologacao.invalid (OWNER Z)
--   3. A confirmação vai na MESMA sessão do psql:
--        psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -c "set menunext.homologacao = 'confirmada'" -f scripts/homologacao/seed-homologacao.sql
--
-- Travas (qualquer uma aborta tudo, nada é gravado):
--   - falta a confirmação da sessão;
--   - existe usuário em auth.users cujo e-mail não termina em @homologacao.invalid (a produção tem clientes reais);
--   - existe loja fora do conjunto sintético (lanchonete-teste, loja-z);
--   - a Lanchonete Teste já existe (rode reset-homologacao.sql antes);
--   - algum dos 3 usuários sintéticos não existe.
--
-- Não há Pix, WhatsApp, e-mail ou telefone reais: Pix fica desligado, contatos ficam vazios e os documentos são
-- números de teste públicos.
\set ON_ERROR_STOP on
begin;

do $seed$
declare
  synthetic_slugs constant text[] := array['lanchonete-teste', 'loja-z'];
  u_owner_a uuid;
  u_staff_b uuid;
  u_owner_z uuid;
  r_lanche uuid;
  r_z uuid;
  cat_lanches uuid;
  cat_bebidas uuid;
  cat_z uuid;
  p_burger uuid;
  g_extras uuid;
begin
  if coalesce(current_setting('menunext.homologacao', true), '') <> 'confirmada' then
    raise exception 'RECUSADO: rode antes, na mesma sessão: set menunext.homologacao = ''confirmada'';';
  end if;
  if exists (select 1 from auth.users where email is null or lower(email) not like '%@homologacao.invalid') then
    raise exception 'RECUSADO: há usuários com e-mail fora de @homologacao.invalid; este banco não é a homologação.';
  end if;
  if exists (select 1 from public.restaurants where slug <> all (synthetic_slugs)) then
    raise exception 'RECUSADO: há lojas fora do conjunto sintético; este banco não é a homologação limpa.';
  end if;
  if exists (select 1 from public.restaurants where slug = any (synthetic_slugs)) then
    raise exception 'RECUSADO: as lojas sintéticas já existem; rode scripts/homologacao/reset-homologacao.sql antes.';
  end if;

  select id into u_owner_a from auth.users where lower(email) = 'owner-a@homologacao.invalid';
  select id into u_staff_b from auth.users where lower(email) = 'staff-b@homologacao.invalid';
  select id into u_owner_z from auth.users where lower(email) = 'owner-z@homologacao.invalid';
  if u_owner_a is null or u_staff_b is null or u_owner_z is null then
    raise exception 'RECUSADO: crie antes os 3 usuários sintéticos (scripts/homologacao/create-users.mjs).';
  end if;

  -- Trial renovado: a homologação pode ser recriada a qualquer momento sem esbarrar no bloqueio de trial expirado.
  update public.profiles set trial_ends_at = now() + interval '30 days', trial_status = 'active'
   where user_id in (u_owner_a, u_staff_b, u_owner_z);

  -- ---------- Lanchonete Teste (OWNER A + STAFF B) ----------
  insert into public.restaurants (
    name, slug, status, onboarding_completed, onboarding_step,
    address_zip, address_street, address_number, address_neighborhood, address_city, address_state,
    service_delivery, service_pickup, delivery_fee, delivery_fee_method, minimum_order_value,
    estimated_delivery_min_minutes, estimated_delivery_max_minutes,
    payment_pix, payment_cash, payment_card, bio
  ) values (
    'Lanchonete Teste', 'lanchonete-teste', 'active', true, 7,
    '01000000', 'Rua Fictícia de Homologação', '100', 'Centro', 'São Paulo', 'SP',
    true, true, 5.00, 'fixed', 20.00,
    30, 50,
    false, true, true, 'Loja sintética da homologação. Nenhum pedido aqui é real.'
  ) returning id into r_lanche;

  insert into public.restaurant_members (restaurant_id, user_id, role) values
    (r_lanche, u_owner_a, 'OWNER'),
    (r_lanche, u_staff_b, 'STAFF');

  -- 10:00–23:00 todos os dias (America/Sao_Paulo)
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
  select r_lanche, d, time '10:00', time '23:00', 1 from generate_series(0, 6) as d;

  insert into public.categories (restaurant_id, name, display_order) values (r_lanche, 'Lanches', 1) returning id into cat_lanches;
  insert into public.categories (restaurant_id, name, display_order) values (r_lanche, 'Bebidas', 2) returning id into cat_bebidas;

  insert into public.products (restaurant_id, category_id, name, description, price, display_order, is_featured)
  values (r_lanche, cat_lanches, 'X-Burger Teste', 'Produto sintético', 25.00, 1, true) returning id into p_burger;
  insert into public.products (restaurant_id, category_id, name, description, price, display_order)
  values (r_lanche, cat_bebidas, 'Refrigerante Teste', 'Produto sintético', 6.00, 1);

  insert into public.addon_groups (restaurant_id, name, min_selections, max_selections, is_required, display_order)
  values (r_lanche, 'Adicionais', 0, 2, false, 1) returning id into g_extras;
  insert into public.addons (restaurant_id, addon_group_id, name, price, display_order) values
    (r_lanche, g_extras, 'Bacon', 4.00, 1),
    (r_lanche, g_extras, 'Queijo extra', 3.00, 2);
  insert into public.product_addon_groups (restaurant_id, product_id, addon_group_id, display_order)
  values (r_lanche, p_burger, g_extras, 1);

  insert into public.coupons (restaurant_id, code, discount_type, discount_value, min_order_value, max_uses)
  values (r_lanche, 'TESTE10', 'percent', 10, 20.00, 100);

  -- ---------- Loja Z (OWNER Z): outra loja, para testes de isolamento entre lojas ----------
  insert into public.restaurants (
    name, slug, status, onboarding_completed, onboarding_step,
    service_delivery, service_pickup, delivery_fee, delivery_fee_method,
    payment_pix, payment_cash, payment_card, bio
  ) values (
    'Loja Z', 'loja-z', 'active', true, 7,
    false, true, 0, 'fixed',
    false, true, false, 'Segunda loja sintética (isolamento).'
  ) returning id into r_z;

  insert into public.restaurant_members (restaurant_id, user_id, role) values (r_z, u_owner_z, 'OWNER');

  -- 24 horas: 00:00–24:00 vale na regra antiga e na nova (00:00–00:00 só abre depois da migration pendente).
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
  select r_z, d, time '00:00', time '24:00', 1 from generate_series(0, 6) as d;

  insert into public.categories (restaurant_id, name, display_order) values (r_z, 'Itens Z', 1) returning id into cat_z;
  insert into public.products (restaurant_id, category_id, name, description, price, display_order)
  values (r_z, cat_z, 'Produto Z', 'Produto sintético', 10.00, 1);

  raise notice 'SEED OK: lanchonete-teste (OWNER A, STAFF B) e loja-z (OWNER Z).';
end
$seed$;

commit;
