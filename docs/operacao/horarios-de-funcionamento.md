# Horário de funcionamento: regra única (vitrine e `create_order`)

Achados F02 e F11 da auditoria de 09/12/2026.

## Regra

Fonte de verdade na aplicação: `isWithinBusinessHours` em `src/lib/storeHours.ts`. A vitrine, a página de
produto, a sacola e o checkout chegam a ela por `computeStoreOpenState` (`src/lib/store.ts`).

| Situação | Comportamento |
|---|---|
| Fuso | Sempre o da loja. Enquanto `restaurants` não tem coluna de fuso, `America/Sao_Paulo` explícito. O TZ do servidor (UTC na Vercel) não interfere. |
| Período normal (10:00–23:00) | Aberta de 10:00:00 (inclusive) até 23:00:00 (exclusive). |
| Período que atravessa a meia-noite (sexta 18:00–02:00) | Aberta de sexta 18:00 até sábado 02:00 (exclusive). Depois da 00:00 vale o período do **dia anterior**; o período do próprio dia só começa na abertura dele. |
| Abertura igual ao fechamento | 24 horas a partir da abertura (00:00–00:00 = o dia todo). |
| Fechamento `24:00` | Fecha à meia-noite do próprio dia. |
| Dia sem período | Fechada (salvo a cauda de um período do dia anterior). |
| Loja sem períodos | Fechada. |
| Período inválido (dia fora de 0–6, horário fora de `HH:MM[:SS]`, abertura `24:00`) | Ignorado; nunca abre a loja. |
| Fuso inválido ou data inválida | Fechada (falha fechada), sem derrubar a página. |
| Loja pausada, encerrada ou rascunho | O status da loja vence o horário. |

Fuso por loja no futuro: `computeStoreOpenState(status, horarios, agora, fuso)` e `isWithinBusinessHours(..., fuso)`
já recebem o fuso; basta passar a coluna quando ela existir (e a mesma coluna para `_restaurant_open_at` no banco).

## Banco (`create_order`)

O `create_order` em produção já usa `America/Sao_Paulo`, mas consulta **só os períodos do dia atual**:

- sábado 01:00 com "sexta 18:00–02:00" e sábado fechado: recusa (`restaurant_closed`) com a loja aberta;
- sábado 01:00 com "sábado 18:00–02:00" e sexta fechada: aceita com a loja fechada.

Com a vitrine corrigida, as duas regras só divergem depois da meia-noite em lojas com período noturno. A correção do
banco está em `supabase/pending/20261212000000_store_open_hours_parity.sql`:

- cria `public._restaurant_open_at(restaurant_id, instante, fuso)` (interna, sem acesso pela API) com a mesma regra;
- troca no `create_order` **só** o bloco que calcula `v_is_open`, no mesmo padrão da migration `20261024030000`
  (aborta sem alterar nada se o trecho não aparecer exatamente uma vez).

**Não está em `supabase/migrations/` de propósito**: aquele diretório é o que já está aplicado em produção e o
laboratório do CI aplica tudo o que está lá. Ordem prevista:

1. aplicar na homologação e rodar `supabase/pending/tests/store_open_hours.sql` (41 verificações) e as suítes de
   `supabase/tests`;
2. com backup aprovado e autorização expressa, aplicar em produção e então mover o arquivo e o teste para
   `supabase/migrations/` e `supabase/tests/` no mesmo PR.

Rollback: guardar `pg_get_functiondef` de `create_order` antes de aplicar, reaplicar essa definição e
`drop function public._restaurant_open_at(uuid, timestamptz, text)`. Nada é gravado em tabela.

## Decisão: abertura igual ao fechamento = aberto 24 horas

**Decidido em 2026-12-12 pelo responsável pelo produto:** abertura igual ao fechamento continua significando **aberto 24
horas**. A regra não muda.

**Melhoria futura registrada (não implementada):** no painel de horários e no onboarding, uma opção explícita "Aberto 24
horas" por dia, gravada como `00:00–00:00`, e um aviso quando o lojista digitar abertura igual ao fechamento fora dessa
opção. Isso protege contra erro de digitação sem mudar a regra.

O histórico da análise que levou à decisão vem abaixo.

**Não é uma decisão nova.** Na `main` (`88d24e6`) esse já era o comportamento, nos dois lugares:

- App: `src/lib/store.ts` usava `closes > opens ? (agora >= abre && agora < fecha) : (agora >= abre || agora < fecha)`.
- Banco: `create_order` (`20261001030000_block_overdue_orders.sql`) usava a mesma expressão em SQL.

Com horários iguais, a condição caía no segundo ramo, que é sempre verdadeiro. Ou seja, a loja ficava aberta o dia todo.

O painel (`src/lib/actions/horarios.ts`, `src/lib/actions/onboarding.ts`) só exige que abertura e fechamento estejam
preenchidos, então o lojista consegue salvar horários iguais. O campo é `input type="time"`, que vai só até 23:59; por
isso `00:00–00:00` é hoje a única forma de cadastrar 24 horas pelo painel.

**O que muda de fato com F02/F11.** Antes, horários iguais abriam o *dia civil* inteiro (00:00–24:00 do dia cadastrado),
qualquer que fosse o horário digitado. Agora abrem 24 horas *a partir da abertura*. Os resultados por caso:

| Cadastro | Antes | Agora |
|---|---|---|
| Todos os dias 00:00–00:00 | sempre aberta | sempre aberta (idêntico) |
| Todos os dias X–X | sempre aberta | sempre aberta (idêntico) |
| Só sexta 00:00–00:00 | sexta inteira | sexta inteira (idêntico) |
| Só sexta 10:00–10:00 | sexta 00:00–24:00 (abria antes das 10:00) | sexta 10:00 até sábado 10:00 |

**Alternativas e impactos:**

| | "24 horas" (atual) | "fechado" |
|---|---|---|
| Lojas que já usam `00:00–00:00` para 24 h | Continuam abertas | **Passam a aparecer fechadas** e o `create_order` recusa pedidos, sem aviso ao lojista |
| Como cadastrar 24 h no painel | `00:00–00:00` | Não há forma exata: `00:00–23:59` deixa 1 minuto fechado por dia, e `24:00` não cabe no campo do painel |
| Erro de digitação (ex.: `18:00–18:00` querendo `18:00–23:00`) | Loja aberta 24 h sem querer (falha aberta) | Loja fechada sem querer (falha fechada) |
| Mudança necessária | Nenhuma | Alterar `storeHours.ts`, testes, a migration pendente (`_restaurant_open_at`), a validação do painel e comunicar aos lojistas. Antes disso, consultar na produção quantas lojas têm períodos com horários iguais; isso exige reativar a produção ou usar um backup, e depende de autorização |

A alternativa "fechado" foi descartada: deixaria fechadas as lojas que hoje usam `00:00–00:00` e não ofereceria forma
exata de cadastrar 24 horas pelo painel.

## Testes

- `src/lib/storeHours.test.ts` e `src/lib/store.test.ts`: datas fixas, comparação do mesmo conjunto de instantes com
  o processo em UTC, São Paulo, Tóquio e Los Angeles. Rodar também `TZ=UTC npx vitest run src/lib/storeHours.test.ts`
  e `TZ=America/Sao_Paulo npx vitest run src/lib/storeHours.test.ts`.
- `supabase/pending/tests/store_open_hours.sql`: mesmos instantes no banco, mais `create_order` de ponta a ponta
  (loja 24 h aceita; loja sem horário recusa com `restaurant_closed`). Só em banco isolado.
