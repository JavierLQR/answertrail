# AnswerTrail: diseño

Fecha: 2026-12-13 · Estado: **aprobado por el usuario el 2026-12-13**.
- Un revisor lo leyó el 2026-12-13, y sus preguntas abiertas se le hicieron al usuario.
- Lo decidido sale de la conversación con el usuario.
- Lo marcado *(mía)* son decisiones mías, que el usuario revisa al aprobar.
- Las secciones "(acordado)" ya las aceptó el usuario.
- Las tablas de las fases 2 a 4 se diseñan al llegar a cada fase.

## Para qué

AnswerTrail responde cuestionarios de seguridad con evidencia. Una empresa sube sus documentos de
seguridad (PDF) y el cuestionario que le manda un cliente (Excel o CSV). La IA responde cada
pregunta citando documento y página, y marca "a revisar" las que no puede respaldar, en vez de
inventar. Una persona revisa, aprueba y exporta el cuestionario respondido, y el sistema de la
empresa recibe un webhook cuando está aprobado.

Es un proyecto de portafolio para el titular "Full Stack Engineer | Microservices & Event-Driven |
AWS Serverless | LLMs & RAG | Terraform | NestJS · Next.js", y un proyecto para aprender paso a
paso. Se inspira en securfill, pero se construye desde cero, con nombre propio y sin su código ni
su marca.

## Objetivos

- **Producto, fase 1:**
  - entrar con Google e invitar al equipo;
  - subir documentos y ver su avance;
  - subir un cuestionario y verlo responderse en vivo;
  - revisar, aprobar y exportar;
  - webhook firmado al aprobar.
- **Fases 2 a 4:** correos (Brevo), planes y cobros (Stripe en modo test) e historial de actividad.
- **Aprendizaje:**
  - microservicios dueños de sus datos que se hablan por eventos, con outbox y sagas;
  - RAG con LangGraph;
  - auth con JWT, tiempo real y pagos;
  - módulos de Terraform y CI por servicio.

## Fuera de alcance

- PDFs escaneados (OCR): solo PDFs con texto.
- Streaming de tokens: el cuestionario es un trabajo por lotes.
- Una persona en varias empresas: cada email pertenece a una sola.
- Cobros reales: Stripe solo en modo test.
- Despliegue en AWS real: todo corre en LocalStack.
- SSR de Next.js: la web es estática.

## Anti-objetivos

Lo que haría fracasar el proyecto aunque funcione:
- **Un monolito distribuido:** servicios que comparten tablas o lógica de negocio, o cadenas de
  llamadas síncronas entre servicios.
- **Respuestas sin respaldo:** citas inventadas, o respuestas sin evidencia que no queden "a
  revisar".
- **Datos que se cruzan entre empresas**, en DynamoDB, S3, Pinecone o Pusher.
- **Pagar algo.**
- **Piezas "por si acaso"** sin un porqué.

## Restricciones

- **LocalStack 2026.11.1 con licencia Hobby** (comprobado en el importador):
  - no hay EventBridge Pipes, CloudFront, Amplify ni Cognito;
  - API Gateway ignora los authorizers de Lambda: responde 200 con cualquier token;
  - no aplica IAM, así que los permisos se revisan a mano;
  - API Gateway v2 (WebSocket) está sin comprobar, y ya no hace falta.
- **Todo gratis:**
  - Gemini en su capa gratis, solo con datos de prueba, porque Google puede usar lo que se le envía;
  - Pinecone gratis, Pusher Sandbox y Brevo gratis (300 correos al día);
  - Stripe en modo test.
- **Versiones:** Node 24 (`nodejs24.x`), Terraform ≥ 1.10, AWS provider 6.x.
- **Idioma:** comentarios y documentos en español.

## Enfoques

1. **Cómo se hablan los servicios.**
   - Elegido: **EventBridge**, con un bus `answertrail-<env>` y una cola SQS con DLQ por cada
     consumidor. SNS se usa solo para alarmas.
   - Descartados: SNS, porque es un tema por tipo de mensaje y no tiene reglas por contenido; y las
     llamadas directas entre servicios, porque acoplan y encadenan fallos.
2. **Guardar y publicar sin perder eventos.**
   - Elegido: **outbox con DynamoDB Streams y una Lambda `relay`** en cada servicio que guarda y
     publica. `answering` publica directo, porque no tiene tabla.
   - Descartado: EventBridge Pipes, porque no está en la licencia.
3. **NestJS.**
   - Elegido: **mixto**. Nest solo para las APIs HTTP; los workers son handlers de TypeScript puro.
   - La lógica de negocio es TypeScript sin inyección de dependencias, para que la usen ambos
     lados.
4. **Avisos en vivo.**
   - Elegido (usuario): **Pusher Channels**.
   - Descartados:
     - polling: funciona, pero no es en vivo;
     - WebSocket de API Gateway y AppSync Events: sin comprobar en la licencia;
     - SSE con Lambda en streaming: sigue siendo polling, solo que en el servidor.
5. **Quién entra y de qué empresa es.**
   - Elegido (usuario): **Google + un JWT propio en cookie**.
   - Descartados:
     - email y contraseña: obliga a guardar contraseñas, a tener "olvidé mi contraseña" y a mandar
       correos;
     - Clerk o Auth0: se aprende menos y es otra cuenta externa;
     - Cognito: no está en la licencia.
6. **Dueño de Pinecone.**
   - Elegido: **`answering`**, que indexa y busca.
   - `documents` solo guarda el PDF y extrae el texto.
7. **Cuándo sale el webhook.**
   - Elegido (usuario): **cuando una persona aprueba**.
   - Descartados: cuando la IA termina, porque la empresa se descargaría respuestas sin revisar; y
     en los dos momentos, porque elegir eventos por empresa queda para más adelante.
8. **Correos.**
   - Elegido (usuario): **servicio `emails` con Brevo**.
   - Descartados: meterlo en `notifications`, porque mezcla un canal con datos propios (plantillas,
     contactos y bajas); y SES.
9. **Cobros.** *(mía)* **Separar `usage`, que cuenta y limita, de `billing`, que cobra con Stripe.**
   Si un día se cambia Stripe por Mercado Pago, solo cambia `billing`.
10. **Web.** Elegido: **Next.js exportado como estático en S3**, como en el importador, porque no hay
    CloudFront ni Amplify.
11. **Empaquetado.** *(mía)* **esbuild**, un archivo por Lambda.
    - Junta dentro los paquetes compartidos del monorepo. Los paquetes exportan su TypeScript tal
      cual, sin paso de compilación propio.
    - *(cambiado al planificar el paso 1; aprobado por el usuario el 2026-12-13)* **Sin paso de `tsc`:** los
      controllers de Nest no reciben dependencias por el constructor, sino que llaman a funciones
      normales. Por eso `emitDecoratorMetadata` está apagado y esbuild basta.
12. **Tests.** *(cambiado al planificar el paso 1; aprobado por el usuario el 2026-12-13)* **Vitest**, en
    lugar de Jest.
    - `jose` 6 y `ulid` 3 solo se publican como ESM, y Jest en modo CommonJS no los carga sin
      parches.
    - La API es la misma (`describe`, `it`, `expect`).
13. **Rutas en el API Gateway.** *(cambiado al planificar el paso 1; aprobado por el usuario el 2026-12-13)*
    `infra/shared` define toda la superficie de la API:
    - una ruta `{proxy+}` por prefijo (`/auth`, `/me`, `/documents`…);
    - cada ruta va a la Lambda `api` del servicio dueño, buscada por nombre;
    - cada servicio crea su Lambda y su permiso de invocación;
    - Nest reparte las rutas internas.

    Así, un servicio cambia sus rutas sin tocar el API Gateway. El módulo `api-routes` ya no hace
    falta, porque se usaría en un solo sitio.

## Arquitectura

```
  Google ◄──► Navegador (Next.js en S3) ◄───────────── Pusher
                          │ cookie con JWT               ▲
                          ▼                              │
            API Gateway REST + authorizer                │
    ┌──────────────┬──────┴────────┬─────────────┐       │
    ▼              ▼               ▼             ▼       │
 accounts      documents     questionnaires    notifications ─► acme-webhooks
                  │ ▲             │ ▲            ▲
                  ▼ │             ▼ │            │
 bus EventBridge ════════════════════════════════════════════
                    │ ▲
                    ▼ │
              ┌──────────── answering ────────────┐
              │ indexer      answerer (LangGraph) │ ─► Gemini · Pinecone
              └───────────────────────────────────┘
```

Cada flecha que baja del bus a un servicio pasa por su propia cola SQS, con su DLQ. En LocalStack
el authorizer no se ejecuta, así que cada servicio verifica el JWT con su propio guard.

### Servicios

| Servicio | Fase | Es dueño de | Lambdas |
|---|---|---|---|
| `accounts` | 1 | empresas, usuarios, invitaciones, llaves y login | `api`, `authorizer` (y `relay` desde la fase 2) |
| `documents` | 1 | los PDF y su texto | `api`, `extractor`, `relay`, `indexed` |
| `questionnaires` | 1 | cuestionarios, respuestas y exportaciones | `api`, `parser`, `results`, `relay` |
| `answering` | 1 | el índice en Pinecone y la IA | `indexer`, `answerer` |
| `notifications` | 1 | webhooks y avisos en vivo | `api`, `sender`, `live` |
| `emails` | 2 | plantillas, contactos, registro de envíos y bajas | `consumer`, `api` (solo la baja) *(fase 2)* |
| `usage` | 3 | contadores, límites y coste estimado | se detalla en su fase |
| `billing` | 3 | plan, suscripción y pagos con Stripe | se detalla en su fase |
| `audit` | 4 | el historial: quién hizo qué y cuándo | `consumer`, `api` *(fase 4)* |

- **`infra/shared`:** API Gateway REST, bus EventBridge, bucket de la web y tema SNS de alarmas.
- **Fuera:** Google, Pusher, Gemini, Pinecone, Brevo, Stripe y `acme-webhooks`.

**Repo aparte `acme-webhooks`:** hace del sistema de una empresa cliente y tiene su propio
Terraform en el mismo LocalStack.
- Una Lambda con Function URL recibe el webhook:
  - comprueba la firma y rechaza timestamps viejos;
  - ignora repeticiones por `webhook-id`;
  - responde 200 al momento.
- Una Lambda en segundo plano descarga después el cuestionario aprobado. Para ello cambia su llave
  de API por un JWT.
- El CI de AnswerTrail usa un receptor mínimo propio, así que nunca depende de este repo.

### Rutas de la API (fase 1) *(mía)*

| Servicio | Rutas |
|---|---|
| `accounts` | `POST /auth/google`, `POST /auth/refresh`, `POST /auth/token`, `POST /auth/logout`, `GET /me`, `GET /team`, `POST /team/invites`, `DELETE /team/invites/{email}`, `DELETE /team/users/{userId}`, `GET /keys`, `POST /keys`, `DELETE /keys/{keyId}` |
| `documents` | `POST /documents/uploads`, `GET /documents`, `GET /documents/{id}`, `DELETE /documents/{id}` |
| `questionnaires` | `POST /questionnaires/uploads`, `GET /questionnaires`, `GET /questionnaires/{id}`, `PATCH /questionnaires/{id}/questions/{questionId}`, `POST /questionnaires/{id}/approve`, `POST /questionnaires/{id}/export` |
| `notifications` | `PUT`, `GET` y `DELETE /webhook`, `POST /webhook/secret`, `GET /webhook/deliveries` *(paso 7)*, `POST /realtime/auth` |
| `emails` *(fase 2)* | `GET` y `POST /emails/unsubscribe?token=…` (sin sesión: la protege la firma del enlace) |
| `usage` *(fase 3)* | `GET /usage` (cualquier persona de la empresa) |
| `billing` *(fase 3)* | `GET /billing`, `POST /billing/checkout`, `POST /billing/pack`, `POST /billing/portal` (solo admin); `POST /billing/webhook` (sin sesión: la protege la firma de Stripe) |
| `questionnaires` *(fase 3)* | `POST /questionnaires/{id}/retry` (uno "sin cupo" vuelve a pedirlo) |
| `audit` *(fase 4)* | `GET /audit?cursor=…` (solo admin) |

**Roles** *(mía)*:
- `admin`: equipo, llaves, webhook y, desde la fase 3, el plan; desde la fase 4, el historial.
- `member`: todo lo demás, incluido aprobar.
- `system` (decidido con el usuario): la llave de API de un sistema. Solo lee cuestionarios y
  exporta los aprobados. Ver Auth.

### Pantallas (fase 1) *(mía)*

- **Entrar:** botón de Google.
- **Documentos:** lista, subida, y barra de avance (subiendo → leyendo → indexando % → listo).
- **Cuestionarios:** lista y subida.
- **Un cuestionario:**
  - las preguntas se llenan en vivo;
  - se revisan y corrigen las marcadas;
  - se aprueba y se exporta.
- **Solo para admin:** equipo, llaves y webhook; *(fase 3)* el plan: estado, uso del mes, créditos,
  coste estimado, cambiar de plan, el paquete y el portal de Stripe; *(fase 4)* la actividad:
  cuándo, quién y qué, lo más nuevo primero.

La exportación estática no admite rutas dinámicas sin conocerlas al compilar. Por eso las páginas de
detalle van por query, por ejemplo `/cuestionario?id=q_123`.

## Eventos

**El sobre**, igual en todos los eventos:
- campos: `eventId`, `occurredAt`, `companyId`, `actorId`, `correlationId` y `version`;
- los contratos son esquemas zod en `packages/contracts`;
- el `correlationId` viaja por todos los servicios y aparece en todos los logs.

| Evento | Publica | Escuchan | Qué lleva | Fase |
|---|---|---|---|---|
| `DocumentReceived` *(paso 5)* | documents | notifications/live | documentId (llegó el PDF: "Leyendo") | 1 |
| `DocumentTextExtracted` | documents | answering/indexer, notifications/live *(paso 5)* | documentId, nombre, puntero S3 al texto por página | 1 |
| `DocumentIndexingProgress` | answering | notifications/live | documentId, done, total | 1 |
| `DocumentIndexed` | answering | documents/indexed, notifications/live | documentId, trozos | 1 |
| `DocumentIndexFailed` | answering | documents/indexed, notifications/live | documentId, motivo | 1 |
| `DocumentDeleted` | documents | answering/indexer, audit *(fase 4)* | documentId (*fase 4:* el nombre del archivo; el actor es quien lo borró) | 1 |
| `DocumentFailed` *(mía)* | documents | notifications/live | documentId, etapa (`extraction` o `indexing`), motivo | 1 |
| `QuestionnaireReceived` *(paso 5)* | questionnaires | notifications/live | questionnaireId (llegó el archivo: "Leyendo") | 1 |
| `QuestionnaireParsed` *(mía)* | questionnaires | notifications/live | questionnaireId, total | 1 |
| `QuestionReceived` | questionnaires | answering/answerer | questionnaireId, questionId, texto | 1 |
| `QuestionAnswered` | answering | questionnaires/results, notifications/live | questionnaireId, questionId, estado (`ANSWERED` o `TO_REVIEW`), respuesta, citas, tokens | 1 |
| `QuestionDelayed` | answering | questionnaires/results, notifications/live | questionnaireId, questionId, motivo (cuota de Gemini), próximo intento | 1 |
| `QuestionnaireReady` | questionnaires | notifications/live | questionnaireId, respondidas, a revisar | 1 |
| `QuestionnaireFailed` | questionnaires | notifications/live | questionnaireId, motivo | 1 |
| `QuestionnaireApproved` | questionnaires | notifications/sender | questionnaireId | 1 |
| `UserInvited`, `UserJoined`, `UserRemoved` | accounts | emails, audit *(fase 4)* | usuario, email, rol (*fase 2:* `UserInvited` lleva también caducidad y los nombres de quien invita y de la empresa; *fase 4:* el actor de `UserJoined` es quien entra, y el de `UserRemoved`, quien lo quitó) | 2 |
| `QuestionnaireSubmitted` | questionnaires | usage, notifications/live *(fase 3)* | questionnaireId, número de preguntas | 3 |
| `QuotaReserved`, `QuotaRejected` | usage | questionnaires/quota | questionnaireId, preguntas (y las que quedaban, si no hubo cupo) | 3 |
| `QuestionnaireOutOfQuota` *(decidido en la fase 3)* | questionnaires | notifications/live | questionnaireId (quedó "sin cupo"; lo publica su relay tras escribirlo) | 3 |
| `QuotaWarning` | usage | emails, notifications/live | uso, límite | 3 |
| `PlanChanged` | billing | usage, documents/limits, accounts/limits *(fase 3)* | plan, periodo, límites, fin de la prueba | 3 |
| `CreditsPurchased` | billing | usage | créditos | 3 |
| `TrialWillEnd`, `PaymentFailed` | billing | emails | plan, fecha | 3 |
| `InviteCancelled`, `ApiKeyCreated`, `ApiKeyDeleted` *(fase 4)* | accounts | audit | el email; el id y el nombre de la llave | 4 |
| `QuestionReviewed`, `QuestionnaireExported` *(fase 4)* | questionnaires | audit | el cuestionario (y la pregunta y su fila), el nombre del archivo | 4 |
| `WebhookChanged` *(fase 4)* | notifications | audit | guardado, quitado o secreto rotado, y la URL (al quitarlo, la que se quitó si se pudo leer; nunca el secreto) | 4 |
| los auditables (`AUDITED_EVENTS`) *(decidido en la fase 4)* | — | audit | — | 4 |

*(fase 4)* Los eventos de documentos y cuestionarios llevan además el nombre del archivo
(`fileName`, opcional). El webhook a la empresa no cambia: sigue llevando solo `questionnaireId`.

Algunos servicios de fases posteriores escuchan eventos de la fase 1:
- desde la fase 2, `emails` también escucha `QuestionnaireReady`;
- desde la fase 3, `usage` escucha `QuestionAnswered`, `DocumentIndexed` y `DocumentDeleted`.

**Reglas:**
- **Al menos una vez:** todo consumidor es idempotente, con claves naturales y escrituras
  condicionales.
- **Claim check:** lo grande va en S3 y el evento solo lleva el puntero, porque EventBridge admite
  256 KB como máximo.
- **El último intento no deja el flujo colgado.**
  - Si un worker agota sus reintentos (lo sabe por `ApproximateReceiveCount`), publica el resultado
    de fallo en vez de perder el mensaje:
    - `answerer` publica `QuestionAnswered` con `TO_REVIEW` y el motivo;
    - `indexer` publica `DocumentIndexFailed`.
  - Si no, un cuestionario se quedaría para siempre en 49 de 50.
- **Errores permanentes, como un dato inválido:** no se reintentan; van a la DLQ, que dispara una
  alarma.

## Flujos (fase 1)

*Entrar*
1. La web obtiene un ID token de Google y lo envía a `POST /auth/google`.
2. `accounts` lo verifica y comprueba que el email es de un usuario o de una invitación vigente.
   Después responde con la cookie que lleva el JWT.

*Subir un documento*

3. `documents/api` da una URL prefirmada, y el PDF sube directo a S3, como en el paso 15 del
   importador.
4. S3 despierta a `documents/extractor`, que saca el texto página por página y lo guarda en S3. El
   relay publica `DocumentTextExtracted`.
5. `answering/indexer` corta el texto en trozos, genera los embeddings y los guarda en Pinecone.
   - Lo hace en tandas de 10, y tras cada tanda publica `DocumentIndexingProgress`.
   - Al terminar publica `DocumentIndexed`.
6. `documents/indexed` marca el documento como listo, y `notifications/live` lo avisa a la web por
   Pusher.

*Responder un cuestionario*

7. El Excel sube directo a S3. `questionnaires/parser` lee las preguntas y las guarda junto con el
   total. El relay publica un `QuestionReceived` por pregunta.
8. `answering/answerer` las saca de su cola de pocas en pocas, ejecuta el grafo y publica
   `QuestionAnswered`.
9. Cada `QuestionAnswered` llega a dos sitios:
   - `questionnaires/results` guarda la respuesta y suma 1 al contador;
   - `notifications/live` llena la fila en la web.
10. Con el contador completo, el cuestionario pasa a `READY` y el relay publica
    `QuestionnaireReady`.

*Revisar, aprobar y exportar*

11. Una persona corrige las preguntas marcadas y aprueba. El relay publica `QuestionnaireApproved`,
    y `notifications/sender` firma y envía el webhook, como en los pasos 12 y 16 del importador.
12. Exportar arma el Excel, lo deja en S3 y devuelve una URL de descarga. `acme-webhooks` hace lo
    mismo por la API.

**En la fase 3 cambia el paso 7, con una saga:**
- El parser publica `QuestionnaireSubmitted`, y `usage` reserva el cupo.
- Con `QuotaReserved`, `questionnaires` publica las preguntas.
- Con `QuotaRejected`, el cuestionario queda "sin cupo", y la web ofrece el paquete extra.
- *(decidido en la fase 3)* El parser guarda las preguntas retenidas (`HELD`) y el cuestionario
  pasa a `SUBMITTED` ("esperando cupo"); sin cupo queda `NO_QUOTA`, y "Reintentar"
  (`POST /questionnaires/{id}/retry`) lo vuelve a `SUBMITTED`. Detalles en el ADR 0013.

## Auth

- **Login:**
  - `accounts` verifica el ID token de Google con `google-auth-library`, comprobando la audiencia
    (nuestro client ID).
  - Busca la ficha `EMAIL#`, que debe ser un usuario o una invitación vigente.
  - Firma con `jose` un JWT ES256 `{ sub, companyId, role }`, válido **15 minutos**, y crea un
    refresh token.
- **Dos cookies, ambas `HttpOnly`, `SameSite=Strict` y `Secure` cuando vaya por https** (nombres y
  ruta cambiados en la revisión final del paso 1; aprobado por el usuario el 2026-12-13):
  - `at_session`: el JWT, con `Path=/`. Va atada a un solo dominio y sirve para todos los servicios.
  - `at_refresh`: un valor aleatorio con `Path=<prefijo>/auth` (`/api/auth` detrás del proxy), así
    que solo viaja a `/auth/refresh` y `/auth/logout`, que lo necesita para revocarlo. Dura 7 días
    *(mía)*.
  - El prefijo `at_` evita chocar en `localhost` con las cookies `session` de otras apps.
- **Los cuerpos solo se aceptan en JSON.** Un formulario de otro sitio no puede mandar
  `application/json`, así que no puede iniciar sesión con un token suyo (CSRF de login).
- **Refresh token** (decidido con el usuario, a raíz del revisor):
  - `accounts` guarda su huella en la ficha `REFRESH#<sha256>`.
  - `POST /auth/refresh` comprueba la ficha y que el usuario siga en la empresa. Si todo cuadra,
    rota el token (borra el viejo y crea uno nuevo) y devuelve un JWT nuevo.
  - Ante un 401, la web llama a `/auth/refresh` una vez y repite la petición. Si también falla,
    manda al login.
  - Dos pestañas no refrescan a la vez: `navigator.locks` las pone en fila, y la segunda usa la
    cookie nueva. Si aun así llega un token ya rotado (`invalid-refresh`), `accounts` no borra las
    cookies, porque las nuevas son de la otra pestaña. Solo las borra con `user-removed`.
  - Quitar a una persona o cambiar su rol surte efecto en 15 minutos como mucho, sin que los demás
    servicios tengan que saberlo.
  - `POST /auth/logout` borra la ficha y las dos cookies.
  - Más adelante: detectar la reutilización de un refresh token ya rotado.
- **Sistemas, con el rol `system`** (decidido con el usuario):
  - `POST /auth/token` con `x-api-key` devuelve en el body un JWT de 15 minutos con
    `role: "system"`, sin refresh. Se envía en `Authorization: Bearer`.
  - Solo puede listar y ver cuestionarios y exportar los que están `APPROVED` *(paso 7: la lista
    se queda con los aprobados, y el detalle o la exportación de otro dan 403
    `questionnaire-not-approved`)*.
  - No puede subir archivos, aprobar, ni tocar el equipo, las llaves o el webhook. Si se filtra la
    llave de un cliente, el daño se limita a leer cuestionarios aprobados.
- **En desarrollo, un proxy** (decidido con el usuario, a raíz del revisor):
  - `localhost:3000` y la API de LocalStack son sitios distintos, así que el navegador no enviaría
    una cookie `SameSite=Strict`.
  - Por eso, en `next dev`, la web llama a la API a través de los `rewrites` de Next, y todo queda en
    el mismo origen.
  - `output: "export"` y los `rewrites` no conviven, así que la exportación solo se activa al
    compilar.
  - El login se prueba con `next dev`. El sitio de S3 sirve para enseñar la versión compilada:
    Google exige https para cualquier origen que no sea `localhost`.
  - **La fase 1 empieza con un ensayo de auth** en el LocalStack de prueba, que confirma cookies,
    proxy y refresh antes de construir lo demás.
- **Claves:**
  - la privada, en SSM SecureString, solo la lee `accounts`;
  - la pública, en SSM String, la leen todos.
  - Las crea un script, no Terraform, para que no queden en el state.
- **`packages/auth`:**
  - un guard que lee la cookie o el Bearer y verifica el JWT con la clave pública;
  - `@CompanyId()`, `@CurrentUser()` y `@Roles('admin')`;
  - la misma función de verificación la usa el authorizer, de tipo REQUEST, que lee `Cookie` y
    `Authorization`.
- **CORS:** el origen exacto de la web, con credenciales. La web llama con `credentials: "include"`.
- **Invitaciones:**
  - el admin invita un email con un rol, y la invitación caduca a los 7 días;
  - la persona entra con Google y la invitación se acepta en una transacción.
  - La primera empresa y su admin los crea `scripts/create-company.sh <companyId> <email>`.
- **Cliente OAuth de Google:** origen autorizado `http://localhost:3000`, para `next dev`.

## Tiempo real

- **Pusher Channels**, con un canal privado por empresa: `private-company-<companyId>`.
  - pusher-js pide permiso a `/realtime/auth` con `channelAuthorization.customHandler` y `fetch`
    con credenciales;
  - la API solo firma el canal de la empresa del JWT.
- **Solo `notifications/live` conoce Pusher**, y su secreto está en SSM.
- **Mensajes delgados**, de menos de 10 KB:
  `{ type, questionnaireId?, questionId?, documentId?, status, done?, total? }`.
- **La web:**
  - TanStack Query carga el estado con un GET;
  - los avisos actualizan la caché;
  - con `QuestionnaireReady`, y al reconectar, vuelve a pedir el GET;
  - los avisos repetidos no hacen daño, porque se marcan por id.
- **Porcentajes:**
  - subida: lo mide el navegador con XHR;
  - indexado: `DocumentIndexingProgress`;
  - cuestionario: el navegador cuenta las preguntas respondidas, sin repetir.
- *(decidido en el paso 5)*:
  - un solo evento de Pusher, `update`, y el tipo de aviso dentro (`kind`: `document`,
    `questionnaire` o `question`); `live` también avisa con `DocumentTextExtracted` (pasa a
    "Indexando" sin esperar al primer avance) y no escucha `DocumentIndexFailed` (detrás llega
    `DocumentFailed`);
  - las claves, en un SecureString `/answertrail/<env>/pusher` con `{ appId, key, secret, cluster }`
    (y `host`, `port` y `useTLS` para un Pusher local como soketi, con el que se probó en el
    ensayo); sin claves, `live` descarta los avisos y `/realtime/auth` responde 503;
  - un 4xx de Pusher se descarta (reintentar no lo arregla, y un aviso atrasado no sirve); un 5xx
    se reintenta por la cola;
  - en la web, las claves de la caché viven en `src/lib` (una feature no importa otra); un aviso de
    una pregunta que no está en caché vuelve a pedir el GET en vez de sumar, y lo que hay que volver
    a pedir se pide 3 s después del último aviso (10 s como mucho);
  - *(tras la revisión del paso 5)* los avisos llegan sin orden garantizado, así que **nada
    retrocede**: ni un aviso atrasado ni un GET con datos de antes cambian un documento, una
    pregunta o un cuestionario a un estado anterior (`web/src/lib/monotonic.ts`), y con el
    cuestionario ya listo una respuesta atrasada no suma (el aviso de listo trajo los totales);
  - al quedar suscrita al canal (la primera vez y tras cada reconexión) la web vuelve a pedir el
    estado, y si el permiso falla por algo pasajero lo reintenta a los 5 s;
  - `live` reintenta una vez un 5xx (con 5 s de límite por petición) antes de dejárselo a la cola,
    relee las claves de SSM cada minuto (y al recibir un 401/403), y su regla ata cada tipo de
    evento a su servicio (`$or`).

## IA

- **Indexer:**
  - lee de S3 el texto por página y lo corta con `RecursiveCharacterTextSplitter` (unos 1.000
    caracteres, con 150 de solape *(mía)*);
  - cada trozo lleva `{ documentId, documentName, page }`;
  - los ids son `<documentId>#<n>`, para poder listar y borrar por prefijo, que funciona en índices
    serverless;
  - el namespace de Pinecone es el `companyId`;
  - con `DocumentDeleted`, borra los trozos del documento.
  - *(decidido al planificar el paso 3)*:
    - embeddings `gemini-embedding-001` a 768 dimensiones, y un índice por entorno
      (`answertrail-<env>`, coseno, serverless);
    - Pinecone con su SDK oficial, porque `@langchain/pinecone` solo admite su SDK 5;
    - sin las claves de la IA, el documento falla al momento con "la IA no está configurada";
    - si el documento se borra mientras se indexa, el indexer borra sus vectores al terminar;
    - un error que no es de cuota falla al tercer intento, y cualquiera al trigésimo.
  - *(decidido en el paso 4)*: los embeddings van por la API REST de Gemini (la clase de LangChain
    se traga los errores); el límite por minuto que no se pasa esperando no cuenta como error (el
    mensaje vuelve en un minuto); y la entrega 30 cierra el documento sin intentarlo, porque un
    intento que muere por el timeout no llega a publicar el fallo.
- **Answerer, un grafo de LangGraph:** buscar → evaluar → responder / reformular / revisar.
  - Reformula como mucho 2 veces, es decir, 3 búsquedas en total. Busca 5 trozos (k = 5) y usa
    temperatura 0.
  - Salida estructurada, comprobada con zod (al final por la API REST de Gemini, ver abajo):
    - `evaluar` devuelve `{ suficiente }`;
    - `responder` devuelve `{ respuesta, trozosUsados }`.
  - Las citas se arman con la metadata de los trozos usados; el modelo nunca las escribe.
  - `revisar` produce `TO_REVIEW` con el motivo.
  - *(decidido en el paso 4)*:
    - Gemini va por su API REST (`generateContent` con un `responseSchema`, y zod lo comprueba),
      con la misma política de errores que los embeddings; el modelo es una variable de Terraform
      (`gemini-3.5-flash-lite`, el de más cuota gratis; el 2.5 ya no se da a claves nuevas);
    - sin ningún trozo en el namespace (la empresa no tiene documentos listos), la pregunta queda
      por revisar sin gastar llamadas a Gemini;
    - una respuesta que no cita ningún trozo que exista queda por revisar, con su borrador;
    - los prompts están en `services/answering/src/ai/prompts.ts`: las reglas van aparte
      (`systemInstruction`), y la pregunta (la escribe el cliente, un tercero) y los trozos van en
      sus bloques `<pregunta>` y `<documentos>`, como dato; a todo lo que viene de fuera se le
      quitan esas etiquetas, para que nadie pueda cerrar un bloque y escribir fuera;
    - una pregunta por invocación, con una guarda de tiempo antes de cada llamada; el límite por
      minuto se espera ahí mismo solo si cabe en el tiempo que queda, y si no (o si se acaba el
      tiempo), el mensaje vuelve en un minuto sin contar como error; la entrega 30 cierra la
      pregunta sin intentarlo.
- **Prompt injection:**
  - el texto de los documentos (y la pregunta, *desde el paso 4*) es dato, no instrucciones;
  - va delimitado en el prompt;
  - nada de lo que diga un documento dispara acciones.
- **Prompts:** en archivos versionados (al final, `services/answering/src/ai/prompts.ts`).
- **Ritmo de Gemini:**
  - la cola de `answerer` tiene `maximum_concurrency = 2`;
  - el límite por minuto (429) se espera; si no cabe, reintenta SQS (*desde el paso 4*, sin
    LangChain: ver arriba);
  - el último intento termina en `TO_REVIEW`.
- **La cuota diaria gratis de Gemini** (decidido con el usuario, a raíz del revisor):
  - **Tamaños de la demo:** unas 30 preguntas por cuestionario y PDFs de unas 30 páginas. Cada
    pregunta cuesta entre 2 y 5 llamadas a Gemini.
  - **Si el error es la cuota del día, la pregunta no pasa a `TO_REVIEW`: espera.**
    - `answerer` publica `QuestionDelayed`, con el motivo y la hora del próximo intento.
    - Esconde el mensaje una hora con `ChangeMessageVisibility` y lo devuelve como fallido, así
      que SQS no lo borra.
    - `questionnaires` marca la pregunta `WAITING`, y la web muestra "esperando cuota de Gemini".
  - **El indexer hace lo mismo**, y avisa con `DocumentIndexingProgress` + `waitingUntil`.
  - **Las esperas no deben agotar los reintentos:** el `maxReceiveCount` de estas colas tiene que
    dar para un día de esperas. La regla del último intento solo cuenta los errores que no son de
    cuota.
- **Idioma:** se responde en el idioma de la pregunta *(mía)*.
- **Más adelante:** Cohere Rerank, Mistral como respaldo (`withFallbacks`) y evals con preguntas de
  referencia.

## Archivos *(mía)*

- **PDF:**
  - hasta 20 MB y solo con texto (`unpdf`, página por página);
  - si no tiene texto, queda fallido con el motivo "sin texto (¿escaneado?)";
  - *(decidido al planificar el paso 2)* como mucho 300 páginas ("demasiadas páginas (máximo
    300)") y un nombre de 1 a 200 caracteres; un PDF ilegible queda fallido con "no se pudo leer
    el PDF".
- **Cuestionario:**
  - `.xlsx` o `.csv`, hasta 5 MB y 500 preguntas;
  - la columna de preguntas es la que se titula "Pregunta" o "Question" (sin importar mayúsculas),
    o si no, la primera;
  - una pregunta por fila, y se saltan las filas vacías.
- **Exportación:**
  - el mismo archivo con tres columnas más: "Respuesta", "Evidencia" (documento y página) y
    "Estado";
  - se arma con `exceljs`, se guarda en S3 y se descarga con una URL prefirmada.
- **Subidas:** directas a S3 con POST prefirmado y límite de tamaño en la política, como en el paso
  15 del importador. *(decidido al planificar el paso 2)* El permiso vale 15 minutos y exige
  exactamente el tamaño declarado, así el `size` guardado es el real.

## Planes y cobros (fase 3)

| Plan | Precio (de mentira) | Preguntas al mes | Documentos | Usuarios |
|---|---|---|---|---|
| Free | $0 | 50 | 5 | 1 |
| Pro | $29/mes o $290/año, con 14 días de prueba | 500 | 50 | 5 |
| Business | $99/mes o $990/año | 3.000 | sin límite | 20 |
| Enterprise | $299/mes o $2.990/año | 10.000 | sin límite | sin límite |
| Paquete extra | $10, pago único | +200 | — | — |

- **En el código, "sin límite" es `null`.** El límite de ritmo, unas pocas preguntas a la vez por
  empresa, vale para todos los planes.
- **La prueba no pide tarjeta** *(mía)*. Stripe avisa 3 días antes de que termine; si no hay
  tarjeta, la empresa vuelve a Free.
- **Bajar de plan no borra nada** *(mía)*: solo bloquea subir más mientras se esté por encima del
  límite.
- **Coste estimado:**
  - `answering` incluye los tokens en `QuestionAnswered`;
  - `usage` los suma por empresa con los precios de pago de Gemini como referencia.
- **Stripe, fase 1 de cobros:**
  - suscripción mensual y anual;
  - pago único;
  - prueba gratis;
  - cambio de plan con prorrateo;
  - Customer Portal;
  - pago fallido, que lleva a Free.
- **Stripe, fase 2 de cobros:** por asiento, exceso cobrado a fin de mes (Meters), factura para
  Enterprise y cupones.
- **Webhooks de Stripe:** llegan a LocalStack con la Stripe CLI (`stripe listen --forward-to …`).
  `billing` es el único servicio que habla con Stripe.
- **Cobros reales desde Perú:** Stripe probablemente no acepta empresas de allí; habría que usar
  Mercado Pago, Culqi o Lemon Squeezy.
- *(decidido en la fase 3)* La saga del cupo, las reservas y los límites de documentos y personas,
  en el ADR 0013; los cobros con Stripe (Checkout, portal, webhooks, sin claves), en el ADR 0014.

## Correos (fase 2)

- **Envío:** Brevo por su API, con `htmlContent`.
- **Plantillas:** en el repo y con tests. Escapan los nombres.
- **Contactos:** `emails` guarda su propia copia, alimentada por los eventos de `accounts`. Nunca
  llama a `accounts`.
- **Registro de envíos**, con dos tipos de correo:
  - los opcionales llevan enlace para darse de baja;
  - los esenciales, como la invitación o el pago fallido, se envían siempre.
- **Sin gastar en pruebas:** modo sandbox de Brevo en desarrollo y un enviador falso en los tests.

| Evento | Correo |
|---|---|
| `UserInvited` | "Ana te invitó a Acme en AnswerTrail", con el enlace |
| `QuestionnaireReady` | a quien lo subió: "Tu cuestionario está listo para revisar" |
| `TrialWillEnd` | "Tu prueba de Pro termina en 3 días" (*decidido en la fase 3:* con la fecha, "Tu prueba de Pro termina el 16 de diciembre de 2026", que sigue siendo verdad si el aviso llega tarde) |
| `PaymentFailed` | "No pudimos cobrar tu plan" |
| `QuotaWarning` | "Has usado el 80 % de tus preguntas" |

## Modelo de datos (DynamoDB)

**El método:**
1. Listar todas las lecturas.
2. Diseñar las claves para que cada lectura sea un `GetItem` o un `Query`.
3. Solo si una lectura no encaja, añadir un GSI.

**La forma:**
- una tabla por servicio, con diseño de tabla única: claves genéricas `PK` y `SK` y un atributo
  `type`;
- nombres `answertrail-<servicio>-<env>`.

### `accounts` (acordado)

| # | Cuándo | Qué hay que leer | Cómo |
|---|---|---|---|
| A1 | Login con Google | ¿este email es de un usuario o de una invitación? ¿de qué empresa? | `GetItem` `EMAIL#<email>` |
| A2 | Página "Equipo" | usuarios e invitaciones de la empresa | `Query` `COMPANY#<id>` |
| A3 | Un sistema cambia su llave por un JWT | ¿de qué empresa es esta llave? | `GetItem` `KEYHASH#<sha256>` |
| A4 | Página "Llaves" | las llaves de la empresa | `Query` `COMPANY#<id>` con `begins_with(SK, "KEY#")` |
| A5 | Cabecera de la web | el nombre de la empresa | `GetItem` `COMPANY#<id>` / `PROFILE` |
| A6 | `POST /auth/refresh` | ¿de quién es este refresh token? ¿sigue en la empresa? | `GetItem` `REFRESH#<sha256>` + `GetItem` del `USER#` |

| PK | SK | Qué es | Datos |
|---|---|---|---|
| `COMPANY#acme` | `PROFILE` | la empresa | nombre, fecha de alta |
| `COMPANY#acme` | `USER#u_7` | un miembro | email, nombre, rol (*fase 4:* `removedBy`, justo antes de quitarlo) |
| `COMPANY#acme` | `INVITE#bob@acme.com` | una invitación pendiente | rol, quién invitó, `expiresAt` (*fase 4:* `cancelledBy`, justo antes de cancelarla) |
| `COMPANY#acme` | `KEY#k_1` | una llave, sin el secreto | nombre, prefijo `at_ab12…`, fecha (*fase 4:* quién la creó, `createdById`, y `deletedBy`, justo antes de borrarla) |
| `EMAIL#ana@acme.com` | `EMAIL` | ficha de búsqueda por email | empresa, usuario o "invitado", rol |
| `KEYHASH#9f2c…` | `KEY` | ficha de búsqueda por llave | empresa, id de la llave |
| `REFRESH#4b1e…` | `REFRESH` | un refresh token vivo | empresa, usuario, `expiresAt` |

- **Sin GSI:** las fichas `EMAIL#` y `KEYHASH#` son cajones pensados para una búsqueda concreta.
- **Email único:** la ficha `EMAIL#` se crea con `attribute_not_exists(PK)`. Un GSI no puede
  garantizar la unicidad.
- **Aceptar una invitación es una transacción:** se borra `INVITE#`, se crea `USER#` y se actualiza
  `EMAIL#`.
- **Las invitaciones caducan por TTL** (`expiresAt` en `INVITE#` y en la ficha `EMAIL#` mientras sea
  una invitación). El TTL puede tardar en borrar, así que el login también comprueba la fecha.
- **Refrescar rota el token:** borra el `REFRESH#` viejo y crea el nuevo en una transacción. Para
  revocar no hace falta buscar las sesiones de nadie, porque el refresco comprueba que el `USER#`
  siga existiendo. El TTL borra los tokens caducados.
- **Crear y revocar una llave escribe y borra dos ítems** (`KEY#` y `KEYHASH#`) en una transacción.
  El secreto se enseña una sola vez.
- *(decidido en el paso 7)*:
  - la ficha `EMAIL#` de una invitación no lleva `userId` y caduca con `expiresAt` (el TTL); al
    aceptarla se reescribe sin `expiresAt`, así el TTL nunca borra la de una persona;
  - una invitación caducada se puede repetir, también desde otra empresa; entrar con ella da 403
    `invite-expired`;
  - cancelar una invitación son dos borrados condicionados (la ficha `EMAIL#`, solo si sigue
    siendo una invitación de esa empresa, y el `INVITE#`), no una transacción;
  - en los contratos hay dos roles: `MemberRole` (`admin`, `member`) para las personas y `Role` (los
    dos y `system`) para quien llama; el guard niega `system` salvo en las rutas con
    `@AllowSystem()` (ADR 0010);
  - equipo y llaves leen a quien llama de la tabla y exigen que siga siendo admin; quitar a alguien
    lo comprueba en la misma transacción, y cada llave guarda quién la creó *(tras la revisión del
    paso 7)*;
  - aceptar una invitación exige que siga siendo la que se leyó (mismo rol y misma fecha).

### `documents` (acordado)

Vida de un documento: `PENDING` (esperando el archivo) → `EXTRACTING` (leyendo el PDF) →
`INDEXING` (en Pinecone) → `READY` o `FAILED`.

| # | Cuándo | Qué hay que leer | Cómo |
|---|---|---|---|
| D1 | Página "Documentos" | los de la empresa, primero los más nuevos, de 25 en 25 | `Query` `COMPANY#<id>` con `ScanIndexForward: false` y cursor |
| D2 | Ver un documento o su estado | uno por su id | `GetItem` |
| D3 | S3 avisa de que llegó el PDF | ese documento, para marcarlo como "leyendo" | `UpdateItem` con condición |
| D4 | Llega `DocumentIndexed` o `DocumentIndexFailed` | ese documento, para marcarlo como listo o fallido | `UpdateItem` |

| PK | SK | Datos |
|---|---|---|
| `COMPANY#acme` | `DOC#<ulid>` | nombre del archivo, tamaño, estado, páginas, trozos, motivo del fallo, quién lo subió, fecha, puntero al texto en S3, `expiresAt` mientras está en `PENDING` |

- **El id es `d_` más un ULID** (*el prefijo, decidido al planificar el paso 2*), que se ordena por
  fecha. Con un solo tipo de ítem se lista del más nuevo al
  más viejo y se busca por id, sin GSI.
- **El aislamiento viene de la clave.** El `PK` sale siempre del JWT, así que el documento de otra
  empresa no se encuentra: da 404 sin ningún `if`.
- **Reclamar antes de procesar.** S3 puede avisar dos veces, así que el extractor pasa de `PENDING`
  a `EXTRACTING` con una condición, como el worker del importador en su paso 9.
  - *(decidido al planificar el paso 2)* También vale reclamar desde `EXTRACTING`, así un
    reintento de S3 retoma el documento. Un fallo pasajero de S3 o DynamoDB se relanza y S3
    reintenta dos veces; si también fallan, el documento se queda en `EXTRACTING` y salta la alarma
    de errores del extractor. La regla del último intento es para las colas SQS, que cuentan los
    intentos.
- **Las subidas abandonadas se borran solas:** un TTL de un día sobre `PENDING`.
- **El relay mira el antes y el después de cada cambio en el stream:**
  - de `EXTRACTING` a `INDEXING`: publica `DocumentTextExtracted`;
  - si se borra el ítem: publica `DocumentDeleted`, salvo si estaba en `PENDING` (una subida
    abandonada que borra el TTL: nadie más sabe de ella). Hasta la fase 4, su `actorId` va en
    `null` *(decidido al planificar el paso 2)*; desde la fase 4 es quien lo borró (la API lo apunta
    en la ficha justo antes, ADR 0015);
  - al pasar a `FAILED`, en cualquier etapa: publica `DocumentFailed`, para que la web no se quede
    en "leyendo" con un PDF sin texto *(mía, a raíz del revisor)*.
- **S3:** `companies/<companyId>/documents/<documentId>/original.pdf` y `…/text.json`. Lo de una
  empresa es un prefijo.
- **Si se borra un documento mientras se indexa:** el indexer comprueba al terminar que el texto
  sigue en S3. Si ya no está, borra los trozos que acaba de subir.

### `questionnaires` (acordado)

- **Vida de un cuestionario:** `PENDING` → `PARSING` → `ANSWERING` → `READY` → `APPROVED`, o
  `FAILED`. *(Fase 3)* Entre `PARSING` y `ANSWERING`, `SUBMITTED` (esperando cupo) o `NO_QUOTA`
  (sin cupo); y una pregunta empieza `HELD` (retenida) hasta que hay cupo.
- **Vida de una pregunta:** `PENDING` (o `WAITING`, mientras espera la cuota de Gemini) →
  `ANSWERED` o `TO_REVIEW` → `REVIEWED`, cuando una persona
  la corrige o la acepta.

| # | Cuándo | Qué hay que leer | Cómo |
|---|---|---|---|
| Q1 | Página "Cuestionarios" | los de la empresa, primero los más nuevos, paginados | `Query` `COMPANY#<id>` en orden inverso |
| Q2 | Abrir un cuestionario | la cabecera y todas las preguntas, en orden | `GetItem` de la cabecera con el `PK` del JWT (404 si es ajeno) + `Query` `QNR#<id>` |
| Q3 | Corregir o aceptar una pregunta | esa pregunta, y que sea de mi empresa | `UpdateItem` con condición `companyId = <la del JWT>` |
| Q4 | Llega `QuestionAnswered` | esa pregunta y el contador | transacción (ver abajo) |
| Q5 | Aprobar | la cabecera, y que no quede nada por revisar | `UpdateItem` con condición `status = READY AND toReview = 0` |
| Q6 | Exportar | la cabecera y todas las preguntas | igual que Q2 |
| Q7 | S3 avisa de que llegó el Excel | la cabecera, para reclamarla | `UpdateItem` de `PENDING` a `PARSING` con condición |

| PK | SK | Qué es | Datos |
|---|---|---|---|
| `COMPANY#acme` | `QNR#<ulid>` | la cabecera | nombre, estado, `total`, `done`, `toReview`, quién lo subió, fecha, archivo original y exportado en S3, `expiresAt` mientras está en `PENDING` (*fase 4:* la última descarga, `lastExportedAt` y `lastExportedBy`) |
| `QNR#<ulid>` | `Q#0042` | una pregunta | `companyId`, fila del Excel, texto, estado, respuesta, citas (documento y página), motivo, quién la revisó (*fase 4:* el nombre del archivo, `fileName`) |

- **Dos particiones.** La cabecera vive con la empresa, para listar. Las preguntas viven en el cajón
  del cuestionario, para leerlas juntas. Si colgaran de la empresa, listar los cuestionarios traería
  también todas sus preguntas.
- **El orden del Excel:** el número de pregunta va con ceros delante (`Q#0042`), así que el `Query`
  las devuelve en el orden de la hoja.
- **El contador, en una transacción por respuesta:**
  - guarda la respuesta en la pregunta, con la condición "seguía `PENDING` o `WAITING`";
  - en el mismo paso suma 1 a `done` y, si va a revisión, 1 a `toReview`;
  - un `QuestionAnswered` repetido no cuenta dos veces;
  - una caída a mitad no deja una respuesta sin contar, que dejaría el cuestionario en 49 de 50.
- **`QuestionDelayed`:** `results` pone la pregunta en `WAITING`, con la condición "seguía
  `PENDING`". No toca el contador.
- **Paso a `READY`:** "pon `READY` si `done = total` y sigue `ANSWERING`", con condición. Solo
  una Lambda lo consigue, así que `QuestionnaireReady` sale una vez.
- **Aprobar** *(mía)*: solo si está `READY` y `toReview = 0`. Cada pregunta revisada resta 1 a
  `toReview`.
- **El relay:**
  - un ítem `Q#` nuevo: publica `QuestionReceived`;
  - la cabecera pasa de `PARSING` a `ANSWERING`: `QuestionnaireParsed`, con el total, para que la
    web muestre "0 de N" *(mía, a raíz del revisor)*;
  - la cabecera pasa a `READY`: `QuestionnaireReady`;
  - pasa a `APPROVED`: `QuestionnaireApproved`;
  - pasa a `FAILED`: `QuestionnaireFailed`.

  Ignora los cambios de la cabecera en los que el estado no cambia, que son los del contador,
  salvo (fase 4) una descarga nueva (`lastExportedAt`): `QuestionnaireExported`. Y una pregunta con
  un `reviewedAt` nuevo publica `QuestionReviewed` (fase 4). Usa un lote de 1.000, porque el stream
  es lento con muchos registros (lo vimos en el importador).
- **En la fase 3**, con la saga, `QuestionReceived` sale al llegar `QuotaReserved` y no al crear
  las preguntas.
- **S3:** `companies/<companyId>/questionnaires/<id>/original.xlsx` y `…/export.xlsx`.
- *(decidido en el paso 4)*:
  - el parser lee la columna titulada "Pregunta" o "Question" (o la primera), una pregunta por
    fila, salta las vacías, entiende el CSV con ";" de Excel en español y admite 500 preguntas;
  - cada pregunta guarda también el `correlationId` y quién subió el cuestionario: el relay arma el
    sobre de `QuestionReceived` sin leer la cabecera;
  - guardar las preguntas es un `PutItem` con condición por pregunta, no un `BatchWrite`: un
    reintento de S3 llega cuando ya hay respuestas, y no debe devolverlas a `PENDING`;
  - la clave de la pregunta no lleva la empresa: Q4 comprueba `companyId` en la condición, y la
    cabecera tiene que estar en `PARSING` o `ANSWERING` (si no, la transacción la crearía);
  - las respuestas pueden llegar con el cuestionario aún en `PARSING`: cuentan, y el parser lo
    cierra al pasar a `ANSWERING` si ya están todas; `results` intenta cerrarlo siempre, también
    con una respuesta repetida;
  - `DELETE /questionnaires/{id}` solo vale mientras espera su archivo: la web cancela así una
    subida que no llegó a S3.
- *(decidido en el paso 6)*:
  - corregir o aceptar (`PATCH …/questions/{questionId}`, `{ answer }` de 1 a 4.000 caracteres)
    vale para una pregunta con resultado de un cuestionario en `ANSWERING` o `READY`; lee la
    pregunta y escribe con una transacción condicionada a lo leído (estado y empresa; la cabecera
    en `ANSWERING` o `READY`) y a la versión que veía la persona (`basedOn`, el `reviewedAt` que se
    le enseñó), que baja `toReview` si estaba por revisar; si otra persona la cambió, 409
    `question-changed` *(tras la revisión del paso 6)*; un choque con otra transacción a la vez se
    reintenta;
  - aprobar devuelve la cabecera escrita por la actualización condicionada (no la vuelve a leer);
    si no se pudo, 404, 409 `questions-to-review`, 409 `questionnaire-not-ready`, o la misma
    respuesta si ya estaba aprobado; `QuestionnaireApproved` lleva como actor a quien aprobó;
  - exportar vale en `READY` o `APPROVED`; la cabecera guarda `sheet` y `headerRow` (dónde estaban
    las preguntas) para escribir las tres columnas en su sitio (ADR 0009).

### `notifications` (acordado)

- **`live` no guarda nada:** reenvía eventos a Pusher. El permiso del canal sale del JWT.
- **La suscripción va en SSM, no en DynamoDB, como en el paso 16 del importador:**
  - un SecureString por empresa, `/answertrail/<env>/webhooks/<companyId>`;
  - lleva `{ url, secrets }`, cifrado con KMS;
  - se lee una vez por envío;
  - el secreto anterior sigue firmando 24 horas después de rotarlo.
- **El registro de entregas** *(mía)* va en DynamoDB, para una página "Entregas recientes" como la de
  Stripe o GitHub.

| # | Cuándo | Qué hay que leer | Cómo |
|---|---|---|---|
| N1 | `GET /webhook` o al enviar | la suscripción de la empresa | `GetParameter` de SSM |
| N2 | Página "Webhook" | las últimas entregas | `Query` `COMPANY#<id>` en orden inverso, límite 50 |

| PK | SK | Datos |
|---|---|---|
| `COMPANY#acme` | `DELIVERY#<ulid>` | evento, cuestionario, `webhook-id`, intento, código HTTP, duración, error, URL, fecha, `expiresAt` |

- **Solo se añade:** cada intento es un ítem nuevo, que nunca se modifica. No hay que leer antes de
  escribir ni hay carreras entre Lambdas.
- **TTL de 30 días.**
- **El `webhook-id` es el `eventId` del evento**, así el receptor ignora los repetidos.
- *(decidido en el paso 7)*:
  - la URL: https (en dev, también http), 300 caracteres como mucho, nunca `localhost` ni una IP
    privada; los dominios de LocalStack (`*.localstack.cloud`) solo valen en dev;
  - al enviar, cada dirección a la que resuelve el dominio se mira justo al conectar; sin seguir
    redirecciones y con 5 s de límite;
  - el cuerpo es `{ type, id, occurredAt, data }`; los reintentos esperan 30 s, 1 min, 2 min…
    (como mucho 12 horas), 10 intentos, y después la DLQ (ADR 0011);
  - `GET /webhook` devuelve `{ webhook: null }` si no hay; el secreto solo se ve al crearlo o
    rotarlo.

### `emails` (decidido en la fase 2)

| # | Cuándo | Qué hay que leer | Cómo |
|---|---|---|---|
| E1 | `QuestionnaireReady` | ¿quién lo subió y se dio de baja? | `GetItem` `COMPANY#<id>` / `CONTACT#<userId>` |
| E2 | Cada correo | ¿ya se envió el de este evento? | `PutItem` condicionado `SEND#<eventId>` |

| PK | SK | Datos |
|---|---|---|
| `COMPANY#acme` | `CONTACT#u_7` | email, nombre, rol, `unsubscribedAt` si se dio de baja |
| `COMPANY#acme` | `SEND#<eventId>` | plantilla, destinatario, estado (`SENDING`, `SENT`, `SANDBOX`, `SKIPPED`, `FAILED`), motivo, `messageId`, fecha, `expiresAt` |

- Un contacto se guarda con `UpdateItem`: un `UserJoined` repetido no borra su baja.
- El registro de envíos caduca a los 90 días (TTL); los contactos, no.
- Una reserva `SENDING` de más de 2 minutos se retoma (ADR 0012).

### `usage` (decidido en la fase 3)

| # | Cuándo | Qué hay que leer | Cómo |
|---|---|---|---|
| U1 | `QuestionnaireSubmitted` | el plan, los créditos y lo usado este mes | `GetItem` `PLAN` y `MONTH#<aaaa-mm>`; la reserva, en una transacción con condiciones |
| U2 | `GET /usage` | lo mismo, y los documentos | `GetItem`, y `Query` con `Select: COUNT` de los `DOC#` |

| PK | SK | Datos |
|---|---|---|
| `COMPANY#acme` | `PLAN` | plan, periodo, límites (sin atributo = sin límite), créditos, fin de la prueba, `planAt` |
| `COMPANY#acme` | `MONTH#2026-12` | preguntas usadas, tokens, si ya se avisó del 80 % |
| `COMPANY#acme` | `RESERVATION#<questionnaireId>` | `RESERVED` o `REJECTED`, preguntas, mes, cuántas del mes |
| `COMPANY#acme` | `PURCHASE#<eventId>` | créditos (una compra se suma una vez) |
| `COMPANY#acme` | `DOC#<documentId>` | (los documentos indexados, para contarlos) |

- La reserva es una transacción: el mes sube solo si no pasa de su límite, los créditos bajan solo
  si no quedan por debajo de cero, y la reserva se escribe si no existía o era `REJECTED`.
- `planAt` es el `occurredAt` del `PlanChanged` aplicado: uno más viejo no lo pisa.
- `usage` no tiene relay: su consumer publica directo al bus tras escribir.

### `billing` (decidido en la fase 3)

| # | Cuándo | Qué hay que leer | Cómo |
|---|---|---|---|
| B1 | `GET /billing`, Checkout, el portal | la suscripción y el cliente de Stripe | `GetItem` `SUBSCRIPTION` |
| B2 | Un webhook de Stripe | ¿ya se atendió? ¿de qué empresa es su cliente? | `GetItem` `STRIPEEVENT#<id>` y `CUSTOMER#<id>` |

| PK | SK | Datos |
|---|---|---|
| `COMPANY#acme` | `SUBSCRIPTION` | plan, periodo, estado (`trialing`, `active`, `past_due`, `canceled`), fin de la prueba, fin del periodo, cliente y suscripción de Stripe, si ya usó la prueba |
| `CUSTOMER#cus_…` | `CUSTOMER` | companyId |
| `COMPANY#acme` | `PURCHASE#<sesión de Checkout>` | créditos |
| `COMPANY#acme` | `NOTICE#<eventId de Stripe>` | `TrialWillEnd` o `PaymentFailed`, plan, fecha |
| `STRIPEEVENT#evt_…` | `STRIPEEVENT` | `expiresAt` (30 días) |

- El relay publica `PlanChanged` cuando cambian el plan, el periodo o el fin de la prueba (no el
  estado ni el periodo pagado), `CreditsPurchased` por cada `PURCHASE#` nuevo y el aviso de cada
  `NOTICE#` nuevo.
- `scripts/set-plan.sh` escribe `SUBSCRIPTION` a mano: el relay publica igual.

### Los límites en `documents` y `accounts` (fase 3)

| PK | SK | Datos |
|---|---|---|
| `COMPANY#acme` | `LIMITS` | `documentsLimit` (en documents) o `seatsLimit` (en accounts); sin atributo, sin límite; sin ficha, los de Free; `planAt` |

- El relay de documents ignora todo lo que no sea un documento (esta ficha también pasa por su
  stream).

### `audit` (decidido en la fase 4)

| # | Cuándo | Qué hay que leer | Cómo |
|---|---|---|---|
| H1 | `GET /audit` | las entradas de la empresa, primero las más nuevas, de 25 en 25 | `Query` `COMPANY#<id>` con `AT#` al revés y cursor |
| H2 | `GET /audit` | los nombres de quien actúa en la empresa | `Query` `COMPANY#<id>` con `ACTOR#` |

| PK | SK | Datos |
|---|---|---|
| `COMPANY#acme` | `AT#<occurredAt>#<eventId>` | el tipo del evento (`eventType`), quién (`actorId`, o nada), el `correlationId`, sus datos tal cual, `expiresAt` (un año) |
| `COMPANY#acme` | `ACTOR#<userId>` o `ACTOR#key:<keyId>` | nombre, tipo (persona o llave) |

- Una entrada se escribe con una condición sobre su `eventId`: un evento repetido no la duplica.
- Un `UserJoined` solo anota "entró" si lo firma la propia persona (así lo publica el relay):
  `publish-users.sh` vuelve a publicar a las que ya estaban sin autor, y de esas solo se aprende el
  nombre.
- Quién borra algo lo apunta la API en la ficha justo antes de borrarla (`removedBy`, `cancelledBy`,
  `deletedBy`, en `accounts` y `documents`), y el relay lo lee de la imagen vieja (ADR 0015). El
  borrado exige esa marca (si otro admin la pisa, el borrado es el suyo), y aceptar una invitación
  exige que no la tenga.
- El tipo (`eventType`) se guarda y se lee como texto: una entrada de un tipo que se retire se sigue
  listando. Los hitos del sistema (`SYSTEM_EVENTS`) salen sin actor en `GET /audit`.
- Dentro de un mismo segundo el orden no está garantizado (el stream da la hora al segundo).

## Buenas prácticas

1. **Validar todo lo que entra de fuera:**
   - mensajes, SSM, cursores, body HTTP y archivos;
   - **todo con zod**, también en Nest, con un `ZodPipe` de unas 10 líneas en lugar de
     class-validator (decidido con el usuario el 2026-12-13);
   - nunca `JSON.parse(...) as X`: hay un solo `parseJson(schema, texto)` y un `onEvent(schema, fn)`
     que envuelve a todos los workers, con fallos parciales del lote.
2. **Handlers finos y lógica pura.** La lógica no sabe nada de AWS y se testea sin mocks.
3. **Compartir solo lo técnico, nunca la lógica de negocio ni las tablas:**
   - `packages/contracts`: los esquemas zod de **los eventos y de la API HTTP**, el sobre, `publish`
     tipado, `onEvent`, `parseJson` y `createRelay`. Nest valida con ellos y la web valida las
     respuestas con los mismos: un contrato se escribe una sola vez.
   - `packages/auth`: guard, decoradores y verificación del JWT.
   - `packages/lambda`: logger, config, `createNestHandler(AppModule)` (CORS, cookies, validación y
     errores; cada `api.ts` queda en una línea) y la paginación con cursor validado. *(Desde el paso
     2: el cursor de documents es el id del último documento, validado por su contrato; el ayudante
     genérico espera a su segundo uso, en questionnaires.)*
   - `packages/testing`, solo como dependencia de desarrollo: `sqsEventFrom()`, `streamRecord()` y
     un modelo falso de Gemini.
4. **La config se valida al arrancar** con `loadConfig(schema)`, y falla con un mensaje claro.
5. **El mismo sobre en todos los eventos, y consumidores idempotentes.**
6. **Fallos parciales, DLQ y alarma en cada cola.** Cada relay es `createRelay(reglas)`: el
   servicio solo declara "de X a Y, publica Z".
7. **Módulos de Terraform para lo que se repite:**
   - `lambda`: función, rol y logs;
   - `event-consumer`: regla, cola, DLQ, trigger, alarma y permisos;
   - `stream-relay`: stream, Lambda relay y trigger.

   En CI hay un solo workflow reutilizable (`workflow_call`), al que llama el de cada servicio.
8. **Permisos mínimos por Lambda**, revisados a mano. Nombres `answertrail-<servicio>-<pieza>-<env>`.
   En CI, `fmt`, `validate` y `plan` en cada PR.
9. **El `companyId` sale siempre del JWT.** Hay tests que prueban que una empresa no ve lo de otra
   en DynamoDB, Pinecone y Pusher.
10. **Prompts versionados, salida estructurada y, más adelante, evals.**
11. **Calidad del código:**
    - TypeScript estricto, ESLint, Prettier y Husky;
    - logs en JSON con Powertools for AWS Lambda (Logger), sin tokens ni secretos.
12. **ADRs en `docs/adr/`:** una página por cada decisión de la sección Enfoques.
13. **Nada "por si acaso":** ni clases base genéricas, ni repositorios genéricos, ni Nx o
    Turborepo.
14. **Sin código muerto ni duplicado, comprobado por máquina en el CI** (decidido con el usuario el
    2026-12-13):
    - TypeScript con `noUnusedLocals` y `noUnusedParameters`;
    - **Knip:** archivos, exports y dependencias que nadie usa;
    - **jscpd:** bloques copiados y pegados por encima de un umbral;
    - `no-restricted-imports` de ESLint: un servicio no importa otro, y una feature de la web no
      importa otra;
    - **tflint:** variables, locals y outputs de Terraform sin usar;
    - Husky y lint-staged antes de cada commit;
    - al cerrar cada paso, una revisión de limpieza (reutilización, simplificación y código muerto).
15. **El límite para no pasarse:**
    - **Regla de tres:** se extrae a algo compartido con la tercera copia, no antes. Por ejemplo,
      las subidas prefirmadas están en 2 servicios y se quedan donde están.
      - *(cambiado en el paso 4)* jscpd marca ya la segunda copia, así que lo técnico se extrae
        entonces: el POST prefirmado, los clientes de S3 y las ayudas de DynamoDB están en
        `packages/lambda` desde que `questionnaires` los usó.
    - La lógica de negocio parecida entre servicios se queda duplicada: mejor eso que atarlos.

## Stack

| Capa | Qué usamos |
|---|---|
| Web | Next.js 16 estático en S3 · Tailwind + shadcn/ui · TanStack Query · pusher-js · `fetch` con `credentials: "include"` |
| Auth | Google + JWT propio (`google-auth-library`, `jose`) en cookie `HttpOnly` |
| Tiempo real | Pusher Channels |
| Entrada | Un API Gateway REST + authorizer · guard JWT en cada API |
| Backend | NestJS 11 para las APIs (`@codegenie/serverless-express`, validación con zod) · TypeScript puro para los workers |
| Eventos | EventBridge · SQS + DLQ por consumidor · relay con DynamoDB Streams · SNS para alarmas · zod |
| Datos | DynamoDB, una tabla por servicio, con DynamoDB-Toolbox (decidido con el usuario el 2026-12-13) · S3 · SSM |
| IA | LangChain.js + LangGraph.js · Gemini (`@langchain/google`) · Pinecone (`@langchain/pinecone`) |
| Archivos | `unpdf` · `exceljs` |
| Correos y pagos | Brevo · Stripe (modo test) |
| Infra y entrega | Terraform · LocalStack 2026.11.1 · Node 24 · npm workspaces · esbuild · Vitest + Testing Library · GitHub Actions + act |

## Estructura del repo

Acordado con el usuario el 2026-12-13.

**El repo:**

```
answertrail/
├── package.json             npm workspaces y scripts comunes
├── tsconfig.base.json       TypeScript estricto, lo heredan todos
├── eslint.config.mjs · .prettierrc
├── docker-compose.yml       LocalStack
├── .env.example             nombres de las variables, sin valores
├── README.md
├── docs/
│   ├── design/  plans/  adr/
│   └── architecture/        diagram.py, architecture.svg, icons/
├── packages/                solo lo técnico, nunca negocio
│   ├── contracts/           esquemas zod de eventos y de la API, sobre, publish(), onEvent(),
│   │                        parseJson(), createRelay()
│   ├── auth/                verificar el JWT, guard, @CompanyId(), @CurrentUser(), @Roles()
│   ├── lambda/              loadConfig(), logger, createNestHandler(), paginación con cursor
│   └── testing/             solo para tests: eventos falsos y un modelo falso de Gemini
├── services/
│   └── accounts/ documents/ questionnaires/ answering/ notifications/ emails/
├── infra/
│   ├── shared/              API Gateway, bus, bucket de la web, alarmas
│   └── modules/
│       ├── lambda/          función + rol + logs
│       ├── event-consumer/  regla + cola + DLQ + trigger + alarma
│       └── stream-relay/    stream + relay + trigger
├── web/                     Next.js
├── scripts/                 dev.sh, secrets.sh, create-company.sh…
└── .github/workflows/       un workflow por servicio, más web.yml y shared.yml
```

**Un servicio por dentro** (todos tienen la misma forma; el ejemplo es `questionnaires`):

```
services/questionnaires/
├── package.json · tsconfig.json
├── src/
│   ├── handlers/            la entrada de cada Lambda: traduce y llama, nada más
│   │   ├── api.ts           Nest detrás de API Gateway
│   │   ├── parser.ts        S3Event
│   │   ├── results.ts       onEvent(QuestionAnswered, recordAnswer)
│   │   └── relay.ts         DynamoDBStreamEvent → publish()
│   ├── api/                 el módulo Nest: controllers y DTOs
│   ├── domain/              la lógica pura: ni AWS ni Nest
│   ├── store/               DynamoDB y S3: el único sitio que conoce PK/SK y el SDK
│   └── config.ts            loadConfig(schema)
├── test/                    integración contra LocalStack
└── infra/                   su Terraform, con su propio state
```

**`answering`** cambia `api/` y `store/` por lo suyo:

```
services/answering/src/
├── handlers/                indexer.ts, answerer.ts
├── graph/                   state.ts (la carpeta), nodes/ (un nodo por archivo), graph.ts
├── prompts/                 evaluar.md, responder.md, reformular.md (versionados)
├── indexing/                split.ts, vectors.ts (Pinecone)
├── ai/                      models.ts: Gemini y embeddings, creados una sola vez
└── config.ts
```

**La web** sigue las convenciones del usuario (su skill `nextjs-feature-scaffold` y
system-credit-account-frontend):

```
web/
├── next.config.ts           export estático al compilar; proxy (rewrites) en dev
└── src/
    ├── app/                 solo rutas, finas
    │   ├── login/page.tsx
    │   └── (app)/           lo que exige sesión; layout.tsx pide /me y, si da 401, va al login
    │       ├── documents/  questionnaires/  questionnaire/ (?id=)
    │       └── settings/team/  settings/keys/  settings/webhook/
    ├── features/            una carpeta por función: auth, documents, questionnaires, live,
    │                        team, api-keys, webhook (dentro: components/ hooks/ queries/
    │                        mutations/ services/ schemas/ types/, solo las que hagan falta)
    ├── components/ui/       shadcn
    ├── components/shared/
    ├── lib/api.ts           fetch con credenciales; si da 401, refresca y repite
    └── providers/           QueryClient y Pusher
```

**Reglas:**
- `handlers/` nunca tiene lógica.
- `domain/` no importa el SDK de AWS ni Nest, así que se testea sin mocks.
- Los tests unitarios van al lado del código (`*.spec.ts`).
- Un servicio nunca importa otro servicio, solo `packages/*`.
- En la web, las rutas son finas y una feature no importa otra.
- No se crean carpetas vacías "por si acaso".

## Fases

1. **Núcleo:** `accounts`, `documents`, `questionnaires`, `answering` y `notifications`, más la web.
   Se construye en 7 pasos, cada uno con su propio plan (acordado con el usuario el 2026-12-13):
   1. **Cimientos y login:** es el ensayo de auth.
   2. **Documentos:** subida, extractor y relay.
   3. **Indexado** en Pinecone.
   4. **Responder:** questionnaires y answerer con LangGraph.
   5. **En vivo** con Pusher.
   6. **Revisar, aprobar y exportar.**
   7. **Equipo, llaves y webhook,** junto con `acme-webhooks`.
2. **`emails`.**
3. **`usage` y `billing`.**
4. **`audit`.**

**Más adelante:**
- de cobros: precio por asiento, exceso cobrado a fin de mes, factura y cupones;
- que cada empresa elija qué eventos recibe en su webhook;
- personas en varias empresas;
- Cohere Rerank, Mistral como respaldo y evals;
- OCR;
- webhooks de Brevo (rebotes);
- regenerar una sola respuesta;
- desplegar en AWS real.

## Por comprobar en LocalStack

Antes de dar un paso que dependa de esto al usuario, se ensaya en un segundo LocalStack (puerto
4567):
- que API Gateway deje pasar `Set-Cookie` y `Cookie`;
- que el proxy de `next dev`, las dos cookies y el refresco funcionan (es el ensayo de auth con
  el que arranca la fase 1);
- que el sitio de S3 y el API Gateway cuenten como el mismo sitio para `SameSite=Strict` (los dos
  cuelgan de `localhost.localstack.cloud`);
- `maximum_concurrency` en el trigger de SQS;
- que la Stripe CLI reenvíe a la URL del API Gateway;
- llamadas desde las Lambdas a Gemini, Pinecone, Pusher y Brevo.

## Para quien construya

**Queda a su criterio:**
- la redacción de los prompts;
- el diseño visual (shadcn);
- los nombres internos;
- el tamaño de los trozos y de las tandas;
- la organización de los tests.

**No se toca sin consultar:**
- los contratos de eventos;
- qué servicio es dueño de qué datos;
- la auth y el aislamiento entre empresas;
- que todo sea gratis.
