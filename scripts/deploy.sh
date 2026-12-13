#!/usr/bin/env bash
# Despliega un stack de Terraform en un entorno: la infra compartida o un servicio. En un servicio,
# antes empaqueta sus Lambdas.
#   bash scripts/deploy.sh shared dev
#   bash scripts/deploy.sh accounts dev
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"

STACK=${1:?indica el stack: shared o un servicio (accounts…)}
ENV=${2:?indica el entorno: dev o prod}
check_env "$ENV"
DIR=$(stack_dir "$STACK")
if [ ! -d "$DIR" ]; then
  echo "No existe $DIR" >&2
  exit 1
fi

ensure_state_bucket
if [ "$STACK" != shared ]; then
  node "$ROOT/scripts/build-lambdas.mjs" "$STACK"
fi

terraform -chdir="$DIR" init -input=false -reconfigure >/dev/null
# Cada entorno es un workspace, con su propio state.
terraform -chdir="$DIR" workspace select -or-create "$ENV"
terraform -chdir="$DIR" plan -input=false -out=tfplan
terraform -chdir="$DIR" apply -input=false tfplan
