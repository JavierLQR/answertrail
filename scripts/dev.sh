#!/usr/bin/env bash
# Levanta AnswerTrail en tu máquina, de cero o encima de lo que ya hay: LocalStack, las claves JWT,
# la infra compartida, accounts, documents, answering, questionnaires, notifications, emails, usage,
# billing y audit. Al final te dice cómo entrar en la web.
#   bash scripts/dev.sh        (entorno dev)
# Usa tu LocalStack (puerto 4566). Si el del importador está en marcha, páralo antes: usan el mismo
# puerto.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"

ENV=${1:-dev}
check_env "$ENV"
cd "$ROOT"

docker compose up -d --wait
bash scripts/secrets.sh "$ENV"
bash scripts/deploy.sh shared "$ENV"
bash scripts/deploy.sh accounts "$ENV"
bash scripts/deploy.sh documents "$ENV"
bash scripts/deploy.sh answering "$ENV"
bash scripts/deploy.sh questionnaires "$ENV"
bash scripts/deploy.sh notifications "$ENV"
bash scripts/deploy.sh emails "$ENV"
bash scripts/deploy.sh usage "$ENV"
bash scripts/deploy.sh billing "$ENV"
bash scripts/deploy.sh audit "$ENV"
# El índice de Pinecone (solo si hay PINECONE_API_KEY en .env).
npm run -s create-index -w services/answering -- "$ENV"

cat <<EOF

Listo. Ahora:
  1. Crea tu empresa, con el email con el que entrarás en Google:
     bash scripts/create-company.sh $ENV <id> "<empresa>" <tu email> "<tu nombre>"
  2. Arranca la web y abre http://localhost:3000:
     bash scripts/web-dev.sh $ENV
EOF
