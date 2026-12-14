# Paso 5 · En vivo: plan de implementación

> **Para agentes:** sub-skill obligatoria: superpowers:subagent-driven-development (recomendada) o
> superpowers:executing-plans para ejecutar este plan tarea a tarea. Los pasos usan casillas
> (`- [ ]`) para seguir el avance.

**Objetivo:** que la web se ponga al día sola, sin "Actualizar" ni polling: un documento pasa de
"Leyendo" a "Indexando 40%" y a "Listo", y las preguntas de un cuestionario se llenan mientras se
responden.

**Arquitectura:**
- Un servicio nuevo, `notifications`, sin tabla todavía (el registro de entregas de los webhooks
  llega en el paso 7), con dos Lambdas:
  - `live` (`event-consumer`): escucha en el bus los eventos que la web enseña y los reenvía a
    Pusher como mensajes delgados, al canal privado de su empresa, `private-company-<companyId>`;
  - `api` (Nest): `POST /realtime/auth` firma el permiso del canal de la empresa del JWT, y solo
    ese.
- Las claves de Pusher van en un SecureString de SSM; la web recibe la clave pública y el cluster.
- La web carga el estado con su GET de siempre y cada aviso actualiza la caché de TanStack Query.

**Stack:** lo anterior, más `pusher` 5 (servidor) y `pusher-js` 8 (navegador).

**Spec:** [docs/design/2026-12-13-answertrail.md](../design/2026-12-13-answertrail.md): Tiempo real;
Eventos (los consumidores de `notifications/live`); Modelo de datos · `notifications`; Rutas
(`POST /realtime/auth`); Pantallas.

## Alcance

**Entra:** lo de arriba, con sus contratos, su infra, su CI y sus tests.

**Queda para después:** el webhook y el registro de entregas (paso 7); los avisos de `usage`
(fase 3).

## Antes de empezar

- El ensayo (4567) sigue arriba con `shared`, `accounts`, `documents`, `answering` y
  `questionnaires`.
- Sin claves de Pusher, todo despliega: `live` descarta los avisos (lo deja en el log, sin
  reintentar) y la web no conecta y conserva el botón "Actualizar". Con claves, la web se actualiza
  sola.
- **Commits:** ninguno hasta terminar todas las fases.

## Global Constraints

- Las de los pasos anteriores, más:
- **Nombres:** Lambdas `answertrail-notifications-{api,live}-<env>`; ruta `realtime` en
  `infra/shared`.
- **Canal:** `private-company-<companyId>`; un solo nombre de evento de Pusher, `update`.
- **Mensaje (`LiveMessage`, menos de 10 KB):** una unión por `kind`:
  - `{ kind: 'document', documentId, status, done?, total?, waitingUntil?, reason? }`;
  - `{ kind: 'questionnaire', questionnaireId, status, total?, toReview?, reason? }`;
  - `{ kind: 'question', questionnaireId, questionId, status, nextAttemptAt? }`.
- **Qué evento da qué mensaje:**

  | Evento | Mensaje |
  |---|---|
  | `DocumentTextExtracted` | documento `INDEXING` |
  | `DocumentIndexingProgress` | documento `INDEXING` con `done`, `total` y `waitingUntil` |
  | `DocumentIndexed` | documento `READY` |
  | `DocumentFailed` | documento `FAILED` con el motivo |
  | `QuestionnaireParsed` | cuestionario `ANSWERING` con `total` |
  | `QuestionAnswered` | pregunta `ANSWERED` o `TO_REVIEW` |
  | `QuestionDelayed` | pregunta `WAITING` con `nextAttemptAt` |
  | `QuestionnaireReady` | cuestionario `READY` con `toReview` |
  | `QuestionnaireFailed` | cuestionario `FAILED` con el motivo |

  `DocumentIndexFailed` no manda nada: detrás llega `DocumentFailed`.
- **Claves:** un SecureString `/answertrail/<env>/pusher` con `{ appId, key, secret, cluster }`.
  `scripts/secrets.sh` lo escribe desde `PUSHER_APP_ID`, `PUSHER_KEY`, `PUSHER_SECRET` y
  `PUSHER_CLUSTER` de `.env`, por `file://` y sin imprimirlo. `scripts/web-dev.sh` pasa
  `NEXT_PUBLIC_PUSHER_KEY` y `NEXT_PUBLIC_PUSHER_CLUSTER` a la web.
- **Errores de Pusher en `live`:** un 4xx (claves malas) o no tener claves → se descarta con un
  aviso en el log (reintentar no lo arregla, y los avisos en vivo caducan); otro error → se
  reintenta por la cola.
- **`POST /realtime/auth`:** cuerpo JSON `{ socketId, channelName }`. Un canal que no es el de la
  empresa del JWT → 403 `forbidden-channel`. Sin claves → 503 `realtime-not-configured`. Responde
  `{ auth }`.
- **Web:**
  - cada aviso actualiza la caché: el estado del documento o del cuestionario en las listas, el
    porcentaje de indexado y, en un cuestionario abierto, el estado de cada pregunta y su contador,
    sin contar dos veces la misma;
  - un GET con retardo (como mucho uno cada 3 s) trae el texto de las respuestas;
  - con `QuestionnaireReady` o `QuestionnaireParsed`, y al reconectar, vuelve a pedir el GET;
  - el mensaje se valida con zod antes de usarlo, porque viene de fuera.

## Review Focus

1. **El canal de otra empresa:** `POST /realtime/auth` con `private-company-<otra>` da 403 y no firma
   nada. Tests: Tareas 3 y 5.
2. **Un `QuestionAnswered` repetido** (al menos una vez) no suma dos veces en la web. Test: Tarea 4.
3. **Sin claves de Pusher:** `live` no llena su DLQ ni reintenta sin fin, y la web funciona como
   antes. Tests: Tareas 2 y 5.
4. **Un aviso que no cumple el contrato** (o de otra versión) no rompe la página: se ignora. Test:
   Tarea 4.
5. **Reconectar tras perder la conexión** vuelve a pedir el estado: no se queda con lo viejo. Test:
   Tarea 4.

---

### Task 1: contratos

- `packages/contracts/src/http/realtime.ts`: `RealtimeAuthBody` (`socketId` como `123.456`,
  `channelName` de 1 a 200), `RealtimeAuth` (`{ auth }`), `companyChannel(companyId)`,
  `LIVE_EVENT = 'update'` y `LiveMessage` (la unión de arriba, con los estados de cada contrato).
- Tests: un `socketId` mal formado no vale; cada `kind` se valida con su estado; uno desconocido no.

### Task 2: `notifications/live`

- `services/notifications` (como los otros servicios): `domain/live.ts` con
  `toLiveMessage(event)` (la tabla de arriba) y `forward(event, deps)`; `deps` con
  `send(channel, message)`.
- `pusher.ts`: el cliente de Pusher, perezoso, con las claves de SSM; sin claves → `null`. Un 4xx →
  `PermanentLiveError`.
- `handlers/live.ts` con `onEvent` para los nueve tipos.
- Tests:
  - con fakes: un test por fila de la tabla, y que `DocumentIndexFailed` no manda nada;
  - el adaptador contra un servidor HTTP de mentira (el SDK admite `host`, `port` y `useTLS:
    false`): canal, evento y cuerpo de la petición; un 401 de Pusher se descarta; un 500 se relanza;
  - bundle test: carga y responde a un lote vacío; sin Nest.

### Task 3: `POST /realtime/auth`

- `domain/realtime-auth.ts`: `authorizeChannel(user, body, deps)`; la API en Nest (`lazy`, guard,
  `ZodPipe`) como las demás.
- Tests con fakes: su canal → `{ auth }` con la firma del SDK; otro canal → 403; sin claves → 503.
  Bundle test: 401 sin cookie.

### Task 4: la web en vivo

- `src/lib/query-keys.ts`: las claves de documentos y cuestionarios (las features las importan de
  aquí; así la feature `realtime` no importa otras).
- `src/lib/live-progress.ts`: el porcentaje de indexado por documento, en la caché.
- `features/realtime`:
  - `services/apply-live-message.ts`: `applyLiveMessage(queryClient, message)` y lo que hay que
    volver a pedir;
  - `components/live-updates.tsx`: conecta pusher-js con `channelAuthorization.customHandler` (fetch
    con credenciales a `/api/realtime/auth`), se suscribe al canal, valida cada mensaje y lo
    aplica; al reconectar, invalida.
- `app/(app)/layout.tsx` monta `LiveUpdates` con la empresa de `me`; "Documentos" enseña "Indexando
  40%" y "Esperando la cuota de la IA" con su hora.
- Tests de `applyLiveMessage` con un `QueryClient` de verdad: estado y motivo de un documento en la
  lista; el porcentaje; una pregunta respondida suma una vez (también si llega dos veces); un
  `QuestionnaireReady` pide el GET; uno desconocido invalida la lista. Y que un mensaje que no cumple
  el contrato se ignora.

### Task 5: infra, scripts y prueba de punta a punta

- `infra/shared`: la ruta `realtime`.
- `services/notifications/infra`: `api` y `live` (`event-consumer` con los nueve tipos de
  `answertrail.documents`, `answertrail.answering` y `answertrail.questionnaires`); permiso de leer
  el parámetro de Pusher.
- `scripts/secrets.sh` (Pusher), `scripts/web-dev.sh` (`NEXT_PUBLIC_PUSHER_*`), `scripts/dev.sh`
  (despliega `notifications`), `.env.example`.
- `test/api.int.spec.ts`:
  - sin claves en SSM: 503;
  - con claves (el test usa el secreto de SSM): `{ auth }` con la firma esperada para su canal y
    403 para el de otra empresa;
  - `live` consume los eventos de una subida sin llenar su DLQ.
- Prueba con un Pusher de verdad en local: soketi (un servidor compatible con Pusher, en Docker) en
  el ensayo, para ver un aviso llegar al navegador en Chromium. Si `live` no llega a soketi desde
  LocalStack, se apunta en el ledger y basta con los tests de arriba.

### Task 6: CI y documentación

- `.github/workflows/notifications.yml`; README (estado: paso 5); ADR 0008 (Pusher y los mensajes
  delgados); el diseño (las decisiones de este plan).
- Verificación completa: `check`, `test:int` de los cinco servicios, `act` y las DLQs vacías.
