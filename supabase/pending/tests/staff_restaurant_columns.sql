-- JON-118: o que a equipe e o dono leem da loja (pendentes 20270107000000 e 20270108000000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO (local ou branch). Tudo numa transação que SEMPRE termina com
-- `raise exception` (nada persiste). Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

do $$
declare
  u_owner uuid := gen_random_uuid(); u_staff uuid := gen_random_uuid(); u_other uuid := gen_random_uuid();
  r_a uuid; r_b uuid; n bigint; j jsonb; err text; k text;
  secretas text[] := array['payment_pix_key', 'payment_pix_key_type', 'payment_pix_holder_name', 'payment_pix_city', 'plan_id',
                          'subscription_status', 'subscription_current_period_end', 'asaas_customer_id', 'asaas_subscription_id'];
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner, 'owner@sc.test', jsonb_build_object('name','Dona','phone','11999992211','document','98765432100')),
    (u_staff, 'staff@sc.test', jsonb_build_object('name','Equipe','phone','11999992212','document','13579246828')),
    (u_other, 'other@sc.test', jsonb_build_object('name','Outra','phone','11999992213','document','11144477735'));
  insert into public.restaurants (name, slug, payment_pix_key) values ('Colunas A', 'sc-loja-a', 'chave-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Colunas B', 'sc-loja-b') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values (r_a, u_owner, 'OWNER'), (r_a, u_staff, 'STAFF'), (r_b, u_other, 'OWNER');

  -- dono: a linha inteira, só da própria loja
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*), max(payment_pix_key) into n, k from public.restaurants;
  reset role;
  total := total + 1;
  if n <> 1 or k <> 'chave-a' then fails := fails || format('dono le %s linhas, chave %s', n, k); end if;

  -- equipe: nenhuma linha pela tabela; pela função, só a própria loja e sem as colunas de recebimento e cobrança
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.restaurants;
  total := total + 1;
  if n <> 0 then fails := fails || format('equipe ainda le a tabela (%s linhas)', n); end if;
  select count(*), jsonb_agg(to_jsonb(s)) -> 0 into n, j from public.get_my_staff_restaurant() s;
  reset role;
  total := total + 1;
  if n <> 1 or j ->> 'slug' <> 'sc-loja-a' then fails := fails || format('funcao da equipe: %s linhas, %s', n, j ->> 'slug'); end if;
  total := total + 1;
  if exists (select 1 from unnest(secretas) c where j ? c) then fails := fails || 'funcao da equipe devolve coluna de recebimento ou cobranca'::text; end if;

  -- visitante não executa a função
  total := total + 1;
  if has_function_privilege('anon', 'public.get_my_staff_restaurant()', 'EXECUTE') then fails := fails || 'anon executa a funcao da equipe'::text; end if;

  if cardinality(fails) = 0 then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  end if;
  raise exception E'RESULTADO: FALHOU (%) | % verificacoes\n%', cardinality(fails), total, array_to_string(fails, E'\n');
end $$;
