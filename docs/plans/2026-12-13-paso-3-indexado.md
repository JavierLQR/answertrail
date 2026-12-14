# Paso 3 · Indexado: plan de implementación

> **Para agentes:** sub-skill obligatoria: superpowers:subagent-driven-development (recomendada) o
> superpowers:executing-plans para ejecutar este plan tarea a tarea. Los pasos usan casillas
> (`- [ ]`) para seguir el avance.

**Objetivo:** que un documento que llega a "Indexando" se corte en trozos, sus embeddings de Gemini
se guarden en Pinecone (en el namespace de su empresa) y el documento pase a "Listo"; y que si algo
falla de forma definitiva, pase a "Falló" con el motivo, nunca se quede en "Indexando".

**Arquitectura:**
- Un servicio nuevo, `answering`, de momento con una Lambda, `indexer`. Escucha
  `DocumentTextExtracted` y `DocumentDeleted` por su cola SQS. No tiene tabla: publica directo en el
  bus `DocumentIndexingProgress`, `DocumentIndexed` y `DocumentIndexFailed`.
- `documents` gana la Lambda `indexed`, que escucha `DocumentIndexed` y `DocumentIndexFailed` y
  pasa el documento a `READY` o a `FAILED`. Su relay ya publica `DocumentFailed` (etapa `indexing`).
- Los paquetes ganan `onEvent` (el envoltorio de todo consumidor SQS), `publish` y `parseJson`.
- `infra/modules/event-consumer`: regla, cola, DLQ, trigger, alarma y permisos.

**Stack:** lo de los pasos 1 y 2, más `@langchain/textsplitters` y `@langchain/google-genai`
(embeddings `gemini-embedding-001` a 768 dimensiones), `@pinecone-database/pinecone` 10 y
`@aws-sdk/client-sqs`. *(mía)* Pinecone se usa con su SDK directo: `@langchain/pinecone` solo admite
el SDK 5.

**Spec:** [docs/design/2026-12-13-answertrail.md](../design/2026-12-13-answertrail.md): Enfoques 1,
2 y 6; Eventos; IA (Indexer, ritmo y cuota de Gemini); Modelo de datos · `documents`; Buenas
prácticas; Fases.

## Alcance

**Entra:** los tres eventos nuevos; `onEvent`, `publish` y `parseJson`; el módulo `event-consumer`;
`answering/indexer` con Gemini y Pinecone; `documents/indexed`; las claves en SSM; un script que crea
el índice de Pinecone; el CI de `answering`.

**Queda para después:** el `answerer` (paso 4); los avisos en vivo y el porcentaje en la web
(paso 5); `packages/testing` sigue esperando su tercer uso.

## Antes de empezar

- El ensayo (4567) sigue arriba desde el paso 2. Si no, se levanta como allí, con `secrets.sh`,
  `shared`, `accounts` y `documents`.
- **Claves:** `GEMINI_API_KEY` y `PINECONE_API_KEY` en `.env`. Si no están, todo se construye y se
  prueba igual, menos el test de punta a punta con IA real, que se salta y se apunta en el ledger.
  Nunca se imprimen.
- **Commits:** ninguno hasta terminar todas las fases (decisión del usuario).

## Global Constraints

- Las del paso 2, más:
- **Nombres:** `answertrail-answering-indexer-<env>`, `answertrail-documents-indexed-<env>`; colas
  `<lambda>-queue` y `<lambda>-dlq`; índice de Pinecone `answertrail-<env>` (768 dimensiones,
  coseno, serverless en `aws` / `us-east-1`).
- **Claves en SSM (SecureString):** `/answertrail/<env>/gemini/api-key` y
  `/answertrail/<env>/pinecone/api-key`. Terraform solo conoce sus nombres.
- **Trozos:** `RecursiveCharacterTextSplitter` de 1.000 caracteres con 150 de solape, página a
  página; metadata `{ documentId, documentName, page, text }`; ids `<documentId>#<n>` (n desde 0);
  namespace = `companyId`.
- **Tandas de 10 trozos;** tras cada una, `DocumentIndexingProgress { documentId, done, total }`.
- **Cuota de Gemini (429 de cuota diaria):** no es un fallo. Se publica `DocumentIndexingProgress`
  con `waitingUntil` (dentro de una hora), se esconde el mensaje una hora
  (`ChangeMessageVisibility` 3600) y se devuelve como fallido.
- **Último intento:** la cola del indexer tiene `maxReceiveCount = 30` (un día de esperas). Un error
  que no es de cuota en el intento 3 o más, o cualquier error en el 30, publica
  `DocumentIndexFailed` y da el mensaje por bueno. *(mía)* Un error permanente (el `text.json` no
  existe, o faltan las claves de la IA) publica `DocumentIndexFailed` al momento.
- **Motivos textuales:** `no se encontró el texto del documento`; `la IA no está configurada (faltan
  las claves de Gemini o de Pinecone)`; `no se pudo indexar: <mensaje corto>`.
- **Borrado durante el indexado** *(mía)*: al terminar, si el `text.json` ya no existe, el indexer
  borra los vectores que acaba de escribir (el documento se borró mientras tanto).
- **Colas:** `batch_size = 1` en el indexer (un documento por invocación, hasta 300 s) y `10` en
  `documents/indexed`; `ReportBatchItemFailures`; visibilidad = 6 × el timeout de la Lambda.

## Review Focus

1. **Gemini devuelve 429 de cuota a mitad de un documento.** El documento no pasa a "Falló": queda
   esperando, y al reintentar se reescriben los mismos ids (sin duplicar). Tests: Tareas 3 y 4.
2. **Llega `DocumentTextExtracted` repetido, o el mensaje se reintenta tras indexar.** Los ids son
   los mismos y `DocumentIndexed` repetido no hace daño (`documents/indexed` solo pasa de
   `INDEXING` a `READY` una vez). Tests: Tareas 4 y 6.
3. **Se borra el documento mientras se indexa.** No quedan vectores huérfanos. Test: Tarea 4.
4. **El vector de otra empresa:** todo va en el namespace de la empresa del evento, nunca en otro.
   Test: Tarea 4.
5. **Un evento con `data` que no cumple el contrato llega a la cola.** No se reintenta para siempre:
   se da por fallido una vez, va a la DLQ y salta la alarma. Test: Tarea 1.

---

### Task 1: los eventos nuevos, `onEvent`, `publish` y `parseJson`

**Archivos:**
- Modificar: `packages/contracts/src/events/{index,documents}.ts`, `packages/contracts/src/index.ts`,
  `packages/contracts/src/bus/{index,relay}.ts`, `packages/contracts/package.json`
  (`@aws-sdk/client-sqs`).
- Crear: `packages/contracts/src/json.ts`, `packages/contracts/src/bus/consumer.ts`,
  `packages/contracts/src/bus/publish.ts`.
- Test: `packages/contracts/src/json.spec.ts`, `packages/contracts/src/bus/consumer.spec.ts`,
  `packages/contracts/src/bus/publish.spec.ts`.

**Interfaces (producen):**

```ts
// events/documents.ts
export const DocumentIndexingProgress = z.object({ documentId: DocumentId, done: z.number().int().nonnegative(), total: z.number().int().nonnegative(), waitingUntil: z.iso.datetime().optional() });
export const DocumentIndexed = z.object({ documentId: DocumentId, chunks: z.number().int().nonnegative() });
export const DocumentIndexFailed = z.object({ documentId: DocumentId, reason: z.string() });
// json.ts (índice principal)
export function parseJson<S extends z.ZodType>(schema: S, text: string): z.infer<S>; // lanza con un mensaje claro
// bus/publish.ts
export function publish(options: { eventBridge: EventBridgeLike; busName: string; source: string },
  event: OutgoingEvent, envelope?: { eventId?: string; occurredAt?: string }): Promise<void>;
// bus/consumer.ts
export type ReceivedEvent<T extends EventType> = EventEnvelope & { type: T; data: z.infer<(typeof Events)[T]> };
export type Delivery = { receiveCount: number; retryIn(seconds: number): Promise<void> };
export function onEvent<T extends EventType>(handlers: { [K in T]: (event: ReceivedEvent<K>, delivery: Delivery) => Promise<void> },
  options: { sqs: SqsLike; queueUrl: string }): (event: SQSEvent) => Promise<SQSBatchResponse>;
```

- `publish` y `createRelay` comparten cómo se arma la entrada (`toEntry`): sin duplicar.
- `onEvent`: cada mensaje es el evento de EventBridge en JSON (`detail-type` y `detail`). Valida el
  sobre y el `data` con su contrato; si no cumple, ese mensaje falla (va a la DLQ al agotar sus
  intentos). Llama al handler de su tipo con `receiveCount` (`ApproximateReceiveCount`). Si el
  handler lanza, el mensaje va en `batchItemFailures`. `retryIn(s)` llama a
  `ChangeMessageVisibility` (lo usa el indexer al esperar la cuota).

- [ ] **Paso 1: los tests** (con un SQS falso)

```ts
it('parseJson: valida con el esquema y nombra el problema', …);
it('publish: arma el sobre (eventId nuevo, occurredAt de ahora, version 1) y publica', …);
it('onEvent: pasa a su handler el evento validado y su receiveCount', …);
it('onEvent: un mensaje que no cumple el contrato falla sin llamar a nadie', …);
it('onEvent: si el handler lanza, solo ese mensaje va en batchItemFailures', …);
it('onEvent: retryIn esconde el mensaje con ChangeMessageVisibility', …);
```

- [ ] **Paso 2: verlos fallar** — `npm test -w packages/contracts`: fallan los nuevos.
- [ ] **Paso 3: implementarlo**, con `createRelay` usando `toEntry`.
- [ ] **Paso 4: verlos pasar** — `npm test -w packages/contracts && npm run check`: en verde.

---

### Task 2: el módulo `event-consumer`

**Archivos:** crear `infra/modules/event-consumer/{versions,variables,main,outputs}.tf`.

**Interfaces:**
- **Entradas:** `name`, `source_dir`, `environment`, `policy_statements` (extra), `bus_name`,
  `event_pattern` (string JSON), `alarm_topic_arn`, `timeout` (por defecto 30), `memory_size`
  (256), `batch_size` (10), `max_receive_count` (5), `maximum_concurrency` (null).
- **Salidas:** `function_name`, `queue_url`.

**Qué crea:** la Lambda (módulo `lambda`, con `sqs:ReceiveMessage`, `DeleteMessage`,
`GetQueueAttributes` y `ChangeMessageVisibility` sobre su cola, y `QUEUE_URL` en su entorno); la
cola (visibilidad = 6 × `timeout`) con su DLQ (`maxReceiveCount`); la política de la cola que deja
escribir a la regla; la regla del bus con `event_pattern` y su target; el trigger
(`ReportBatchItemFailures`, `batch_size`, `scaling_config.maximum_concurrency` si se da); la alarma de
la DLQ hacia el tema.

- [ ] **Paso 1:** escribirlo.
- [ ] **Paso 2:** `fmt`, `validate` (con `TF_DATA_DIR` temporal) y `tflint` (Docker): limpios.

---

### Task 3: el dominio de `answering` (trozos, indexado y borrado)

**Archivos:** crear `services/answering/{package.json,tsconfig.json}` y
`services/answering/src/indexing/{types,chunks,index-document,remove-document,fake-deps}.ts` con sus
specs.

**Interfaces:**

```ts
// indexing/types.ts
export type Chunk = { id: string; text: string; page: number };
export class QuotaExceededError extends Error {}      // el 429 de cuota diaria de Gemini
export class PermanentIndexingError extends Error {}   // no se arregla reintentando
export interface IndexingDeps {
  readText(key: string): Promise<DocumentText | undefined>;        // undefined si no existe
  embed(texts: string[]): Promise<number[][]>;
  upsert(namespace: string, vectors: { id: string; values: number[]; metadata: ChunkMetadata }[]): Promise<void>;
  deleteByPrefix(namespace: string, prefix: string): Promise<void>;
  publish(event: OutgoingEvent): Promise<void>;
  now(): Date;
}
// indexing/chunks.ts
export function chunkPages(documentId: string, pages: string[]): Promise<Chunk[]>; // ids <documentId>#<n>
// indexing/index-document.ts
export function indexDocument(event: ReceivedEvent<'DocumentTextExtracted'>, delivery: Delivery, deps: IndexingDeps): Promise<void>;
// indexing/remove-document.ts
export function removeDocument(event: ReceivedEvent<'DocumentDeleted'>, deps: IndexingDeps): Promise<void>;
```

**`indexDocument`:**
1. `readText(textKey)`; si no existe → `DocumentIndexFailed('no se encontró el texto del documento')`.
2. `chunkPages`; por tandas de 10: `embed`, `upsert` en el namespace `companyId`, y
   `DocumentIndexingProgress { done, total }`.
3. Al terminar: si el `text.json` ya no existe, `deleteByPrefix(<documentId>#)` y nada más; si
   existe, `DocumentIndexed { chunks }`.
4. Errores: `QuotaExceededError` → `DocumentIndexingProgress` con `waitingUntil` (+1 h),
   `delivery.retryIn(3600)` y relanza. `PermanentIndexingError` → `DocumentIndexFailed` con su
   motivo. Otro error: si `receiveCount ≥ 3` (o `≥ 30`), `DocumentIndexFailed('no se pudo indexar:
   …')`; si no, relanza. Todo evento publicado lleva la empresa y el `correlationId` del que llegó.

- [ ] **Paso 1: los tests** (con fakes: textos en memoria, embeddings deterministas, un índice en
  memoria por namespace y los eventos publicados en una lista)

```ts
it('chunkPages: trozos de ≤ 1.000 caracteres, con su página, e ids <documentId>#0, #1…', …);
it('indexa 25 trozos en 3 tandas: 3 DocumentIndexingProgress (10, 20, 25) y DocumentIndexed { chunks: 25 }', …);
it('todo va al namespace de la empresa del evento', …);
it('reintentar tras indexar reescribe los mismos ids (sin duplicar)', …);
it('sin text.json: DocumentIndexFailed "no se encontró el texto del documento"', …);
it('cuota: progreso con waitingUntil, retryIn(3600) y relanza; no publica fallo', …);
it('otro error en el intento 1 relanza; en el 3 publica DocumentIndexFailed', …);
it('borrado durante el indexado: borra sus vectores y no publica DocumentIndexed', …);
it('removeDocument borra por el prefijo <documentId># en su namespace', …);
```

- [ ] **Paso 2: verlos fallar** — `npm test -w services/answering`.
- [ ] **Paso 3: implementarlo** — `@langchain/textsplitters` para cortar.
- [ ] **Paso 4: verlos pasar** — `npm test -w services/answering && npm run check`.

---

### Task 4: los adaptadores (Gemini, Pinecone, S3, SSM) y el handler del indexer

**Archivos:** crear `services/answering/src/ai/{embeddings,vectors}.ts`,
`services/answering/src/store/texts.ts`, `services/answering/src/{config,deps}.ts`,
`services/answering/src/handlers/indexer.ts`, `services/answering/test/bundle.int.spec.ts`.

**Detalles:**
- `embeddings.ts`: `GoogleGenerativeAIEmbeddings({ model: 'gemini-embedding-001',
  outputDimensionality: 768, taskType: RETRIEVAL_DOCUMENT })`; un 429 con "quota" →
  `QuotaExceededError`.
- `vectors.ts`: Pinecone 10 — `index(name).namespace(ns).upsert({ records })`,
  `listPaginated({ prefix })` + `deleteMany({ ids })`.
- `texts.ts`: `GetObject` del bucket de documents (por convención `answertrail-documents-<env>`);
  `NoSuchKey` → `undefined`. *(mía)* Leer el bucket de otro servicio es la "claim check" del
  diseño: el permiso es solo `s3:GetObject` sobre `companies/*/documents/*/text.json`.
- `deps.ts`: `lazy()`. Las claves se leen de SSM al primer uso; si un parámetro no existe →
  `PermanentIndexingError('la IA no está configurada …')`.
- `handlers/indexer.ts`: `onEvent({ DocumentTextExtracted: indexDocument, DocumentDeleted:
  removeDocument }, …)`.

- [ ] **Paso 1:** test del bundle (`el indexer no lleva Nest dentro`; arranca sin config y responde
  a un `SQSEvent` vacío) — verlo fallar.
- [ ] **Paso 2:** implementarlo; `npm test -w services/answering`, build y bundle test en verde.

---

### Task 5: `documents/indexed`

**Archivos:** modificar `services/documents/src/{domain/types,store/documents-store,config}.ts`;
crear `services/documents/src/domain/indexed.ts` (+ spec), `services/documents/src/handlers/indexed.ts`.

- El ítem gana `chunks` (opcional).
- `markIndexed(ref, chunks)`: `INDEXING → READY` con `chunks`; `failIndexing(ref, reason)`:
  `INDEXING → FAILED` con el motivo. Los dos devuelven `false` si no estaba en `INDEXING` (eventos
  repetidos o tardíos: no hacen nada).
- `handlers/indexed.ts`: `onEvent({ DocumentIndexed, DocumentIndexFailed })`.

- [ ] **Paso 1: los tests** — `indexed.spec.ts` (READY con chunks; FAILED con motivo; repetido no
  cambia nada) y dos más en `store.int.spec.ts` (las condiciones). Verlos fallar.
- [ ] **Paso 2: implementarlo y verlos pasar** — `npm test -w services/documents`, store int en el
  ensayo y `npm run check`.

---

### Task 6: infra, claves, índice de Pinecone y pruebas de punta a punta

**Archivos:** crear `services/answering/infra/{providers,variables,lambdas}.tf`,
`scripts/pinecone-index.mjs`, `services/answering/test/indexing.int.spec.ts`; modificar
`services/documents/infra/lambdas.tf` (la Lambda `indexed` con `event-consumer`),
`scripts/secrets.sh` (las claves de la IA si están en `.env`), `scripts/dev.sh` (despliega
`answering` y crea el índice si hay clave de Pinecone).

**Detalles:**
- `answering/infra`: `event-consumer` del indexer con el patrón
  `{ source: ['answertrail.documents'], detail-type: ['DocumentTextExtracted', 'DocumentDeleted'] }`,
  `timeout = 300`, `memory_size = 1024`, `batch_size = 1`, `max_receive_count = 30`; permisos
  `s3:GetObject` sobre los `text.json`, `ssm:GetParameter` + `kms:Decrypt` (vía SSM) de las dos
  claves, `events:PutEvents` en el bus.
- `documents/infra`: `event-consumer` de `indexed` con
  `{ source: ['answertrail.answering'], detail-type: ['DocumentIndexed', 'DocumentIndexFailed'] }`;
  permisos `dynamodb:UpdateItem`.
- `pinecone-index.mjs <env>`: crea `answertrail-<env>` si no existe (768, coseno, serverless
  aws/us-east-1) y espera a que esté listo. Sin `PINECONE_API_KEY`, avisa y sale sin error.

- [ ] **Paso 1: los tests de integración**

```ts
// sin claves de IA (siempre corre): la tubería entera
it('un PDF subido sin claves de IA acaba en FAILED "la IA no está configurada …" y sale DocumentFailed de la etapa indexing', …);
it('un DocumentDeleted llega al indexer y no falla aunque no haya vectores', …);
// con GEMINI_API_KEY y PINECONE_API_KEY (si no, it.skip con el motivo)
it('con IA real: el PDF llega a READY con sus chunks, y borrarlo deja su prefijo vacío en Pinecone', …);
```

- [ ] **Paso 2: verlos fallar** contra el ensayo sin `answering` desplegado.
- [ ] **Paso 3: el Terraform** — `fmt`, `validate`, `tflint`; desplegar `documents` y `answering`
  dos veces (la segunda, `No changes`).
- [ ] **Paso 4: verlos pasar** — `LOCALSTACK_URL=http://localhost:4567 npm run test:int -- answering
  dev` y `… documents dev`; las DLQs, vacías.

---

### Task 7: CI, scripts y documentación

**Archivos:** crear `.github/workflows/answering.yml`, `docs/adr/0006-indexado-con-gemini-y-pinecone.md`;
modificar `README.md` (estado: paso 3; claves de IA en `.env.example`), `.env.example`
(`GEMINI_API_KEY`, `PINECONE_API_KEY`, sin valores), el diseño (las decisiones *(mía)* de este plan).

- [ ] **Paso 1:** escribirlo.
- [ ] **Paso 2: verificación completa** — `npm run check`; `test:int` de `documents`, `accounts` y
  `answering` en el ensayo; `act` de los workflows; todo en verde.
