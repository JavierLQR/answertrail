# Fase 2 · Correos: plan de implementación

> **Para agentes:** sub-skill obligatoria: superpowers:subagent-driven-development (recomendada) o
> superpowers:executing-plans para ejecutar este plan tarea a tarea. Los pasos usan casillas
> (`- [ ]`) para seguir el avance.

**Objetivo:** que la persona invitada reciba un correo con el enlace para entrar, y que quien subió
un cuestionario reciba "Tu cuestionario está listo para revisar"; los correos opcionales llevan un
enlace para darse de baja, los esenciales se envían siempre.

**Arquitectura:**
- **`accounts` gana su relay** (el outbox, como documents y questionnaires): el stream de su tabla
  publica `UserInvited` (un `INVITE#` nuevo), `UserJoined` (un `USER#` nuevo) y `UserRemoved` (un
  `USER#` borrado).
- **El servicio `emails`** solo escucha eventos y nadie lo llama:
  - su `consumer` guarda su propia copia de los contactos (`UserJoined`, `UserRemoved`) y envía los
    correos (`UserInvited`, `QuestionnaireReady`);
  - su `api` solo atiende la baja (`GET` y `POST /emails/unsubscribe?token=…`, sin sesión);
  - su tabla: los contactos y el registro de envíos.
- **Brevo** por su API REST (`POST /v3/smtp/email`, `htmlContent`), con `fetch` y sin SDK. En dev,
  el modo sandbox de Brevo (`X-Sib-Sandbox: drop`); sin clave, no se envía nada y queda apuntado.

**Stack:** lo de siempre; Brevo por REST.

**Spec:** [docs/design/2026-12-13-answertrail.md](../design/2026-12-13-answertrail.md): Correos
(fase 2); Eventos (`UserInvited`, `UserJoined`, `UserRemoved`; `emails` escucha
`QuestionnaireReady`); Servicios (`accounts` con relay desde la fase 2).

## Alcance

**Entra:** lo de arriba, con sus contratos, su infra, su CI y sus tests.

**Queda para después:** los correos de la fase 3 (`TrialWillEnd`, `PaymentFailed`, `QuotaWarning`:
llegan con sus eventos); los webhooks de Brevo (rebotes); una página de preferencias.

## Global Constraints

- Las de los pasos anteriores (commits al final de todas las fases; ensayo en 4567, nunca 4566;
  ningún secreto impreso ni en el state de Terraform).
- **Eventos** (contratos en `packages/contracts`, source `answertrail.accounts`):
  - `UserInvited { email, role, expiresAt, inviterName, companyName }`;
  - `UserJoined { userId, email, name, role }`;
  - `UserRemoved { userId, email }`.
  - Para que `UserInvited` lleve los nombres sin que `emails` llame a nadie, la invitación los
    guarda en `INVITE#` al crearse (`invitedByName`, `companyName`).
- **Plantillas** (en `services/emails/src/templates/`, con tests): cada nombre que viene de un
  usuario se escapa (`&`, `<`, `>`, `"`, `'`); asunto y HTML en español:
  - invitación (esencial): asunto "Ana te invitó a Acme en AnswerTrail", con el enlace a
    `<WEB_URL>/login` y la fecha de caducidad;
  - cuestionario listo (opcional): asunto "Tu cuestionario está listo para revisar", con el enlace
    a `<WEB_URL>/questionnaire?id=<id>`, cuántas respondidas y cuántas por revisar, y el enlace de
    baja.
- **Idempotente:** cada correo se reserva antes de enviarse con un `PutItem` condicionado
  (`SEND#<eventId>`); si ya estaba, no se repite. Si Brevo falla, se borra la reserva y el evento
  se reintenta.
- **Errores de Brevo:** 2xx enviado; 400 y 401/403 permanentes (se apunta `FAILED` con el motivo y
  no se reintenta); 429 y 5xx, se reintenta (espera de `onEvent`); 10 s de límite.
- **La baja:** un token `base64url(companyId.userId).firma` con HMAC-SHA256 y un secreto de SSM
  (lo crea `scripts/secrets.sh`, como las claves JWT). `GET` enseña una página con un botón;
  `POST` (también el de un clic, RFC 8058, con la cabecera `List-Unsubscribe-Post`) da de baja. Un
  token roto o falso: 400 con una página que lo dice. La baja solo apaga los opcionales.
- **Registro de envíos:** `COMPANY#<id>` / `SEND#<eventId>`: plantilla, destinatario, estado
  (`SENT`, `SANDBOX`, `SKIPPED` con motivo `no-key` / `no-contact` / `unsubscribed`, `FAILED`),
  `messageId` de Brevo, fecha y TTL de 90 días.
- **Config:** `BREVO_API_KEY` y `BREVO_SENDER_EMAIL` en `.env` (opcionales) → SSM
  `/answertrail/<env>/brevo` (SecureString, JSON) con `scripts/secrets.sh`; `WEB_URL` y `SANDBOX`
  (`true` en dev) por Terraform.
- **Contactos de antes de la fase 2:** `scripts/publish-users.sh <env>` publica un `UserJoined` por
  cada persona que ya existe (lo hace `accounts`, que es el dueño); `emails` los guarda igual que
  los nuevos.

## Review Focus

1. **Un nombre con HTML** (`<script>`, `"`, `&`) en el nombre de la empresa o de quien invita sale
   escapado en el correo. Test: Tarea 3.
2. **Un evento repetido** (al menos una vez) no manda dos correos. Tests: Tareas 4 y 7.
3. **Un token de baja de otra persona o manipulado** no da de baja a nadie. Tests: Tareas 5 y 7.
4. **Darse de baja no apaga la invitación** (esencial), solo "listo para revisar". Tests: Tareas 4
   y 7.
5. **Sin clave de Brevo**, todo despliega y funciona, y el registro dice `SKIPPED no-key`. Tests:
   Tareas 4 y 7.

---

### Task 1: contratos

- `events/accounts.ts`: `UserInvited`, `UserJoined`, `UserRemoved`, en el registro de eventos.
- Tests de los esquemas (email, rol de persona, fechas).

### Task 2: el relay de `accounts`

- La invitación guarda `invitedByName` y `companyName` en `INVITE#` (lee el usuario y la empresa
  de quien invita); el stream de la tabla (`NEW_AND_OLD_IMAGES`); las reglas
  (`domain/events.ts`): `INSERT` de invitación → `UserInvited`, `INSERT` de usuario →
  `UserJoined`, `REMOVE` de usuario → `UserRemoved`; lo demás, nada. El handler con `createRelay`.
- `scripts/publish-users.sh` y su script en `accounts` (lee los `USER#` y publica `UserJoined`).
- Tests de las reglas con cambios de mentira, y del almacén (los nombres en `INVITE#`).

### Task 3: plantillas

- `templates/escape.ts`, `templates/invitation.ts`, `templates/questionnaire-ready.ts`: cada una
  devuelve `{ subject, html, optional }`.
- Tests: el asunto, los enlaces, los números y el escapado con nombres hostiles.

### Task 4: el consumer de `emails`

- Contactos (`UserJoined` → `CONTACT#<userId>`; `UserRemoved` → se borra) y envíos (`UserInvited`
  al email invitado; `QuestionnaireReady` al `actorId`, si es un contacto y no se dio de baja).
- El cliente de Brevo (`fetch`, sandbox, errores) y la reserva idempotente.
- Tests con fakes: cada evento, repetido, sin clave, sin contacto, dado de baja, Brevo 401 (FAILED
  sin reintento) y 500 (se reintenta y se borra la reserva).

### Task 5: la baja

- `domain/unsubscribe.ts` (firmar y comprobar el token) y la API (`GET`/`POST
  /emails/unsubscribe`), con sus páginas HTML.
- Tests: un token bueno, uno de otra persona, uno manipulado; la página.

### Task 6: infra y scripts

- `services/emails/infra`: tabla, `consumer` (`event-consumer` con su patrón `$or`: los tres de
  `answertrail.accounts` y `QuestionnaireReady` de `answertrail.questionnaires`), `api` y su
  permiso, SSM; la ruta `emails` (pública) en `infra/shared`; el relay de `accounts` (módulo
  `stream-relay`).
- `scripts/secrets.sh` (Brevo y el secreto de las bajas), `scripts/dev.sh` (despliega `emails`),
  `.env.example`, `.github/workflows/emails.yml`.

### Task 7: punta a punta, web y docs

- Integración en el ensayo: invitar → `UserInvited` → registro `SKIPPED no-key` (o `SANDBOX` con
  clave); un `UserJoined` y un `QuestionnaireReady` de esa persona → su envío; la baja con un token
  de verdad y el siguiente `QuestionnaireReady` → `SKIPPED unsubscribed`, la siguiente invitación
  sí; un evento repetido → un solo registro.
- Web: el texto de "Equipo" ("le llega un correo con el enlace").
- README, ADR 0012 (correos con Brevo), el diseño (Modelo de datos · `emails`); `act` y la
  verificación completa.
