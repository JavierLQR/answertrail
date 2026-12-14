# 0014 · Cobros con Stripe (modo test): `billing` es el único que habla con Stripe

Fecha: 2026-12-13 · Estado: aceptada · Diseño: Planes y cobros (fase 3); Eventos (`PlanChanged`,
`CreditsPurchased`, `TrialWillEnd`, `PaymentFailed`).

## Contexto

Las empresas pagan su plan (mensual o anual, con 14 días de prueba de Pro sin tarjeta) y el
paquete de 200 preguntas, y gestionan su tarjeta y sus facturas. Es un proyecto de aprendizaje:
nada se cobra de verdad, y todo tiene que funcionar también sin claves de Stripe.

## Decisión

- **`billing` es el único servicio que habla con Stripe**, con su SDK oficial: Checkout para pagar,
  el Customer Portal para cambiar de plan (con prorrateo), la tarjeta, cancelar y las facturas, y
  los webhooks para enterarse. Los demás solo ven sus eventos, que publica su relay (el outbox).
- **Modo test y nada más**, comprobado en tres sitios: `billing` solo acepta claves `sk_test_` (o
  `rk_test_`), `scripts/secrets.sh` no guarda otras y `scripts/stripe-setup.sh` no corre con otras.
- **Sin ids de Stripe en el código:** `stripe-setup.sh` crea los productos (con id fijo), sus
  precios con `lookup_key` (`pro_month`… `pack_200`, desde los precios de los contratos) y la
  configuración del portal; el checkout pide el precio por su `lookup_key`. Al leer una suscripción,
  el plan sale del producto (`answertrail_pro`…) y el periodo, del precio: una suscripción en un
  precio viejo (que ya no tiene `lookup_key` porque `stripe-setup` lo cambió) se sigue entendiendo
  *(tras la revisión de la fase 3)*.
- **Una sesión de Checkout caduca a la media hora** (lo mínimo en Stripe), y la web no ofrece otro
  plan al volver de pagar uno: dos suscripciones a la vez cobrarían las dos. Si aun así llega una
  segunda, el log lo avisa. Cancelar desde el portal deja la suscripción en marcha hasta su fecha, y
  la página lo dice ("Cancelado: termina el …").
- **Los webhooks** (`POST /billing/webhook`, sin sesión: una ruta pública dentro del prefijo
  `billing`, que pide sesión):
  - la firma se comprueba sobre el cuerpo tal cual llegó (Nest guarda el cuerpo crudo);
  - cada evento se apunta como atendido (`STRIPEEVENT#<id>`, 30 días) después de hacer su trabajo,
    no antes: si algo se corta, Stripe lo reintenta, y cada efecto es idempotente por sí mismo;
  - una suscripción (creada, cambiada o borrada) se vuelve a leer de Stripe: sus eventos pueden
    llegar desordenados, y manda lo que Stripe dice ahora. Una suscripción que acabó solo devuelve a
    Free si es la de la empresa;
  - el paquete suma sus créditos una vez por sesión de Checkout; los avisos (`TrialWillEnd` y
    `PaymentFailed`) se apuntan una vez por evento y `emails` los manda a los admins.
- **La empresa de un evento** sale de su cliente de Stripe (`CUSTOMER#<id>`), que crea `billing` la
  primera vez que la empresa va a Checkout o al portal.
- **Sin claves**, `billing` se despliega igual: `GET /billing` dice que no está configurado, lo
  demás responde 503 `billing-not-configured`, y `scripts/set-plan.sh` cambia el plan a mano (el
  relay publica `PlanChanged` como si se hubiera pagado; olvida la suscripción de Stripe que
  hubiera, así pagar después no queda bloqueado). Las claves se leen en cada petición:
  ponerlas, rotarlas o quitarlas con `secrets.sh` vale al momento.

## Consecuencias

- Cambiar Stripe por otra pasarela (Mercado Pago, Culqi, Lemon Squeezy) solo toca `billing`.
- Un webhook de un evento de suscripción hace una llamada más a Stripe (leer la suscripción).
- Los webhooks llegan a LocalStack con la Stripe CLI: `bash scripts/stripe-listen.sh` (un
  `stripe listen --events … --forward-to <API>/billing/webhook` con los eventos que atiende
  `billing`; su secreto, `stripe listen --print-secret`, va a `.env`).
- **Un ajuste se hace a mano, en el Dashboard:** que la suscripción se cancele cuando fallen todos
  los reintentos de un cobro (Billing → Revenue recovery → Retries). Si se queda en "past due", la
  empresa conservaría su plan sin pagar; con "cancelar", Stripe la borra y vuelve a Free.
- **Por comprobar con claves de prueba de verdad:** `stripe-setup.sh` y las llamadas del SDK solo
  se han comprobado con tipos (aquí no hay claves); son lo primero que hay que probar al tenerlas.
- Fase 2 de cobros, fuera: precio por asiento, exceso cobrado a fin de mes (Meters), factura para
  Enterprise y cupones.
