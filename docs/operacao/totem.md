# Totem de autoatendimento (JON-213) — protótipo

Desligado por padrão. Usa o pedido na mesa (JON-205): o totem é um ponto em **Mesas** marcado pelo dono.

## Ligar
1. Em **Mesas**, crie um ponto (ex.: "Totem") e toque em **Usar como totem**.
2. No tablet, abra o link de **Abrir como totem** e toque em **Ligar o totem**. O painel é desconectado naquele aparelho.
3. Para desligar, abra o mesmo link no tablet → **Desligar o totem**.

## Como funciona
- O cliente pede, informa o nome e recebe o número. **Paga no caixa ao retirar** (cada pedido é uma conta separada em
  Mesas; fecha quando o pedido está pronto).
- Volta ao início 20 s depois do pedido, ou após 90 s parado (com aviso), apagando sacola e nome.
- Letras e botões maiores; links para fora (WhatsApp, telefone, mapas) ficam escondidos.

## Limites
Sem maquininha, impressora ou bloqueio do sistema: use o "acesso guiado"/modo fixado do próprio tablet para prender o
navegador. Sem isso, quem estiver no aparelho pode sair da página. Não há demanda confirmada: avaliar antes de divulgar.

Migration pendente `supabase/pending/20261223030000_kiosk.sql` (rollback no cabeçalho). Não aplicada em produção.
