#!/usr/bin/env bash
# Guarda en SSM los secretos de un entorno. Se crean aquí y no en Terraform para que no queden en
# el state, y nunca se imprimen.
# 1. El par de claves con el que accounts firma las sesiones (ES256):
#      /answertrail/<env>/jwt/private-key   SecureString: solo la lee accounts
#      /answertrail/<env>/jwt/public-key    String: la leen todos los servicios
#    Si ya existen no las toca: cambiarlas cerraría todas las sesiones abiertas.
# 2. Las claves de la IA, si están en .env (GEMINI_API_KEY y PINECONE_API_KEY):
#      /answertrail/<env>/gemini/api-key y /answertrail/<env>/pinecone/api-key (SecureString)
#    Estas sí se sobrescriben: así una clave nueva en .env llega al volver a ejecutarlo.
#   bash scripts/secrets.sh dev
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"

ENV=${1:?indica el entorno: dev o prod}
check_env "$ENV"
PREFIX=/answertrail/$ENV/jwt
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

exists() {
  aws_local ssm get-parameter --name "$1" >/dev/null 2>&1
}

jwt_keys() {
  if exists "$PREFIX/private-key" && exists "$PREFIX/public-key"; then
    echo "Las claves JWT de $ENV ya existen"
    return
  fi
  if exists "$PREFIX/private-key" || exists "$PREFIX/public-key"; then
    echo "Solo existe una de las dos claves en $PREFIX: bórrala y vuelve a ejecutar este script" >&2
    exit 1
  fi
  openssl ecparam -name prime256v1 -genkey -noout -out "$TMP/ec.pem"
  openssl pkcs8 -topk8 -nocrypt -in "$TMP/ec.pem" -out "$TMP/private.pem"
  openssl ec -in "$TMP/ec.pem" -pubout -out "$TMP/public.pem" 2>/dev/null

  aws_local ssm put-parameter --name "$PREFIX/private-key" --type SecureString \
    --value "file://$TMP/private.pem" >/dev/null
  aws_local ssm put-parameter --name "$PREFIX/public-key" --type String \
    --value "file://$TMP/public.pem" >/dev/null
  echo "Claves JWT de $ENV creadas en SSM ($PREFIX)"
}

# Una clave de .env a SSM, por archivo (así no pasa por la línea de órdenes) y sin imprimirla.
ai_key() {
  local variable=$1 name=$2
  if [ -z "${!variable:-}" ]; then
    echo "Sin $variable en .env: el indexado dirá que la IA no está configurada"
    return
  fi
  printf '%s' "${!variable}" >"$TMP/$variable"
  aws_local ssm put-parameter --name "$name" --type SecureString --overwrite \
    --value "file://$TMP/$variable" >/dev/null
  echo "$variable guardada en SSM ($name)"
}

jwt_keys
ai_key GEMINI_API_KEY "/answertrail/$ENV/gemini/api-key"
ai_key PINECONE_API_KEY "/answertrail/$ENV/pinecone/api-key"
