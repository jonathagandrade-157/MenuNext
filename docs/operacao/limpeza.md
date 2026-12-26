# Limpeza de dados vencidos (JON-224) — rota pronta, **agendamento desligado**

`GET /api/cron/purge-expired` com `Authorization: Bearer <CRON_SECRET>`. Vale para todas as lojas e responde só
quantidades. Rodar de novo não muda nada.

Cada ida ao banco apaga até 5.000 linhas de cada tipo, e a rota repete até esvaziar (no máximo 20 vezes; `more: true`
diz que sobrou para a próxima). Duas execuções ao mesmo tempo não se atrapalham.

| O que | Prazo | Ação |
| --- | --- | --- |
| Telefone do lembrete de carrinho | 24 h | apagado do registro |
| Registro do lembrete | 90 dias | apagado |
| Etapas do funil | 90 dias | apagadas |
| Janelas do limitador de requisições | 1 dia | apagadas |

A recusa de lembrete não vence.

## Para ligar (decisão do dono)
1. Aplicar `supabase/pending/20261230000000_purge_expired_data.sql` (depois das pendentes anteriores).
2. Ter `CRON_SECRET` no projeto (o mesmo de `billing-reconcile`).
3. Acrescentar em `vercel.json`, dentro de `crons`:
   `{ "path": "/api/cron/purge-expired", "schedule": "30 8 * * *" }`

## Limite de uma rotina diária
O texto de privacidade promete o telefone por **até 24 horas**. Rodando uma vez por dia, um telefone de loja parada
pode ficar **até perto de 48 h**. Para cumprir as 24 h à risca: rodar de hora em hora (o agendador precisa permitir) ou
ajustar o texto. Só importa quando o lembrete for ligado, o que hoje não acontece em produção.

## Sem prazo definido (não são apagados)
Pedidos e itens, auditoria, convites vencidos, avisos de WhatsApp já tratados, eventos do iFood, de pagamento e de
cobrança, avaliações, cartões de fidelidade e anotações de clientes.
