# Paso 7 · Equipo, llaves y webhook: plan de implementación

> **Para agentes:** sub-skill obligatoria: superpowers:subagent-driven-development (recomendada) o
> superpowers:executing-plans para ejecutar este plan tarea a tarea. Los pasos usan casillas
> (`- [ ]`) para seguir el avance.

**Objetivo:** que un admin invite a su equipo, cree llaves de API para sus sistemas y registre el
webhook de su empresa; que el sistema de la empresa reciba un aviso firmado cuando una persona
aprueba un cuestionario, y que con su llave descargue el Excel aprobado. `acme-webhooks` hace de
ese sistema.

**Arquitectura:**
- **Roles:** `admin`, `member` y `system` (las llaves). El guard de todas las APIs deniega `system`
  salvo en las rutas marcadas, y hay rutas solo para `admin`.
- **`accounts`:** el equipo (usuarios e invitaciones; aceptar una invitación es entrar con Google),
  las llaves (`KEY#` + `KEYHASH#`) y `POST /auth/token` (llave → JWT `system` de 15 minutos).
- **`notifications`:** la suscripción del webhook en SSM (`{ url, secrets }`), el `sender` (escucha
  `QuestionnaireApproved`, firma con Standard Webhooks y reintenta con esperas que doblan) y su
  primera tabla, con el registro de entregas.
- **Web:** "Ajustes" (solo admin): Equipo, Llaves y Webhook (con las últimas entregas).
- **`acme-webhooks`:** un repo aparte, con su Terraform en el mismo LocalStack: recibe el webhook
  (Function URL), lo comprueba y, en segundo plano, descarga el Excel con su llave.

**Stack:** lo de siempre; firma HMAC-SHA256 de Standard Webhooks como en el importador.

**Spec:** [docs/design/2026-12-13-answertrail.md](../design/2026-12-13-answertrail.md): Auth
(roles, `system`, `POST /auth/token`); Modelo de datos · `accounts` (A2–A4) y `notifications`
(N1, N2); Rutas; Pantallas; Repo aparte `acme-webhooks`.

## Alcance

**Entra:** lo de arriba, con sus contratos, su infra, su CI y sus tests.

**Queda para después:** los correos de las invitaciones (fase 2, `emails`); elegir qué eventos
recibe cada webhook (más adelante).

## Global Constraints

- Las de los pasos anteriores, más:
- **Roles:** `system` solo puede listar y ver cuestionarios, y exportar los `APPROVED` (403
  `questionnaire-not-approved` si no). Todo lo demás, 403 `forbidden`. Equipo, llaves y webhook:
  solo `admin` (403 `forbidden`).
- **Equipo** (`GET /team`, `POST /team/invites { email, role }`, `DELETE /team/invites/{email}`,
  `DELETE /team/users/{userId}`):
  - una invitación crea `INVITE#<email>` y la ficha `EMAIL#` (invitado, rol, `expiresAt` a 7
    días) en una transacción; el email es único (409 `email-taken`);
  - entrar con Google con un email invitado (y no caducado) acepta la invitación: se borra
    `INVITE#`, se crea `USER#` y la ficha `EMAIL#` pasa a usuario, en una transacción;
  - quitar a alguien borra `USER#` y su ficha `EMAIL#`; su sesión muere al refrescar; nadie se
    quita a sí mismo (409 `cannot-remove-yourself`).
- **Llaves** (`GET /keys`, `POST /keys { name }`, `DELETE /keys/{keyId}`):
  - el secreto es `at_` + 32 bytes en base64url; se enseña una sola vez; se guarda su SHA-256;
  - `KEY#<keyId>` (nombre, prefijo `at_ab12…`, fecha, el hash) y `KEYHASH#<sha256>` (empresa,
    llave) se escriben y se borran juntos;
  - `POST /auth/token` con `x-api-key` → `{ accessToken, expiresIn: 900 }`, un JWT con
    `role: 'system'` y `userId: key:<keyId>`; una llave que no existe, 401 `invalid-api-key`.
- **Webhook** (`GET`, `PUT { url }` y `DELETE /webhook`, `POST /webhook/secret`,
  `GET /webhook/deliveries`):
  - la suscripción va en `/answertrail/<env>/webhooks/<companyId>` (SecureString), `{ url, secrets:
    [{ value, createdAt, expiresAt? }] }`;
  - el primer `PUT` crea el secreto (`whsec_` + 24 bytes en base64) y lo devuelve una vez; después
    `PUT` solo cambia la URL; `POST /webhook/secret` crea uno nuevo, que devuelve una vez, y el
    anterior sigue firmando 24 horas;
  - la URL: `https` (en `dev` vale `http`), sin IPs privadas ni `localhost` salvo los dominios
    de LocalStack (`*.localstack.cloud`), y de 300 caracteres como mucho;
  - `GET /webhook` enseña la URL, el prefijo del secreto y su fecha, nunca el secreto.
- **El envío** (`sender`, `event-consumer` de `QuestionnaireApproved`):
  - `POST` con `webhook-id` (el `eventId`), `webhook-timestamp`, `webhook-signature` (`v1,<base64>`
    por cada secreto activo) y `webhook-event`; cuerpo `{ type, id, occurredAt, data }`;
  - 5 s de límite, sin seguir redirecciones; 2xx = entregado;
  - si no, vuelve a intentarlo a los 30 s, 1 min, 2 min… (doblando, como mucho 12 h); 10
    intentos; después, la DLQ con su alarma;
  - antes de cada envío, la dirección se resuelve y se rechaza si es privada (salvo LocalStack);
  - cada intento se apunta en la tabla (`COMPANY#<id>` / `DELIVERY#<ulid>`, TTL de 30 días):
    evento, cuestionario, `webhook-id`, intento, código, duración, error y URL.
- **`acme-webhooks`** (`/home/javier/acme-webhooks`):
  - `receiver` (Function URL): comprueba la firma y la hora (5 minutos), ignora repetidos por
    `webhook-id` (un `PutItem` condicionado), deja el trabajo en una cola y responde 200 al
    momento;
  - `worker`: cambia su llave por un JWT, pide el Excel del cuestionario aprobado y lo guarda en
    su bucket;
  - la URL de la API, la llave y el secreto, en su SSM.

## Review Focus

1. **Una llave de una empresa no lee nada de otra**, ni una llave borrada sirve. Tests: Tareas 4 y
   9.
2. **Un `system` intentando subir, aprobar o tocar el equipo:** 403. Tests: Tareas 2 y 9.
3. **Un webhook a una IP privada** (`169.254.169.254`, `10.x`, `localhost`) no se envía. Tests:
   Tareas 6 y 7.
4. **Rotar el secreto:** durante 24 horas el aviso lleva las dos firmas, y el receptor acepta
   cualquiera. Tests: Tareas 6, 7 y 10.
5. **Un aviso repetido** (reintento) no se procesa dos veces en el receptor. Test: Tarea 10.

---

### Task 1: contratos

- `http/auth.ts`: `Role` gana `system`; `TokenResponse`.
- `http/team.ts`, `http/keys.ts`, `http/webhook.ts`: los cuerpos y las vistas de arriba (la
  invitación, el miembro, la llave y la llave recién creada con su secreto, la suscripción, la
  rotación y las entregas).
- Tests de los cuerpos (email, rol, nombre de llave, URL).

### Task 2: roles en el guard

- `packages/auth`: `@AdminOnly()` y `@AllowSystem()`; el guard deniega `system` donde no se marca y
  a quien no es admin donde se marca. Rutas: lo de questionnaires que puede `system`, y lo de
  admin de los pasos 3, 4 y 6.
- Tests del guard con los tres roles.

### Task 3: el equipo

- Almacén (A2 y las transacciones de invitar, aceptar y quitar) y lógica, con el login que acepta
  invitaciones (y no las caducadas).
- Tests con fakes y de integración del almacén (email único, aceptar, quitar).

### Task 4: llaves y `POST /auth/token`

- Almacén (A3, A4: crear y borrar las dos fichas juntas) y lógica; el token `system`.
- Tests: el secreto se enseña una vez, el hash, borrar, una llave de otra empresa, `invalid-api-key`.

### Task 5: `system` en questionnaires

- `GET` de lista y detalle con `@AllowSystem()`; exportar solo `APPROVED` para `system`.

### Task 6: la suscripción del webhook

- `notifications`: lógica y API (`GET`/`PUT`/`DELETE /webhook`, `POST /webhook/secret`) sobre SSM;
  la validación de la URL; los secretos activos (el anterior, 24 horas).

### Task 7: el envío y su registro

- `sender` con `onEvent`: la firma (con test de vectores), el envío, las esperas, el chequeo de la
  dirección resuelta, y el registro en la tabla; `GET /webhook/deliveries`.
- Tests contra un servidor HTTP de mentira: cabeceras y firma, 2xx, 500 y su espera, redirección
  no seguida, timeout, IP privada, rotación (dos firmas).

### Task 8: la web

- "Ajustes" en la navegación (solo admin): Equipo (invitar, quitar), Llaves (crear con su secreto
  una vez, borrar) y Webhook (URL, secreto una vez, rotar, últimas entregas).

### Task 9: infra, punta a punta, CI y docs

- Infra: rutas `team`, `keys` y `webhook`; la tabla de notifications y el `sender`; permisos de SSM
  para los parámetros de webhooks.
- Integración: invitar y aceptar; una llave → token → listar y exportar uno aprobado, y 403 en lo
  demás; el webhook a un receptor de prueba (una Lambda con Function URL creada por el test) con
  la firma comprobada, y el registro de la entrega.
- README, ADR 0010 (roles y llaves) y ADR 0011 (webhooks firmados), el diseño; verificación
  completa con `act` y Chromium (Ajustes).

### Task 10: `acme-webhooks`

- El repo, su Terraform, sus tests (la firma, la hora, los repetidos, el worker con fakes) y su
  README.
- Punta a punta en el ensayo: aprobar en AnswerTrail → el receptor lo acepta → el worker guarda el
  Excel.
