#!/usr/bin/env bash
# Arranca la web en tu máquina (next dev) contra la API de un entorno. Las llamadas a /api pasan por
# el proxy de Next hasta el API Gateway: web y API son el mismo origen y las cookies funcionan.
#   bash scripts/web-dev.sh                 (dev, en http://localhost:3000)
#   PORT=3100 bash scripts/web-dev.sh dev   (otro puerto)
# Escribe web/.env.development.local (no se sube a git) con la URL de la API, el cliente de Google y
# la clave pública y el cluster de Pusher (para los avisos en vivo; sin ellos, la web no conecta).
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"

ENV=${1:-dev}
check_env "$ENV"
SHARED="$ROOT/infra/shared"

terraform -chdir="$SHARED" init -input=false -reconfigure >/dev/null
terraform -chdir="$SHARED" workspace select "$ENV" >/dev/null
API_URL=$(terraform -chdir="$SHARED" output -raw api_url)

# La clave pública de Pusher solo si están las cuatro (como en secrets.sh): con media configuración,
# la web conectaría y cada página recibiría un 503 al pedir el permiso del canal.
PUSHER_PUBLIC_KEY= PUSHER_PUBLIC_CLUSTER=
if [ -n "${PUSHER_APP_ID:-}" ] && [ -n "${PUSHER_KEY:-}" ] && [ -n "${PUSHER_SECRET:-}" ] &&
  [ -n "${PUSHER_CLUSTER:-}" ]; then
  PUSHER_PUBLIC_KEY=$PUSHER_KEY PUSHER_PUBLIC_CLUSTER=$PUSHER_CLUSTER
fi
printf 'API_URL=%s\nNEXT_PUBLIC_GOOGLE_CLIENT_ID=%s\nNEXT_PUBLIC_PUSHER_KEY=%s\nNEXT_PUBLIC_PUSHER_CLUSTER=%s\n' \
  "$API_URL" "${GOOGLE_CLIENT_ID:-}" "$PUSHER_PUBLIC_KEY" "$PUSHER_PUBLIC_CLUSTER" \
  >"$ROOT/web/.env.development.local"
echo "La web usará la API de $ENV: $API_URL" >&2

cd "$ROOT"
exec npm run dev -w web -- --port "${PORT:-3000}"
