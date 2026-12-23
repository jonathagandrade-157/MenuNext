# Lembrete de carrinho abandonado (JON-216) — base pronta, **sem envio real**

Só com `CART_REMINDERS=simulado` (ausente por padrão). Não ligar em produção: nada é entregue.

## Regras
- **Elegível:** telefone válido no checkout de entrega, caixa marcada, 30 minutos sem mexer e sem pedido concluído.
- **Um lembrete** por telefone e loja a cada 24 h, uma tentativa só.
- O telefone sai do banco no envio, no pedido concluído, ao desmarcar ou em 24 h. Registros somem em 90 dias.
- **Recusa** (link da mensagem, com um toque) vale para sempre naquela loja. Fica um código derivado do número
  (pseudônimo, não anônimo).
- O link leva só um código aleatório.
- **Recuperado:** pedido do mesmo telefone na loja até 24 h depois do lembrete (correlação, não prova de causa).

Em `next dev`, o Next imprime os argumentos das ações no terminal, inclusive o telefone (em produção não): use só dados
sintéticos ou desligue com `logging.serverFunctions: false`.

## Antes de envio real
- **Limpeza agendada é condição para ligar:** hoje o telefone vencido só é apagado quando há movimento no checkout. Em
  loja parada ele passa das 24 h prometidas no texto de privacidade e no checkout.
- Agendador (hoje só roda quando há movimento no checkout) e remetente oficial (ver `whatsapp.md`).
- Confirmar o número (qualquer um pode digitar o telefone de outra pessoa).
- Custo: referência de **R$ 0,32 por mensagem de marketing** no Brasil, de fonte de terceiro e **não conferida**
  (consulta de 23/12/2026). Conferir na Meta; a categoria do lembrete é decidida por ela.

## Atendimento com IA — só estudo, nada implementado
- **Custo:** mensagens de atendimento da Meta mais o uso do modelo por conversa; sem valor fechado sem volume medido.
- **Riscos:** prometer prazo ou desconto que não existe; inventar preço ou ingrediente (alergia é risco de saúde);
  vazar pedido ou endereço de outro cliente; obedecer instruções escritas pelo próprio cliente.
- **Piloto, se o dono quiser:** uma loja, só perguntas de cardápio e horário a partir de dados do banco, sem criar nem
  alterar pedido, sem acesso a dados de clientes, passagem para humano sempre disponível, conversas revisadas por
  2 semanas.

Migration pendente `supabase/pending/20261223060000_cart_reminders.sql` (rollback no cabeçalho). Não aplicada em produção.
