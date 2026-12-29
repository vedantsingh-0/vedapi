#!/usr/bin/env bash
# Standalone development database only. Never use this script on a production machine.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
[[ "$(id -u)" -ne 0 ]] || { echo "Run as your normal user, not root."; exit 1; }
[[ -z "${DATABASE_URL:-}" && -z "${JWT_SECRET:-}" && -z "${JWT_REFRESH_SECRET:-}" ]] || { echo "Use a fresh terminal without exported database or token settings."; exit 1; }
[[ -z "${NODE_ENV:-}" || "$NODE_ENV" == development ]] || { echo "Use development mode.";exit 1; }
if [[ -z "${PG_BIN:-}" ]]; then
  PG_BIN="$(pg_config --bindir 2>/dev/null || true)"
fi
[[ -x "$PG_BIN/pg_ctl" && -x "$PG_BIN/initdb" ]] || { echo "Install PostgreSQL and its client tools, or set PG_BIN to their bin directory."; exit 1; }
db="$PWD/.vedapi-local"
envfile=apps/api/.env
port=55432
start() {
  [[ -f "$db/data/PG_VERSION" && -f "$envfile" ]] || { echo "Run setup first.";exit 1; }
  if ! "$PG_BIN/pg_ctl" -D "$db/data" status >/dev/null; then
    "$PG_BIN/pg_ctl" -D "$db/data" -l "$db/postgres.log" -o "-p $port -h 127.0.0.1 -c unix_socket_directories=''" -w start
  fi
}
case "${1:-setup}" in
  setup)
    [[ ! -e "$envfile" && ! -L "$envfile" && ! -e "$db" && ! -L "$db" ]] || { echo "Existing local database or apps/api/.env detected. Nothing was overwritten. See docs/LOCAL_SETUP.md."; exit 1; }
    [[ -x node_modules/.bin/prisma ]] || { echo "Run npm ci first.";exit 1; }
    mkdir "$db"
    secret="$(node -p 'require("node:crypto").randomBytes(32).toString("hex")')"
    printf '%s\n' "$secret" > "$db/initial-secret"
    trap 'rm -f "$db/initial-secret"' EXIT
    "$PG_BIN/initdb" -D "$db/data" -U vedapi_local --auth=scram-sha-256 --pwfile="$db/initial-secret" --encoding=UTF8 --locale=C > "$db/init.log"
    rm -f "$db/initial-secret"
    (
      set -o noclobber
      printf 'NODE_ENV=development\nPORT=4000\nWEB_URL=http://localhost:5173\nDATABASE_URL=postgresql://vedapi_local:%s@127.0.0.1:%s/vedapi_local\nJWT_SECRET=%s\nJWT_REFRESH_SECRET=%s\n' "$secret" "$port" "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > "$envfile"
    )
    start
    npm run db:generate -w apps/api
    npm run db:migrate:deploy -w apps/api
    (cd apps/api && node scripts/local-therapist.mjs)
    echo 'Ready. Run npm run dev and open http://localhost:5173/login'
    ;;
  update)
    start
    npm run db:generate -w apps/api
    npm run db:migrate:deploy -w apps/api
    (cd apps/api && node scripts/local-therapist.mjs --update-catalog)
    ;;
  start) start ;;
  stop) "$PG_BIN/pg_ctl" -D "$db/data" -m fast -w stop ;;
  *) echo 'Usage: bash scripts/vedapi-local.sh [setup|update|start|stop]';exit 1 ;;
esac
