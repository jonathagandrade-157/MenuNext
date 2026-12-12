-- MenuNext — F12, passo 2: remove advance_order_status(uuid) (sem status esperado).
--
-- PENDENTE: não aplicada em produção. Só DEPOIS de 20261212030000 e do app que manda p_expected_status estar no ar
-- (Kanban, KDS e histórico chamam advanceOrderStatusAction(orderId, statusDaTela)). Enquanto a versão de 1 argumento
-- existir, um cliente antigo ou uma chamada direta ainda consegue avançar a partir de uma tela desatualizada.
--
-- Rollback: reaplicar a função de 20260911130000_add_order_status_transitions.sql (seção advance_order_status).

drop function if exists public.advance_order_status(uuid);
