# Publicação e reversão da pilha (JON-131 e JON-117)

Roteiro ensaiado em banco local com dados sintéticos; os resultados estão em [ensaio-integracao.md](ensaio-integracao.md).
**Nada aqui foi executado em produção.** Cada passo que toca a produção precisa de autorização do dono.

Regra geral: um passo por vez. Se o critério de aborto aparecer, pare, faça o que a linha "Voltar" diz e não siga.

## Ordem e motivo

1. Banco até a **janela** (todas as migrations que faltam, menos duas).
2. App novo.
3. As duas migrations restantes: `20261212090000` e `20261212095000`.

Nessa ordem, cardápio, pedido, login, painel, balcão e cadastro funcionaram em todos os passos. Publicar o app antes do banco para o painel e o balcão. Voltar o app depois do passo 3, sem desfazer as duas, também.

## 0. Antes do dia

| Fazer | Parar se |
|---|---|
| Autorização do dono para: cópia da produção, migrations, variáveis e publicação | Faltar qualquer uma |
| Escolher um horário de pouco movimento | — |
| Decidir o registro das pendentes: `supabase db push` **não** enxerga `supabase/pending/`. Aplicar por `psql` e anotar, ou mover os arquivos para `supabase/migrations/` num PR próprio | Sem decisão |
| Preparar um PR único do topo da pilha para a `main`. A árvore é a mesma dos 35 PRs em cadeia; mesclar um a um publicaria estados intermediários nunca testados | O CI desse PR falhar |

**Tratar o merge na `main` como publicação do app** (conferir na Vercel se é automático). Não mesclar antes do passo 6.

## 1. Conferir o que a produção tem (só leitura)

```sql
select version from supabase_migrations.schema_migrations order by 1;
```

Comparar com `git ls-tree --name-only origin/main supabase/migrations/`. O ensaio supõe que a produção tem exatamente as 61 da `main`; isso **não foi conferido**.

- **Abortar se** faltar ou sobrar qualquer versão. O ensaio não vale para outro ponto de partida.

## 2. Conferir as variáveis de Production

- `SUPABASE_SERVICE_ROLE_KEY` precisa existir: no app novo o pedido do cliente passa pelo servidor com essa chave e é recusado sem ela.
- Deixar **sem definir** `CART_REMINDERS`, `IFOOD_INTEGRATION`, `IFOOD_WEBHOOK_SECRET`, `WHATSAPP_NOTICES` e `WHATSAPP_NOTICES_ORIGIN` (recursos desligados).
- **Abortar se** não der para confirmar a chave.

## 3. Cópia de segurança e prova de que ela volta

```
node scripts/backup/backup-db.mjs        # variáveis em scripts/backup/README.md
node scripts/backup/backup-storage.mjs   # logo, capa e fotos não estão no banco
node scripts/backup/verify-backup.mjs --dir backups --manifest <manifesto> --decrypt --restore-url <banco LOCAL descartável>
```

No banco local de destino: criar antes o esquema `extensions` com `pgcrypto` e `uuid-ossp`, e restaurar com um superusuário local.

- **Abortar se** a cópia falhar, o manifesto não conferir ou a restauração local der erro.

## 4. Fotografia antes

Definir o corte uma única vez e guardar o valor:

```
psql "$DATABASE_URL" -X -v corte="AAAA-MM-DD HH:MM:SS+00" -f scripts/homologacao/ensaio-integracao/conferencia.sql > conferencia-antes.txt
```

## 5. Migrations até a janela

```
for f in supabase/migrations/20261105010000_cash_movements.sql \
         supabase/migrations/20261106000000_cash_session_sales.sql \
         $(ls supabase/pending/*.sql | sort | grep -v -e 20261212090000 -e 20261212095000); do
  echo "== $f"
  psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction -c "set lock_timeout = '5s'" -f "$f" || break
done
```

30 arquivos. No ensaio, as 32 (estas e as duas do passo 7) levaram menos de 2 s com 30 mil pedidos; o volume real não é conhecido.

Depois: rodar a conferência com o mesmo corte e comparar (`diff`). Com o app atual, fazer um pedido de teste numa loja de teste, avançá-lo no painel e fazer uma venda no balcão.

- **Abortar se** um arquivo falhar (a transação dele é desfeita; não seguir para o próximo), se a conferência diferir em algo que não seja mudança de status feita no meio, ou se um fluxo falhar.
- **Voltar:** aplicar os `supabase/pending/rollback/*.down.sql` **só dos arquivos aplicados**, do mais novo ao mais antigo, cada um numa transação. O app não muda. As duas de `supabase/migrations/` não têm rollback e convivem com o app atual.

## 6. Publicar o app novo

Mesclar o PR único na `main`. Conferir cardápio, pedido, login, painel, balcão e cadastro numa loja de teste.

- **Abortar se** algum falhar.
- **Voltar:** promover a publicação anterior na Vercel. O banco na janela atende o app antigo; não mexer nele. Nada se perde, mas pedidos de mesa ou iFood criados nesse intervalo aparecem sem tipo no app antigo: concluir ou cancelar antes.

## 7. As duas migrations restantes

Só depois de o app novo estar no ar e conferido.

```
for f in supabase/pending/20261212090000_revoke_public_checkout_rpcs.sql \
         supabase/pending/20261212095000_drop_advance_order_status_v1.sql; do
  psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction -c "set lock_timeout = '5s'" -f "$f" || break
done
```

Conferir de novo os seis fluxos.

- **Voltar (manter o app novo):** aplicar os dois `.down.sql`, o `095000` primeiro.
- **Voltar o app:** **primeiro** os dois `.down.sql`, **depois** promover a publicação anterior.

## 8. Depois

- Os recursos novos nascem desligados; ligar um por loja, com conferência entre eles.
- A limpeza de dados vencidos (`/api/cron/purge-expired`) **não** está agendada no `vercel.json`. Agendar é uma decisão à parte.
- Guardar a cópia do passo 3 e os dois arquivos de conferência.

## Desfazer o banco inteiro (último recurso)

Preferir sempre voltar só o app (acima). Desfazer migrations apaga o dado das funções novas; a tabela do passo 4 do [ensaio](ensaio-integracao.md) diz o que cada arquivo apaga.

1. Cópia nova antes de qualquer coisa.
2. `psql "$DATABASE_URL" -f scripts/homologacao/antes-de-reverter.sql > antes-de-reverter.txt` e tratar a lista (ver [integracao.md](integracao.md)).
3. Voltar o app.
4. Rollbacks do mais novo ao mais antigo, **parando antes** de `20261212020000`: abaixo desse ponto o total de caixas já fechados diminui.

## Restaurar a cópia (dado corrompido)

Perde tudo o que entrou depois da cópia. Num projeto Supabase não há superusuário, e o `pg_restore` completo não é o caminho. O que foi ensaiado localmente, como `postgres`: projeto novo, as migrations da `main`, e **só os dados** de `public`, `auth.users` e `auth.identities`, numa transação com `set session_replication_role = replica` (passo 6 do `ensaio.mjs`). Isso ainda precisa ser provado num projeto Supabase de teste. Projeto novo significa endereço e chaves novos: atualizar as variáveis, publicar de novo e reenviar os arquivos do Storage.

Se o plano do provedor tiver cópia própria, ela é o primeiro caminho.
