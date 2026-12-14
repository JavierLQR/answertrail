# Fase 4 · Historial de actividad: plan de implementación

> **Para agentes:** sub-skill obligatoria: superpowers:subagent-driven-development (recomendada) o
> superpowers:executing-plans para ejecutar este plan tarea a tarea. Los pasos usan casillas
> (`- [ ]`) para seguir el avance.

**Objetivo:** que un admin vea el historial de su empresa en "Ajustes → Actividad": quién hizo qué
y cuándo (una persona, una llave de API, Stripe o el sistema), del más nuevo al más viejo, aunque el
documento o el cuestionario del que habla ya no exista.

**Arquitectura:**
- **`audit`** (nuevo) solo escucha el bus, como `emails`: un consumer guarda una entrada por evento
  auditable (`COMPANY#<id>` / `AT#<occurredAt>#<eventId>`, idempotente por la clave) y su copia de
  los nombres de quien actúa (`ACTOR#<id>`: las personas de `UserJoined`, las llaves de
  `ApiKeyCreated`). `GET /audit` (solo admin) pagina de 25 en 25 y pone los nombres.
- **Lo que falta, lo publica el dueño del dato** (por su relay; `notifications`, que guarda el
  webhook en SSM, publica directo):
  - `accounts`: `InviteCancelled`, `ApiKeyCreated`, `ApiKeyDeleted`, y el actor de `UserJoined`
    (quien entra) y de `UserRemoved` (quien lo quitó);
  - `documents`: el actor de `DocumentDeleted` (quien lo borró);
  - `questionnaires`: `QuestionReviewed` (quien revisó una pregunta) y `QuestionnaireExported`
    (quien descargó el Excel: una persona o una llave);
  - `notifications`: `WebhookChanged` (guardado, quitado o secreto rotado).
- **Cada evento auditable lleva el nombre del archivo** (`fileName`, opcional): el historial dice
  "subió politica.pdf" aunque después se borre.
- **Web:** "Ajustes → Actividad": una tabla cuándo · quién · qué, con una frase por tipo.

**Stack:** lo de siempre; nada nuevo.

**Spec:** [docs/design/2026-12-13-answertrail.md](../design/2026-12-13-answertrail.md): Servicios
(`audit`, fase 4: "el historial: quién hizo qué y cuándo"); Eventos ("todos → audit"; el sobre con
`actorId`). El diseño de `audit` se decide aquí (el documento lo deja "para su fase") y se escribe en
el diseño en la Tarea 10.

## Alcance

**Entra:** lo de arriba, con sus contratos, su infra, su CI y sus tests.

**Queda fuera:** el historial de lo que hace la IA pregunta a pregunta (`QuestionReceived`,
`QuestionAnswered`, `QuestionDelayed`, el avance del indexado): es mucho y no es "quién hizo qué";
exportar el historial; buscar dentro de él; los inicios de sesión.

## Global Constraints

- Las de siempre (commits al final de todas las fases; ensayo en 4567, nunca 4566; ningún secreto
  impreso ni en el state de Terraform; contratos en `packages/contracts`; comentarios y textos en
  español).
- **Los eventos auditables** (los que escucha `audit`, y nada más):
  - accounts: `UserInvited`, `UserJoined`, `UserRemoved`, `InviteCancelled`, `ApiKeyCreated`,
    `ApiKeyDeleted`;
  - documents: `DocumentReceived`, `DocumentDeleted`, `DocumentFailed`;
  - questionnaires: `QuestionnaireReceived`, `QuestionnaireOutOfQuota`, `QuestionnaireReady`,
    `QuestionnaireFailed`, `QuestionReviewed`, `QuestionnaireApproved`, `QuestionnaireExported`;
  - notifications: `WebhookChanged`;
  - billing: `PlanChanged`, `CreditsPurchased`, `TrialWillEnd`, `PaymentFailed`;
  - usage: `QuotaWarning`.
- **Quién:** `actorId` es el `userId` de una persona, `key:<keyId>` de una llave de API, o `null`
  (Stripe o el sistema). El nombre lo pone `audit` con su copia; uno que no conoce se enseña como
  "alguien".
- **Eventos nuevos** (datos): `InviteCancelled { email }`; `ApiKeyCreated { keyId, name }`;
  `ApiKeyDeleted { keyId, name }`; `QuestionReviewed { questionnaireId, questionId, row,
  fileName? }`; `QuestionnaireExported { questionnaireId, fileName? }`; `WebhookChanged { action:
  'saved' | 'deleted' | 'secret-rotated', url: string | null }`.
- **Una entrada se guarda una vez** (la clave lleva el `eventId`) y caduca al año (TTL).
- **Quitar o borrar sin perder quién:** antes de borrar el ítem, la API apunta quién lo hace
  (`removedBy`, `cancelledBy`, `deletedBy`), y el relay lo lee de la imagen vieja del stream.

## Review Focus

1. **Un evento repetido** (SQS entrega al menos una vez) no duplica la entrada del historial.
   Tests: Tareas 6 y 10.
2. **Aislamiento:** un admin solo ve el historial de su empresa; un miembro o una llave, 403.
   Tests: Tareas 7 y 10.
3. **Lo que se borra no se lleva quién lo hizo:** quitar a alguien, cancelar una invitación, borrar
   una llave o un documento dejan su actor y su nombre en el historial. Tests: Tareas 2, 3 y 10.
4. **Un actor que `audit` no conoce** (una persona de antes de la fase 4, una llave borrada) no
   rompe la página: sale "Alguien" o "Una llave de API" (el id de una llave no sale en ningún
   otro sitio: la página de llaves enseña el prefijo). Tests: Tareas 7 y 8.
5. **Una expiración (TTL) o aceptar una invitación** no se anotan como "cancelada". Tests: Tarea 2.

---

### Task 1: contratos

- Los eventos nuevos (arriba) en `events/accounts.ts`, `events/questionnaires.ts` y
  `events/notifications.ts` (nuevo), registrados; `fileName` opcional en `DocumentReceived`,
  `DocumentDeleted`, `DocumentFailed`, `QuestionnaireReceived`, `QuestionnaireOutOfQuota`,
  `QuestionnaireReady`, `QuestionnaireFailed` y `QuestionnaireApproved`.
- `http/audit.ts`: `AuditEntry { id, type, occurredAt, actor: { id, name, kind } | null, data }`
  y `AuditPage { items, nextCursor }`.
- Tests de los esquemas.

### Task 2: `accounts` dice quién

- `UserJoined` con `actorId` = quien entra; `UserRemoved` con quien lo quitó (`removedBy` en el
  `USER#` antes de la transacción que lo borra); `InviteCancelled` (cancelar apunta `cancelledBy`
  antes de borrar; aceptar o caducar no lo llevan); `ApiKeyCreated` (la llave guarda `createdById`)
  y `ApiKeyDeleted` (`deletedBy` antes de borrar).
- Tests del relay, del dominio y del almacén.

### Task 3: `documents` dice quién borró

- Borrar apunta `deletedBy` antes de borrar; `DocumentDeleted` lo lleva de actor. `fileName` en
  `DocumentReceived`, `DocumentDeleted` y `DocumentFailed`.
- Tests del relay y del almacén.

### Task 4: `questionnaires`: revisar y descargar

- `QuestionReviewed` cuando una pregunta gana un `reviewedAt` nuevo (actor: `reviewedBy`).
- Exportar apunta `lastExportedAt` y `lastExportedBy` en la cabecera; el relay publica
  `QuestionnaireExported` cuando cambia (además de los cambios de estado de siempre).
- `fileName` en los eventos de la cabecera.
- Tests del relay, del dominio y del almacén.

### Task 5: `notifications`: `WebhookChanged`

- Guardar, quitar o rotar el secreto publica `WebhookChanged` directo al bus (el webhook vive en
  SSM: no hay stream). La URL sí; el secreto, nunca.
- Tests del dominio.

### Task 6: `audit`: la tabla y el consumer

- `services/audit`: almacén (`AT#<occurredAt>#<eventId>` con tipo, actor, correlationId y `data`,
  TTL de un año; `ACTOR#<id>` con nombre y tipo), consumer de los eventos auditables.
- Tests con fakes y de integración (idempotencia, orden, nombres).

### Task 7: la API de `audit`

- `GET /audit?cursor=` (solo admin): del más nuevo al más viejo, de 25 en 25, con el nombre de cada
  actor (o `null` si no se conoce).
- Tests del dominio, de acceso y del bundle.

### Task 8: la web

- "Ajustes → Actividad": la tabla cuándo · quién · qué, con "Cargar más"; una frase por tipo.
- Tests de las frases.

### Task 9: infra y CI

- `services/audit/infra` (tabla con TTL, consumer con los eventos auditables, api), la ruta
  `audit`, los permisos nuevos (los `UpdateItem` de quién borra; `events:PutEvents` en la api de
  `notifications`), `audit.yml`, `scripts/dev.sh`.

### Task 10: punta a punta, docs y verificación

- Integración en el ensayo: cada acción deja su entrada con su actor (invitar, cancelar, crear y
  borrar una llave, subir y borrar un documento, revisar, aprobar, descargar —también con una
  llave—, el webhook, un plan a mano), una vez; un miembro, 403.
- README, ADR 0015 (el historial), el diseño (Modelo de datos · `audit`, Eventos); `act` y
  Chromium ("Ajustes → Actividad").
