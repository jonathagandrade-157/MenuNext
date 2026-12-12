-- Reinicialização da HOMOLOGAÇÃO: apaga as lojas sintéticas e tudo que pende delas (pedidos, cardápio, horários,
-- membros, cupons) por ON DELETE CASCADE. NÃO apaga usuários do Auth (o seed reaproveita os 3 sintéticos).
-- NUNCA rodar na produção.
--
--   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -c "set menunext.homologacao = 'confirmada'" -f scripts/homologacao/reset-homologacao.sql
--
-- Travas iguais às do seed: confirmação da sessão; só e-mails @homologacao.invalid em auth.users; nenhuma loja fora
-- do conjunto sintético. Se qualquer trava falhar, nada é apagado.
\set ON_ERROR_STOP on
begin;

do $reset$
declare
  synthetic_slugs constant text[] := array['lanchonete-teste', 'loja-z'];
  removed integer;
begin
  if coalesce(current_setting('menunext.homologacao', true), '') <> 'confirmada' then
    raise exception 'RECUSADO: rode antes, na mesma sessão: set menunext.homologacao = ''confirmada'';';
  end if;
  if exists (select 1 from auth.users where email is null or lower(email) not like '%@homologacao.invalid') then
    raise exception 'RECUSADO: há usuários com e-mail fora de @homologacao.invalid; este banco não é a homologação.';
  end if;
  if exists (select 1 from public.restaurants where slug <> all (synthetic_slugs)) then
    raise exception 'RECUSADO: há lojas fora do conjunto sintético; reset recusado para não apagar dado desconhecido.';
  end if;

  delete from public.restaurants where slug = any (synthetic_slugs);
  get diagnostics removed = row_count;
  raise notice 'RESET OK: % loja(s) sintética(s) removida(s).', removed;
end
$reset$;

commit;
