-- Conferência de contas antes da publicação (só leitura). Roteiro: docs/operacao/publicacao-pilha.md, passo 3.2.
-- A saída tem e-mails: guardar fora do repositório e mostrar só ao dono.
--
--   psql "$DATABASE_URL" -X -f scripts/operacao/conferir-contas.sql > <arquivo fora do repositório>
\set ON_ERROR_STOP on
begin transaction read only;

\echo '== contas sem linha de perfil'
select u.id, u.email, u.created_at, u.last_sign_in_at
  from auth.users u
 where not exists (select 1 from public.profiles p where p.user_id = u.id)
 order by u.created_at;

\echo '== contas com acesso de plataforma (o dono reconhece cada uma)'
select u.id, u.email, u.created_at, u.last_sign_in_at
  from public.profiles p
  join auth.users u on u.id = p.user_id
 where p.is_master
 order by u.created_at;

rollback;
