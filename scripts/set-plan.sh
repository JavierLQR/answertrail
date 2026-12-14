#!/usr/bin/env bash
# Cambia a mano el plan de una empresa, sin Stripe: para el ensayo, los tests y mientras no haya
# claves de Stripe. El relay de billing publica PlanChanged y usage, documents y accounts aplican
# los límites del plan, como si se hubiera pagado.
#   bash scripts/set-plan.sh dev acme business      (free, pro, business o enterprise)
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"

ENV=${1:?indica el entorno: dev o prod}
check_env "$ENV"
shift

cd "$ROOT"
TABLE_NAME=answertrail-billing-$ENV AWS_ENDPOINT_URL=$LOCALSTACK_URL \
  npm run -s set-plan -w services/billing -- "$@"
