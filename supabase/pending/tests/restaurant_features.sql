-- MenuNext — JON-225: recursos por restaurante (pendente 20261229000000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

create function pg_temp.entrar(u uuid) returns void language sql as
  $f$ select set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true) $f$;
create function pg_temp.recusa(q text) returns text language plpgsql as $f$
begin
  execute q;
  return 'ok';
exception when others then
  return sqlstate;
end $f$;
create function pg_temp.pedido(r uuid, n int) returns uuid language sql as $f$
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, status)
  values (r, n, 'Cliente', '11988887777', 'pickup', 'pix', 10, 10, gen_random_uuid()::text, 'received') returning public_id
$f$;

do $$
declare
  u_master uuid := gen_random_uuid();
  u_owner_a uuid := gen_random_uuid();
  u_staff_a uuid := gen_random_uuid();
  u_owner_b uuid := gen_random_uuid();
  r_a uuid; r_b uuid; o_a uuid; o_b uuid; n bigint;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_master, 'master@rf.test', jsonb_build_object('name','Plataforma','phone','11999995820','document','98765432100')),
    (u_owner_a, 'owner-a@rf.test', jsonb_build_object('name','Dona A','phone','11999995821','document','13579246828')),
    (u_staff_a, 'staff-a@rf.test', jsonb_build_object('name','Equipe A','phone','11999995822','document','11144477735')),
    (u_owner_b, 'owner-b@rf.test', jsonb_build_object('name','Dono B','phone','11999995823','document','16899535009'));
  update public.profiles set is_master = true where user_id = u_master;
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id in (u_owner_a, u_owner_b);
  insert into public.restaurants (name, slug) values ('Rec A', 'rf-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Rec B', 'rf-loja-b') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values
    (r_a, u_owner_a, 'OWNER'), (r_a, u_staff_a, 'STAFF'), (r_b, u_owner_b, 'OWNER');

  -- 1. loja nova: tudo desligado e nada é guardado nem enfileirado
  total := total + 1; if public.get_store_features('rf-loja-a') <> '{}' then fails := fails || 'padrão desligado'::text; end if;
  o_a := pg_temp.pedido(r_a, 1);
  perform public.set_whatsapp_opt_in(o_a);
  total := total + 1; if exists (select 1 from public.orders where public_id = o_a and whatsapp_opt_in_at is not null) then fails := fails || 'consentimento com recurso desligado'::text; end if;
  update public.orders set whatsapp_opt_in_at = now() where public_id = o_a;
  total := total + 1; if exists (select 1 from public.whatsapp_notices) then fails := fails || 'fila com recurso desligado'::text; end if;
  perform public.save_cart_reminder('rf-loja-a', '11988880001');
  total := total + 1; if exists (select 1 from public.cart_reminders where restaurant_id = r_a) then fails := fails || 'lembrete com recurso desligado'::text; end if;

  -- 2. ninguém além da plataforma lê ou muda, nem chamando as funções nem a tabela
  perform pg_temp.entrar(u_owner_a); set local role authenticated;
  total := total + 1; if pg_temp.recusa(format($q$select public.master_set_restaurant_feature(%L, 'cart_reminders', true)$q$, r_a)) <> '42501' then fails := fails || 'dono liga'::text; end if;
  total := total + 1; if pg_temp.recusa(format($q$select * from public.master_restaurant_features(%L)$q$, r_b)) <> '42501' then fails := fails || 'dono lê pela função'::text; end if;
  total := total + 1; if pg_temp.recusa('select * from public.restaurant_features') <> '42501' then fails := fails || 'dono lê a tabela'::text; end if;
  total := total + 1; if pg_temp.recusa(format($q$insert into public.restaurant_features values (%L, 'cart_reminders', true, now(), %L)$q$, r_a, u_owner_a)) <> '42501' then fails := fails || 'dono grava na tabela'::text; end if;
  total := total + 1; if pg_temp.recusa($q$select public.get_store_features('rf-loja-b')$q$) <> '42501' then fails := fails || 'get_store_features exposta'::text; end if;
  total := total + 1; if pg_temp.recusa(format($q$select public.restaurant_has_feature(%L, 'cart_reminders')$q$, r_b)) <> '42501' then fails := fails || 'restaurant_has_feature exposta'::text; end if;
  perform pg_temp.entrar(u_staff_a);
  total := total + 1; if pg_temp.recusa(format($q$select public.master_set_restaurant_feature(%L, 'cart_reminders', true)$q$, r_a)) <> '42501' then fails := fails || 'equipe liga'::text; end if;
  reset role; set local role anon;
  total := total + 1; if pg_temp.recusa(format($q$select public.master_set_restaurant_feature(%L, 'cart_reminders', true)$q$, r_a)) <> '42501' then fails := fails || 'anônimo liga'::text; end if;
  reset role;

  -- 3. a plataforma liga na loja A; B não muda; fica registrado quem e quando
  perform pg_temp.entrar(u_master); set local role authenticated;
  total := total + 1; if pg_temp.recusa(format($q$select public.master_set_restaurant_feature(%L, 'outro', true)$q$, r_a)) <> '22023' then fails := fails || 'recurso inválido'::text; end if;
  total := total + 1; if pg_temp.recusa($q$select public.master_set_restaurant_feature(gen_random_uuid(), 'cart_reminders', true)$q$) <> 'P0002' then fails := fails || 'loja inexistente'::text; end if;
  perform public.master_set_restaurant_feature(r_a, 'whatsapp_notices', true);
  perform public.master_set_restaurant_feature(r_a, 'cart_reminders', true);
  perform public.master_set_restaurant_feature(r_a, 'cart_reminders', true); -- repetir não registra de novo
  perform public.master_set_restaurant_feature(r_b, 'cart_reminders', false); -- já estava desligado: nada a registrar
  select count(*) into n from public.master_restaurant_features(r_a) where enabled and updated_by_name = 'Plataforma' and updated_at is not null;
  total := total + 1; if n <> 2 then fails := fails || 'leitura da plataforma'::text; end if;
  reset role;
  total := total + 1; if public.get_store_features('rf-loja-a') <> '{cart_reminders,whatsapp_notices}' then fails := fails || 'ligados em A'::text; end if;
  total := total + 1; if public.get_store_features('rf-loja-b') <> '{}' then fails := fails || 'B mudou junto'::text; end if;
  select count(*) into n from public.audit_log where entity = 'restaurant_features' and actor_user_id = u_master and actor_role = 'MASTER';
  total := total + 1; if n <> 2 then fails := fails || ('auditoria: ' || n); end if;
  total := total + 1; if not exists (select 1 from public.audit_log where restaurant_id = r_a and summary = 'Recurso "Lembrete de carrinho" ligado') then fails := fails || 'texto da auditoria'::text; end if;

  -- 4. ligada só em A: A enfileira e guarda, B não
  o_a := pg_temp.pedido(r_a, 2); o_b := pg_temp.pedido(r_b, 1);
  perform public.set_whatsapp_opt_in(o_a); perform public.set_whatsapp_opt_in(o_b);
  perform public.save_cart_reminder('rf-loja-a', '11988880001'); perform public.save_cart_reminder('rf-loja-b', '11988880002');
  total := total + 1; if (select count(*) from public.whatsapp_notices n2 join public.orders o on o.id = n2.order_id where n2.state = 'pending' and o.restaurant_id = r_a) <> 1
    or exists (select 1 from public.whatsapp_notices n2 join public.orders o on o.id = n2.order_id where o.restaurant_id = r_b) then fails := fails || 'fila só em A'::text; end if;
  total := total + 1; if (select count(*) from public.cart_reminders where restaurant_id = r_a and phone is not null) <> 1
    or exists (select 1 from public.cart_reminders where restaurant_id = r_b) then fails := fails || 'lembrete só em A'::text; end if;

  -- 5. desligar vale para o que já estava na fila, sem tocar na outra loja
  perform pg_temp.entrar(u_master); set local role authenticated;
  perform public.master_set_restaurant_feature(r_b, 'whatsapp_notices', true);
  perform public.master_set_restaurant_feature(r_b, 'cart_reminders', true);
  reset role;
  perform public.set_whatsapp_opt_in(o_b); perform public.save_cart_reminder('rf-loja-b', '11988880002');
  perform pg_temp.entrar(u_master); set local role authenticated;
  perform public.master_set_restaurant_feature(r_a, 'whatsapp_notices', false);
  perform public.master_set_restaurant_feature(r_a, 'cart_reminders', false);
  reset role;
  update public.cart_reminders set last_activity_at = now() - interval '1 hour';
  total := total + 1; if exists (select 1 from public.cart_reminders where restaurant_id = r_a and phone is not null) then fails := fails || 'telefone ficou em A'::text; end if;
  select count(*) into n from public.claim_whatsapp_notices(10) c where c.store_slug = 'rf-loja-a';
  total := total + 1; if n <> 0 then fails := fails || 'A ainda envia aviso'::text; end if;
  total := total + 1; if not exists (select 1 from public.whatsapp_notices n2 join public.orders o on o.id = n2.order_id where o.restaurant_id = r_b and n2.state = 'sending') then fails := fails || 'B perdeu a fila'::text; end if;
  select count(*) filter (where c.store_slug = 'rf-loja-a') * 10 + count(*) filter (where c.store_slug = 'rf-loja-b') into n from public.claim_cart_reminders(10) c;
  total := total + 1; if n <> 1 then fails := fails || ('lembretes depois de desligar: ' || n); end if;
  update public.orders set status = 'preparing' where public_id = o_a;
  total := total + 1; if exists (select 1 from public.whatsapp_notices n2 join public.orders o on o.id = n2.order_id where o.restaurant_id = r_a and n2.state in ('pending', 'sending')) then fails := fails || 'novo aviso em A desligada'::text; end if;

  -- 6. a fila e o envio conferem o recurso mesmo sem passar pela função da plataforma
  update public.whatsapp_notices n2 set state = 'pending', next_attempt_at = now() from public.orders o where o.id = n2.order_id and o.restaurant_id = r_b;
  update public.cart_reminders set phone = '11988880002', reminded_at = null where restaurant_id = r_b;
  update public.restaurant_features set enabled = false where restaurant_id = r_b;
  select (select count(*) from public.claim_whatsapp_notices(10)) + (select count(*) from public.claim_cart_reminders(10)) into n;
  total := total + 1; if n <> 0 then fails := fails || 'envio sem conferir o recurso'::text; end if;

  -- 7. resumo do painel: some quando desligado, volta quando ligado
  perform pg_temp.entrar(u_owner_a); set local role authenticated;
  total := total + 1; if exists (select 1 from public.get_cart_reminder_stats(r_a)) then fails := fails || 'resumo com recurso desligado'::text; end if;
  perform pg_temp.entrar(u_master);
  perform public.master_set_restaurant_feature(r_a, 'cart_reminders', true);
  perform pg_temp.entrar(u_owner_a);
  total := total + 1; if not exists (select 1 from public.get_cart_reminder_stats(r_a)) then fails := fails || 'resumo ligado'::text; end if;
  reset role;

  if fails = '{}' then raise exception 'RESULTADO: OK | % verificacoes', total;
  else raise exception 'RESULTADO: FALHOU (%) | %: %', array_length(fails, 1), total, array_to_string(fails, '; ');
  end if;
end $$;
