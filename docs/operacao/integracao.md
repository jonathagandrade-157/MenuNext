# Integração: ordem, migrations e rollback (JON-131)

Ensaio local com dados sintéticos. **Nada foi aplicado em produção nem em ambiente hospedado.** Não mesclar rascunhos em massa: cada passo abaixo exige autorização.

**Atualização:** a ordem dos PRs e a publicação estão em [publicacao-pilha.md](publicacao-pilha.md), com o ensaio em [ensaio-integracao.md](ensaio-integracao.md). Daqui continua valendo o que trata dos dados antes de desfazer.

## Ordem dos PRs

1. Pilha, nesta ordem: #32 → #33 → #34 → #35 a #46 → #47 a #52.
2. Caixa (#13 e #18), por cima da pilha, usando esta branch e não as originais.

## Migrations

Ordem: `supabase/migrations/` e depois `supabase/pending/`, ambas por nome de arquivo. As pendentes precisam ser aplicadas **antes** de publicar o código que as usa.

Exceções que pedem duas etapas:

- F05: `20261212010000` pode ir antes do app; `20261212090000` (revoga o acesso anônimo) só depois do app novo no ar.
- F12: `20261212095000` (remove a função antiga) só depois do app novo no ar.

Quais migrations de `supabase/migrations/` já estão em produção não foi conferido (sem acesso autorizado). Conferir antes.

## Ajustes feitos para o caixa (#13/#18) conviver com o F06

- `20261105010000`: só redefine `cash_current`/`cash_close` quando o F06 não existe; o saldo para sangria usa as vendas da sessão quando o F06 existe.
- `20261224000000` (pendente nova): a lista de vendas do #18 usa a sessão, não o horário. Só se o #18 entrar.
- `20261225000000` (pendente nova, JON-231): só cria a função que lê o endereço da loja para a retirada. Sem ela o checkout funciona e pede para confirmar o endereço com a loja.
- `20261226000000` (pendente nova, TOTAL-CHECKOUT): move a regra de taxa, mínimo e frete grátis por bairro para uma função usada pelo `create_order` e pela tela, e recusa gravar um total diferente do mostrado ao cliente. Também dá à vitrine a resposta se há bairro com taxa própria. Sem ela o checkout de entrega não mostra taxa nem total fechado (avisa que a taxa será confirmada) e a vitrine continua mostrando a taxa padrão.
- `supabase/tests/cash_session_sales.sql`: a venda posterior entra num caixa novo; a venda "de antes da abertura" só é criada sem o F06.

## Rollback

Cada pendente tem um script em `supabase/pending/rollback/`, gerado e conferido por `scripts/homologacao/rollback.mjs`:

```
node scripts/homologacao/rollback.mjs conferir   # apaga o banco LOCAL; desfaz as pendentes uma a uma e compara o pg_dump
```

Ensaiado só no banco local: schema `public` idêntico em cada passo, e pendentes reaplicadas em seguida. Não cobre #16/#27 e não há rollback das migrations #13/#18 em `supabase/migrations/`.

### Antes de desfazer em um ambiente com dados

1. Backup confirmado (JON-117). Ele é a única cópia do que a reversão apaga.
2. Rodar a consulta, **ainda com as 23 pendentes aplicadas**, e guardar o arquivo:

```
psql "$DATABASE_URL" -f scripts/homologacao/antes-de-reverter.sql > antes-de-reverter.txt
```

Ela só lê e devolve duas listas:

| Na primeira lista | O que fazer antes | Se não fizer |
|---|---|---|
| Caixa aberto | Fechar | O dinheiro esperado perde as contas de mesa |
| Conta de mesa não fechada | Fechar no caixa | Não há mais como fechar |
| Pedido de mesa ou iFood em aberto | Concluir ou cancelar | Depois não aceita mudança de status (iFood pago em dinheiro ainda aceita) |
| Retirada agendada | Anotar o horário ou concluir | O horário combinado é apagado |
| Pagamento online pendente | Conferir no provedor | O registro da cobrança é apagado; um pagamento posterior não é reconhecido |
| Entrega com link de entregador | Avisar o entregador | O link para de funcionar |

A segunda lista são os caixas fechados, com os totais gravados e, em `total_se_desfizer_o_f06`, o que o histórico passaria a mostrar. **Se a consulta não puder ser esvaziada, adiar a reversão.**

3. Voltar o aplicativo à versão anterior.
4. Aplicar os `.down.sql` na ordem **inversa** dos nomes, cada um numa transação, só até a parada recomendada.

### Parada recomendada: não desfazer a `20261212020000`

Desfazer **apenas os arquivos com número maior que `20261212020000`**. Ficam aplicadas `20261212000000`, `20261212010000` e `20261212020000`.

- Os totais dos caixas já fechados continuam os gravados no fechamento, inclusive contas de mesa. Desfazendo a `20261212020000`, o histórico recalcula só com vendas de balcão: no teste, 3 vendas e R$ 75,00 viram 2 vendas e R$ 50,00.
- Com o aplicativo anterior (`main` `6696cbe`) sobre a parada, no banco local: venda no balcão, pedido do cliente, avanço até a conclusão, abrir e fechar caixa e histórico funcionaram.
- Reaplicar as pendentes a partir da parada funciona e não muda os totais gravados. A ligação dos pedidos antigos com mesas, e os demais dados apagados, não voltam.

Desfazer a `20261212020000` ou as anteriores só com um motivo específico contra o F05/F06 e com a segunda lista guardada.

Os dados das tabelas e colunas novas são apagados; o cabeçalho de cada script lista quais. Restrições que os dados já não cumprem ficam `NOT VALID`, com aviso.

## Obrigatório para o MVP x opcional

Proposta, a confirmar pelo dono:

- Antes de vender: F05, F06, F12 e a correção de horário (`20261212*`).
- Opcionais, cada um podendo esperar: `20261222*` e `20261223*` (recursos novos), caixa #13/#18.
- **Atenção:** o código da pilha é um só. Publicar parte das pendentes exige conferir, recurso por recurso, que a tela se esconde sem a migration; isso não foi ensaiado para todos.

## PRs soltos fora deste ensaio

| PR | Situação (teste de junção local, só texto) |
|----|---------------------------------------------|
| #9, #15, #19 (estoque) e #14 (suporte) | conflito só em `ownerGuard.test.ts`; suítes não rodadas |
| #16 e #27 (variantes) | não integrar por decisão do dono. Ensaio local: código passa; dois testes SQL precisam se adaptar ao F05/F06 |
| #25 (MFA master) | sem conflito de texto; suítes não rodadas |
| #29 (Pix automático) | conflito em 5 arquivos; não integrar antes de homologar |
