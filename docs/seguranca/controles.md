# Controles de segurança (JON-118)

Este arquivo lista só o que tem evidência executável. Os demais controles aparecem como pendentes, sem detalhe: o repositório é público.

Ambiente das evidências: Supabase local (Postgres 17) com dados sintéticos, e o CI do repositório. **Nada daqui diz como o ambiente hospedado está configurado.**

Código conferido: `85da9d6`. A bateria completa (suítes SQL e navegador) rodou em `44656c2`; depois dela, o que mudou no app foi o teto de pixels do upload, com Vitest, `tsc` e lint repetidos.

| # | Controle | Situação | Evidência |
|---|---|---|---|
| 1 | Segredos só no servidor | aprovado | `src/lib/surface.test.ts` (nenhum componente do navegador alcança a chave de servidor); `scripts/seguranca/conferir-bundle.mjs`, passo do CI depois do build (sentinelas no lugar dos segredos; sem source map) |
| 2 | Varredura de segredos em código e histórico | aprovado | job `segredos` em `.github/workflows/ci.yml`; exceções (dados fictícios) em `.gitleaksignore` |
| 3 | Chave pública separada da privilegiada | aprovado | `src/lib/supabase/admin.ts`; `src/lib/surface.test.ts` |
| 4 | RLS, permissões, funções e isolamento de Storage | aprovado | `supabase/pending/tests/controle_acesso.sql`: cada tabela e função por papel e por outra loja; objeto novo sem classificação reprova |
| 7 | Autorização por operação, papel, dono e loja | aprovado | `controle_acesso.sql`; `src/lib/surface.test.ts` (toda ação, rota e página classificada); `src/lib/actions/ownerGuard.test.ts` |
| 8 | Campos aceitos do cliente | aprovado | `src/lib/surface.test.ts` (lista revisada por ação); colunas concedidas conferidas em `controle_acesso.sql` |
| 13 | Consultas parametrizadas, `SECURITY DEFINER`, `search_path`, `EXECUTE` | aprovado | `controle_acesso.sql` (definer sem `search_path` reprova; matriz de `EXECUTE`) |
| 20 | Dependências e lockfile | aprovado | job `dependencias` no CI; execução e desenvolvimento separados no `package.json` |

Pendentes: 5, 6, 9, 10, 11, 12, 14, 15, 16, 17, 18 e 19. Parte deles só o ambiente hospedado confirma.

"Aprovado" vale para o código desta SHA, no ambiente acima. A publicação precisa conferir de novo no hospedado.
