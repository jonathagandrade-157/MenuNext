-- MenuNext — PENDENTE DE HOMOLOGAÇÃO. NÃO APLICAR EM PRODUÇÃO.
--
-- Este arquivo fica em supabase/pending/ (e não em supabase/migrations/) de propósito: supabase/migrations é a
-- fonte de verdade do que JÁ está aplicado na produção, e o laboratório do CI aplica tudo o que está lá.
-- Ele só deve ser movido para supabase/migrations depois de aplicado e testado no projeto de homologação, e só
-- chega à produção com autorização expressa e backup aprovado (docs/operacao/horarios-de-funcionamento.md).
--
-- O QUE CORRIGE (achado F11 da auditoria de 09/12/2026, lado do banco)
--   create_order decide "aberto" olhando só os períodos do dia da semana ATUAL. Num período que atravessa a
--   meia-noite (sexta 18:00–02:00), sábado 01:00 era avaliado pelo período de SÁBADO: com sábado fechado o pedido
--   era recusado (restaurant_closed) com a loja ainda aberta; com sábado aberto e sexta fechada, era aceito.
--   A vitrine (src/lib/storeHours.ts) já segue a regra correta; sem esta migration as duas divergem só depois
--   da meia-noite.
--
-- REGRA (idêntica a isWithinBusinessHours em src/lib/storeHours.ts)
--   * relógio no fuso da loja (America/Sao_Paulo enquanto não houver fuso por loja);
--   * período normal: [abertura, fechamento) no próprio dia;
--   * período que atravessa a meia-noite ou com abertura = fechamento (24 h): começa no próprio dia e termina no
--     dia seguinte no horário de fechamento;
--   * abertura '24:00' é inválida e nunca abre a loja; dia sem período: fechado; sem períodos: fechado.
--
-- MUDANÇA EM create_order: como a migration 20261024030000, esta não carrega uma cópia da função. Ela troca, no
-- texto atual, SÓ o bloco que calcula v_is_open e aborta sem alterar nada se o bloco não aparecer exatamente uma
-- vez. A variável v_now_local continua declarada (sem uso) para não mexer em mais nada.
--
-- ROLLBACK: reaplicar a definição anterior de create_order (guardar pg_get_functiondef antes de aplicar) e
-- `drop function public._restaurant_open_at(uuid, timestamptz, text)`. A função nova não guarda dados.

create or replace function public._restaurant_open_at(
  p_restaurant_id uuid,
  p_at timestamptz,
  p_time_zone text default 'America/Sao_Paulo'
)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  with clock as (
    select extract(dow from (p_at at time zone p_time_zone))::smallint as dow,
           (p_at at time zone p_time_zone)::time as t
  )
  select coalesce(bool_or(
           case
             when bh.closes_at > bh.opens_at then
               bh.day_of_week = c.dow and c.t >= bh.opens_at and c.t < bh.closes_at
             else
               (bh.day_of_week = c.dow and c.t >= bh.opens_at)
               or (bh.day_of_week = (c.dow + 6) % 7 and c.t < bh.closes_at)
           end
         ), false)
    from clock c
    join public.business_hours bh
      on bh.restaurant_id = p_restaurant_id
     and bh.opens_at < time '24:00'
$$;

revoke all on function public._restaurant_open_at(uuid, timestamptz, text) from public, anon, authenticated;

comment on function public._restaurant_open_at(uuid, timestamptz, text) is
  'Interna: a loja está dentro do horário em p_at? Mesma regra de src/lib/storeHours.ts (inclui o período do dia anterior que atravessa a meia-noite).';

do $patch$
declare
  v_oid oid := 'public.create_order(text,text,text,text,text,jsonb,text,text,text,text,text,text,text,text,text,numeric,text,numeric,text)'::regprocedure;
  v_def text;
  v_from text;
  v_to text;
  v_n integer;
begin
  v_def := replace(pg_get_functiondef(v_oid), chr(13), '');

  v_from := replace($f$  v_now_local := (v_now at time zone 'America/Sao_Paulo')::time;

  select bool_or(
    case when bh.closes_at > bh.opens_at
      then v_now_local >= bh.opens_at and v_now_local < bh.closes_at
      else v_now_local >= bh.opens_at or v_now_local < bh.closes_at
    end
  ) into v_is_open
  from public.business_hours bh
  where bh.restaurant_id = v_restaurant.id
    and bh.day_of_week = extract(dow from (v_now at time zone 'America/Sao_Paulo'))::smallint;

  v_is_open := coalesce(v_is_open, false);
$f$, chr(13), '');

  v_to := $t$  -- Horário: mesma regra da vitrine (src/lib/storeHours.ts), inclusive a cauda do período do dia anterior.
  v_is_open := public._restaurant_open_at(v_restaurant.id, v_now, 'America/Sao_Paulo');
$t$;

  v_n := (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from);
  if v_n <> 1 then
    raise exception 'create_order mudou: bloco de horario aparece % vez(es) (esperado 1); nada foi alterado', v_n
      using errcode = '55000';
  end if;

  execute replace(v_def, v_from, v_to);
end
$patch$;
