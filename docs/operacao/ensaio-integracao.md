# Ensaio da integração da pilha (JON-131 e JON-117)

Ensaio em banco local, com dados sintéticos. **Nada foi aplicado em produção ou em ambiente hospedado, e nenhum PR foi mesclado no GitHub.**
Este arquivo guarda os resultados; o que ainda não aparece aqui não foi feito.

## 1. Mapa

`main` em `10e62ea`. São 35 PRs abertos, todos rascunho, numa cadeia única. A ordem de integração é a da tabela. Em cada linha a base é a branch da linha de cima e a ponta contém a ponta anterior. Não há PR aberto fora da cadeia.

| # | PR | Branch | SHA | Base |
|---|----|--------|-----|------|
| 1 | #32 | `sprint1-pos-auditoria-jqekxh` | `ca18b99` | `main` |
| 2 | #33 | `sprint2-f05-f06-f12-local` | `cbc2f3b` | `sprint1-pos-auditoria-jqekxh` |
| 3 | #34 | `claude/jon-11-jornada` | `be437d9` | `sprint2-f05-f06-f12-local` |
| 4 | #35 | `claude/jon-200-pausar-item` | `1c223ac` | `claude/jon-11-jornada` |
| 5 | #36 | `claude/jon-201-prazo-pico` | `1e9ac13` | `claude/jon-200-pausar-item` |
| 6 | #37 | `claude/jon-202-repetir-pedido` | `6e032dd` | `claude/jon-201-prazo-pico` |
| 7 | #38 | `claude/jon-203-pwa` | `cfb9252` | `claude/jon-202-repetir-pedido` |
| 8 | #39 | `claude/jon-205-mesa-qr` | `caec3b8` | `claude/jon-203-pwa` |
| 9 | #40 | `claude/jon-206-agendamento` | `1292d6a` | `claude/jon-205-mesa-qr` |
| 10 | #41 | `claude/jon-207-fidelidade` | `1080c40` | `claude/jon-206-agendamento` |
| 11 | #42 | `claude/jon-208-avaliacao` | `520a98e` | `claude/jon-207-fidelidade` |
| 12 | #43 | `claude/jon-209-entregador` | `e1d9e20` | `claude/jon-208-avaliacao` |
| 13 | #44 | `claude/jon-210-funil` | `27b08d9` | `claude/jon-209-entregador` |
| 14 | #45 | `claude/jon-211-kds-estacoes` | `e7555ce` | `claude/jon-210-funil` |
| 15 | #46 | `claude/jon-212-custo-prato` | `99ffe97` | `claude/jon-211-kds-estacoes` |
| 16 | #47 | `claude/jon-213-totem` | `c129c59` | `claude/jon-212-custo-prato` |
| 17 | #48 | `claude/jon-214-cartao-online` | `211ee18` | `claude/jon-213-totem` |
| 18 | #49 | `claude/jon-215-whatsapp-status` | `9c83ef0` | `claude/jon-214-cartao-online` |
| 19 | #50 | `claude/jon-216-carrinho` | `6172220` | `claude/jon-215-whatsapp-status` |
| 20 | #51 | `claude/jon-218-ifood` | `aedfe8d` | `claude/jon-216-carrinho` |
| 21 | #52 | `claude/jon-11-primeiro-pedido` | `4731a30` | `claude/jon-218-ifood` |
| 22 | #53 | `claude/jon-131-integracao-caixa` | `8dd54a4` | `claude/jon-11-primeiro-pedido` |
| 23 | #54 | `claude/jon-131-rollback` | `4b89ebe` | `claude/jon-131-integracao-caixa` |
| 24 | #64 | `claude/jon-231-retirada` | `b4289e8` | `claude/jon-131-rollback` |
| 25 | #65 | `claude/total-checkout` | `ce6539f` | `claude/jon-231-retirada` |
| 26 | #66 | `claude/total-checkout-2` | `f6eb5e8` | `claude/total-checkout` |
| 27 | #67 | `claude/pedido-unico` | `5e12805` | `claude/total-checkout-2` |
| 28 | #68 | `claude/jon-199-importar-cardapio` | `3906e4a` | `claude/pedido-unico` |
| 29 | #69 | `claude/jon-221-frete-vitrine` | `1749861` | `claude/jon-199-importar-cardapio` |
| 30 | #71 | `claude/painel-360` | `e7e27e9` | `claude/jon-221-frete-vitrine` |
| 31 | #72 | `claude/jon-225-recursos-por-loja` | `4c76ca2` | `claude/painel-360` |
| 32 | #73 | `claude/jon-224-limpeza-vencidos` | `aedd954` | `claude/jon-225-recursos-por-loja` |
| 33 | #74 | `claude/jon-204-meio-a-meio` | `81f46f5` | `claude/jon-224-limpeza-vencidos` |
| 34 | #75 | `claude/jon-31-convites` | `f77b825` | `claude/jon-204-meio-a-meio` |
| 35 | #76 | `claude/jon-28-cupons` | `fba7041` | `claude/jon-31-convites` |

- O topo (#76) não tem a `main` `10e62ea` como ancestral, mas tem o mesmo conteúdo: a correção de #70 está em `6799e50`, com o mesmo patch.
- Migrations: `main` tem 61. O topo acrescenta 2 em `supabase/migrations/` (`20261105010000_cash_movements`, `20261106000000_cash_session_sales`, que são as mais novas da pasta) e 31 em `supabase/pending/` (a `20270103000000_profiles_server_insert` entrou depois do topo, na #78). Não há data nem nome repetido e toda pendente tem rollback.

## 2. Merge simulado

Numa branch local descartada depois, os 35 PRs foram mesclados em ordem (`--no-ff`) sobre `origin/main`: nenhum conflito. A árvore final é idêntica (`4a828eac`) à do topo da #76 e à do topo com a `main` trazida.

Nessa árvore: `npm ci`, `tsc`, lint, build e `npm audit --audit-level=high` sem erro; Vitest 1284 aprovados e 55 pulados (dependem de banco).

## 3 e 4. Migração com dados, cópia, restauração e rollbacks

```
node scripts/homologacao/ensaio-integracao/ensaio.mjs --confirm-reset   # apaga o banco LOCAL
```

O que o ensaio mostrou:

- **Defeito corrigido:** a `20261212020000` mudava `updated_at` em 4.488 pedidos antigos de balcão ao ligá-los ao caixa. Depois da correção, as 39 tabelas antigas, as somas e o relatório de caixa dos donos ficam idênticos.
- **Bloqueios:** 33 migrations em 2 a 3 s com 30 mil pedidos. `orders` fica bloqueada para leitura e escrita em várias delas; cada transação é curta. O volume real não é conhecido, então o tempo real também não.
- **Restauração:** o destino precisa do esquema `extensions` com `pgcrypto` e `uuid-ossp`. Na imagem local do Supabase, o `pg_restore` completo (com `auth` e `storage`) só funcionou como superusuário, que não existe num projeto Supabase. Sem superusuário, o que funcionou foi: projeto novo, migrations da `main` e **só os dados** de `public`, `auth.users` e `auth.identities`.
- **Fora da cópia:** os arquivos do Storage (logo, capa, fotos) não estão no banco. Têm script próprio (`scripts/backup/backup-storage.mjs`), não exercitado aqui.
- **Rollback:** a tabela abaixo diz o que cada um apaga quando já existe dado novo. Desfazer a `20261212020000` reduz o total de um caixa já fechado (a conta de mesa some).

Depois da correção da migration: rollback das 31 pendentes com o esquema idêntico em cada passo; suítes SQL e ensaio de concorrência (39 verificações) sem falha.

Saída do ensaio:

#### Estado da main com dados sintéticos
lojas 4, pedidos 30000, itens 60000, histórico 26072, caixas 244 (4 abertos), assinaturas 4, contas sem documento 1
migrations que faltam sobre a main: 33

#### Cópia de segurança
cópia cifrada feita em 1475 ms pelo papel somente leitura, 6854902 bytes

#### Aplicação das migrations (uma transação cada)
| Migration | ms | Tabelas com leitura e escrita bloqueadas | Só escrita bloqueada |
|---|---|---|---|
| `20261105010000_cash_movements` | 81 | - | auth.users, cash_sessions, restaurants |
| `20261106000000_cash_session_sales` | 68 | - | - |
| `20261212000000_store_open_hours_parity` | 67 | - | - |
| `20261212010000_checkout_counter_wrapper_and_flood_guard` | 111 | orders | - |
| `20261212020000_cash_session_consistency` | 412 | cash_sessions, orders | auth.users, order_status_history, restaurants |
| `20261212030000_advance_order_status_expected` | 65 | - | - |
| `20261212090000_revoke_public_checkout_rpcs` | 63 | - | - |
| `20261212095000_drop_advance_order_status_v1` | 66 | - | - |
| `20261222000000_delivery_delay` | 74 | orders | restaurants |
| `20261222010000_repeat_order` | 79 | - | - |
| `20261222020000_table_orders` | 153 | orders | auth.users, cash_sessions, restaurants |
| `20261222030000_scheduled_pickup` | 111 | orders | restaurants |
| `20261222040000_loyalty` | 103 | orders | restaurants |
| `20261222050000_order_reviews` | 69 | - | orders, restaurants |
| `20261223000000_courier` | 85 | orders | restaurants |
| `20261223010000_order_funnel` | 72 | - | restaurants |
| `20261223020000_kds_stations` | 78 | categories, order_items, orders | - |
| `20261223030000_kiosk` | 71 | restaurant_tables, table_bills | - |
| `20261223040000_online_payments` | 96 | orders | restaurants |
| `20261223050000_whatsapp_notices` | 75 | orders | - |
| `20261223060000_cart_reminders` | 79 | - | orders, restaurants |
| `20261223070000_ifood` | 146 | orders | restaurants |
| `20261224000000_cash_session_sales_by_session` | 63 | - | - |
| `20261225000000_public_pickup_address` | 62 | - | - |
| `20261226000000_checkout_quote` | 87 | - | orders |
| `20261227000000_menu_import` | 69 | - | products, restaurants |
| `20261228000000_delivery_lookup` | 67 | - | - |
| `20261229000000_restaurant_features` | 76 | - | restaurants |
| `20261230000000_purge_expired_data` | 69 | - | - |
| `20261231000000_half_and_half` | 108 | order_items | categories, restaurants |
| `20270101000000_team_invites` | 64 | - | - |
| `20270102000000_counter_expected_total` | 61 | - | - |
| `20270103000000_profiles_server_insert` | 60 | profiles | - |
total: 3010 ms para 33 migrations

dados antigos (39 tabelas, somas e relatório de caixa de 4 donos): idênticos antes e depois

#### Restauração em banco vazio
integridade do arquivo pelo manifesto: ok
restauração: ok, 1051 objetos, 2270 ms (decifrar, restaurar e post-restore.sql)
linha a linha contra a origem: idêntico
estrutura (fingerprint.sql): 8 de 10 itens iguais; diferentes: grants_funcoes, privilegios_padrao
permissões de tabelas e funções de public (anon, authenticated, service_role, PUBLIC): 676 na origem, 0 só na origem, 0 só na cópia

#### Rollbacks, do mais novo ao mais antigo, com dados novos gravados
| Rollback | Perde | Altera linhas que continuam |
|---|---|---|
| `20270103000000_profiles_server_insert` | - | - |
| `20270102000000_counter_expected_total` | - | - |
| `20270101000000_team_invites` | - | - |
| `20261231000000_half_and_half` | tabela category_half_rules (1), order_items.flavor_ids (1) | - |
| `20261230000000_purge_expired_data` | - | - |
| `20261229000000_restaurant_features` | tabela restaurant_features (1) | - |
| `20261228000000_delivery_lookup` | - | - |
| `20261227000000_menu_import` | tabela menu_import_keys (1) | - |
| `20261226000000_checkout_quote` | - | - |
| `20261225000000_public_pickup_address` | - | - |
| `20261224000000_cash_session_sales_by_session` | - | - |
| `20261223070000_ifood` | tabela ifood_events (1), tabela ifood_merchants (1), tabela ifood_orders (1), orders.channel (1), orders.channel_reference (1) | - |
| `20261223060000_cart_reminders` | tabela cart_optouts (1), tabela cart_reminders (1) | - |
| `20261223050000_whatsapp_notices` | orders.whatsapp_opt_in_at (1), tabela whatsapp_notices (1) | - |
| `20261223040000_online_payments` | tabela order_payments (1), orders.online_payment_status (1), tabela payment_events (1) | - |
| `20261223030000_kiosk` | restaurant_tables.is_kiosk (1) | - |
| `20261223020000_kds_stations` | categories.station (1), order_items.station (1), orders.stations_done (1) | - |
| `20261223010000_order_funnel` | tabela funnel_events (1) | - |
| `20261223000000_courier` | tabela courier_runs (1), orders.courier_run_id (1), orders.courier_name (1) | - |
| `20261222050000_order_reviews` | tabela order_reviews (1) | - |
| `20261222040000_loyalty` | tabela loyalty_cards (1), tabela loyalty_settings (1), orders.loyalty_card_id (1), orders.loyalty_discount (1) | - |
| `20261222030000_scheduled_pickup` | orders.scheduled_for (1), orders.scheduled_until (1), orders.kitchen_at (1), tabela scheduling_settings (1) | - |
| `20261222020000_table_orders` | orders.table_id (2), orders.table_bill_id (2), orders.table_label (2), tabela restaurant_tables (3), tabela table_bills (3) | - |
| `20261222010000_repeat_order` | - | - |
| `20261222000000_delivery_delay` | tabela restaurant_delays (1) | - |
| `20261212095000_drop_advance_order_status_v1` | - | - |
| `20261212090000_revoke_public_checkout_rpcs` | - | - |
| `20261212030000_advance_order_status_expected` | - | - |
| _parada recomendada: até aqui, relatório de caixa_ | vendas 18640.00 -> 18640.00, pedidos 377.00 -> 377.00 | |
| `20261212020000_cash_session_consistency` | tabela cash_cancellations (1), cash_sessions.frozen_orders_count (241), cash_sessions.frozen_total_sales (241), cash_sessions.frozen_cash_sales (241), cash_sessions.frozen_pix_sales (241), cash_sessions.frozen_card_sales (241), cash_sessions.frozen_supplies (241), cash_sessions.frozen_withdrawals (241), orders.cash_session_id (425) | - |
| `20261212010000_checkout_counter_wrapper_and_flood_guard` | - | - |
| `20261212000000_store_open_hours_parity` | - | - |

depois de desfazer tudo, relatório de caixa: vendas 18640.00 -> 18600.00, pedidos 377.00 -> 376.00

#### Recuperação num projeto novo, como postgres (sem superusuário)
projeto novo com as migrations da main + só os dados (public, auth.users, auth.identities): 1985 ms
linha a linha contra a origem: diferente
- tabela storage.buckets: 1 -> 1 linhas, conteúdo diferente
registro do bucket sem as datas de criação e alteração: idêntico

## 5. Janela de publicação: app e banco de versões diferentes

```
node scripts/homologacao/ensaio-integracao/versoes.mjs --confirm-reset --main-dir <cópia da main compilada>
```

Bancos: `main` (só as migrations da `main`), `janela` (todas menos `20261212090000` e `20261212095000`) e `final` (todas).

| App | Banco | cardápio | pedido do cliente (entrega) | login | painel: ver e avançar pedido | balcão: abrir caixa e vender | cadastro de loja nova |
|---|---|---|---|---|---|---|---|
| `main` | `main` (hoje) | ok | ok | ok | ok | ok | ok |
| `main` | `janela` | ok | ok | ok | ok | ok | ok |
| novo | `janela` | ok | ok | ok | ok | ok | ok |
| novo | `final` (destino) | ok | ok | ok | ok | ok | ok |
| `main` | `final` | ok | ok | ok | **falha** | **falha** | ok |
| novo | `main` | ok | ok | ok | **falha** | **falha** | ok |

- A ordem segura é: banco até `janela`, depois o app novo, depois as duas migrations restantes. Em nenhum passo dessa ordem um fluxo parou.
- Publicar o app novo antes das migrations para o painel e o balcão.
- Voltar o app para a `main` depois das duas últimas migrations também para os dois. Antes de voltar o app, desfazer essas duas.
- Repetido com a `20270103000000` no banco: `main` com `janela`, `main` com `final` e novo com `final` deram o mesmo resultado. Com o app da `main`, login e cadastro de loja nova continuam funcionando.

Qual das duas quebra o quê, com o app da `main`:

| App | Banco | painel: ver e avançar pedido | balcão: abrir caixa e vender |
|---|---|---|---|
| `main` | `janela` + `20261212090000` | ok | **falha** |
| `main` | `janela` + `20261212095000` | **falha** | ok |

Não cobertos aqui: pedido do cliente com o anti-robô ligado, envio de e-mail, pagamento online, iFood e WhatsApp.

## Restauração sem superusuário, com os arquivos

```
node scripts/homologacao/ensaio-integracao/restauracao.mjs --confirm-reset --main-dir <cópia da main compilada>
```

Origem: 6 lojas, 30 mil pedidos, 8 contas, 5 imagens sintéticas. Cópia do banco (`backup-db.mjs`, papel somente leitura) e do Storage (`backup-storage.mjs`), "projeto novo" com as migrations da `main`, `restore-data.mjs` e `restore-storage.mjs`.

- Destino com dados: recusado.
- Banco: 38 tabelas, cerca de 128 mil linhas, 2,5 s; conteúdo de `public` e das três tabelas de `auth` idêntico, linha a linha.
- Arquivos: 5 de 5 com o mesmo SHA-256, também pelo endereço público. As tabelas não guardam o endereço do projeto, então um projeto novo não quebra as imagens.
- No app: login com a senha antiga, pedido novo com o número seguinte (3 → 4), painel abre com ele, e avançar um pedido grava uma linha de histórico.

## Ida e volta do registro (`migrar-pilha.sh`)

Banco no estado da `main` (61 versões registradas), conexão sem senha na URL:

| Passo | Resultado | Versões registradas |
|---|---|---|
| `estado` | 33 faltando | 61 |
| `primeiro` | 1 arquivo; repetir não faz nada | 62 |
| `janela` com uma leitura aberta em `orders` | parou em `20261212010000` por `lock_timeout`, sem registro desse arquivo | 65 |
| `janela` repetida | 27 arquivos | 92 |
| `restantes` | 2 arquivos | 94 |
| `janela` outra vez | nada a aplicar | 94 |
| `desfazer restantes` e `restantes` | 2 desfeitas e reaplicadas | 92 → 94 |
| `desfazer 20261212020000` | 27 desfeitas; ficam ela, as anteriores e a do `primeiro` | 67 |
| `desfazer 20261106000000` | 3 desfeitas; fica a do `primeiro`; repetir não faz nada | 64 |
| `desfazer primeiro` | 1 desfeita | 63 |
| `primeiro`, `janela` e `restantes` | reaplicadas | 94 |

- O esquema `public` depois de desfazer tudo, inclusive a do `primeiro`, tem as mesmas linhas de `main` + os dois arquivos de `supabase/migrations/` (só a ordem de duas concessões muda).
- App da `main` sobre o banco da `main` com só a do `primeiro`: os seis fluxos da seção 5 passam.
- O esquema aplicado pelo script é idêntico ao aplicado em ordem de versão pelas suítes.
- `supabase db push --dry-run`, com os arquivos pendentes copiados para `supabase/migrations/` numa pasta à parte, responde que o banco está em dia: o Supabase CLI reconhece o registro.

## Consulta de horário

Testada numa tabela temporária: três pedidos numa sexta às 12h, um numa quinta às 20h e um de 40 dias atrás. A grade tem as 24 linhas por 7 dias, com zero nas horas sem pedido e o antigo fora.
