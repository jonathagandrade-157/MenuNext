# Integração: ordem, migrations e rollback (JON-131)

Ensaio local com dados sintéticos. **Nada foi aplicado em produção nem em ambiente hospedado.** Não mesclar rascunhos em massa: cada passo abaixo exige autorização.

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
- `supabase/tests/cash_session_sales.sql`: a venda posterior entra num caixa novo; a venda "de antes da abertura" só é criada sem o F06.

## Rollback

Cada pendente tem um script em `supabase/pending/rollback/`, gerado e conferido por `scripts/homologacao/rollback.mjs`:

```
node scripts/homologacao/rollback.mjs conferir   # apaga o banco LOCAL; desfaz as pendentes uma a uma e compara o pg_dump
```

Ensaiado só no banco local: schema `public` idêntico em cada passo, e pendentes reaplicadas em seguida. Não cobre #16/#27 e não há rollback das migrations #13/#18 em `supabase/migrations/`.

Antes de desfazer em um ambiente com dados:

1. Backup confirmado (JON-117) e aplicativo de volta à versão anterior.
2. **Concluir ou cancelar os pedidos de iFood e de mesa.** Eles são preservados, mas depois do rollback não aceitam nem mudança de status. A consulta abaixo precisa voltar vazia:

```sql
select order_number, status from public.orders
 where (fulfillment_type = 'dine_in' or payment_method in ('tab', 'ifood') or channel is not null)
   and status not in ('delivered', 'picked_up', 'cancelled');
```

3. Aplicar os `.down.sql` na ordem **inversa** dos nomes, cada um numa transação.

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
