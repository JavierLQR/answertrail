# 0013 · Planes y cuotas: `usage` cuenta, y una saga reserva el cupo de cada cuestionario

Fecha: 2026-12-13 · Estado: aceptada · Diseño: Planes y cobros (fase 3); Eventos
(`QuestionnaireSubmitted`, `QuotaReserved`, `QuotaRejected`, `QuotaWarning`, `PlanChanged`,
`CreditsPurchased`).

## Contexto

Cada plan (Free, Pro, Business, Enterprise) limita las preguntas al mes, los documentos y las
personas. Un cuestionario puede tener cientos de preguntas, y nadie quiere que se responda a medias
porque el cupo se acabó en la pregunta 37. Dos cuestionarios a la vez tampoco pueden pasarse del
límite entre los dos. Y cobrar (Stripe, ADR 0014) es otra cosa que contar: si un día se cambia de
pasarela, las cuentas no deberían enterarse.

## Decisión

- **Una sola tabla de planes en `packages/contracts`** (`PLANS`; `null` es "sin límite"), que leen
  todos. Una empresa sin suscripción está en Free.
- **`usage` lleva las cuentas** (plan y créditos, lo usado cada mes natural en UTC, los documentos y
  los tokens de la IA para el coste estimado) y nunca habla con Stripe: el plan y los créditos le
  llegan por `PlanChanged` y `CreditsPurchased`.
- **La saga del cupo, por eventos:**
  1. El parser guarda las preguntas retenidas (`HELD`) y el cuestionario pasa a `SUBMITTED`
     ("esperando cupo"); el relay publica `QuestionnaireSubmitted` con cuántas son.
  2. `usage` reserva el cuestionario entero o nada: primero del cupo del mes y después de los
     créditos del paquete. Es una transacción de DynamoDB con condiciones (el mes no pasa de su
     límite, los créditos no bajan de cero, la reserva no existía o fue rechazada): dos
     cuestionarios a la vez no se pasan nunca. Responde `QuotaReserved` o `QuotaRejected`, y
     `QuotaWarning` la primera vez que el mes pasa del 80 %.
  3. Con `QuotaReserved`, questionnaires pasa la cabecera a `ANSWERING` y después las preguntas de
     `HELD` a `PENDING` (el relay publica cada `QuestionReceived`); con `QuotaRejected`, a
     `NO_QUOTA` ("sin cupo"), que su relay anuncia con `QuestionnaireOutOfQuota` para la web.
  4. `POST /questionnaires/{id}/retry` (desde `NO_QUOTA`, tras comprar el paquete o cambiar de plan)
     lo vuelve a `SUBMITTED`. Una reserva rechazada se puede volver a pedir; una aceptada no se cobra
     dos veces. "Sin cupo" guarda cuántas quedaban, y la web dice cuántas faltan.
  5. *(Tras la revisión de la fase 3)* El último intento de `usage` no deja el cuestionario
     esperando: si reservar sigue fallando, contesta `QuotaRejected` (sin apuntar nada) y se puede
     reintentar. Una reserva que solo toma créditos no toca el mes: tras bajar de plan, el mes puede
     estar por encima del límite nuevo y los créditos tienen que seguir sirviendo.
- **Los otros límites, donde se sube:** `documents` y `accounts` guardan su límite
  (`COMPANY#<id>` / `LIMITS`) de `PlanChanged`, con su `occurredAt`: uno más viejo no pisa a uno
  más nuevo (SQS puede entregar un reintento después del cambio siguiente; `usage` hace lo mismo).
  Un documento de más es 409 `document-limit`; una persona de más (personas más invitaciones
  vigentes), 409 `seat-limit`.
- **Bajar de plan no borra nada:** solo impide subir o invitar más mientras se esté en el límite o
  por encima, y las preguntas ya usadas del mes cuentan.

## Consecuencias

- Un cuestionario se responde entero o espera: nunca a medias. Si no hay cupo, la web lo dice y
  ofrece el paquete y reintentar.
- Hay un viaje de ida y vuelta más (questionnaires → usage → questionnaires) antes de responder:
  segundos, en LocalStack.
- Los límites de documentos y personas se comprueban contando (no con un contador en la misma
  transacción): dos subidas o invitaciones en el mismo instante pueden pasar las dos, una de más.
- El aviso del 80 % sale una vez al mes y lo decide el mes tal como queda (una condición en
  DynamoDB: dos reservas a la vez no se lo saltan). Es de mejor esfuerzo: si publicarlo falla, el
  reintento no lo repite.
- Sumar los créditos de una compra reintenta si choca con otra transacción (si no, esos créditos se
  perderían); solo una compra ya sumada se ignora.
- El coste estimado usa un precio de referencia de Gemini de pago (0,40 US$ por millón de tokens),
  una constante: no es una factura.
