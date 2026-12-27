# Anti-robô (Cloudflare Turnstile)

Cobre **cadastro, login, recuperação de senha** e o **pedido do cliente** (entrega e retirada, mesa/totem e retirada agendada).

## Ativação (desligada por padrão)
Defina **as duas** (uma só não liga e gera aviso no log, para não trancar ninguém): `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (pública, embutida no build — exige novo build) e
`TURNSTILE_SECRET_KEY` (servidor). Opcional: `TURNSTILE_ALLOWED_HOSTNAMES` (vírgula) se um proxy reescrever o `Host`. Desligar: apague as variáveis e reimplante.

## O que o servidor confere (falha fechado)
Token presente (≤ 2048), aceito pela API `siteverify`, **`hostname` igual ao do pedido** e **`action` igual à do formulário** (`login`, `cadastro`, `recuperar`): token de outro site ou de outro formulário não vale.
`timeout-or-duplicate` → "expirou ou já foi usado". Cloudflare fora do ar, resposta inválida ou **nossa chave secreta recusada** (`invalid-input-secret`, com aviso ao operador, sem expor a chave) → negado. Roda depois do limite por IP.
Com os segredos de TESTE oficiais a conferência de `hostname`/`action` é pulada (a resposta deles traz `example.com` e nenhuma `action`); isso nunca ocorre com chave real.

## Pedido do cliente (JON-123)

Ordem no servidor: formato do envio → limite por IP → desafio (`action` = `pedido`) → limites da loja e do telefone → banco. Recusa no desafio não cria pedido nem gasta o limite da loja ou do telefone; conta no limite por IP (30 em 10 minutos), que freia robô insistente antes de chamar a Cloudflare.

No pedido a verificação é **obrigatória em produção** (`VERCEL_ENV=production`) e onde `TURNSTILE_REQUIRED=true`: sem as duas chaves, o pedido é recusado.

| Caso | O que acontece |
|---|---|
| sem token (nulo ou vazio) | recusado, a Cloudflare nem é chamada |
| token repetido ou vencido | recusado: "A verificação expirou ou já foi usada" |
| token de outro domínio ou de outro formulário | recusado |
| envio vindo de outro site (`Origin`) | o Next recusa a ação |
| Cloudflare fora, erro 500, resposta ilegível ou sem resposta em 5 s | recusado: "Não foi possível confirmar que você não é um robô agora"; a sacola fica |
| navegador sem o desafio (script bloqueado, erro do widget, desafio expirado ou 15 s sem resposta) | aviso em português anunciado a leitor de tela, "Tentar de novo" (recarrega o desafio) e o WhatsApp da loja; o pedido continua parado e a sacola fica. No totem, sem link externo: "chame o atendente". No login, cadastro e recuperação de senha, o mesmo aviso e a nova tentativa |

O WhatsApp é uma saída fora do app: o pedido feito por lá não passa pelo MenuNext.

### Indisponibilidade: decisão

**Falha fechado.** Sem a confirmação da Cloudflare, o pedido pelo site não é criado; não há liberação automática. O cliente mantém a sacola e tenta de novo; quando o serviço volta, o mesmo envio vira um pedido só.

Consequências, para o dono saber antes de ligar em produção:

- durante uma queda da Cloudflare param o pedido do site, da mesa e o agendado; a venda no balcão e o painel continuam (não usam o desafio);
- em produção não há variável que desligue a exigência: apagar as chaves também recusa. Liberar pedidos numa queda exige mudança de código, e é decisão do dono.

### Reproduzir

```
NEXT_PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA npm run build     # chaves do stack local
NODE_PATH=$(npm root -g) node scripts/homologacao/anti-robo.e2e.cjs
```

Só no ambiente local: o widget é substituído no navegador e o `siteverify` por `scripts/homologacao/siteverify-falso.cjs`. 46 verificações, mais as três ações em `src/lib/actions/checkoutActions.test.ts`. **Com chaves reais e no ambiente hospedado: não validado.**

## Matriz de evidências — não confunda os níveis
| Nível | O que foi feito | Resultado |
|---|---|---|
| **Simulado** (testes de unidade, `fetch` falso) | ausente, gigante, inválido, expirado/duplicado, hostname/action trocados, Cloudflare fora, resposta não-JSON, chave secreta recusada, uma só chave, CSP | 31 testes passam |
| **Provedor real** (API `siteverify` com segredos de teste oficiais) | aprova, reprova, `timeout-or-duplicate`, chave secreta desconhecida, rede fora | 6/6 (`src/integration/turnstile.provider.test.ts`, `TURNSTILE_PROVIDER_TEST=1`) |
| **Navegador real** (Chromium, app compilado, widget e API reais, chaves de teste) | widget renderiza; token entra no formulário; login/cadastro/recuperação passam com token válido; servidor nega com segredo que reprova e com "expirado"; widget reinicia após cada resposta; chave 3x: **iframe** do desafio carrega sob a CSP e envio sem resolver é negado; chave 2x: sem token, negado; **zero violações de CSP** e zero erros de JavaScript | todos passam (`scripts/turnstile-browser/`) |
| **Produção / chaves reais** | **NÃO validado** | Pendente |

## Limites que o teste não alcança
Token realmente vencido ou reutilizado só existe com chaves reais (o segredo `3x…` reproduz a mesma resposta). A chave de teste "sempre aprova" é invisível e devolve sempre o mesmo token literal, então "token novo" não é observável — comprova-se o **reinício** (campo esvaziado e preenchido de novo). Desafios reais (Managed/Interactive) com pessoas, acessibilidade, bloqueadores de anúncio/rastreamento e navegadores móveis precisam de teste manual. Se a Cloudflare cair com a verificação ligada, ninguém consegue entrar, cadastrar ou pedir pelo site (escolha consciente).
