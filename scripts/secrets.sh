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
# 3. Las de Pusher, si están las cuatro en .env (PUSHER_APP_ID, PUSHER_KEY, PUSHER_SECRET y
#    PUSHER_CLUSTER): /answertrail/<env>/pusher, un SecureString con { appId, key, secret, cluster }.
#    También se sobrescriben.
# 4. Las de Brevo, si están en .env (BREVO_API_KEY y BREVO_SENDER_EMAIL, un remitente verificado en
#    Brevo): /answertrail/<env>/brevo, un SecureString con { apiKey, senderEmail }. Se sobrescriben.
# 5. El secreto con que emails firma los enlaces de baja: /answertrail/<env>/emails/unsubscribe-secret
#    (SecureString, 32 bytes al azar). Si ya existe no se toca: cambiarlo rompería los enlaces de los
#    correos ya enviados.
# 6. Las de Stripe, si están en .env (STRIPE_SECRET_KEY, de prueba, y STRIPE_WEBHOOK_SECRET):
#    /answertrail/<env>/stripe, un SecureString con { secretKey, webhookSecret }. Se sobrescriben.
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

# Las cuatro de Pusher, en un JSON, por archivo y sin imprimirlas. El JSON lo arma Node desde el
# entorno, así ningún valor pasa por la línea de órdenes.
pusher_keys() {
  if [ -z "${PUSHER_APP_ID:-}" ] || [ -z "${PUSHER_KEY:-}" ] || [ -z "${PUSHER_SECRET:-}" ] ||
    [ -z "${PUSHER_CLUSTER:-}" ]; then
    echo "Sin las cuatro claves de Pusher en .env: la web no tendrá avisos en vivo"
    return
  fi
  PUSHER_APP_ID=$PUSHER_APP_ID PUSHER_KEY=$PUSHER_KEY PUSHER_SECRET=$PUSHER_SECRET \
    PUSHER_CLUSTER=$PUSHER_CLUSTER node -e 'const e = process.env;
      process.stdout.write(JSON.stringify({ appId: e.PUSHER_APP_ID, key: e.PUSHER_KEY,
        secret: e.PUSHER_SECRET, cluster: e.PUSHER_CLUSTER }))' >"$TMP/pusher.json"
  aws_local ssm put-parameter --name "/answertrail/$ENV/pusher" --type SecureString --overwrite \
    --value "file://$TMP/pusher.json" >/dev/null
  echo "Claves de Pusher guardadas en SSM (/answertrail/$ENV/pusher)"
}

pusher_keys

# Las dos de Brevo, en un JSON armado por Node desde el entorno (ningún valor en la línea de órdenes).
brevo_keys() {
  if [ -z "${BREVO_API_KEY:-}" ] || [ -z "${BREVO_SENDER_EMAIL:-}" ]; then
    echo "Sin BREVO_API_KEY y BREVO_SENDER_EMAIL en .env: los correos quedarán apuntados sin enviarse"
    return
  fi
  BREVO_API_KEY=$BREVO_API_KEY BREVO_SENDER_EMAIL=$BREVO_SENDER_EMAIL node -e 'const e = process.env;
      process.stdout.write(JSON.stringify({ apiKey: e.BREVO_API_KEY,
        senderEmail: e.BREVO_SENDER_EMAIL }))' >"$TMP/brevo.json"
  aws_local ssm put-parameter --name "/answertrail/$ENV/brevo" --type SecureString --overwrite \
    --value "file://$TMP/brevo.json" >/dev/null
  echo "Claves de Brevo guardadas en SSM (/answertrail/$ENV/brevo)"
}

unsubscribe_secret() {
  local name=/answertrail/$ENV/emails/unsubscribe-secret
  if exists "$name"; then
    echo "El secreto de las bajas de $ENV ya existe"
    return
  fi
  openssl rand -base64 32 | tr -d '\n' >"$TMP/unsubscribe"
  aws_local ssm put-parameter --name "$name" --type SecureString \
    --value "file://$TMP/unsubscribe" >/dev/null
  echo "Secreto de las bajas de $ENV creado en SSM ($name)"
}

# Las dos de Stripe, en un JSON armado por Node desde el entorno (ningún valor en la línea de
# órdenes). Solo de prueba: billing no acepta otras.
stripe_keys() {
  if [ -z "${STRIPE_SECRET_KEY:-}" ] || [ -z "${STRIPE_WEBHOOK_SECRET:-}" ]; then
    echo "Sin STRIPE_SECRET_KEY y STRIPE_WEBHOOK_SECRET en .env: billing responderá 503 y el plan se cambia a mano (set-plan.sh)"
    return
  fi
  case "$STRIPE_SECRET_KEY" in
    sk_test_* | rk_test_*) ;;
    *)
      echo "STRIPE_SECRET_KEY no es de prueba (sk_test_… o rk_test_…): AnswerTrail solo cobra en modo test" >&2
      exit 1
      ;;
  esac
  STRIPE_SECRET_KEY=$STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET=$STRIPE_WEBHOOK_SECRET node -e '
      const e = process.env;
      process.stdout.write(JSON.stringify({ secretKey: e.STRIPE_SECRET_KEY,
        webhookSecret: e.STRIPE_WEBHOOK_SECRET }))' >"$TMP/stripe.json"
  aws_local ssm put-parameter --name "/answertrail/$ENV/stripe" --type SecureString --overwrite \
    --value "file://$TMP/stripe.json" >/dev/null
  echo "Claves de Stripe guardadas en SSM (/answertrail/$ENV/stripe)"
}

brevo_keys
unsubscribe_secret
stripe_keys
