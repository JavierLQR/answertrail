#!/usr/bin/env bash
# Publica un UserJoined por cada persona que ya existía antes de la fase 2, para que emails conozca
# a todo el equipo (los nuevos llegan solos por el relay de accounts). Repetirlo no hace daño.
#   bash scripts/publish-users.sh dev
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"

ENV=${1:?indica el entorno: dev o prod}
check_env "$ENV"

cd "$ROOT"
TABLE_NAME=answertrail-accounts-$ENV EVENT_BUS_NAME=answertrail-$ENV AWS_ENDPOINT_URL=$LOCALSTACK_URL \
  npm run -s publish-users -w services/accounts
