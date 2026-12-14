# Fase 3 · Planes, cuotas y cobros: plan de implementación

> **Para agentes:** sub-skill obligatoria: superpowers:subagent-driven-development (recomendada) o
> superpowers:executing-plans para ejecutar este plan tarea a tarea. Los pasos usan casillas
> (`- [ ]`) para seguir el avance.

**Objetivo:** que cada empresa tenga un plan (Free, Pro, Business, Enterprise) con sus límites
(preguntas al mes, documentos, personas), que un cuestionario solo se responda si hay cupo (si no,
"sin cupo" y la web ofrece el paquete extra), que el admin pague con Stripe en modo test
(suscripción mensual o anual, prueba de Pro sin tarjeta, paquete de 200 preguntas, Customer Portal)
y que la empresa vea su uso y el coste estimado de la IA.

**Arquitectura:**
- **`billing`** (nuevo) es el único que habla con Stripe: Checkout, el Customer Portal y sus
  webhooks (`POST /billing/webhook`, firmados). Guarda la suscripción de cada empresa y, por su
  relay, publica `PlanChanged`, `CreditsPurchased`, `TrialWillEnd` y `PaymentFailed`.
- **`usage`** (nuevo) lleva las cuentas: el plan y los créditos de cada empresa (de `billing`), las
  preguntas del mes (la reserva de la saga), los documentos y el coste estimado (de los tokens de
  `QuestionAnswered`). Responde a `QuestionnaireSubmitted` con `QuotaReserved` o `QuotaRejected`, y
  avisa con `QuotaWarning` al pasar del 80 %.
- **La saga en `questionnaires`:** el parser guarda las preguntas retenidas (`HELD`) y pasa a
  `SUBMITTED` (sale `QuestionnaireSubmitted`); con `QuotaReserved` las preguntas pasan a `PENDING`
  (el relay publica cada `QuestionReceived`) y el cuestionario a `ANSWERING`; con `QuotaRejected`,
  a `NO_QUOTA`, y `POST /questionnaires/{id}/retry` lo vuelve a pedir tras comprar el paquete.
- **Los otros límites, donde se sube:** `documents` y `accounts` guardan su copia de los límites
  del plan (de `PlanChanged`) y no dejan subir el documento ni invitar a la persona de más.
- **`emails`** gana tres correos (prueba que termina, pago fallido, 80 % de las preguntas) y
  **`notifications/live`** avisa a la web de "sin cupo" y del 80 %.
- **Web:** "Ajustes → Plan" (solo admin): plan, uso del mes, coste estimado, cambiar de plan,
  comprar el paquete y el portal; el cuestionario "sin cupo" ofrece el paquete y reintentar.

**Stack:** lo de siempre, más el SDK oficial de Stripe (`stripe`) en `billing`: Checkout, Portal y
la firma de los webhooks son muchas llamadas, y su SDK es la forma normal de hacerlas.

**Spec:** [docs/design/2026-12-13-answertrail.md](../design/2026-12-13-answertrail.md): Planes y
cobros (fase 3); Eventos (`QuestionnaireSubmitted`, `QuotaReserved`, `QuotaRejected`,
`QuotaWarning`, `PlanChanged`, `CreditsPurchased`, `TrialWillEnd`, `PaymentFailed`); Flujos ("en la
fase 3 cambia el paso 7, con una saga"); Correos.

## Alcance

**Entra:** lo de arriba, con sus contratos, su infra, su CI y sus tests.

**Queda para después** (Stripe, fase 2 de cobros): precio por asiento, exceso cobrado a fin de mes
(Meters), factura para Enterprise y cupones; un límite de ritmo por empresa (hoy lo pone la
concurrencia de `answering` para todas).

## Global Constraints

- Las de siempre (commits al final de todas las fases; ensayo en 4567, nunca 4566; ningún secreto
  impreso ni en el state de Terraform; contratos en `packages/contracts`).
- **Planes** (`packages/contracts`, una sola tabla de planes para todos; `null` = sin límite):

  | Plan | Precio de mentira | Preguntas/mes | Documentos | Personas |
  |---|---|---|---|---|
  | `free` | $0 | 50 | 5 | 1 |
  | `pro` | $29/mes o $290/año, 14 días de prueba sin tarjeta | 500 | 50 | 5 |
  | `business` | $99/mes o $990/año | 3.000 | `null` | 20 |
  | `enterprise` | $299/mes o $2.990/año | 10.000 | `null` | `null` |
  | paquete | $10, pago único | +200 (créditos que no caducan) | — | — |

  Una empresa sin suscripción está en `free`.
- **Eventos:** `QuestionnaireSubmitted { questionnaireId, questions }`; `QuotaReserved {
  questionnaireId, questions }`; `QuotaRejected { questionnaireId, questions, available }`;
  `QuotaWarning { used, limit }`; `PlanChanged { plan, interval, limits, trialEndsAt }`;
  `CreditsPurchased { credits }`; `TrialWillEnd { plan, trialEndsAt }`; `PaymentFailed { plan,
  attemptedAt }`.
- **La reserva** (en `usage`, idempotente por `questionnaireId`): primero el cupo del mes y después
  los créditos; o todo el cuestionario o nada. El mes es el natural en UTC. Una reserva rechazada se
  puede volver a pedir (`retry`); una aceptada no se cobra dos veces.
- **Bajar de plan no borra nada:** solo bloquea subir más documentos o invitar a más personas
  mientras se esté por encima (409 `document-limit`, 409 `seat-limit`), y las preguntas del mes ya
  usadas cuentan.
- **Stripe:** modo test; `STRIPE_SECRET_KEY` y `STRIPE_WEBHOOK_SECRET` en `.env` → SSM con
  `scripts/secrets.sh`; los productos y precios los crea `scripts/stripe-setup.sh` con `lookup_key`
  (`pro_month`, `pro_year`, …, `pack_200`) y la configuración del portal. Sin claves: `billing`
  despliega y responde 503 `billing-not-configured`, y `scripts/set-plan.sh` cambia el plan de una
  empresa a mano (para el ensayo y los tests). Los webhooks llegan con la Stripe CLI (`stripe listen
  --forward-to …/billing/webhook`) y se comprueba su firma; cada evento de Stripe se atiende una
  vez (`STRIPEEVENT#<id>`).
- **Pago fallido:** `invoice.payment_failed` → `PaymentFailed` (correo); cuando Stripe da la
  suscripción por cancelada (`customer.subscription.deleted`, también al acabar una prueba sin
  tarjeta), la empresa vuelve a `free`.
- **Coste estimado:** los tokens de `QuestionAnswered` por empresa y mes, a un precio de
  referencia de Gemini de pago (una constante documentada).

## Review Focus

1. **Dos cuestionarios a la vez** con cupo para uno solo: se acepta uno y el otro queda "sin cupo";
   nunca se pasa del límite. Tests: Tareas 3 y 12.
2. **Un evento repetido** (`QuestionnaireSubmitted`, un webhook de Stripe) no reserva ni cambia el
   plan dos veces. Tests: Tareas 3, 6 y 12.
3. **Un webhook con la firma mala** no cambia nada. Tests: Tareas 6 y 12.
4. **Bajar de plan con más documentos o personas de las que permite:** no se borra nada y no deja
   subir más. Tests: Tareas 8 y 12.
5. **Sin claves de Stripe**, todo despliega, el resto funciona (`free`) y el plan se puede cambiar a
   mano. Tests: Tareas 6 y 12.

---

### Task 1: contratos

- `http/plans.ts`: `Plan`, `Interval`, `PLANS` (la tabla de límites), `PlanLimits`, las vistas de
  `GET /usage` y `GET /billing`, los cuerpos de checkout y pack.
- `events/billing.ts` y `events/usage.ts`, y `QuestionnaireSubmitted` en
  `events/questionnaires.ts`; todos en el registro. `QuestionnaireStatus` gana `SUBMITTED` y
  `NO_QUOTA`; `QuestionStatus` gana `HELD`.
- Tests de los esquemas y de la tabla de planes.

### Task 2: `usage`, su tabla y la cuenta del mes

- `services/usage`: almacén (`COMPANY#<id>` / `PLAN` con plan, límites y créditos;
  `COMPANY#<id>` / `MONTH#<aaaa-mm>` con preguntas usadas, tokens y documentos;
  `COMPANY#<id>` / `RESERVATION#<questionnaireId>`), la lógica de la reserva (transacción con
  condiciones: cupo del mes y créditos) y del coste.
- Tests con fakes y de integración del almacén (dos reservas a la vez, créditos, idempotencia).

### Task 3: el consumer de `usage`

- Escucha `QuestionnaireSubmitted` (reserva y publica `QuotaReserved`/`QuotaRejected`, y
  `QuotaWarning` al pasar del 80 %), `QuestionAnswered` (tokens), `DocumentIndexed` y
  `DocumentDeleted` (documentos), `PlanChanged` y `CreditsPurchased`.
- Publica directo al bus tras escribir (como `answering`); un reintento vuelve a publicar lo mismo.

### Task 4: la API de `usage`

- `GET /usage` (cualquier persona de la empresa): plan, límites, uso del mes, créditos, documentos
  y coste estimado.

### Task 5: la saga en `questionnaires`

- El parser guarda las preguntas `HELD` y pasa a `SUBMITTED`; el relay publica
  `QuestionnaireSubmitted` y ya no publica `QuestionReceived` de una pregunta retenida, sino al
  pasar de `HELD` a `PENDING`.
- Un consumer nuevo (`quota`): `QuotaReserved` → preguntas a `PENDING` y cabecera a `ANSWERING`;
  `QuotaRejected` → `NO_QUOTA`. `POST /questionnaires/{id}/retry` (desde `NO_QUOTA`) → `SUBMITTED`.
- Tests: las transiciones, el relay, el consumer y la ruta.

### Task 6: `billing` con Stripe

- `services/billing`: tabla (`COMPANY#<id>` / `SUBSCRIPTION`, `CUSTOMER#<id>` para encontrar la
  empresa, `STRIPEEVENT#<id>`), el relay (cambios de plan → `PlanChanged`; créditos →
  `CreditsPurchased`; `TrialWillEnd`, `PaymentFailed`) y la API (solo admin: `GET /billing`, `POST
  /billing/checkout`, `POST /billing/pack`, `POST /billing/portal`; pública: `POST
  /billing/webhook`).
- Tests con un Stripe de mentira y firmas de verdad (`stripe.webhooks.generateTestHeaderString`):
  cada evento de Stripe, repetido, firma mala, sin claves.

### Task 7: scripts de Stripe y del plan a mano

- `scripts/stripe-setup.sh` (productos, precios con `lookup_key` y portal; idempotente),
  `scripts/set-plan.sh <env> <companyId> <plan>`, `scripts/secrets.sh` (las dos claves de
  Stripe), `.env.example`.

### Task 8: los límites de documentos y personas

- `documents` y `accounts` escuchan `PlanChanged` y guardan sus límites (`COMPANY#<id>` /
  `LIMITS`; sin ninguno, los de `free`). Subir un documento de más: 409 `document-limit`; invitar a
  una persona de más (personas + invitaciones vigentes): 409 `seat-limit`.
- Tests con fakes y de integración.

### Task 9: correos y avisos en vivo

- `emails`: `TrialWillEnd`, `PaymentFailed` (esenciales, a los admins) y `QuotaWarning` (opcional,
  a los admins), con sus plantillas y tests.
- `notifications/live`: `QuotaRejected` (el cuestionario, "sin cupo") y `QuotaWarning`.

### Task 10: la web

- "Ajustes → Plan" (solo admin): plan y estado (prueba hasta…, pago fallido), uso del mes con su
  barra, créditos, documentos y personas, coste estimado; botones de cambiar de plan (Checkout),
  comprar el paquete y el portal; con el aviso cuando `billing` no está configurado.
- Un cuestionario `SUBMITTED` ("esperando cupo") y `NO_QUOTA` ("sin cupo": comprar el paquete y
  reintentar); los textos de `document-limit` y `seat-limit`.

### Task 11: infra y CI

- `services/usage/infra`, `services/billing/infra` (tablas, relay de billing, consumers, APIs y
  sus permisos, SSM de Stripe), los consumers nuevos de `questionnaires`, `documents` y `accounts`,
  las rutas `usage` y `billing` (la del webhook, pública), los patrones de `emails` y `live`; los
  workflows `usage.yml` y `billing.yml`; `scripts/dev.sh`.

### Task 12: punta a punta, docs y verificación

- Integración en el ensayo: un cuestionario con cupo (reserva → respuestas → coste) y otro sin
  cupo (`NO_QUOTA` → paquete a mano → retry → responde); dos a la vez con cupo para uno; el plan a
  mano (`set-plan`) que cambia los límites de documentos y personas; webhooks de Stripe firmados
  (con clave de prueba de mentira) y uno con firma mala; sin claves, 503.
- README, ADR 0013 (planes y cuotas, la saga) y ADR 0014 (cobros con Stripe), el diseño
  (Modelo de datos · `usage` y `billing`); `act` y Chromium (Plan, sin cupo).
