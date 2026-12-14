#!/usr/bin/env bash
# Prepara tu cuenta de Stripe en modo test: los productos (Pro, Business, Enterprise y el paquete de
# 200 preguntas), sus precios con lookup_key (pro_month, pack_200…) y la configuración del Customer
# Portal (cambiar de plan con prorrateo, la tarjeta, cancelar y las facturas). No toca LocalStack:
# habla con Stripe con STRIPE_SECRET_KEY de .env, que tiene que ser de prueba. Repetirlo no duplica
# nada, y si cambian los precios de los contratos los pone al día.
#   bash scripts/stripe-setup.sh
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"

if [ -z "${STRIPE_SECRET_KEY:-}" ]; then
  echo "Falta STRIPE_SECRET_KEY en .env (Stripe → Developers → API keys, en modo test)" >&2
  exit 1
fi

cd "$ROOT"
npm run -s stripe-setup -w services/billing
