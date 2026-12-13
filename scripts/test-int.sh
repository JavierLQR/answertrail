#!/usr/bin/env bash
# Corre los tests de integración de un servicio contra un LocalStack ya desplegado (npm run up).
#   npm run test:int -- accounts                                    (tu LocalStack, entorno dev)
#   LOCALSTACK_URL=http://localhost:4567 npm run test:int -- accounts dev       (el ensayo)
# La URL de la API sale del output de Terraform de infra/shared: no hay que copiarla a mano.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"

SERVICE=${1:?indica el servicio: accounts…}
ENV=${2:-dev}
check_env "$ENV"

SHARED=$(stack_dir shared)
terraform -chdir="$SHARED" init -input=false -reconfigure >/dev/null
terraform -chdir="$SHARED" workspace select "$ENV" >/dev/null
API_BASE=$(terraform -chdir="$SHARED" output -raw api_url)

cd "$ROOT"
ENV_NAME=$ENV API_BASE=$API_BASE npm run test:int -w "services/$SERVICE"
