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
node scripts/homologacao/local-supabase.mjs all             # tudo abaixo, nesta ordem
node scripts/homologacao/local-supabase.mjs pending         # supabase/pending/*.sql ainda não aplicadas
node scripts/homologacao/local-supabase.mjs suites          # supabase/tests + supabase/pending/tests (sempre desfeitas)
node scripts/homologacao/local-supabase.mjs users           # 3 usuários @homologacao.invalid pelo Auth real
node scripts/homologacao/local-supabase.mjs seed            # Lanchonete Teste + Loja Z
node scripts/homologacao/local-supabase.mjs isolation       # JWT real: REST, RLS e Storage entre lojas
node scripts/homologacao/local-supabase.mjs concurrency     # duas conexões reais: caixa (F06) e status (F12)
node scripts/homologacao/local-supabase.mjs integration     # Server Actions reais (src/integration/*.local.test.ts)
psql "<DB_URL local>" -X -A -t -q -f scripts/homologacao/f06-backfill.sql   # migração F06 sobre dados legados (ROLLBACK)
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

## Ensaios com o código real (`integration`)

`src/integration/checkout.local.test.ts` (F05) e `src/integration/e2e.local.test.ts` (roteiro completo) importam as
Server Actions de verdade. Só `next/headers`, `next/cache` e `next/navigation` são simulados; o cliente de sessão usa o
JWT emitido pelo GoTrue local. O comando:
- zera o contador de tentativas local e refaz o seed antes e depois;
- passa ao vitest um ambiente mínimo (URL/chaves locais e a senha local), sem `.env` da máquina;
- só aceita URL loopback (`localHarness.ts` confere de novo).

Na suíte normal (`npm test`) esses arquivos ficam pulados.

## Ordem de implantação das pendentes (quando houver ambiente hospedado)

| Ordem | Arquivo | Depende de |
|---|---|---|
| 1 | `20261212000000_store_open_hours_parity.sql` (F02/F11) | — |
| 2 | `20261212010000_checkout_counter_wrapper_and_flood_guard.sql` (F05, aditiva) | — |
| 3 | `20261212020000_cash_session_consistency.sql` (F06) | — |
| 4 | `20261212030000_advance_order_status_expected.sql` (F12, aditiva) | — |
| 5 | app desta branch no ar (PDV via `create_counter_order`, status esperado, limite falha fechado) | 2 e 4 |
| 6 | `20261212090000_revoke_public_checkout_rpcs.sql` (F05, revogação) | 5 |
| 7 | `20261212095000_drop_advance_order_status_v1.sql` (F12, remoção) | 5 |

Antes do passo 5 em produção, `TURNSTILE_SECRET_KEY` e `NEXT_PUBLIC_TURNSTILE_SITE_KEY` precisam existir: com
`VERCEL_ENV=production` e sem as duas chaves, o pedido público é recusado de propósito.

PR #13 (suprimento/sangria): a F06 já soma `_cash_movement_totals(sessão)` quando a função existir. Ao rebasear o PR #13,
ele deve manter a tabela e as RPCs de movimentação e **não** redefinir `cash_current`/`cash_close`. No saldo disponível
para sangria, deve usar `_cash_session_sales` no lugar de `_cash_totals`.

As suítes de `supabase/tests` rodam sobre produção + pendentes. Por isso as que vendem no balcão abrem o caixa antes e
as que avançam status passam o status esperado.

## Diferença do Supabase real em relação ao laboratório

O Storage real bloqueia `DELETE` direto em `storage.objects` (gatilho `storage.protect_delete`). A API do Storage liga
`storage.allow_delete_query` e então apaga com o papel do usuário, sob RLS. O executor das suítes reproduz isso, e o
teste de isolamento confere a remoção também pela API real do Storage.

## O que continua exigindo um Supabase hospedado

- Rede real, TLS e domínio, com a Preview da Vercel apontando para a homologação.
- E-mail de confirmação e recuperação de senha (o SMTP local está desligado).
- Turnstile e geocodificação com chaves reais de teste (localmente ficam desligados ou simulados nos testes).
- Comportamento do pooler (Supavisor), limites e cotas do plano, backups e pausas automáticas.
