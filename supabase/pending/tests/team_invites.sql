-- MenuNext — JON-31 / JON-27: convite de equipe e o que a equipe alcança (pendente 20270101000000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".
-- Aceites simultâneos ficam em scripts/homologacao/concurrency.mjs (precisam de duas conexões).

-- roda como a pessoa, com o papel da API: RLS vale
create function pg_temp.como(u uuid, q text) returns text language plpgsql as $f$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    execute q into v;
  exception when others then
    if sqlerrm like '%INTO used with a command%' then raise exception 'teste mal escrito (falta returning): %', q; end if;
    v := 'ERRO ' || sqlerrm;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true); -- o que o teste faz direto é "do servidor"
  return v;
end $f$;
-- quantas linhas a pessoa enxerga; recusa conta como zero
create function pg_temp.ve(u uuid, q text) returns bigint language plpgsql as $f$
declare v text := pg_temp.como(u, format('select count(*)::text from (%s) x', q));
begin
  if v like 'ERRO %' then
    if v not like '%not_authorized%' and v not like '%permission denied%' then raise exception 'erro inesperado em %: %', q, v; end if;
    return 0;
  end if;
  return v::bigint;
end $f$;
create function pg_temp.cadastrar(u uuid, p_email text, p_meta jsonb) returns text language plpgsql as $f$
begin
  insert into auth.users (id, email, raw_user_meta_data) values (u, p_email, jsonb_build_object('name', 'Pessoa', 'phone', '11999990000') || p_meta);
  return 'ok';
exception when others then
  return sqlerrm;
end $f$;

create function pg_temp.pelo_servidor(u uuid, p_document text) returns text language plpgsql as $f$
begin
  perform public.set_document_for_user(u, p_document);
  return 'ok';
exception when others then
  return sqlerrm;
end $f$;

create function pg_temp.hash(t uuid) returns text language sql as
  $f$ select encode(sha256(convert_to(t::text, 'UTF8')), 'hex') $f$;

do $$
declare
  u_owner uuid := gen_random_uuid(); u_other uuid := gen_random_uuid(); u_staff uuid := gen_random_uuid(); u_tmp uuid;
  r_a uuid; r_b uuid; prod uuid; cat uuid; sess uuid; ord uuid; inv uuid; tok uuid; n_stores bigint;
  got record; m uuid; q text; v text; status_antes text;
  fails text[] := '{}'; total int := 0;
  -- funções que só o dono usa; a lista precisa bater com o catálogo (ver abaixo)
  donos constant text[] := array[
    'add_combo_item','add_product_addon_group','billing_begin_subscription','billing_pending_subscription',
    'cash_cancellations_list','cash_history','cash_movements_list','cash_session_sales','cash_session_totals',
    'create_addon','create_addon_group','create_category','create_combo','create_product','create_restaurant',
    'create_restaurant_invite','get_cart_reminder_stats','get_order_funnel','import_menu','is_restaurant_owner',
    'move_addon','move_addon_group','move_category','move_combo','move_combo_item','move_product',
    'move_product_addon_group','move_product_image','remove_restaurant_member','resend_restaurant_invite',
    'restaurant_audit_recent','revoke_restaurant_invite','set_loyalty_settings','set_scheduling_settings',
    'table_create','table_new_code','table_set_active','table_set_kiosk','update_addon','update_addon_group',
    'update_combo','update_combo_item','update_product'];
begin
  perform pg_temp.cadastrar(u_owner, 'dona@ti.test', '{"document":"98765432100"}');
  perform pg_temp.cadastrar(u_other, 'outro@ti.test', '{"document":"16899535009"}');
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id in (u_owner, u_other);
  insert into public.restaurants (name, slug) values ('Equipe A', 'ti-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Equipe B', 'ti-loja-b') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values (r_a, u_owner, 'OWNER'), (r_b, u_other, 'OWNER');
  update public.restaurants set onboarding_completed = true, status = 'active', service_pickup = true, payment_cash = true, minimum_order_value = 0 where id in (r_a, r_b);
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
    select r, d, '00:00', '00:00', 1 from unnest(array[r_a, r_b]) r, generate_series(0, 6) d;
  insert into public.categories (restaurant_id, name, display_order) values (r_a, 'Lanches', 1) returning id into cat;
  insert into public.products (restaurant_id, category_id, name, price, display_order) values (r_a, cat, 'Lanche', 20, 1) returning id into prod;
  insert into public.restaurant_invites (restaurant_id, email, invited_by) values (r_a, 'equipe@ti.test', u_owner) returning id, token into inv, tok;
  select count(*) into n_stores from public.restaurants;

  -- ---------- cadastro pelo convite ----------
  total := total + 1; if pg_temp.cadastrar(gen_random_uuid(), 'intruso@ti.test', jsonb_build_object('invite_hash', pg_temp.hash(tok))) <> 'document_required' then fails := fails || 'convite de outro e-mail dispensou o documento'::text; end if;
  total := total + 1; if pg_temp.cadastrar(gen_random_uuid(), 'equipe@ti.test', '{"invite_hash":"abc"}') <> 'document_required' then fails := fails || 'código inventado dispensou o documento'::text; end if;
  total := total + 1; if pg_temp.cadastrar(gen_random_uuid(), 'equipe@ti.test', jsonb_build_object('invite_hash', pg_temp.hash(gen_random_uuid()), 'sou_convidado', true, 'invite_token', tok)) <> 'document_required' then fails := fails || 'hash de outro código ou campo solto dispensou o documento'::text; end if;
  total := total + 1; if pg_temp.cadastrar(gen_random_uuid(), 'equipe@ti.test', '{}') <> 'document_required' then fails := fails || 'sem documento e sem convite'::text; end if;
  foreach v in array array['revoked', 'accepted', 'expired'] loop
    update public.restaurant_invites set status = v where id = inv;
    total := total + 1; if pg_temp.cadastrar(gen_random_uuid(), 'equipe@ti.test', jsonb_build_object('invite_hash', pg_temp.hash(tok))) <> 'document_required' then fails := fails || format('convite %s dispensou o documento', v); end if;
  end loop;
  update public.restaurant_invites set status = 'pending', expires_at = now() - interval '1 minute' where id = inv;
  total := total + 1; if pg_temp.cadastrar(gen_random_uuid(), 'equipe@ti.test', jsonb_build_object('invite_hash', pg_temp.hash(tok))) <> 'document_required' then fails := fails || 'convite vencido dispensou o documento'::text; end if;
  total := total + 1; if pg_temp.como(u_owner, format('select public.accept_restaurant_invite(%L)::text', tok)) <> 'ERRO invite_expired' then fails := fails || 'aceite de convite vencido'::text; end if;
  update public.restaurant_invites set expires_at = now() + interval '1 day' where id = inv;

  total := total + 1; if pg_temp.cadastrar(u_staff, 'Equipe@TI.test', jsonb_build_object('invite_hash', pg_temp.hash(tok))) <> 'ok' then fails := fails || 'convidado não conseguiu se cadastrar'::text; end if;
  select * into got from public.profiles where user_id = u_staff;
  total := total + 1; if got.user_id is null or got.document is not null or got.trial_ends_at is not null or got.trial_status is not null then fails := fails || 'convidado ganhou documento ou teste grátis'::text; end if;
  total := total + 1; if (select count(*) from public.restaurants) <> n_stores or exists (select 1 from public.restaurant_members where user_id = u_staff) then fails := fails || 'cadastro criou loja ou vínculo'::text; end if;
  u_tmp := gen_random_uuid();
  perform pg_temp.cadastrar(u_tmp, 'novo-dono@ti.test', '{"document":"13579246828"}');
  total := total + 1; if not exists (select 1 from public.profiles where user_id = u_tmp and document = '13579246828' and trial_status = 'active' and trial_ends_at > now()) then fails := fails || 'cadastro comum perdeu o teste grátis'::text; end if;

  -- ---------- aceite ----------
  total := total + 1; if pg_temp.como(u_other, format('select public.accept_restaurant_invite(%L)::text', tok)) <> 'ERRO email_mismatch' then fails := fails || 'outro e-mail aceitou'::text; end if;
  perform pg_temp.como(u_staff, format('select public.accept_restaurant_invite(%L)::text', tok));
  total := total + 1; if (select string_agg(restaurant_id::text || role, ',') from public.restaurant_members where user_id = u_staff) <> r_a::text || 'STAFF' then fails := fails || 'não entrou como equipe da loja que convidou'::text; end if;
  total := total + 1; if pg_temp.como(u_staff, format('select public.accept_restaurant_invite(%L)::text', tok)) <> 'ERRO invite_already_used' then fails := fails || 'convite usado aceito de novo'::text; end if;
  total := total + 1; if pg_temp.como(u_staff, 'select public.get_my_access_state()') is not null then fails := fails || 'equipe bloqueada em loja liberada'::text; end if;

  -- ---------- o que é do dono ----------
  sess := pg_temp.como(u_owner, 'select public.cash_open(100)::text')::uuid;
  perform pg_temp.como(u_owner, $q$select public.cash_record_movement('supply', 10, 'troco')::text$q$);
  perform pg_temp.como(u_owner, format($q$select order_number::text from public.create_counter_order('ti-loja-a', '', '', 'cash', '[{"product_id":"%s","quantity":1}]'::jsonb, 'ti-venda-1')$q$, prod));
  perform pg_temp.como(u_owner, format($q$select order_number::text from public.create_counter_order('ti-loja-a', '', '', 'cash', '[{"product_id":"%s","quantity":1}]'::jsonb, 'ti-venda-2')$q$, prod));
  select id into ord from public.orders where idempotency_key = 'ti-venda-2';
  perform pg_temp.como(u_owner, format('select public.cancel_order(%L, %L)::text', ord, 'engano'));

  foreach q in array array[
    'select * from public.cash_history(10)',
    format('select * from public.cash_movements_list(%L)', sess),
    format('select * from public.cash_session_sales(%L)', sess),
    format('select * from public.cash_session_totals(%L)', sess),
    format('select * from public.cash_cancellations_list(%L)', sess),
    'select * from public.restaurant_audit_recent(10)'
  ] loop
    total := total + 1; if pg_temp.ve(u_owner, q) = 0 then fails := fails || format('dono não vê nada em %s (o teste não prova nada)', q); end if;
    total := total + 1; if pg_temp.ve(u_staff, q) <> 0 then fails := fails || format('equipe vê %s', q); end if;
    total := total + 1; if pg_temp.ve(u_other, q) <> 0 and q <> 'select * from public.cash_history(10)' and q <> 'select * from public.restaurant_audit_recent(10)' then fails := fails || format('outra loja vê %s', q); end if;
  end loop;

  -- catálogo: toda função com regra de dono está na lista, e a equipe não consegue nada com nenhuma
  select string_agg(p.proname, ',' order by p.proname collate "C") into v
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prosecdef and p.prorettype <> 'trigger'::regtype
     and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')
     and p.prosrc !~ 'is_platform_admin|is_master' and p.prosrc ~ 'is_restaurant_owner|''OWNER''|_owner_restaurant|require_owner';
  total := total + 1; if v is distinct from array_to_string(donos, ',') then fails := fails || format('lista de funções do dono mudou: %s', v); end if;

  -- com o convite pendente de outra pessoa, para revogar e reenviar terem um alvo de verdade
  insert into public.restaurant_invites (restaurant_id, email, invited_by) values (r_a, 'pendente@ti.test', u_owner) returning id, token into inv, tok;
  foreach q in array array[
    format('select public.revoke_restaurant_invite(%L)::text', inv),
    format('select public.resend_restaurant_invite(%L)::text', inv),
    $q$select public.create_restaurant_invite('x@ti.test')::text$q$,
    format('select public.remove_restaurant_member(%L)::text', (select id from public.restaurant_members where restaurant_id = r_a and role = 'OWNER')),
    format('select public.update_product(%L, %L, null, 1, %L)::text', prod, 'Barato', cat),
    format('select public.create_category(%L)::text', 'Da equipe'),
    $q$select public.set_loyalty_settings(true, 2, 500, 0)::text$q$,
    format('select public.import_menu(%L, %L::jsonb, false)::text', r_a, '[{"category":"X","name":"Y","price":1}]'),
    format('select count(*)::text from public.get_order_funnel(%L, 7)', r_a)
  ] loop
    total := total + 1; if pg_temp.como(u_staff, q) not like 'ERRO %' then fails := fails || format('equipe executou: %s', q); end if;
  end loop;
  total := total + 1; if not exists (select 1 from public.restaurant_invites where id = inv and status = 'pending' and token = tok) then fails := fails || 'equipe mexeu no convite'::text; end if;

  -- escrita direta nas tabelas dos recursos novos: a equipe é recusada pela RLS; o dono grava (controle)
  foreach q in array array[
    format($q$insert into public.category_half_rules (category_id, restaurant_id, max_flavors, price_rule) values (%L, %L, 2, 'average') returning 'ok'$q$, cat, r_a),
    format($q$insert into public.promotions (restaurant_id, name, discount_type, discount_value) values (%L, 'Da equipe', 'percent', 90) returning 'ok'$q$, r_a),
    format($q$insert into public.coupons (restaurant_id, code, discount_type, discount_value) values (%L, 'EQUIPE', 'percent', 90) returning 'ok'$q$, r_a)
  ] loop
    total := total + 1; if pg_temp.como(u_staff, q) not like 'ERRO %row-level security%' then fails := fails || format('equipe gravou: %s', q); end if;
    total := total + 1; if pg_temp.como(u_owner, q) is distinct from 'ok' then fails := fails || format('dono não gravou (controle): %s', q); end if;
  end loop;
  total := total + 1; if pg_temp.como(u_staff, format($q$update public.products set price = 1 where id = %L returning 'ok'$q$, prod)) not like 'ERRO owner_required%' or (select price from public.products where id = prod) <> 20 then fails := fails || 'equipe mudou o preço'::text; end if;
  total := total + 1; if pg_temp.como(u_staff, format($q$update public.products set is_available = false where id = %L returning 'ok'$q$, prod)) is distinct from 'ok' then fails := fails || 'equipe não conseguiu pausar o item'::text; end if;
  update public.products set is_available = true where id = prod;

  -- ---------- removida com a sessão aberta ----------
  select id into m from public.restaurant_members where user_id = u_staff;
  select id into ord from public.orders where idempotency_key = 'ti-venda-1';
  select status into status_antes from public.orders where id = ord;
  total := total + 1; if pg_temp.ve(u_staff, 'select id from public.orders') = 0 or pg_temp.como(u_staff, 'select count(*)::text from public.cash_current()') like 'ERRO %' then fails := fails || 'equipe sem acesso antes da remoção (o teste não prova nada)'::text; end if;
  perform pg_temp.como(u_owner, format('select public.remove_restaurant_member(%L)::text', m));
  total := total + 1; if pg_temp.ve(u_staff, 'select id from public.orders') <> 0 then fails := fails || 'removida ainda vê pedidos'::text; end if;
  total := total + 1; if pg_temp.ve(u_staff, 'select * from public.cash_current()') <> 0 then fails := fails || 'removida ainda vê o caixa'::text; end if;
  total := total + 1; if pg_temp.ve(u_staff, 'select * from public.get_restaurant_members()') <> 0 then fails := fails || 'removida ainda vê a equipe'::text; end if;
  total := total + 1; if pg_temp.como(u_staff, format('select public.advance_order_status(%L, %L)::text', ord, status_antes)) not like 'ERRO %' then fails := fails || 'removida ainda avança pedido'::text; end if;
  total := total + 1; if pg_temp.como(u_staff, format($q$select order_number::text from public.create_counter_order('ti-loja-a', '', '', 'cash', '[{"product_id":"%s","quantity":1}]'::jsonb, 'ti-venda-3')$q$, prod)) not like 'ERRO %' then fails := fails || 'removida ainda vende no balcão'::text; end if;
  total := total + 1; if pg_temp.como(u_staff, format($q$update public.products set is_available = false where id = %L returning 'ok'$q$, prod)) is not null or not (select is_available from public.products where id = prod) then fails := fails || 'removida ainda pausa item'::text; end if;

  -- ---------- documento depois do cadastro, para abrir a própria loja ----------
  total := total + 1; if has_function_privilege('authenticated', 'public.set_document_for_user(uuid,text)', 'execute') or has_function_privilege('anon', 'public.set_document_for_user(uuid,text)', 'execute') then fails := fails || 'API chama set_document_for_user direto'::text; end if;
  total := total + 1; if pg_temp.pelo_servidor(u_staff, '111.111.111-11') <> 'invalid_document' then fails := fails || 'documento inválido aceito'::text; end if;
  total := total + 1; if pg_temp.pelo_servidor(u_staff, '98765432100') <> 'document_in_use' then fails := fails || 'documento de outra conta aceito'::text; end if;
  total := total + 1; if pg_temp.pelo_servidor(u_owner, '31415926590') <> 'document_already_set' then fails := fails || 'trocou o documento de quem já tem'::text; end if;

  -- o documento só é gravado quando está vazio; a API não altera a coluna
  total := total + 1; if has_column_privilege('authenticated', 'public.profiles', 'document', 'update') then fails := fails || 'API pode trocar o documento'::text; end if;
  -- conta antiga: dona de loja e sem documento. Não ganha teste por este caminho.
  u_tmp := gen_random_uuid();
  perform pg_temp.cadastrar(u_tmp, 'antiga@ti.test', '{"document":"24681357170"}');
  update public.profiles set document = null, trial_started_at = null, trial_ends_at = null, trial_status = null where user_id = u_tmp;
  insert into public.restaurants (name, slug) values ('Antiga', 'ti-loja-antiga') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values (r_b, u_tmp, 'OWNER');
  total := total + 1; if pg_temp.pelo_servidor(u_tmp, '86419753228') <> 'document_already_set' or exists (select 1 from public.profiles where user_id = u_tmp and (document is not null or trial_ends_at is not null)) then fails := fails || 'dono antigo ganhou teste novo'::text; end if;

  -- convite revogado entre o cadastro e o aceite: a conta existe, mas não entra na loja
  insert into public.restaurant_invites (restaurant_id, email, invited_by) values (r_a, 'revogado@ti.test', u_owner) returning id, token into inv, tok;
  u_tmp := gen_random_uuid();
  perform pg_temp.cadastrar(u_tmp, 'revogado@ti.test', jsonb_build_object('invite_hash', pg_temp.hash(tok)));
  perform pg_temp.como(u_owner, format('select public.revoke_restaurant_invite(%L)::text', inv));
  total := total + 1; if pg_temp.como(u_tmp, format('select public.accept_restaurant_invite(%L)::text', tok)) <> 'ERRO invite_revoked' or exists (select 1 from public.restaurant_members where user_id = u_tmp) then fails := fails || 'entrou com convite revogado'::text; end if;

  -- app antigo com banco novo: o convidado manda documento e não manda convite; tudo como antes
  insert into public.restaurant_invites (restaurant_id, email, invited_by) values (r_a, 'appantigo@ti.test', u_owner) returning token into tok;
  u_tmp := gen_random_uuid();
  perform pg_temp.cadastrar(u_tmp, 'appantigo@ti.test', '{"document":"86419753228","store_name":"X"}');
  perform pg_temp.como(u_tmp, format('select public.accept_restaurant_invite(%L)::text', tok));
  total := total + 1; if not exists (select 1 from public.profiles p join public.restaurant_members m on m.user_id = p.user_id where p.user_id = u_tmp and m.role = 'STAFF' and p.document = '86419753228' and p.trial_status = 'active') then fails := fails || 'app antigo: convidado mudou de comportamento'::text; end if;

  -- quem entrou por convite e abre a própria loja SEM informar documento não ganha teste grátis
  perform pg_temp.como(u_staff, $q$select (public.create_restaurant('Própria', 'ti-loja-propria')).id::text$q$);
  total := total + 1; if pg_temp.como(u_staff, 'select public.get_my_access_state()') is distinct from 'trial_expired' then fails := fails || 'loja sem documento ganhou teste'::text; end if;
  total := total + 1; if pg_temp.pelo_servidor(u_staff, '31415926590') <> 'document_already_set' then fails := fails || 'membro de loja ganhou teste depois'::text; end if;

  -- outra pessoa convidada: informa o documento antes de criar a loja e ganha o teste
  insert into public.restaurant_invites (restaurant_id, email, invited_by) values (r_a, 'depois@ti.test', u_owner) returning token into tok;
  u_tmp := gen_random_uuid();
  perform pg_temp.cadastrar(u_tmp, 'depois@ti.test', jsonb_build_object('invite_hash', pg_temp.hash(tok)));
  total := total + 1; if pg_temp.pelo_servidor(u_tmp, '314.159.265-90') <> 'ok' then fails := fails || 'não gravou o documento'::text; end if;
  perform pg_temp.como(u_tmp, $q$select (public.create_restaurant('Depois', 'ti-loja-depois')).id::text$q$);
  total := total + 1; if pg_temp.como(u_tmp, 'select public.get_my_access_state()') is not null then fails := fails || 'loja com documento nasceu bloqueada'::text; end if;

  if fails = '{}' then raise exception 'RESULTADO: OK | % verificacoes', total;
  else raise exception 'RESULTADO: FALHOU (%) | %: %', array_length(fails, 1), total, array_to_string(fails, '; ');
  end if;
end $$;
