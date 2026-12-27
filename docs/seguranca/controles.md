# Controles de segurança (JON-118)

Estado dos 20 controles no código do repositório. Onde há ponto em aberto, este arquivo só indica que existe: o repositório é público.

Ambiente das evidências: Supabase local (Postgres 17) com dados sintéticos, e o CI do repositório. **Nada daqui diz como o ambiente hospedado está configurado, e as migrations pendentes não foram aplicadas em produção.**

Código conferido: `33f3efe` (bateria completa de SQL e navegador, mais `anti-robo.e2e.cjs` 46/46 e `sessao-cookies.e2e.cjs` 10/10).

Situações:

- **aprovado no código**: há evidência executável nesta SHA;
- **hospedado**: falta conferir no ambiente publicado, pela [conferência de segurança do hospedado](../operacao/publicacao-pilha.md#conferência-de-segurança-do-hospedado-depois-de-publicar);
- **limitação aceita**: ficou assim de propósito, com a compensação indicada;

| # | Controle | Situação | Evidência | O que falta ou limita |
|---|---|---|---|---|
| 1 | Segredos só no servidor | aprovado no código | `src/lib/surface.test.ts`; `scripts/seguranca/conferir-bundle.mjs` (passo do CI depois do build); `src/lib/sentryScrub.test.ts` | — |
| 2 | Varredura de segredos em código e histórico | aprovado no código; hospedado | job `segredos` em `.github/workflows/ci.yml`; exceções (dados fictícios) em `.gitleaksignore` | opções de varredura do GitHub |
| 3 | Chave pública separada da privilegiada | aprovado no código | `src/lib/supabase/admin.ts`; `src/lib/surface.test.ts` | — |
| 4 | RLS, permissões, funções e isolamento de Storage | aprovado no código | `supabase/pending/tests/controle_acesso.sql` (cada tabela e função por papel e por outra loja; objeto novo sem classificação reprova) | — |
| 5 | Criptografia em trânsito e em repouso; backups | hospedado | não se prova no repositório | conexão cifrada e cópia de segurança restaurada |
| 6 | Autenticação no servidor; sessão expirada e conta suspensa | limitação aceita | `src/lib/actions/ownerGuard.test.ts`; `src/lib/actions/blockedStore.test.ts`; `supabase/pending/tests/blocked_store_sales.sql` | limitação temporária, registrada fora do repositório |
| 7 | Autorização por operação, papel, dono e loja | aprovado no código | `controle_acesso.sql`; `src/lib/surface.test.ts` (toda ação, rota e página classificada); `ownerGuard.test.ts` | — |
| 8 | Campos aceitos do cliente | aprovado no código | `src/lib/surface.test.ts` (lista revisada por ação); colunas concedidas conferidas em `controle_acesso.sql` | — |
| 9 | Cookies, CSRF e CORS | limitação aceita; hospedado | `src/lib/supabase/cookies.test.ts`; `scripts/homologacao/sessao-cookies.e2e.cjs` | o cookie de sessão não é `HttpOnly` (o navegador lê a sessão); compensado pela `Content-Security-Policy` com nonce. Conferir `Secure` no publicado |
| 10 | Senhas e tokens; configuração do provedor | hospedado | regras do app em `src/lib/password.test.ts` | política e limites no provedor |
| 11 | Limite de requisições | aprovado no código; hospedado | `supabase/tests/rate_limits.sql`; `src/lib/rateLimit.test.ts`; `src/lib/rateLimit.failClosed.test.ts`; `src/app/api/webhooks/asaas/route.test.ts` | limites do login direto no provedor |
| 12 | Anti-robô | aprovado no código; hospedado | `src/lib/turnstile.test.ts`; `scripts/homologacao/anti-robo.e2e.cjs` (chaves de teste, serviço simulado) | criar as duas chaves reais; comportamento numa queda do serviço em [turnstile.md](turnstile.md) |
| 13 | Consultas parametrizadas, `SECURITY DEFINER`, `search_path`, `EXECUTE` | aprovado no código | `controle_acesso.sql` (definer sem `search_path` reprova; matriz de `EXECUTE`) | — |
| 14 | Validação de entrada no servidor | aprovado no código | `src/lib/actionInput.test.ts`; `src/lib/actions/inputLimits.test.ts` (abuso em cada ação do inventário); `src/lib/readBodyLimited.test.ts` | — |
| 15 | Vazamentos em erros, logs e enumeração | limitação aceita | `src/lib/actions/signUpPrivacy.test.ts`; `src/lib/sentryScrub.test.ts` | limitação temporária, registrada fora do repositório |
| 16 | Envio de arquivos | aprovado no código | `src/lib/storage/assets.test.ts`; `supabase/tests/storage_path_hardening.sql`; `scripts/operacao/imagens-orfas.sql` | — |
| 17 | Respostas mínimas | aprovado no código; limitação aceita | `supabase/pending/tests/public_order_privacy.sql`; `supabase/pending/tests/staff_restaurant_columns.sql`; `src/lib/getMyRestaurant.test.ts` | a equipe continua lendo o custo dos produtos, usado no quadro de margem da tela inicial |
| 18 | Cabeçalhos e CSP | aprovado no código; hospedado | `src/lib/csp.test.ts`; `src/proxy.ts` | cabeçalhos no endereço publicado |
| 19 | HTTPS, redirecionamentos e domínios | hospedado | não se prova no repositório | redirecionamento e endereços de retorno do login |
| 20 | Dependências e lockfile | aprovado no código | job `dependencias` no CI; execução e desenvolvimento separados no `package.json` | — |

"Aprovado no código" vale para esta SHA, no ambiente acima. A publicação precisa conferir de novo no hospedado.
