# Publicação e reversão da pilha (JON-131 e JON-117)

Roteiro ensaiado em banco local com dados sintéticos; os resultados estão em [ensaio-integracao.md](ensaio-integracao.md).
**Nada aqui foi executado em produção.** Cada passo que toca a produção precisa de autorização do dono.

Regra geral: um passo por vez. Se o critério de aborto aparecer, pare, faça o que a linha "Voltar" diz e não siga.

## Ordem e motivo

1. Banco até a **janela** (todas as migrations que faltam, menos cinco).
2. App novo.
3. As cinco migrations restantes: `20261212090000`, `20261212095000`, `20270104000000`, `20270105000000` e `20270108000000`.

Nessa ordem, cardápio, pedido, login, painel, balcão e cadastro funcionaram em todos os passos. Publicar o app antes do banco para o painel e o balcão. Voltar o app depois do passo 3, sem desfazer as restantes, também.

## 0. Antes do dia

| Fazer | Parar se |
|---|---|
| Autorização do dono para: cópia da produção, migrations, variáveis e publicação | Faltar qualquer uma |
| Escolher o horário de menor movimento (consulta abaixo), com os caixas fechados | Houver caixa aberto ou pedido em andamento na hora |
| Conferir as lojas com retirada ligada (consulta abaixo) | Loja com retirada sem endereço e sem decisão do dono |
| Registro das pendentes (decidido): `supabase db push` **não** enxerga `supabase/pending/`. Aplicar com `scripts/operacao/migrar-pilha.sh`, que grava cada versão em `supabase_migrations.schema_migrations` na mesma transação do arquivo (o rollback retira a linha). Depois da publicação, um PR próprio move os arquivos para `supabase/migrations/` | — |
| Preparar um PR único do topo da pilha para a `main`. A árvore é a mesma dos 35 PRs em cadeia; mesclar um a um publicaria estados intermediários nunca testados | O CI desse PR falhar |

**Tratar o merge na `main` como publicação do app** (conferir na Vercel se é automático). Não mesclar antes do passo 6.

### Como conectar o `psql`

Conexão **direta** (`db.<ref>.supabase.co`, só IPv6 sem o adicional de IPv4) ou pooler em **modo sessão**, sempre porta **5432**. Nunca a porta 6543 (modo transação): ali um ajuste de sessão não vale para o comando seguinte. A senha **não** vai na linha de comando nem na URL: usar um `PGPASSFILE` (permissão 600) ou a variável `PGPASSWORD`.

```
export DATABASE_URL="postgresql://postgres.<ref>@<host do pooler>:5432/postgres?sslmode=require"   # sem a senha
export PGPASSFILE=<arquivo com a senha>
```

Consultas do passo 0, só leitura. O resultado não entra no repositório.

```sql
-- pedidos por hora e dia da semana nos últimos 30 dias; os zeros são os melhores horários
with contagem as (
  select d.dia, h.hora, count(o.id) as n
    from generate_series(1, 7) as d(dia)
   cross join generate_series(0, 23) as h(hora)
    left join public.orders o on o.created_at > now() - interval '30 days'
     and extract(isodow from o.created_at at time zone 'America/Sao_Paulo') = d.dia
     and extract(hour from o.created_at at time zone 'America/Sao_Paulo') = h.hora
   group by d.dia, h.hora)
select hora,
       max(n) filter (where dia = 1) as seg, max(n) filter (where dia = 2) as ter, max(n) filter (where dia = 3) as qua,
       max(n) filter (where dia = 4) as qui, max(n) filter (where dia = 5) as sex, max(n) filter (where dia = 6) as sab,
       max(n) filter (where dia = 7) as dom
  from contagem group by hora order by hora;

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

## Antes do passo 1: projeto de banco pausado

Se o projeto estiver pausado, nada abaixo funciona. Com a autorização do dono:

1. Reativar no painel do Supabase e esperar o projeto ficar saudável.
2. Conferir a versão do Postgres (`show server_version;`). Segundo a documentação do Supabase, um projeto gratuito reativado passa para a versão menor mais nova; o ensaio usou a 17.11.
3. Só então seguir para o passo 1.

- **Abortar se** o projeto não ficar saudável ou a versão maior não for a 17.

## 1. Conferir o que a produção tem (só leitura)

```sql
select version from supabase_migrations.schema_migrations order by 1;
```

Comparar com `git ls-tree --name-only origin/main supabase/migrations/`. O ensaio supõe que a produção tem exatamente as 61 da `main`; isso **não foi conferido**.

- **Abortar se** faltar ou sobrar qualquer versão. O ensaio não vale para outro ponto de partida.

## 2. Conferir as variáveis de Production

- `SUPABASE_SERVICE_ROLE_KEY` precisa existir: no app novo o pedido do cliente, o webhook de cobrança e o envio de imagem passam pelo servidor com essa chave e são recusados sem ela.
- `NEXT_PUBLIC_TURNSTILE_SITE_KEY` e `TURNSTILE_SECRET_KEY` precisam existir **antes do build do passo 6** (a pública entra no build). No app novo o pedido do site, da mesa e o agendado são recusados sem as duas, e o build de produção para com essa mensagem.
  - No widget do Turnstile (painel da Cloudflare), cadastrar o **domínio de produção** e todo outro domínio por onde a loja é aberta. Não usar as chaves de teste (`1x…`, `2x…`, `3x…`): elas não verificam nada.
  - Cadastradas as chaves, **qualquer publicação nova**, inclusive da `main` atual, liga o desafio no login, no cadastro, na recuperação de senha e no pedido. Por isso o widget e o domínio vêm primeiro.
- Deixar **sem definir** `CART_REMINDERS`, `IFOOD_INTEGRATION`, `IFOOD_WEBHOOK_SECRET`, `WHATSAPP_NOTICES` e `WHATSAPP_NOTICES_ORIGIN` (recursos desligados).
- **Abortar se** faltar uma das três ou não der para confirmar o domínio no widget. Conferir só os nomes; os valores não vão para arquivo, issue nem chat.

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

## 3.1 Privilégio mínimo em perfis (antes de abrir ao público)

Logo depois da reativação e da cópia, antes de divulgar o endereço ou de liberar o uso:

```
bash scripts/operacao/migrar-pilha.sh primeiro
```

Aplica só a `20270103000000_profiles_server_insert`, independente das demais e do app atual. Conferir login e cadastro numa loja de teste.

- **Abortar se** o comando ou um dos fluxos falhar.
- **Voltar:** `bash scripts/operacao/migrar-pilha.sh desfazer primeiro`.

## 3.2 Conferência de contas (só leitura)

```
psql "$DATABASE_URL" -X -f scripts/operacao/conferir-contas.sql > <arquivo fora do repositório>
```

Lista as contas sem linha de perfil e as contas com acesso de plataforma. O dono reconhece cada uma das segundas. A saída tem e-mails: não vai para o repositório, para issue nem para chat.

- **Abortar se** houver conta com acesso de plataforma que o dono não reconheça. Conta sem perfil: decidir com o dono antes de abrir.

## 4. Fotografia antes

Definir o corte uma única vez e guardar o valor:

```
psql "$DATABASE_URL" -X -v corte="AAAA-MM-DD HH:MM:SS+00" -f scripts/homologacao/ensaio-integracao/conferencia.sql > conferencia-antes.txt
```

## 5. Migrations até a janela

Da raiz do repositório, com a conexão do passo 0:

```
bash scripts/operacao/migrar-pilha.sh estado    # só leitura: 32 como "falta" e a do passo 3.1 como "aplicada"
bash scripts/operacao/migrar-pilha.sh janela
```

Cada arquivo entra numa transação própria, com `lock_timeout` de 5 s, junto com o registro da versão.

**Se aparecer `canceling statement due to lock timeout`:** outra sessão está usando a tabela. O arquivo foi desfeito inteiro, sem registro; os anteriores ficaram. Ver quem segura a trava:

```sql
select pid, state, now() - xact_start as ha, left(query, 80) from pg_stat_activity
 where datname = current_database() and xact_start < now() - interval '5 seconds' order by xact_start;
```

Esperar a transação terminar e repetir o mesmo comando: o que já está registrado é pulado. Depois de três tentativas, abortar e remarcar.

30 arquivos (a do passo 3.1 é pulada). No ensaio, as 33 (estas, a do 3.1 e duas do passo 7; as demais vieram depois) levaram de 2 a 3 s de SQL com 30 mil pedidos; o volume real não é conhecido.

Depois: rodar a conferência com o mesmo corte e comparar (`diff`). Com o app atual, fazer um pedido de teste numa loja de teste, avançá-lo no painel e fazer uma venda no balcão.

- **Abortar se** um arquivo falhar (não seguir adiante), se a conferência diferir em algo que não seja mudança de status feita no meio, ou se um fluxo falhar.
- **Voltar:** normalmente não precisa: o app atual funciona com o banco na janela. Se precisar: `bash scripts/operacao/migrar-pilha.sh desfazer 20261106000000` desfaz os pendentes aplicados, menos o do passo 3.1, que fica. **Se já houver caixa fechado depois de `20261212020000`**, usar `desfazer 20261212020000`, que para antes dela. As duas de `supabase/migrations/` não têm rollback e convivem com o app atual.

## 6. Publicar o app novo

Mesclar o PR único na `main`. Conferir cardápio, pedido, login, painel, balcão e cadastro numa loja de teste.

Se o build parar em "falta … TURNSTILE", a publicação anterior continua no ar: cadastrar a chave (passo 2) e publicar de novo.

Fazer **um pedido real de teste** pelo domínio de produção, num celular: o desafio aparece, o botão libera, o pedido é criado uma vez e chega ao painel. Depois cancelar. Repetir numa mesa e num agendamento, se a loja de teste os tiver.

- **Abortar se** algum falhar.
- **Voltar:** promover a publicação anterior na Vercel. O banco na janela atende o app antigo; não mexer nele. Nada se perde, mas pedidos de mesa ou iFood criados nesse intervalo aparecem sem tipo no app antigo: concluir ou cancelar antes.

## 7. As cinco migrations restantes

Só depois de o app novo estar no ar e conferido. Com o app atual, `20261212090000` para a **venda no balcão**, `20261212095000` para o **avanço de pedido no painel**, `20270104000000` para o **webhook de cobrança**, `20270105000000` para o **envio de imagem** e `20270108000000` manda a **equipe** para a tela de criar loja.

```
bash scripts/operacao/migrar-pilha.sh restantes
```

Conferir de novo os seis fluxos, enviar uma imagem na loja de teste e entrar com uma conta da equipe: o painel abre com os pedidos. Se houver assinatura com webhook cadastrado no provedor, conferir no painel do Asaas que as entregas seguintes respondem 200; 503 é a chave de servidor faltando, 401 é o token.

- **Voltar (manter o app novo):** `bash scripts/operacao/migrar-pilha.sh desfazer restantes-app-novo`. Desfaz quatro das cinco; a `20261212090000` fica, porque o app novo não precisa do acesso antigo ao checkout.
- **Voltar o app:** **primeiro** `desfazer restantes`, **depois** promover a publicação anterior. Esse comando devolve o acesso antigo às quatro funções do checkout, de que o app atual precisa; rodar `restantes` de novo assim que o app novo voltar.

## 8. Depois

- Os recursos novos nascem desligados; ligar um por loja, com conferência entre eles.
- A limpeza de dados vencidos (`/api/cron/purge-expired`) **não** está agendada no `vercel.json`. Agendar é uma decisão à parte.
- Guardar a cópia do passo 3 e os dois arquivos de conferência.

## Desfazer o banco inteiro (último recurso)

Preferir sempre voltar só o app (acima). Desfazer migrations apaga o dado das funções novas; a tabela do passo 4 do [ensaio](ensaio-integracao.md) diz o que cada arquivo apaga.

1. Cópia nova antes de qualquer coisa.
2. `psql "$DATABASE_URL" -f scripts/homologacao/antes-de-reverter.sql > antes-de-reverter.txt` e tratar a lista (ver [integracao.md](integracao.md)).
3. Voltar o app.
4. `bash scripts/operacao/migrar-pilha.sh desfazer 20261212020000`: **para antes** dessa versão, porque abaixo dela o total de caixas já fechados diminui.

## Restaurar a cópia (dado corrompido)

**Perde tudo o que entrou depois da cópia.** Se o plano do provedor tiver cópia própria ou "restaurar para um projeto novo", é o primeiro caminho. Sem isso, o que serve a um projeto Supabase (sem superusuário):

1. Criar um projeto novo.
2. Aplicar nele **as mesmas migrations que a origem tinha** quando a cópia foi feita (`migrar-pilha.sh estado` na origem mostra quais).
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
- a versão do Postgres depois de reativar, e o `migrar-pilha.sh` pela conexão hospedada (direta ou modo sessão);
- `restore-data.mjs` com o papel `postgres` de um projeto novo (a documentação do Supabase usa a mesma carga com gatilhos desligados) e com a versão do Auth de lá, que pode ter colunas diferentes;
- o papel somente leitura `backup_ro` copiando o esquema `auth`;
- as chaves mudam: todos precisam entrar de novo (a senha continua); o segundo fator do painel master pode precisar ser recadastrado;
- a API real do Storage (tipos e tamanhos aceitos) e a publicação do Realtime;
- configurações de login, e-mail e endereços de retorno, que não estão na cópia.

## Conferência de segurança do hospedado (depois de publicar)

O código e o banco local não mostram como o projeto hospedado está configurado. Conferir cada linha no ambiente publicado e registrar o que apareceu (sem valores de chave). `DOMINIO` é o endereço do app.

| # | O que | Onde ou comando | Esperado | Abortar se |
|---|---|---|---|---|
| 5 | Conexão com o banco cifrada | Supabase → Database → Settings → "Enforce SSL"; na conexão do passo 1, `select ssl from pg_stat_ssl where pid = pg_backend_pid();` | ligado; `t` | desligado ou `f` |
| 5 | Cópia de segurança | passo 3 deste roteiro; Supabase → Database → Backups | cópia cifrada, restaurada em teste; anotar o que o plano do projeto guarda sozinho | cópia sem restauração provada |
| 10 | Senhas | Supabase → Authentication → Sign In / Providers → Email | mínimo 8 ou mais, com letras e números; proteção contra senha vazada ligada se o plano tiver (Pro ou acima), senão anotar | mínimo menor que 8 |
| 10 | Limites do login direto | Supabase → Authentication → Rate Limits | valores padrão ou menores; anotar | limite aumentado sem motivo |
| 18 | Cabeçalhos | `curl -sI https://DOMINIO/ \| grep -iE "content-security|x-content-type|x-frame|referrer-policy|permissions-policy|strict-transport"` | `Content-Security-Policy` (não a versão `Report-Only`) com `nonce-`; `nosniff`; `DENY`; `strict-origin-when-cross-origin`; `Permissions-Policy`; `strict-transport-security` | algum cabeçalho ausente ou a política só em relatório |
| 18 | Política não quebra tela | navegar loja, pedido, painel e totem; procurar `[csp]` no log da Vercel | nenhuma linha `[csp]` de origem legítima | tela quebrada por bloqueio |
| 19 | HTTPS e redirecionamento | `curl -sI http://DOMINIO/` e o mesmo para cada outro domínio do projeto | `308` para `https://` (os outros domínios levam ao principal) | página servida em `http` |
| 19 | Endereços de retorno do login | Supabase → Authentication → URL Configuration | Site URL igual ao domínio em `https`; lista só com domínios do projeto | `localhost`, domínio de terceiro ou curinga amplo |
| 9 | Cookie da sessão | navegador → DevTools → Application → Cookies, depois de entrar | `sb-…-auth-token` com `Secure` e `SameSite=Lax` | sem `Secure` |
| 12 | Verificação anti-robô | Vercel → Settings → Environment Variables (só os nomes); Cloudflare → Turnstile → domínios do widget; abrir cadastro, login, recuperação e um pedido em janela anônima | as duas chaves em Production, `DOMINIO` no widget, verificação visível e concluindo | verificação não aparece ou recusa um cadastro ou pedido legítimo |
| 2 | Varredura do GitHub | GitHub → Settings → Code security | "Secret scanning" e "Push protection" ligados (sem custo em repositório público) | alerta aberto sem tratamento |

**Limitação aceita (controle 9):** o cookie de sessão não é `HttpOnly`, porque o navegador lê a sessão (tempo real, segundo fator e totem). Compensação: a `Content-Security-Policy` de produção só executa script com o nonce da requisição, o que barra script injetado. Rever se o app passar a não precisar da sessão no navegador.

