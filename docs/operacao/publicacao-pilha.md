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
| Escolher o horário de menor movimento (consulta abaixo), com os caixas fechados | Houver caixa aberto ou pedido em andamento na hora |
| Conferir as lojas com retirada ligada (consulta abaixo) | Loja com retirada sem endereço e sem decisão do dono |
| Decidir o registro das pendentes: `supabase db push` **não** enxerga `supabase/pending/`. Aplicar por `psql` e anotar, ou mover os arquivos para `supabase/migrations/` num PR próprio | Sem decisão |
| Preparar um PR único do topo da pilha para a `main`. A árvore é a mesma dos 35 PRs em cadeia; mesclar um a um publicaria estados intermediários nunca testados | O CI desse PR falhar |

**Tratar o merge na `main` como publicação do app** (conferir na Vercel se é automático). Não mesclar antes do passo 6.

Consultas do passo 0, só leitura. O resultado não entra no repositório.

```sql
-- as horas com menos pedidos nos últimos 30 dias (1 = segunda-feira)
select extract(isodow from created_at at time zone 'America/Sao_Paulo') as dia,
       extract(hour from created_at at time zone 'America/Sao_Paulo') as hora, count(*)
  from public.orders where created_at > now() - interval '30 days' group by 1, 2 order by 3, 1, 2 limit 10;

-- na hora de começar: tudo zero
select (select count(*) from public.cash_sessions where closed_at is null) as caixas_abertos,
       (select count(*) from public.orders where status in ('received','confirmed','preparing','ready','out_for_delivery')
         and created_at > now() - interval '1 day') as pedidos_em_andamento;

-- o app atual só oferece entrega ao cliente; o novo oferece retirada onde a loja a tem ligada
select slug, nullif(trim(address_street), '') is null or nullif(trim(address_number), '') is null
             or nullif(trim(address_city), '') is null as sem_endereco
  from public.restaurants where onboarding_completed and service_pickup order by 2 desc, 1;
```

Cada loja da última lista passa a mostrar **retirada** ao cliente no passo 6. O dono decide se é isso mesmo; a que está sem endereço precisa preenchê-lo ou desligar a retirada antes.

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
node scripts/backup/verify-backup.mjs --dir backups --manifest <manifesto> --decrypt
```

Prova, num Supabase **local** só com as migrations da `main`:

```
RESTORE_DATABASE_URL=<banco local> node scripts/backup/restore-data.mjs --dir backups --manifest <manifesto do banco>
RESTORE_SUPABASE_URL=<api local> RESTORE_SERVICE_ROLE_KEY=<chave local> \
  node scripts/backup/restore-storage.mjs --dir backups --manifest <manifesto do storage>
```

- **Abortar se** alguma cópia falhar ou algum dos dois não terminar em `OK`.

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
  [[ -n "${DESDE:-}" && "$(basename "$f")" < "$DESDE" ]] && continue
  echo "== $f"
  psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction -c "set lock_timeout = '5s'" -f "$f" || { echo "PAROU em $(basename "$f")"; break; }
done
```

**Se aparecer `canceling statement due to lock timeout`:** outra sessão está usando a tabela. O arquivo foi desfeito inteiro; os anteriores ficaram. Ver quem segura a trava:

```sql
select pid, state, now() - xact_start as ha, left(query, 80) from pg_stat_activity
 where datname = current_database() and xact_start < now() - interval '5 seconds' order by xact_start;
```

Esperar a transação terminar e rodar o laço de novo com `DESDE=<arquivo do PAROU>` (nunca do começo). Depois de três tentativas, abortar e remarcar. No ensaio, uma leitura aberta em `orders` parou o laço no terceiro arquivo pendente, e a retomada aplicou os 27 restantes.

30 arquivos. No ensaio, as 32 (estas e as duas do passo 7) levaram menos de 2 s com 30 mil pedidos; o volume real não é conhecido.

Depois: rodar a conferência com o mesmo corte e comparar (`diff`). Com o app atual, fazer um pedido de teste numa loja de teste, avançá-lo no painel e fazer uma venda no balcão.

- **Abortar se** um arquivo falhar (a transação dele é desfeita; não seguir para o próximo), se a conferência diferir em algo que não seja mudança de status feita no meio, ou se um fluxo falhar.
- **Voltar:** normalmente não precisa: o app atual funciona com o banco na janela. Se precisar, aplicar os `supabase/pending/rollback/*.down.sql` **só dos arquivos aplicados**, do mais novo ao mais antigo, cada um como no laço acima (uma transação, `lock_timeout`), parando antes de `20261212020000` se já houver caixa fechado depois dela. As duas de `supabase/migrations/` não têm rollback e convivem com o app atual.

## 6. Publicar o app novo

Mesclar o PR único na `main`. Conferir cardápio, pedido, login, painel, balcão e cadastro numa loja de teste.

- **Abortar se** algum falhar.
- **Voltar:** promover a publicação anterior na Vercel. O banco na janela atende o app antigo; não mexer nele. Nada se perde, mas pedidos de mesa ou iFood criados nesse intervalo aparecem sem tipo no app antigo: concluir ou cancelar antes.

## 7. As duas migrations restantes

Só depois de o app novo estar no ar e conferido. Com o app atual, `20261212090000` para a **venda no balcão** e `20261212095000` para o **avanço de pedido no painel**.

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

**Perde tudo o que entrou depois da cópia.** Se o plano do provedor tiver cópia própria ou "restaurar para um projeto novo", é o primeiro caminho. Sem isso, o que serve a um projeto Supabase (sem superusuário):

1. Criar um projeto novo.
2. Aplicar nele **as mesmas migrations que a origem tinha** quando a cópia foi feita.
3. Banco (o identificador da produção atual vai em `BACKUP_PROTECTED_REFS`):
   ```
   RESTORE_DATABASE_URL=<projeto novo> node scripts/backup/restore-data.mjs --dir backups --manifest <banco> --allow-remote-ref <ref novo>
   ```
4. Arquivos:
   ```
   RESTORE_SUPABASE_URL=https://<ref novo>.supabase.co RESTORE_SERVICE_ROLE_KEY=<chave nova> \
     node scripts/backup/restore-storage.mjs --dir backups --manifest <storage> --allow-remote-ref <ref novo>
   ```
5. Refazer as configurações do projeto (login, e-mail, endereços de retorno), trocar as variáveis na Vercel e publicar de novo.

`restore-data.mjs` recusa destino com contas ou lojas. Numa única transação, desliga os gatilhos só na própria sessão (`session_replication_role = replica`), para o cadastro não recriar perfis, o histórico não duplicar e a numeração não andar; apaga o que as migrations semearam; carrega `auth.users`, `auth.identities`, `auth.mfa_factors` e depois `public`, com as sequências. No fim confere linhas por tabela contra a cópia, chaves estrangeiras sem pai, contadores de pedido e sequências.

## O que só o projeto hospedado confirma

O ensaio usou a imagem local do Supabase. Testar num projeto de teste antes:

- quais migrations a produção tem, e o tempo e os bloqueios com o volume real (há um limite de tempo por comando no hospedado);
- `restore-data.mjs` com o papel `postgres` de um projeto novo (a documentação do Supabase usa a mesma carga com gatilhos desligados) e com a versão do Auth de lá, que pode ter colunas diferentes;
- o papel somente leitura `backup_ro` copiando o esquema `auth`;
- as chaves mudam: todos precisam entrar de novo (a senha continua); o segundo fator do painel master pode precisar ser recadastrado;
- a API real do Storage (tipos e tamanhos aceitos) e a publicação do Realtime;
- configurações de login, e-mail e endereços de retorno, que não estão na cópia.
