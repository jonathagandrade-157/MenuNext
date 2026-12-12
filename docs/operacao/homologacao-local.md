# Homologação local (Supabase local, sem nuvem)

Usada enquanto não há Supabase de homologação hospedado (o plano Free da organização não tem vaga; ver
`homologacao-plano.md`). Roda tudo na própria máquina: nenhum projeto, variável ou deploy externo é criado ou alterado.

## Serviços

`supabase start` (Supabase CLI 2.x + Docker) com `supabase/config.toml`:

| Serviço | Ligado | Para quê |
|---|---|---|
| Postgres 17 (`supabase/postgres`) | sim | banco com as migrations da produção (`supabase/migrations`) |
| Auth (GoTrue) | sim | usuários reais, login com senha, JWT |
| PostgREST + Kong | sim | API REST/RPC com RLS, igual à nuvem |
| Storage | sim | upload/remoção pela API do Storage, com as políticas do banco |
| Realtime, Studio, Inbucket, Edge Runtime, Analytics | não | não usados pelo MenuNext |

O seed automático da CLI fica desligado: o seed sintético tem travas próprias (`scripts/homologacao/seed-homologacao.sql`).

Se `public.ecr.aws` recusar o download das imagens, use o Docker Hub:
`SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io supabase start`.

## Comandos

```sh
supabase start                                              # aplica supabase/migrations (61 arquivos)
node scripts/homologacao/local-supabase.mjs all             # pendentes, suítes SQL, usuários, seed, isolamento
node scripts/homologacao/local-supabase.mjs reset --confirm-reset   # DESTRUTIVO, só o banco local
```

`local-supabase.mjs` lê URLs e chaves de `supabase status` e passa pelo portão `check-target.mjs` em modo local.
Nesse modo só são aceitos `127.0.0.1`, `localhost` e `::1`. O portão recusa:
- o ref da produção;
- qualquer `*.supabase.co`;
- qualquer outro host;
- a mistura com `HOMOLOG_SUPABASE_REF`.

O `reset` exige `--confirm-reset`. O seed e o reset sintéticos exigem a confirmação de sessão.

As pendentes (`supabase/pending/*.sql`) são aplicadas uma vez cada. O registro fica em
`homologacao_local.applied_pending`, um schema que só existe no banco local.

A senha dos 3 usuários sintéticos (`@homologacao.invalid`) é gerada na primeira execução e guardada em
`supabase/.temp/homologacao-local.json`, que é ignorado pelo git e só vale localmente.

## Diferença do Supabase real em relação ao laboratório

O Storage real bloqueia `DELETE` direto em `storage.objects` (gatilho `storage.protect_delete`). A API do Storage liga
`storage.allow_delete_query` e então apaga com o papel do usuário, sob RLS. O executor das suítes reproduz isso, e o
teste de isolamento confere a remoção também pela API real do Storage.

## O que continua exigindo um Supabase hospedado

- Rede real, TLS e domínio, com a Preview da Vercel apontando para a homologação.
- E-mail de confirmação e recuperação de senha (o SMTP local está desligado).
- Turnstile e geocodificação com chaves reais de teste (localmente ficam desligados ou simulados nos testes).
- Comportamento do pooler (Supavisor), limites e cotas do plano, backups e pausas automáticas.
