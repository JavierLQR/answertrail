#!/usr/bin/env bash
# Lo común a todos los scripts: a qué LocalStack hablar, con qué credenciales y unas funciones.
# No se ejecuta solo: los demás scripts lo cargan con "source".
#
# LOCALSTACK_URL decide el destino. Por defecto es tu LocalStack (http://localhost:4566); el ensayo
# usa LOCALSTACK_URL=http://localhost:4567. Si viene del shell, manda sobre lo que diga .env.
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

shell_localstack_url=${LOCALSTACK_URL:-}
if [ -f "$ROOT/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$ROOT/.env"
  set +a
fi
LOCALSTACK_URL=${shell_localstack_url:-${LOCALSTACK_URL:-http://localhost:4566}}
export LOCALSTACK_URL

# Credenciales de mentira: LocalStack las pide pero no las comprueba. La región va dos veces: el CLI
# lee AWS_DEFAULT_REGION y la SDK de JS (create-company, tests) lee AWS_REGION.
export AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test AWS_DEFAULT_REGION=us-east-1 AWS_REGION=us-east-1
# Dónde guarda Terraform el state (el backend S3 lee esta variable) y a qué LocalStack habla.
export AWS_ENDPOINT_URL_S3=$LOCALSTACK_URL
export TF_VAR_localstack_url=$LOCALSTACK_URL
if [ -n "${GOOGLE_CLIENT_ID:-}" ]; then
  export TF_VAR_google_client_id=$GOOGLE_CLIENT_ID
fi

# Siempre a la vista: así nunca se despliega en el LocalStack equivocado.
echo "Destino: $LOCALSTACK_URL" >&2

aws_local() {
  aws --endpoint-url "$LOCALSTACK_URL" "$@"
}

check_env() {
  case "${1:-}" in
    dev | prod) ;;
    *)
      echo "Entorno desconocido: '${1:-}' (usa dev o prod)" >&2
      exit 1
      ;;
  esac
}

# Terraform no puede crear el bucket donde guarda su propio state: tiene que existir antes de init.
ensure_state_bucket() {
  if ! aws_local s3api head-bucket --bucket terraform-state >/dev/null 2>&1; then
    aws_local s3api create-bucket --bucket terraform-state >/dev/null
    echo "Bucket terraform-state creado" >&2
  fi
}

# Dónde está el Terraform de un stack: "shared" o el nombre de un servicio.
stack_dir() {
  if [ "$1" = shared ]; then
    echo "$ROOT/infra/shared"
  else
    echo "$ROOT/services/$1/infra"
  fi
}
