#!/usr/bin/env bash
# Trae a tu LocalStack los webhooks de tu cuenta de Stripe en modo test: la Stripe CLI los recibe y
# los reenvía a POST <API>/billing/webhook, firmados con el secreto de `stripe listen --print-secret`
# (el STRIPE_WEBHOOK_SECRET de .env). Déjalo corriendo mientras pruebas los pagos; Ctrl+C lo para.
#   bash scripts/stripe-listen.sh        (entorno dev)
# Usa STRIPE_SECRET_KEY de .env, así no hace falta `stripe login`. La CLI pide decir qué eventos
# reenviar: son los que atiende services/billing (si billing escucha uno nuevo, añádelo aquí).
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"

ENV=${1:-dev}
check_env "$ENV"

if ! command -v stripe >/dev/null; then
  echo "Falta la Stripe CLI: https://docs.stripe.com/stripe-cli" >&2
  exit 1
fi
if [[ "${STRIPE_SECRET_KEY:-}" != sk_test_* ]]; then
  echo "Falta STRIPE_SECRET_KEY de prueba (sk_test_…) en .env" >&2
  exit 1
fi

SHARED="$ROOT/infra/shared"
terraform -chdir="$SHARED" init -input=false -reconfigure >/dev/null
terraform -chdir="$SHARED" workspace select "$ENV" >/dev/null
API_URL=$(terraform -chdir="$SHARED" output -raw api_url)

EVENTS=checkout.session.completed,checkout.session.async_payment_succeeded
EVENTS+=,customer.subscription.created,customer.subscription.updated
EVENTS+=,customer.subscription.deleted,customer.subscription.trial_will_end
EVENTS+=,invoice.paid,invoice.payment_failed

echo "Reenviando los webhooks de Stripe a $API_URL/billing/webhook" >&2
# La clave va por el entorno, no en la línea de comandos (así no sale en ps).
STRIPE_API_KEY=$STRIPE_SECRET_KEY exec stripe listen --events "$EVENTS" \
  --forward-to "$API_URL/billing/webhook"
