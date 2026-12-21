#!/bin/sh
# Banco desta cópia. Chamado por scripts/ambiente.mjs, que define as variáveis:
#   BALCAO_ROOT     raiz da cópia
#   BALCAO_PROJECT  nome do projeto compose da cópia (balcao-<id>)
#   BALCAO_PG_PORT  porta publicada do Postgres (só em "up")
#   BALCAO_PG_DB    nome do banco (só em "up")
#   DATABASE_URL    URL do banco (só em "prepare")
# Uso: db.sh up | down | purge | port | prepare
set -eu

: "${BALCAO_ROOT:?}" "${BALCAO_PROJECT:?}"
compose() {
  docker compose -p "$BALCAO_PROJECT" -f "$BALCAO_ROOT/docker-compose.yml" "$@"
}

case "${1:-}" in
  up)
    compose up -d --wait db
    ;;
  down)
    compose down
    ;;
  purge)
    compose down -v
    ;;
  port)
    # Porta publicada do container desta cópia, se estiver no ar (vazio se não estiver).
    compose port db 5432 2>/dev/null || true
    ;;
  prepare)
    : "${DATABASE_URL:?}"
    cd "$BALCAO_ROOT/api"
    npx prisma generate
    npx prisma migrate deploy
    npm run seed
    ;;
  *)
    echo "uso: $0 up|down|purge|port|prepare" >&2
    exit 2
    ;;
esac
