# AnswerTrail

Responde cuestionarios de seguridad con evidencia. Una empresa sube sus documentos de seguridad
(PDF) y el cuestionario que le manda un cliente (Excel o CSV). La IA responde cada pregunta citando
documento y página, y marca "a revisar" las que no puede respaldar, en vez de inventar. Una persona
revisa, aprueba y exporta, y el sistema de la empresa recibe un webhook firmado.

Son microservicios serverless en AWS, que se hablan por eventos y se despliegan con Terraform. Todo
corre en LocalStack.

> **Estado:** las cuatro fases completas. Ya funcionan el login con Google, la sesión en
> cookies, los documentos (subir un PDF, sacar su texto página por página e indexarlo en Pinecone
> con los embeddings de Gemini) y los cuestionarios: subir un Excel o CSV, leer sus preguntas y
> responder cada una con la IA, citando documento y página, o dejarla por revisar con el motivo.
> Con Pusher, la web se pone al día sola mientras tanto. Una persona corrige lo que quedó por
> revisar, aprueba y descarga el Excel del cliente respondido. Un admin invita a su equipo, crea
> llaves de API para sus sistemas y registra el webhook de su empresa: al aprobar, su sistema
> recibe un aviso firmado y se lleva el Excel con su llave. Las invitaciones y el aviso de
> "cuestionario listo" llegan por correo (Brevo). Cada empresa tiene un plan (Free, Pro, Business,
> Enterprise) con sus límites: un cuestionario solo se responde si hay cupo para todas sus
> preguntas, y el admin paga con Stripe en modo test (o cambia el plan a mano). Un historial dice
> quién hizo qué y cuándo. El diseño completo está en
> [docs/design/2026-12-13-answertrail.md](docs/design/2026-12-13-answertrail.md), y las decisiones,
> en [docs/adr](docs/adr).

## Arrancar en local

Necesitas Docker, Node 24, Terraform ≥ 1.10, la CLI de AWS y un token de LocalStack.

1. Copia `.env.example` a `.env` y rellena:
   - `LOCALSTACK_AUTH_TOKEN`: tu token de LocalStack;
   - `GOOGLE_CLIENT_ID`: un ID de cliente OAuth de tipo "Aplicación web", con
     `http://localhost:3000` como origen autorizado;
   - `GEMINI_API_KEY` y `PINECONE_API_KEY` (opcionales, las dos con capa gratis): sin ellas, los
     documentos acaban en "Falló" y las preguntas "Por revisar", con el motivo "la IA no está
     configurada";
   - `PUSHER_APP_ID`, `PUSHER_KEY`, `PUSHER_SECRET` y `PUSHER_CLUSTER` (opcionales; la capa
     Sandbox de Pusher es gratis): sin ellas, la web se actualiza con "Actualizar";
   - `BREVO_API_KEY` y `BREVO_SENDER_EMAIL` (opcionales; el plan gratis de Brevo basta): sin
     ellas, los correos quedan apuntados sin enviarse. En dev van en sandbox.
   - `STRIPE_SECRET_KEY` y `STRIPE_WEBHOOK_SECRET` (opcionales, solo de prueba: `sk_test_…`): sin
     ellas, "Ajustes → Plan" dice que los cobros no están configurados y el plan se cambia a mano.
     Con ellas, `bash scripts/stripe-setup.sh` crea los productos, los precios y el portal.
2. `npm install`
3. `npm run up`: levanta LocalStack en el puerto 4566, crea las claves de las sesiones y despliega
   la infra compartida, `accounts`, `documents`, `answering`, `questionnaires`, `notifications`,
   `emails`, `usage`, `billing` y `audit` (y el índice de Pinecone, si hay clave). Si tu
   LocalStack ya tenía personas de antes de la fase 4, `npm run publish-users -- dev` se las da a
   conocer a `audit` (sus nombres, sin anotar que entraron) y, si eran de antes de la fase 2, a
   `emails`. Repetirlo no hace daño.
4. Da de alta tu empresa, con el email con el que entrarás en Google:
   `npm run company -- dev <id> "<empresa>" <tu email> "<tu nombre>"`
5. `npm run web` y abre <http://localhost:3000>. En "Documentos" puedes subir un PDF: pasa a
   "Leyendo", a "Indexando" y a "Listo" (con las claves de la IA). En "Cuestionarios", sube un
   Excel o CSV con una pregunta por fila: se abre su página y ves cada pregunta respondida con sus
   citas o "Por revisar" con el motivo. Con las claves de Pusher, todo se actualiza solo; sin ellas,
   con "Actualizar". Corrige o acepta las que quedaron por revisar, pulsa "Aprobar" y "Descargar
   Excel": es el archivo del cliente con la respuesta, la evidencia y el estado de cada pregunta.
   Para probar hay ejemplos ficticios en `docs/ejemplos/`: sube primero `politica-de-seguridad.pdf`
   y, cuando esté "Listo", `cuestionario-de-seguridad.xlsx` (dos de sus preguntas no salen en la
   política: quedan "Por revisar").
6. Como admin, en "Ajustes": invita a tu equipo (entran con Google con ese email), crea una llave
   de API y registra el webhook de tu empresa. En Free solo cabe una persona: para invitar, cambia
   antes el plan (paso 7, por ejemplo `bash scripts/set-plan.sh dev <id> pro`). Con
   [acme-webhooks](#repos-relacionados) desplegado, aprobar un cuestionario hace que su receptor
   reciba el aviso y su worker guarde el Excel.
7. En "Ajustes → Plan" ves el plan, lo usado este mes y el coste estimado de la IA. Una empresa
   empieza en Free (50 preguntas al mes, 5 documentos, 1 persona). Sin claves de Stripe, cambia el
   plan a mano: `bash scripts/set-plan.sh dev <id> business`. Con ellas, paga desde la web (Pro trae
   14 días de prueba sin tarjeta) y deja la Stripe CLI reenviando los webhooks:
   `bash scripts/stripe-listen.sh`. Un ajuste no se hace por API: en el
   Dashboard de Stripe (Billing → Revenue recovery → Retries), que la suscripción se cancele cuando
   fallen todos los reintentos de cobro; así un pago fallido acaba en Free. Un cuestionario con más
   preguntas de las que quedan se queda "sin cupo" (la página dice cuántas faltan): compra el
   paquete de 200 y pulsa "Reintentar".
8. En "Ajustes → Actividad" ves quién hizo qué y cuándo: invitaciones, llaves, documentos,
   cuestionarios (también lo que descarga un sistema con su llave), el webhook y el plan.

Los atajos llaman a los scripts de `scripts/`, que es donde está explicado cada paso. Desplegar un
solo stack: `npm run deploy -- documents dev` (o `shared`, `accounts`, `answering`,
`questionnaires`, `notifications`, `emails`, `usage`, `billing`, `audit`).

**Comprobar el código:**
- `npm run check`: formato, lint, tipos, tests, Knip y jscpd.
- `npm run test:int -- <servicio>` (`accounts`, `documents`, `answering`, `questionnaires`,
  `notifications`, `emails`, `usage`, `billing` o `audit`): los tests de integración contra tu
  LocalStack ya desplegado (los de `questionnaires`, `billing` y `audit` recorren también la saga
  del cupo, el plan a mano, los webhooks de Stripe firmados y el historial de punta a punta). Al
  terminar borran lo que crearon, salvo sus empresas `it-…` en `accounts` y sus cuestionarios (que
  todavía no se pueden borrar).
- **Correos de verdad:** en dev, Brevo va en sandbox y no entrega. Para ver uno en tu bandeja,
  despliega `emails` con `TF_VAR_brevo_sandbox=false` (y tus claves en `.env`). Comprueba entonces
  qué cabecera `List-Unsubscribe` llega (Gmail → "Mostrar original"): Brevo puede añadir la suya
  (ver ADR 0012).

## Para el sistema de una empresa

- **Su llave:** en "Ajustes → Llaves de API" (el secreto `at_…` se ve una sola vez). Se cambia por
  un JWT de 15 minutos con `POST /auth/token` y la cabecera `x-api-key`, y se manda en
  `Authorization: Bearer`. Con él, solo lista y ve cuestionarios y exporta los aprobados.
- **Su webhook:** en "Ajustes → Webhook". Cada aprobación llega como un `POST` firmado con
  [Standard Webhooks](https://www.standardwebhooks.com): `webhook-id`, `webhook-timestamp`,
  `webhook-signature` (`v1,<base64>`) y `webhook-event`, con el cuerpo
  `{ type, id, occurredAt, data: { questionnaireId } }`. Comprueba la firma con tu secreto
  `whsec_…`, rechaza los de más de 5 minutos e ignora los `webhook-id` repetidos. Si no responde
  2xx, se reintenta a los 30 s, 1 min, 2 min… hasta 10 veces. Ver los ADR
  [0010](docs/adr/0010-roles-y-llaves-de-api.md) y [0011](docs/adr/0011-webhooks-firmados.md).

## Arquitectura

![Arquitectura de AnswerTrail, fases 1 a 4](docs/architecture/architecture.svg)

1. **Entrar.** La web obtiene un token de Google y lo envía a `accounts`. `accounts` comprueba que
   el email es de un usuario o de una invitación, y responde con dos cookies `HttpOnly`: un JWT de
   15 minutos con la empresa y el rol, y un refresh token que se rota en cada uso.
2. **Subir un documento.** El PDF sube directo a S3 con una URL prefirmada. El `extractor` saca el
   texto página por página, y el `relay` lo anuncia en EventBridge desde el stream de DynamoDB
   (patrón outbox).
3. **Indexar.** `answering/indexer` corta el texto en trozos, genera los embeddings con Gemini y
   los guarda en Pinecone, en el namespace de la empresa.
4. **Subir un cuestionario.** El `parser` lee las preguntas del Excel o CSV y las guarda, y el
   `relay` publica una `QuestionReceived` por cada una.
5. **Responder.** `answering/answerer` saca las preguntas de su cola SQS y las resuelve con un grafo
   de LangGraph: buscar → evaluar → reformular o responder → revisar. Publica `QuestionAnswered`, y
   `questionnaires` guarda la respuesta y suma 1 al contador en una transacción.
6. **En vivo.** `notifications/live` reenvía el avance a Pusher, y la web llena las filas y las
   barras de progreso sin preguntar.
7. **Aprobar.** Cuando una persona aprueba, `notifications/sender` envía un webhook firmado al
   sistema de la empresa, lo reintenta si no responde y apunta cada intento. El sistema descarga el
   Excel con su llave de API ([acme-webhooks](#repos-relacionados) hace de cliente).
8. **Correos.** `emails` escucha al equipo (`accounts` publica invitaciones, altas y bajas desde su
   relay) y los cuestionarios listos, y manda los correos por Brevo, una vez por evento. Los
   opcionales llevan un enlace de baja firmado.
9. **Planes y cuotas.** Antes de responder un cuestionario, una saga pide el cupo: `questionnaires`
   publica `QuestionnaireSubmitted`, `usage` reserva todas sus preguntas (del mes y, si no llegan,
   de los créditos del paquete) o ninguna, y contesta `QuotaReserved` o `QuotaRejected`. `billing`
   es el único que habla con Stripe (Checkout, el portal y sus webhooks firmados) y publica los
   cambios de plan, que `documents` y `accounts` usan para limitar documentos y personas. Ver los
   ADR 0013 y 0014.
10. **Historial.** `audit` escucha los eventos que importan (los de personas, llaves, Stripe y el
    sistema) y guarda una entrada por evento, con quién lo hizo: quien borra algo lo apunta la API
    justo antes, y el relay lo lee del stream. Ver el ADR 0015.

## Microservicios

| Servicio | Fase | Es dueño de |
|---|---|---|
| `accounts` | 1 | empresas, usuarios, invitaciones, llaves de API y login |
| `documents` | 1 | los PDF y su texto |
| `questionnaires` | 1 | cuestionarios, respuestas y exportaciones |
| `answering` | 1 | el índice en Pinecone y la IA (LangChain + LangGraph) |
| `notifications` | 1 | webhooks y avisos en vivo |
| `emails` | 2 | correos con Brevo |
| `usage` | 3 | cuotas por plan y coste estimado |
| `billing` | 3 | suscripciones y pagos con Stripe (modo test) |
| `audit` | 4 | el historial de actividad |

**Reglas que siguen todos los servicios:**
- Cada servicio tiene su propia tabla, su propio Terraform y su propio workflow de CI.
- Solo comparten los contratos de eventos y utilidades técnicas, nunca tablas ni lógica de
  negocio.
- Cada consumidor tiene su cola SQS con DLQ y es idempotente.

## Stack

| Capa | Qué usa |
|---|---|
| Web | Next.js 16 (export estático en S3), Tailwind, shadcn/ui, TanStack Query, pusher-js |
| APIs | NestJS 11 en Lambda, detrás de un API Gateway REST |
| Workers | Handlers de TypeScript puro |
| Eventos | EventBridge, SQS + DLQ, DynamoDB Streams (outbox), contratos con zod |
| Datos | DynamoDB (una tabla por servicio, con DynamoDB-Toolbox), S3, SSM Parameter Store |
| IA | LangGraph.js (el answerer), LangChain.js (los trozos), Gemini (API REST), Pinecone |
| Auth | Google + JWT propio (`jose`) en cookie `HttpOnly` |
| Tiempo real | Pusher Channels |
| Infra | Terraform (un state por servicio y módulos propios), LocalStack |
| Calidad | TypeScript estricto, Vitest, ESLint, Prettier, Knip, GitHub Actions |

## Estructura

```
answertrail/
├── docs/            diseño, planes, ADRs y el diagrama
├── packages/        contracts, auth, lambda y testing (solo lo técnico)
├── services/        un microservicio por carpeta: src, test e infra
├── infra/           shared (API Gateway, bus, web) y modules
├── web/             Next.js
└── scripts/
```

## Repos relacionados

- **[acme-webhooks](https://github.com/JavierLQR/acme-webhooks)** (en local, `../acme-webhooks`):
  hace del sistema de una empresa cliente, con su propio Terraform en el mismo LocalStack. Recibe
  el webhook, comprueba la firma y la hora, ignora los repetidos y, en segundo plano, descarga el
  Excel aprobado con su llave.
- **aws-terraform-nestjs:** el importador de CSV con el que se aprendieron las piezas de este
  proyecto.

## Diagrama

El diagrama se genera con `python3 docs/architecture/diagram.py`, que solo usa la librería estándar.
Los iconos de AWS van incrustados en el SVG.
