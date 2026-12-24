# Retirada agendada (JON-206)

**Estado:** entregue **desligado**. A demanda ainda não foi confirmada com nenhum lojista; ligar é decisão de cada
loja, e vale confirmar a necessidade antes de investir em mais recursos.

## Como ligar
1. Ligar a retirada no local (menu Delivery).
2. Em Horários → "Retirada agendada": marcar "Aceitar retirada agendada" e salvar.

| Campo | Padrão | O que faz |
| --- | --- | --- |
| Tamanho da janela | 30 min | 15, 30 ou 60 |
| Pedidos por janela | 4 | capacidade; cancelar libera a vaga |
| Antecedência mínima | 60 min | quanto antes o cliente precisa pedir |
| Dias à frente | 2 | até onde dá para agendar |
| Mandar para a cozinha | 30 min antes | quando o pedido sai de "Agendados" e entra na fila |
| Dias sem agendamento | nenhum | feriados e folgas; vale só para o agendamento |

## Regras
- As janelas saem dos horários cadastrados (inclusive turno que atravessa a meia-noite e loja 24 h).
- Só aceita agendar com a loja ativa (pausada ou encerrada não aceita).
- O pagamento é na retirada. Não há entrega agendada nem cobrança antecipada.
- A vaga é conferida no banco no momento da gravação: duas compras simultâneas para a última vaga, só uma entra.
- A cozinha (KDS) só mostra o pedido na hora; o painel de pedidos mostra antes, na faixa "Agendados".

## Limites conhecidos
- O link "agendar" aparece quando a loja está fechada (na página inicial) e na sacola.
- O agendamento ainda não calcula capacidade por item nem somando pedidos imediatos.
- O pedido agendado entra no relatório e no caixa pela data em que foi feito, como os demais.
- A entrada na fila depende da tela do painel aberta: ela confere o relógio a cada 30 segundos.

## Banco
Migration pendente `supabase/pending/20261222030000_scheduled_pickup.sql` (rollback descrito no cabeçalho).
Aplicar antes do app novo. Não foi aplicada em produção.
