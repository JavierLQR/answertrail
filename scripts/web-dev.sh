#!/usr/bin/env bash
# Arranca la web en tu máquina (next dev) contra la API de un entorno. Las llamadas a /api pasan por
# el proxy de Next hasta el API Gateway: web y API son el mismo origen y las cookies funcionan.
#   bash scripts/web-dev.sh                 (dev, en http://localhost:3000)
#   PORT=3100 bash scripts/web-dev.sh dev   (otro puerto)
# Escribe web/.env.development.local (no se sube a git) con la URL de la API y el cliente de Google.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"

ENV=${1:-dev}
check_env "$ENV"
SHARED="$ROOT/infra/shared"

terraform -chdir="$SHARED" init -input=false -reconfigure >/dev/null
terraform -chdir="$SHARED" workspace select "$ENV" >/dev/null
API_URL=$(terraform -chdir="$SHARED" output -raw api_url)

printf 'API_URL=%s\nNEXT_PUBLIC_GOOGLE_CLIENT_ID=%s\n' "$API_URL" "${GOOGLE_CLIENT_ID:-}" \
  >"$ROOT/web/.env.development.local"
echo "La web usará la API de $ENV: $API_URL" >&2

cd "$ROOT"
exec npm run dev -w web -- --port "${PORT:-3000}"
