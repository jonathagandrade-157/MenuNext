-- MenuNext — JON-224: limpeza de dados vencidos (pendente 20261230000000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

create function pg_temp.recusa(q text) returns text language plpgsql as $f$
begin
  execute q;
  return 'ok';
exception when others then
  return sqlstate;
end $f$;

do $$
declare
  r_a uuid; r_b uuid; res jsonb; hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  fails text[] := '{}'; total int := 0;
begin
  -- o que já houvesse vencido no banco sai antes, para as contagens abaixo serem exatas
  perform public.purge_expired_data();
  -- duas lojas sem movimento nenhum: nada aqui passa pelas funções que limpam de carona
  insert into public.restaurants (name, slug) values ('Parada A', 'pv-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Parada B', 'pv-loja-b') returning id into r_b;

  insert into public.cart_reminders (restaurant_id, phone, phone_hash, created_at) values
    (r_a, '11988880001', 'a-25h', now() - interval '25 hours'),
    (r_b, '11988880002', 'b-30d', now() - interval '30 days'),
    (r_a, '11988880003', 'a-23h', now() - interval '23 hours'),
    (r_a, null, 'a-91d', now() - interval '91 days'),
    (r_b, '11988880004', 'b-91d', now() - interval '91 days'),
    (r_b, null, 'b-89d', now() - interval '89 days');
  insert into public.cart_optouts (restaurant_id, phone_hash, created_at) values (r_a, 'recusa', now() - interval '400 days');
  insert into public.funnel_events (restaurant_id, session_id, step, day) values
    (r_a, gen_random_uuid(), 'visit', hoje - 91), (r_b, gen_random_uuid(), 'visit', hoje - 200),
    (r_a, gen_random_uuid(), 'visit', hoje - 90), (r_b, gen_random_uuid(), 'visit', hoje);
  insert into public.rate_limits (bucket, window_start, hits) values
    ('pv:velha', now() - interval '25 hours', 1), ('pv:atual', now() - interval '23 hours', 1);

  res := public.purge_expired_data();
  total := total + 1; if res <> '{"cart_phones": 2, "cart_reminders": 2, "funnel_events": 2, "rate_limits": 1}'::jsonb then fails := fails || ('contagens: ' || res::text); end if;
  total := total + 1; if (select string_agg(phone_hash, ',' order by phone_hash) from public.cart_reminders where restaurant_id in (r_a, r_b)) <> 'a-23h,a-25h,b-30d,b-89d' then fails := fails || 'linhas do lembrete'::text; end if;
  total := total + 1; if (select string_agg(phone_hash, ',') from public.cart_reminders where restaurant_id in (r_a, r_b) and phone is not null) <> 'a-23h' then fails := fails || 'telefone no prazo ou vencido'::text; end if;
  total := total + 1; if not exists (select 1 from public.cart_optouts where restaurant_id = r_a) then fails := fails || 'a recusa não vence'::text; end if;
  total := total + 1; if (select count(*) from public.funnel_events where restaurant_id in (r_a, r_b)) <> 2 then fails := fails || 'funil no prazo'::text; end if;
  total := total + 1; if (select string_agg(bucket, ',') from public.rate_limits where bucket like 'pv:%') <> 'pv:atual' then fails := fails || 'limitador'::text; end if;

  res := public.purge_expired_data();
  total := total + 1; if res <> '{"cart_phones": 0, "cart_reminders": 0, "funnel_events": 0, "rate_limits": 0}'::jsonb then fails := fails || ('segunda vez: ' || res::text); end if;

  -- lote limitado: cada chamada apaga no máximo N de cada tipo, e a seguinte continua
  insert into public.cart_reminders (restaurant_id, phone, phone_hash, created_at)
    select r_a, '11988880005', 'lote-' || i, now() - interval '30 hours' from generate_series(1, 3) i;
  insert into public.funnel_events (restaurant_id, session_id, step, day)
    select r_a, gen_random_uuid(), 'visit', hoje - 120 from generate_series(1, 3);
  res := public.purge_expired_data(2);
  total := total + 1; if res <> '{"cart_phones": 2, "cart_reminders": 0, "funnel_events": 2, "rate_limits": 0}'::jsonb then fails := fails || ('lote 1: ' || res::text); end if;
  res := public.purge_expired_data(2);
  total := total + 1; if res <> '{"cart_phones": 1, "cart_reminders": 0, "funnel_events": 1, "rate_limits": 0}'::jsonb then fails := fails || ('lote 2: ' || res::text); end if;
  total := total + 1; if pg_temp.recusa('select public.purge_expired_data(0)') <> '22023' or pg_temp.recusa('select public.purge_expired_data(null)') <> '22023'
    or pg_temp.recusa('select public.purge_expired_data(10001)') <> '22023' then fails := fails || 'limite inválido'::text; end if;

  set local role anon;
  total := total + 1; if pg_temp.recusa('select public.purge_expired_data()') <> '42501' then fails := fails || 'anônimo executa'::text; end if;
  set local role authenticated;
  total := total + 1; if pg_temp.recusa('select public.purge_expired_data()') <> '42501' then fails := fails || 'logado executa'::text; end if;
  set local role service_role;
  total := total + 1; if pg_temp.recusa('select public.purge_expired_data()') <> 'ok' then fails := fails || 'servidor não executa'::text; end if;
  reset role;

  if fails = '{}' then raise exception 'RESULTADO: OK | % verificacoes', total;
  else raise exception 'RESULTADO: FALHOU (%) | %: %', array_length(fails, 1), total, array_to_string(fails, '; ');
  end if;
end $$;
