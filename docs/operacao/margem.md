# Margem estimada (JON-212)

## Como é calculada (painel inicial, "Margem estimada")
- Itens dos pedidos **de hoje** (fuso de São Paulo), sem os cancelados.
- Custo: o **cadastrado hoje** no produto (`product_costs`), vezes a quantidade.
- Base: o valor dos itens com custo (preço × quantidade, incluindo adicionais cobrados).
- Margem = (base − custo) ÷ base.
- Item sem custo (ou de produto apagado) **fica fora** e aparece na lista "Fora da conta".
- Não desconta cupom, promoção, fidelidade nem taxa de entrega; adicionais não têm custo próprio.

Em **Insights**, "margem baixa" usa preço e custo atuais do cadastro e conta os vendidos sem custo.

Antes da JON-212 o item sem custo entrava na base e não no custo (margem cheia), e pedidos cancelados contavam.

## O que ainda não existe
- **Ficha técnica** (ingredientes e rendimento): depende do estoque (JON-127, PRs #9, #15 e #19), ainda não integrado.
- **Custo congelado na venda:** mudar o custo ainda altera a margem mostrada de vendas do dia.
- **Relatório por prato.**
- **Acesso:** a regra atual do banco deixa membros da loja (dono e equipe) lerem o custo. Restringir ao dono é
  decisão de permissão, não alterada aqui.
