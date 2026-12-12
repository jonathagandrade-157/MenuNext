# Plano executável da homologação do MenuNext

Escrito em 2026-12-12. **Nada aqui foi executado em recurso externo.** Nenhum projeto Supabase foi criado, nenhuma variável
da Vercel foi alterada, a produção (`zsqxaxqiyqbdljsiuoho`, pausada) não foi tocada. Cada passo marcado com 🔒 só roda
depois de autorização expressa do responsável pelo projeto.

Os scripts citados ficam em `scripts/homologacao/` e foram testados: os portões de alvo com Vitest, o seed e o reset num
PostgreSQL 16 local, com as 61 migrations, com e sem a migration pendente de horário.

## 1. Alvo

| Item | Proposta | Motivo |
|---|---|---|
| Nome do projeto Supabase | `menunext-homologacao` | Não se confunde com `MenuNext` (produção) nem com `onlycard-homologacao` (outro produto). |
| Organização | Vexo (`tkcuxsjjxyrgmfuuagsi`) | É onde está a produção. |
| Região | `us-east-1` | Igual à produção e à região de funções da Vercel (`iad1`): mesma latência e mesmo comportamento. |
| Postgres | 17 (padrão atual) | A produção usa 17.6 e o CI roda o laboratório SQL em PG17. |
| Senha do banco | gerada pelo painel, guardada só no gerenciador de senhas | Nunca vai para o repositório, chat ou log. |

**Cota e custo (precisa de decisão).** Consultado em 2026-12-12, só leitura: a organização está no plano Free com **2
projetos ativos** (`Vexo` e `onlycard-homologacao`) e `MenuNext` pausado. O plano Free costuma limitar 2 projetos ativos.
Criar um terceiro projeto ativo provavelmente exige uma destas opções:

1. pausar `onlycard-homologacao` ou `Vexo`, o que afeta outro produto e é um ambiente compartilhado;
2. passar a organização para um plano pago, o que gera custo;
3. criar a homologação em outra organização Free com cota livre (a Vercel continua apontando para ela pelas variáveis de Preview).

Não escolhi nenhuma. A opção é do responsável.

**Tentativa autorizada em 2026-12-12** (só criar, e só se fosse custo zero, sem upgrade e sem afetar nenhum projeto):

- A plataforma **recusou**: "you're at your limit of 2 active free projects". Nenhum projeto foi criado e nada foi cobrado.
  Vexo e onlycard-homologacao seguem ativos, MenuNext segue pausado.
- A conta tem uma única organização (Vexo, plano Free).
- Pela documentação oficial (Billing FAQ / Free Plan), o limite de 2 projetos ativos vale **por usuário, somando todas as
  organizações** em que ele é Owner ou Admin. Por isso criar outra organização Free com o mesmo usuário **não** resolve.

As saídas reais são estas, todas dependendo de decisão:

1. Pro na organização Vexo: tem custo; a página de planos mostra o valor.
2. Pausar um dos projetos ativos: afeta outro produto.
3. Organização Free cujo Owner/Admin seja outro usuário com cota livre.
4. Homologação sem projeto Supabase gerenciado: Supabase local (CLI + Docker) ou o laboratório SQL, sem Auth e Storage
   reais e sem Preview na Vercel apontando para ele.

## 2. Portões contra a produção

Qualquer comando que fale com um banco ou com o Auth passa por estas travas, nesta ordem:

1. **`check-target.mjs`** recusa (código 1) se `HOMOLOG_SUPABASE_REF` não existir, se for o ref da produção, ou se *qualquer*
   URL do ambiente apontar para outro projeto. As URLs conferidas são `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_URL`,
   `DATABASE_URL`, `POSTGRES_URL*` e `SUPABASE_DB_URL`. Só imprime refs, nunca senhas ou chaves.
2. **`apply-migrations.mjs` e `create-users.mjs`** chamam o mesmo portão antes de qualquer conexão. Os dois rodam em
   simulação por padrão e só gravam com `--apply`.
3. **`seed-homologacao.sql` e `reset-homologacao.sql`** recusam dentro do banco, sem gravar nada, se:
   - faltar `set menunext.homologacao = 'confirmada'` na mesma sessão;
   - existir usuário em `auth.users` com e-mail fora de `@homologacao.invalid` (a produção tem clientes reais, então o seed
     e o reset nunca passam lá);
   - existir loja fora do conjunto sintético (`lanchonete-teste`, `loja-z`).
4. **Regras de operação:**
   - as credenciais da homologação ficam num arquivo local só dela (`.env.homologacao.local`, coberto pelo `.gitignore`
     em `.env*`), carregado explicitamente com `set -a; . ./.env.homologacao.local; set +a`;
   - nunca use `.env.local` nem variáveis puxadas da Vercel de Production;
   - antes de cada sessão de trabalho, rode o portão e confira o ref impresso;
   - não use `supabase link`, `supabase db push`, `supabase db reset` nem `migration repair`: a CLI guarda o projeto
     vinculado e um comando no terminal errado atinge outro projeto.

Teste rápido do portão, sem rede:

```sh
HOMOLOG_SUPABASE_REF=zsqxaxqiyqbdljsiuoho NEXT_PUBLIC_SUPABASE_URL=https://zsqxaxqiyqbdljsiuoho.supabase.co \
  node scripts/homologacao/check-target.mjs   # RECUSADO: HOMOLOG_SUPABASE_REF é o ref da PRODUÇÃO. (código 1)
```

## 3. Sequência

| # | Passo | Comando ou ação | Onde grava |
|---|---|---|---|
| 1 🔒 | Criar o projeto Supabase | Painel (ou MCP `create_project`) com os dados da seção 1 | Supabase, novo projeto |
| 2 | Auth do projeto novo | Painel → Authentication: desligar "Allow new users to sign up" até o fim do seed; Site URL = URL de Preview | homologação |
| 3 | Credenciais locais | Copiar a URL, a anon key, a service role key e a connection string para `.env.homologacao.local`, mais `HOMOLOG_SUPABASE_REF=<ref novo>` | só local |
| 4 | Portão | `node scripts/homologacao/check-target.mjs` | nada |
| 5 🔒 | Migrations | `node scripts/homologacao/apply-migrations.mjs` (simulação), depois `--apply` | homologação |
| 6 🔒 | Migration pendente de horário | `node scripts/homologacao/apply-migrations.mjs --apply --resume-from=20261212000000_store_open_hours_parity.sql --with-pending` | homologação |
| 7 | Suítes SQL | `psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f supabase/tests/<suite>.sql` para cada suíte, mais `supabase/pending/tests/store_open_hours.sql`. Elas terminam com `RAISE` e desfazem os próprios dados; o esperado é `ERROR: RESULTADO: OK \| N verificacoes`. Rodam antes do seed. Só foram provadas no laboratório (PG16/PG17 com `scripts/checkout-lab/bootstrap.sql`); as de storage e de privilégios podem acusar diferenças próprias do Supabase real. Registre essas diferenças, não as "conserte" na homologação | nada fica gravado |
| 8 🔒 | Usuários sintéticos | `HOMOLOG_USER_PASSWORD=… node scripts/homologacao/create-users.mjs`, depois `--apply` | Auth da homologação |
| 9 🔒 | Seed | `psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -c "set menunext.homologacao = 'confirmada'" -f scripts/homologacao/seed-homologacao.sql` | homologação |
| 10 🔒 | Variáveis de Preview | Seção 5 | Vercel, alvo Preview |
| 11 | Deploy de Preview | Push da branch de trabalho; a Vercel gera a URL de Preview (não é produção) | Vercel Preview |
| 12 | Roteiro de testes | Seção 7 | homologação |

**Ordem das migrations.**

1. As 61 de `supabase/migrations/`, em ordem de nome (`20260909191417_initial_tenant_schema.sql` … `20261024050000_rate_limits.sql`).
2. `supabase/pending/20261212000000_store_open_hours_parity.sql` (F02/F11 no `create_order`).
3. Na fase seguinte, e só depois de autorizar a integração do PR #7: a migration 1 do checkout, o deploy do app e a
   migration 2, na ordem de `docs/operacao/homologacao.md` (PR #21).
4. Os PRs #16, #27 e #29 ficam fora desta fase.

**Reconciliação do histórico.** O banco de homologação nasce dos arquivos, então não herda a divergência de versões da
produção (`docs/migrations-reconciliacao.md`). Esse documento já provou que o banco reconstruído a partir dos arquivos é
idêntico à produção em colunas, constraints, índices, RLS, triggers, ACLs e funções. A única migration que existe só na
produção (`20261007165612_master_restaurants_fix_onboarding_step_cast`) já está embutida em
`20261007020000_master_restaurants.sql`.

Por isso a homologação **não** grava `supabase_migrations.schema_migrations`: o log do `apply-migrations.mjs` é o
registro. A Opção A da reconciliação (renomear arquivos para as versões da produção) continua pendente e independe da
homologação. Se for feita antes, a lista aplicada muda só de nome, não de conteúdo.

## 4. Seed sintético

O que `seed-homologacao.sql` cria (nenhum dado real; Pix desligado; sem WhatsApp, e-mail ou telefone de contato):

| Item | Lanchonete Teste (`lanchonete-teste`) | Loja Z (`loja-z`) |
|---|---|---|
| Membros | OWNER A (`owner-a@homologacao.invalid`), STAFF B (`staff-b@homologacao.invalid`, papel `STAFF`) | OWNER Z (`owner-z@homologacao.invalid`) |
| Horário (America/Sao_Paulo) | 10:00–23:00 todos os dias | 24 h (`00:00–24:00`, aceito pela regra antiga e pela nova) |
| Atendimento | Entrega (taxa fixa R$ 5) e retirada; pedido mínimo R$ 20 | Só retirada |
| Pagamento | Dinheiro e cartão | Dinheiro |
| Cardápio | Lanches: X-Burger Teste R$ 25 (adicionais: Bacon R$ 4, Queijo extra R$ 3; até 2). Bebidas: Refrigerante Teste R$ 6 | Produto Z R$ 10 |
| Cupom | `TESTE10`, 10%, mínimo R$ 20, até 100 usos | — |

Os usuários são criados pela Auth Admin API (`create-users.mjs`), porque o cadastro exige CPF/CNPJ válido no metadata. O
"Add user" do painel não envia esse dado e o trigger `handle_new_user` recusaria. Os documentos são CPFs de exemplo
públicos, os telefones são fictícios e o domínio `.invalid` não recebe e-mail.

A senha (`HOMOLOG_USER_PASSWORD`) é uma só para os 3 usuários, existe só na homologação e fica no gerenciador de senhas.

Validado no laboratório local (PG16), com estes resultados:

| Cenário | Resultado |
|---|---|
| sem a confirmação de sessão | recusado |
| com usuário de e-mail real | recusado, seed e reset |
| com loja desconhecida | recusado, seed e reset |
| seed repetido | recusado |
| seed limpo | OK |
| verificação (10 checagens) | OK: horários, membros, papel STAFF, cupom, ausência de Pix e contato, pedido anônimo na Loja Z aceito, STAFF B não vê pedido da Loja Z, OWNER Z vê o próprio pedido |
| reset | remove as 2 lojas e, em cascata, pedido, cardápio e horários; mantém os 3 usuários |
| novo seed | OK |
| com a migration pendente aplicada | seed e verificação OK |

## 5. Variáveis no alvo Preview da Vercel 🔒

Hoje as 22 variáveis do projeto `menunext` são só de Production e não há nenhuma de Preview. Proposta: criar **apenas no
alvo Preview**, com valores da homologação. Production não é tocada.

| Variável | Valor (origem) | Obrigatória |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | URL do projeto de homologação | sim |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon key da homologação | sim |
| `SUPABASE_SERVICE_ROLE_KEY` | service role da homologação (marcar como Sensitive) | sim |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` e `TURNSTILE_SECRET_KEY` | não criar: sem as duas, a verificação humana fica desligada (`src/lib/turnstile.ts`). Se for testar o Turnstile, use chaves de teste do Cloudflare e confira `TURNSTILE_ALLOWED_HOSTNAMES` | não |
| `ASAAS_ENV`, `ASAAS_API_KEY` | `sandbox` e chave do sandbox Asaas (nunca a de produção) | só para testar assinatura |
| `CRON_SECRET` | valor novo, diferente do de produção | opcional: cron da Vercel só roda em Production |
| `GOOGLE_MAPS_GEOCODING_API_KEY` | chave restrita, separada da de produção | só para taxa por km |
| `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_DSN` | vazio, ou DSN com ambiente `preview` | opcional |

Não criar em Preview: `MERCADOPAGO_*` de produção, `SENTRY_AUTH_TOKEN` e qualquer chave de produção. Na falta da variável,
a integração fica desligada, o que é o comportamento desejado.

Conferência depois de criar: `vercel env ls preview` (ou MCP `filter_project_envs`), olhando só os nomes. Na Preview, as
chamadas do navegador (DevTools → Network) devem ir para `<ref da homologação>.supabase.co`, nunca para o ref da
produção.

## 6. Limpeza e reinicialização

| Situação | Ação |
|---|---|
| Recomeçar os dados | `reset-homologacao.sql` seguido de `seed-homologacao.sql`, com o mesmo `set menunext.homologacao = 'confirmada'`. Não apaga usuários. |
| Usuários extras criados durante os testes (cadastro pela Preview com e-mail real) | O seed e o reset passam a recusar, de propósito. Apague esses usuários pelo painel de Auth da homologação e rode de novo. |
| Schema quebrado | Recriar o banco: painel → Database → reset do projeto de homologação (ou excluir e criar de novo), depois a sequência desde o passo 5. |
| Fim da homologação | Pausar ou excluir o projeto `menunext-homologacao` 🔒 e remover as variáveis de Preview 🔒. |

## 7. Roteiro mínimo de testes na Preview

1. Abrir `/loja/lanchonete-teste` às 12:30 e às 22:30 BRT: deve estar aberta; às 23:30 BRT, fechada (F02).
2. Mudar o horário para sexta 18:00–02:00 e abrir sábado à 01:00 BRT: a vitrine e o `create_order` devem mostrar aberta
   (F11, requer a migration pendente).
3. Pedido anônimo: X-Burger com bacon, cupom `TESTE10`, retirada em dinheiro.
4. Painel como OWNER A: o pedido aparece e muda de status.
5. Painel como STAFF B: vê os pedidos da Lanchonete Teste e não acessa configurações reservadas ao OWNER.
6. Isolamento: OWNER A e STAFF B não veem nada da Loja Z (URL direta e API); OWNER Z não vê a Lanchonete Teste.
7. Logs: nenhum dado real, nenhum segredo.

## 8. Rollback

| Passo | Como desfazer |
|---|---|
| Projeto criado | Pausar ou excluir `menunext-homologacao`. A produção não depende dele. |
| Migrations | Banco descartável: reset do projeto de homologação. A migration pendente também tem rollback próprio (cabeçalho do arquivo e `docs/operacao/horarios-de-funcionamento.md`). |
| Usuários | Excluir pelo painel de Auth da homologação. |
| Seed | `reset-homologacao.sql`. |
| Variáveis de Preview | Remover as variáveis do alvo Preview. A Production segue intacta porque nunca foi editada. |
| Deploy de Preview | Não promove para produção. Basta não promover; a URL de Preview pode ser removida. |
