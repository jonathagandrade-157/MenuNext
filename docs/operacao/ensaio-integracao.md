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
- Migrations: `main` tem 61. O topo acrescenta 2 em `supabase/migrations/` (`20261105010000_cash_movements`, `20261106000000_cash_session_sales`, que são as mais novas da pasta) e 30 em `supabase/pending/`. Não há data nem nome repetido e toda pendente tem rollback.

## 2. Merge simulado

Numa branch local descartada depois, os 35 PRs foram mesclados em ordem (`--no-ff`) sobre `origin/main`: nenhum conflito. A árvore final é idêntica (`4a828eac`) à do topo da #76 e à do topo com a `main` trazida.

Nessa árvore: `npm ci`, `tsc`, lint, build e `npm audit --audit-level=high` sem erro; Vitest 1284 aprovados e 55 pulados (dependem de banco).
