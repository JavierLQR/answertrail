#!/usr/bin/env bash
# Da de alta una empresa con su primer admin: la persona que entrará con Google con ese email.
#   bash scripts/create-company.sh dev acme "Acme" ana@acme.com "Ana"
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"

ENV=${1:?indica el entorno: dev o prod}
check_env "$ENV"
shift

cd "$ROOT"
TABLE_NAME=answertrail-accounts-$ENV AWS_ENDPOINT_URL=$LOCALSTACK_URL \
  npm run -s create-company -w services/accounts -- "$@"
