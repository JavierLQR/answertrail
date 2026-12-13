#!/usr/bin/env bash
# Crea el par de claves con el que accounts firma las sesiones (ES256) y lo guarda en SSM:
#   /answertrail/<env>/jwt/private-key   SecureString: solo la lee accounts
#   /answertrail/<env>/jwt/public-key    String: la leen todos los servicios
# Se crean aquí y no en Terraform para que no queden en el state. Si ya existen no hace nada:
# cambiarlas cerraría todas las sesiones abiertas.
#   bash scripts/secrets.sh dev
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"

ENV=${1:?indica el entorno: dev o prod}
check_env "$ENV"
PREFIX=/answertrail/$ENV/jwt

exists() {
  aws_local ssm get-parameter --name "$1" >/dev/null 2>&1
}

if exists "$PREFIX/private-key" && exists "$PREFIX/public-key"; then
  echo "Las claves JWT de $ENV ya existen"
  exit 0
fi
if exists "$PREFIX/private-key" || exists "$PREFIX/public-key"; then
  echo "Solo existe una de las dos claves en $PREFIX: bórrala y vuelve a ejecutar este script" >&2
  exit 1
fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
openssl ecparam -name prime256v1 -genkey -noout -out "$TMP/ec.pem"
openssl pkcs8 -topk8 -nocrypt -in "$TMP/ec.pem" -out "$TMP/private.pem"
openssl ec -in "$TMP/ec.pem" -pubout -out "$TMP/public.pem" 2>/dev/null

aws_local ssm put-parameter --name "$PREFIX/private-key" --type SecureString \
  --value "file://$TMP/private.pem" >/dev/null
aws_local ssm put-parameter --name "$PREFIX/public-key" --type String \
  --value "file://$TMP/public.pem" >/dev/null
echo "Claves JWT de $ENV creadas en SSM ($PREFIX)"
