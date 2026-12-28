-- MenuNext — JON-121: o painel sabe se a própria loja usa o iFood (pendente 20270110000000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

do $$
declare
  u_a uuid := gen_random_uuid(); u_staff uuid := gen_random_uuid(); u_b uuid := gen_random_uuid(); u_none uuid := gen_random_uuid();
  r_a uuid; r_b uuid; res boolean;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_a, 'owner@nt.test', jsonb_build_object('name','Dona','phone','11999997801','document','98765432100')),
    (u_b, 'outro@nt.test', jsonb_build_object('name','Dono','phone','11999997802','document','11144477735')),
    (u_staff, 'staff@nt.test', jsonb_build_object('name','Equipe','phone','11999997803','document','13579246828')),
    (u_none, 'sem@nt.test', jsonb_build_object('name','Sem loja','phone','11999997804','document','31415926590'));
  insert into public.restaurants (name, slug) values ('Com iFood', 'nt-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Sem iFood', 'nt-b') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values (r_a, u_a, 'OWNER'), (r_a, u_staff, 'STAFF'), (r_b, u_b, 'OWNER');
  insert into public.ifood_merchants (restaurant_id, merchant_id) values (r_a, 'm-nt');

  declare
    v_user uuid; v_expected boolean; v_name text;
  begin
    for v_user, v_expected, v_name in
      select * from (values (u_a, true, 'dono da loja ligada'), (u_staff, true, 'equipe da loja ligada'),
                            (u_b, false, 'dono de loja sem iFood'), (u_none, false, 'conta sem loja')) as t
    loop
      perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user, 'role', 'authenticated')::text, true);
      set local role authenticated;
      res := public.my_restaurant_uses_ifood();
      reset role;
      total := total + 1;
      if res is distinct from v_expected then fails := fails || format('%s: %s', v_name, res); end if;
    end loop;
  end;

  total := total + 1;
  if has_function_privilege('anon', 'public.my_restaurant_uses_ifood()', 'execute') then
    fails := fails || 'visitante executa a função'::text;
  end if;
  total := total + 1;  -- o vínculo em si continua fora do alcance dos membros
  if has_table_privilege('authenticated', 'public.ifood_merchants', 'select') then
    fails := fails || 'membro lê ifood_merchants'::text;
  end if;

  if array_length(fails, 1) is null then raise exception 'RESULTADO: OK | % verificacoes', total; end if;
  raise exception 'RESULTADO: FALHOU (%) | % | %', array_length(fails, 1), total, array_to_string(fails, E' \n ');
end $$;
