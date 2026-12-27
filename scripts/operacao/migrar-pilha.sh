#!/usr/bin/env bash
# Aplica ou desfaz a pilha de migrations, UM ARQUIVO POR TRANSAÇÃO, registrando cada versão em
# supabase_migrations.schema_migrations na mesma transação. Roteiro: docs/operacao/publicacao-pilha.md.
#
#   migrar-pilha.sh estado              o que está e o que não está registrado (só leitura)
#   migrar-pilha.sh primeiro            só a de privilégio mínimo em perfis, antes das demais (funciona com o app atual)
#   migrar-pilha.sh janela              tudo menos as cinco que só entram depois do app novo (pula o que já entrou)
#   migrar-pilha.sh restantes           as cinco (só com o app novo no ar)
#   migrar-pilha.sh desfazer restantes  desfaz só as cinco (antes de voltar o app)
#   migrar-pilha.sh desfazer restantes-app-novo
#                                       desfaz as cinco menos a revogação do checkout (20261212090000): para quando o
#                                       app novo continua no ar e não precisa do acesso antigo
#   migrar-pilha.sh desfazer <versão>   desfaz as registradas MAIORES que <versão>, na ordem inversa da aplicação
#                                       (20261106000000 desfaz os pendentes; ficam as duas de supabase/migrations e a
#                                       do comando `primeiro`)
#   migrar-pilha.sh desfazer primeiro   desfaz só a do comando `primeiro`
#
# Rodar da raiz do repositório. DATABASE_URL: conexão direta ou pooler em modo sessão (porta 5432), SEM a senha;
# a senha vem de PGPASSFILE ou PGPASSWORD. Repetir o mesmo comando depois de um erro é seguro: pula o que já entrou.
set -euo pipefail

DEPOIS_DO_APP='20261212090000|20261212095000|20270104000000|20270105000000|20270108000000'
# só o app atual precisa dela desfeita; com o app novo no ar, desfazê-la só devolve o acesso antigo ao checkout
REVOGACAO_CHECKOUT='20261212090000'
# independente das demais e do app atual: pode entrar antes de todas, e desfazer a pilha não a retira
PRIMEIRO='20270103000000'
: "${DATABASE_URL:?defina DATABASE_URL (sem a senha)}"
case "$DATABASE_URL" in
  *:6543*) echo "RECUSADO: porta 6543 é o pooler em modo transação. Use a conexão direta ou o modo sessão (5432)." >&2; exit 2 ;;
  *://*:*@*|*password=*) echo "RECUSADO: a senha está na URL e apareceria na lista de processos. Use PGPASSFILE ou PGPASSWORD." >&2; exit 2 ;;
esac

base() { psql "$DATABASE_URL" -X -q -v ON_ERROR_STOP=1 "$@"; }

# Os arquivos da pilha, em ordem de versão: os dois de supabase/migrations que a produção ainda não tem e os pendentes.
arquivos() {
  printf '%s\n' supabase/migrations/20261105010000_cash_movements.sql supabase/migrations/20261106000000_cash_session_sales.sql
  ls supabase/pending/*.sql | sort
}

registrada() { [[ "$(base -At -c "select 1 from supabase_migrations.schema_migrations where version = '$1'")" == "1" ]]; }

aplicar() { # aplicar <arquivo>
  local nome versao
  nome="$(basename "$1" .sql)"
  versao="${nome%%_*}"
  if registrada "$versao"; then return 0; fi
  echo "== $nome"
  base --single-transaction \
    -c "set local lock_timeout = '5s'" \
    -f "$1" \
    -c "insert into supabase_migrations.schema_migrations (version, name) values ('$versao', '${nome#*_}')" \
    || { echo "PAROU em $nome: nada desse arquivo ficou. Veja o erro e repita o mesmo comando." >&2; exit 1; }
}

case "${1:-}" in
  estado)
    for f in $(arquivos); do
      v="$(basename "$f")"; v="${v%%_*}"
      if registrada "$v"; then echo "aplicada  $(basename "$f" .sql)"; else echo "falta     $(basename "$f" .sql)"; fi
    done
    ;;
  primeiro)
    for f in $(arquivos | grep "$PRIMEIRO"); do aplicar "$f"; done
    echo "primeiro completo"
    ;;
  janela)
    for f in $(arquivos | grep -Ev "$DEPOIS_DO_APP"); do aplicar "$f"; done
    echo "janela completa"
    ;;
  restantes)
    for f in $(arquivos | grep -E "$DEPOIS_DO_APP"); do aplicar "$f"; done
    echo "restantes completas"
    ;;
  desfazer)
    limite="${2:?informe restantes, restantes-app-novo, primeiro ou a versão limite, ex.: desfazer 20261212020000 (ela e as anteriores ficam)}"
    # ordem inversa da aplicação: primeiro as cinco que entraram por último, depois as demais da mais nova para a mais antiga
    lista="$(arquivos | grep '^supabase/pending/' | grep -E "$DEPOIS_DO_APP" | sort -r)"
    if [[ "$limite" == restantes ]]; then
      limite=00000000000000
    elif [[ "$limite" == restantes-app-novo ]]; then
      lista="$(grep -v "$REVOGACAO_CHECKOUT" <<<"$lista")"
      limite=00000000000000
    elif [[ "$limite" == primeiro ]]; then
      lista="$(arquivos | grep "$PRIMEIRO")"
      limite=00000000000000
    else
      [[ "$limite" =~ ^[0-9]{14}$ ]] || { echo "versão inválida: $limite" >&2; exit 2; }
      lista+=$'\n'"$(arquivos | grep '^supabase/pending/' | grep -Ev "$DEPOIS_DO_APP|$PRIMEIRO" | sort -r)"
    fi
    for f in $lista; do
      nome="$(basename "$f" .sql)"
      versao="${nome%%_*}"
      [[ "$versao" > "$limite" ]] || continue
      registrada "$versao" || continue
      echo "== desfazendo $nome"
      base --single-transaction \
        -c "set local lock_timeout = '5s'" \
        -f "supabase/pending/rollback/$nome.down.sql" \
        -c "delete from supabase_migrations.schema_migrations where version = '$versao'" \
        || { echo "PAROU em $nome: esse rollback não foi aplicado. Veja o erro e repita o mesmo comando." >&2; exit 1; }
    done
    echo "desfazer $2: pronto"
    ;;
  *)
    echo "uso: migrar-pilha.sh estado | primeiro | janela | restantes | desfazer restantes|restantes-app-novo|primeiro|<versão>" >&2
    exit 2
    ;;
esac
