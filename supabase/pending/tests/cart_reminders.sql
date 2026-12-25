-- MenuNext — JON-216: lembrete de carrinho (pendente 20261223060000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

do $$
declare
  u_a uuid := gen_random_uuid(); u_b uuid := gen_random_uuid();
  r_a uuid; r_b uuid; n bigint; tk uuid; s record;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_a, 'owner-a@cr.test', jsonb_build_object('name','Dona A','phone','11999996216','document','98765432100')),
    (u_b, 'owner-b@cr.test', jsonb_build_object('name','Dono B','phone','11999996217','document','11144477735'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id in (u_a, u_b);
  insert into public.restaurants (name, slug) values ('Carrinho A', 'cr-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Carrinho B', 'cr-loja-b') returning id into r_b;
  -- JON-225: o recurso é por loja e nasce desligado
  insert into public.restaurant_features (restaurant_id, feature, enabled, updated_by)
    values (r_a, 'cart_reminders', true, gen_random_uuid()), (r_b, 'cart_reminders', true, gen_random_uuid());
  insert into public.restaurant_members (restaurant_id, user_id, role) values (r_a, u_a, 'OWNER'), (r_b, u_b, 'OWNER');
  delete from public.cart_reminders;

  total := total + 1;  -- uma linha por telefone/loja, mesmo repetindo e com formatos diferentes
  perform public.save_cart_reminder('cr-loja-a', '(11) 98888-0001');
  perform public.save_cart_reminder('cr-loja-a', '+55 11 98888-0001');
  perform public.save_cart_reminder('cr-loja-a', '123');
  perform public.save_cart_reminder('loja-inexistente', '11988880001');
  select count(*) into n from public.cart_reminders;
  if n <> 1 then fails := fails || ('linhas: ' || n); end if;

  total := total + 1;  -- ainda ativo: não sai
  select count(*) into n from public.claim_cart_reminders(10);
  if n <> 0 then fails := fails || 'saiu cedo'::text; end if;

  total := total + 1;  -- parado: sai uma vez e o telefone some
  update public.cart_reminders set last_activity_at = now() - interval '31 minutes';
  select * into s from public.claim_cart_reminders(10);
  if s.phone is distinct from '11988880001' or s.store_slug <> 'cr-loja-a' then fails := fails || 'envio'::text; end if;
  tk := s.token;
  total := total + 1;
  if (select phone from public.cart_reminders where token = tk) is not null then fails := fails || 'telefone ficou'::text; end if;
  total := total + 1;
  perform public.save_cart_reminder('cr-loja-a', '11988880001');
  update public.cart_reminders set last_activity_at = now() - interval '31 minutes';
  select count(*) into n from public.claim_cart_reminders(10);
  if n <> 0 or (select count(*) from public.cart_reminders) <> 1 then fails := fails || 'segundo lembrete'::text; end if;

  total := total + 1;  -- linha com mais de 24h, mas lembrete recente: não nasce outra (nada de 2 lembretes em 24h)
  update public.cart_reminders set created_at = now() - interval '25 hours', reminded_at = now() - interval '30 minutes' where token = tk;
  perform public.save_cart_reminder('cr-loja-a', '11988880001');
  select count(*) into n from public.cart_reminders;
  if n <> 1 then fails := fails || ('lembrete novo em menos de 24h: ' || n); end if;
  delete from public.cart_reminders where token <> tk;
  update public.cart_reminders set created_at = now(), reminded_at = now() where token = tk;

  total := total + 1;  -- pediu depois do lembrete: recuperado
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, status)
    values (r_a, 1, 'C1', '11988880001', 'pickup', 'card', 30, 30, 'cr-1', 'received');
  if not (select recovered from public.cart_reminders where token = tk) then fails := fails || 'recuperado'::text; end if;

  total := total + 1;  -- quem concluiu antes do prazo não recebe
  perform public.save_cart_reminder('cr-loja-a', '11988880002');
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, status)
    values (r_a, 2, 'C2', '11988880002', 'pickup', 'card', 30, 30, 'cr-2', 'received');
  update public.cart_reminders set last_activity_at = now() - interval '31 minutes';
  select count(*) into n from public.claim_cart_reminders(10);
  if n <> 0 or exists (select 1 from public.cart_reminders where recovered and token <> tk) then fails := fails || 'quem pagou recebeu'::text; end if;

  total := total + 1;  -- recusa vale para sempre naquela loja, e só nela
  if not public.optout_cart_reminder(tk) or public.optout_cart_reminder(gen_random_uuid()) then fails := fails || 'recusa'::text; end if;
  update public.cart_reminders set created_at = now() - interval '3 days';
  perform public.save_cart_reminder('cr-loja-a', '11988880001');
  select count(*) into n from public.cart_reminders where restaurant_id = r_a and phone is not null;
  if n <> 0 then fails := fails || 'recusa ignorada'::text; end if;
  total := total + 1;
  perform public.save_cart_reminder('cr-loja-b', '11988880001');
  if not exists (select 1 from public.cart_reminders where restaurant_id = r_b) then fails := fails || 'recusa vazou de loja'::text; end if;

  total := total + 1;  -- desmarcar apaga
  perform public.forget_cart_reminder('cr-loja-b', '11988880001');
  if exists (select 1 from public.cart_reminders where restaurant_id = r_b) then fails := fails || 'desmarcar'::text; end if;

  total := total + 1;  -- telefone não usado em 24h é apagado
  perform public.save_cart_reminder('cr-loja-b', '11988880003');
  update public.cart_reminders set created_at = now() - interval '25 hours', last_activity_at = now() - interval '25 hours' where restaurant_id = r_b;
  select count(*) into n from public.claim_cart_reminders(10);
  if n <> 0 or exists (select 1 from public.cart_reminders where phone is not null) then fails := fails || 'vencido'::text; end if;

  total := total + 1;
  if has_table_privilege('anon', 'public.cart_reminders', 'SELECT')
     or has_table_privilege('authenticated', 'public.cart_reminders', 'SELECT')
     or has_function_privilege('anon', 'public.save_cart_reminder(text,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.claim_cart_reminders(integer)', 'EXECUTE') then
    fails := fails || 'acesso'::text;
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', u_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  total := total + 1;
  begin perform public.get_cart_reminder_stats(r_b); fails := fails || 'outra loja leu'::text;
  exception when insufficient_privilege then null; end;
  reset role;

  total := total + 1;  -- conta enviados e recuperados do período
  update public.cart_reminders set created_at = now() where token = tk;
  set local role authenticated;
  select * into s from public.get_cart_reminder_stats(r_a);
  if s.sent <> 1 or s.recovered <> 1 then fails := fails || ('numeros: ' || s.sent || '/' || s.recovered); end if;
  reset role;

  if cardinality(fails) = 0 then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  end if;
  raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', cardinality(fails), total, array_to_string(fails, ' ## ');
end $$;
