# Paso 2 · Documentos: plan de implementación

> **Para agentes:** sub-skill obligatoria: superpowers:subagent-driven-development (recomendada) o
> superpowers:executing-plans para ejecutar este plan tarea a tarea. Los pasos usan casillas
> (`- [ ]`) para seguir el avance.

**Objetivo:** que una persona suba un PDF en `http://localhost:3000/documents`, lo vea pasar de
"Leyendo" a "Indexando", y que en el bus de EventBridge salga `DocumentTextExtracted` con el puntero
al texto de cada página.

**Arquitectura:**
- Un servicio nuevo, `documents`, con tres Lambdas:
  - `api` (Nest): tickets de subida, lista, detalle y borrado;
  - `extractor`: S3 lo despierta al llegar el PDF, y saca el texto con `unpdf`;
  - `relay`: lee el stream de la tabla y publica los eventos (outbox).
- `infra/shared` suma el bus `answertrail-<env>`, el tema SNS de alarmas y la ruta `/documents`.
- Los paquetes ganan:
  - subrutas `/nest`, para que los workers no arrastren Nest;
  - `lazy()`;
  - los contratos de documentos y de eventos;
  - `createRelay`, en `@answertrail/contracts/bus`.
- La web gana la página "Documentos", y una regla global: cualquier 401 manda al login.

**Stack:** lo del paso 1, más:
- DynamoDB Streams, EventBridge, SNS y CloudWatch Alarms;
- `@aws-sdk/client-s3`, `@aws-sdk/s3-presigned-post` y `@aws-sdk/client-eventbridge`;
- `unpdf` 3.1;
- `pdf-lib` 1.17, solo en tests, para fabricar PDFs.

**Spec:** [docs/design/2026-12-13-answertrail.md](../design/2026-12-13-answertrail.md). Mandan estas
secciones:
- Enfoques 1, 2 y 3;
- Pantallas;
- Eventos;
- Archivos;
- Modelo de datos · `documents`;
- Buenas prácticas;
- Estructura del repo.

## Alcance

**Entra:**
- las subrutas `/nest` y `lazy()`;
- los contratos de documentos y el sobre de los eventos;
- `createRelay`;
- el bus, el tema de alarmas y el módulo `stream-relay`;
- `documents` entero: store, API, extractor, relay e infra;
- la página "Documentos" y el 401 global;
- el CI de `documents`;
- el ADR del outbox.

**Queda para después:**
- **Paso 3:**
  - el `indexer` con Pinecone y `documents/indexed` (por eso el documento se queda en "Indexando");
  - `onEvent`, `parseJson` y `publish` como export suelto;
  - el módulo `event-consumer`.
- **Paso 5:** los avisos en vivo con Pusher. Hasta entonces, la lista se refresca al volver a la
  pestaña o con el botón "Actualizar". No hay polling.
- **Fase 4:** quién borró un documento. Por ahora, `actorId` va en `null` en `DocumentDeleted`.
- **Regla de tres:** `packages/testing` espera a su tercer uso. jscpd no mira los tests, y los
  ayudantes de prueba de este paso tienen un solo usuario.
- Una DLQ para las invocaciones fallidas del `extractor`. Basta la alarma de errores (ver Task 9).

## Antes de empezar

- **Docker Desktop abierto.** Si no lo está, pídeselo al usuario.
- **El LocalStack del usuario (4566) está en marcha y es suyo.** Nunca se despliega ni se prueba ahí.
- **El ensayo usa el `.env` de AnswerTrail**, que ya tiene `LOCALSTACK_AUTH_TOKEN`. Nunca se
  imprime.
- **Puertos y Cursor:** Cursor reenvía solo los puertos que ve en WSL y se queda con ellos en
  Windows. Si `docker compose` falla con `ports are not available … /forwards/expose returned
  unexpected status: 500`, pide al usuario que pare el reenvío de ese puerto en la pestaña PORTS
  de Cursor.
- **Commits:** el usuario solo hace commits cuando los pide. Antes de ejecutar, pregúntale si
  autoriza un commit por tarea con los mensajes de este plan: en inglés, sin co-autor y con el
  cuerpo de 100 caracteres como máximo.

## Global Constraints

- **Versiones:** las del paso 1, más:
  - `dynamodb-toolbox` `^2.11.2`, `unpdf` `^3.1.0` y `pdf-lib` `^1.17.1` (solo desarrollo);
  - los paquetes `@aws-sdk/*` nuevos, con la misma versión que ya fija el lockfile (`^3.1189.0`).
- **Todo en LocalStack y gratis.** Para la página de la web, `next dev` con su proxy, como en el paso
  1.
- **Idioma:** comentarios, documentos y mensajes para personas en español; identificadores en
  inglés.
- **Validación:** todo con zod, nunca `as` sobre datos de fuera.
- **Fronteras:** un servicio nunca importa otro; `domain/` no importa ni el SDK de AWS ni Nest.
- **Calidad:** `npm run check` en verde al cerrar cada tarea. Ningún export, archivo ni dependencia
  sin usar (Knip).
- **Nombres:**
  - tabla y bucket `answertrail-documents-<env>`;
  - Lambdas `answertrail-documents-{api,extractor,relay}-<env>`;
  - bus `answertrail-<env>`;
  - tema `answertrail-alarms-<env>`;
  - `Source` de los eventos `answertrail.documents`.
- **Ítem de documento** (con DynamoDB-Toolbox, `type` = `document`):
  - claves `PK` = `COMPANY#<companyId>` y `SK` = `DOC#<documentId>`;
  - datos `fileName`, `size`, `status`, `pages`, `failureReason`, `uploadedBy`, `correlationId`,
    `createdAt` (ISO) y `expiresAt` (segundos), este último solo mientras está en `PENDING`;
  - id `d_<ulid>`, en mayúsculas de Crockford *(mía, como el `u_` de los usuarios)*.
- **Estados:** `PENDING` → `EXTRACTING` → `INDEXING` → `READY` o `FAILED`.
- **S3:** `companies/<companyId>/documents/<documentId>/original.pdf` y `…/text.json`.
  - `text.json` es `{ "pages": string[] }`: la página 1 es `pages[0]`.
- **Límites:**
  - Ya en el diseño:
    - PDF de hasta 20 MB (`20 * 1024 * 1024` bytes), con nombre terminado en `.pdf`;
    - un TTL de un día sobre `PENDING`.
  - *(mías)*:
    - nombre de 1 a 200 caracteres;
    - como mucho 300 páginas;
    - el POST prefirmado vale 15 minutos, exige `Content-Type: application/pdf` y exactamente el
      `size` declarado (`content-length-range` = `size`, `size`).
- **Motivos de fallo, textuales:**
  - `sin texto (¿escaneado?)`;
  - `no se pudo leer el PDF`;
  - `demasiadas páginas (máximo 300)`.
- **Listas:** de 25 en 25, de la más nueva a la más vieja. Se piden 26 para saber si hay más.
  - El cursor es el id del último documento de la página, y lo valida el contrato.
  - *(mía)* La paginación genérica que el diseño pone en `packages/lambda` espera a su segundo
    usuario, que es `questionnaires`.
- **Eventos:**
  - Sobre: `{ eventId, occurredAt, companyId, actorId, correlationId, version: 1, data }`.
  - `DetailType` = el nombre del evento.
  - `eventId` = `<eventID del registro del stream>-<posición>`, así un reintento repite el mismo
    id.
- **Relay:**
  - `ReportBatchItemFailures`, `bisect_batch_on_function_error` y 10 reintentos;
  - una DLQ SQS como destino de fallo, con una alarma sobre la DLQ;
  - empieza en `LATEST`.
- **Extractor:**
  - 1024 MB y 120 s, con una alarma de errores;
  - reclama el documento si está en `PENDING` o en `EXTRACTING`, así un reintento de S3 vale;
  - termina solo desde `EXTRACTING`;
  - un error del archivo (roto, sin texto o demasiado largo) acaba en `FAILED`, sin reintentos.
  - *(mía)* Un fallo pasajero de S3 o DynamoDB se relanza, y S3 reintenta dos veces. Si también
    fallan, el documento se queda en `EXTRACTING` y salta la alarma.
    - La regla del último intento del diseño es para colas SQS, que cuentan los intentos. Un aviso
      directo de S3 no los cuenta.
- **Ensayo:** todo comando contra LocalStack va con `LOCALSTACK_URL=http://localhost:4567`.

## Review Focus

1. **S3 avisa dos veces del mismo PDF, o reintenta tras un fallo.** Debe salir un solo
   `DocumentTextExtracted`, y el documento acaba en `INDEXING`. Tests: Tareas 3 y 7.
2. **Se borra un documento mientras se lee, o llega su PDF cuando ya estaba borrado** (un ticket
   reutilizado). Nada revive ni queda un PDF huérfano. Tests: Tarea 7.
3. **El id de un documento de otra empresa en `GET`, `DELETE` o como cursor.** Debe dar 404, o la
   lista propia, y nunca datos ajenos. Tests: Tareas 5, 6 y 9.
4. **Un archivo que no es PDF, uno sin texto, uno de más de 300 páginas, o uno de otro tamaño que el
   declarado.** Termina en `FAILED` con su motivo, o S3 lo rechaza; nunca se queda en "Leyendo".
   Tests: Tareas 7 y 9.
5. **EventBridge falla a mitad de un lote del stream.** Se reintenta desde el registro que falló, y
   en orden. Test: Tarea 3.

---

## Mapa de archivos

```
packages/
├── lambda/src/        lazy.ts (nuevo), nest.ts (subruta /nest), index.ts, zod.pipe.ts
├── auth/src/          nest.ts (subruta /nest), index.ts
└── contracts/src/     http/documents.ts, events/{index,documents}.ts, bus/{index,relay}.ts
services/
├── accounts/          imports de /nest, lazy() en deps.ts y authorizer.ts, política sin BatchGetItem
└── documents/
    ├── package.json · tsconfig.json
    ├── src/domain/    types.ts, keys.ts, documents.ts, pdf.ts, extract.ts, events.ts,
    │                  fake-deps.ts y test-pdfs.ts (solo tests)
    ├── src/store/     documents-store.ts, files.ts
    ├── src/api/       app.module.ts, documents.controller.ts, guard.ts, deps.ts
    ├── src/handlers/  api.ts, extractor.ts, relay.ts
    ├── src/config.ts
    ├── test/          store.int.spec.ts, bundle.int.spec.ts, api.int.spec.ts
    └── infra/         providers.tf, variables.tf, table.tf, bucket.tf, lambdas.tf
infra/
├── shared/            events.tf (nuevo), api.tf (ruta /documents), providers.tf
└── modules/stream-relay/   versions.tf, variables.tf, main.tf, outputs.tf
web/src/
├── providers/         query-client.ts (nuevo), providers.tsx
├── features/auth/     session-gate.tsx (navegación, sin redirección propia), login-page.tsx
├── features/documents/  services/, queries/, mutations/, components/
├── components/ui/     badge, progress, table (shadcn)
└── app/(app)/documents/page.tsx
.github/workflows/documents.yml · scripts/dev.sh · README.md · docs/adr/0005-outbox-con-streams.md
```

---

### Task 1: Nest fuera de los workers, y `lazy()`

**Archivos:**
- Crear: `packages/lambda/src/lazy.ts`, `packages/lambda/src/nest.ts` y `packages/auth/src/nest.ts`.
- Modificar:
  - `packages/{lambda,auth}/package.json` (`exports`) y `packages/{lambda,auth}/src/index.ts`;
  - en `services/accounts/src/`: `handlers/{api,authorizer}.ts`,
    `api/{auth.controller,me.controller,guard,deps}.ts`;
  - `services/accounts/infra/lambdas.tf`.
- Test: `packages/lambda/src/lazy.spec.ts` y `services/accounts/test/bundle.int.spec.ts`.

**Interfaces:**
- **Produce:**
  - `lazy<T>(build: () => Promise<T>): () => Promise<T>`, en `@answertrail/lambda`. Construye una
    sola vez y comparte la promesa. Si falla, la siguiente llamada vuelve a construir.
  - `@answertrail/lambda/nest`, con `createNestHandler` y `ZodPipe`. Salen del índice.
  - `@answertrail/auth/nest`, con `createJwtGuard` y `CurrentUser`. Salen del índice.
- **Lo demás de los índices no cambia** (`loadConfig`, `HttpError`, `logger`, `getParameter`,
  `awsClientConfig`, tokens, cookies, `authenticate`, `authorizeRequest`).

Hoy el `authorizer` de accounts pesa 5,3 MB y lleva `NestFactory` y Express dentro, solo para
verificar un JWT. Los índices de los paquetes los arrastran.

- [ ] **Paso 1: los tests**

```ts
// lazy.spec.ts
it('construye una sola vez aunque lo pidan dos a la vez', …);
//   build = vi.fn(async () => ({})); get = lazy(build); const [a, b] = await Promise.all([get(), get()]);
//   a === b y build llamado 1 vez
it('si falla, la siguiente llamada lo vuelve a intentar', …);
//   build rechaza la 1.ª vez y resuelve la 2.ª: get() rechaza, después resuelve; build llamado 2 veces

// test/bundle.int.spec.ts (accounts), uno más
it('el authorizer no lleva Nest dentro', …);
//   readFileSync(dist/authorizer/index.js) no contiene 'NestFactory'
```

- [ ] **Paso 2: verlos fallar**

  Run: `npm run build -w services/accounts && npx vitest run packages/lambda/src/lazy.spec.ts services/accounts/test/bundle.int.spec.ts`
  Expected: falla `lazy` (no existe) y falla el del authorizer (encuentra `NestFactory`).

- [ ] **Paso 3: implementarlo**

  1. `lazy.ts`, y las dos entradas `nest.ts` con su `"./nest"` en `exports`.
  2. Accounts importa de las subrutas.
  3. `getDeps = lazy(build)` en `deps.ts`. En `authorizer.ts`, `getVerify = lazy(…)` con la clave
     pública de SSM.
  4. Quita `dynamodb:BatchGetItem` de la política de la `api`: desde DynamoDB-Toolbox son dos
     `GetItem`.

- [ ] **Paso 4: verlos pasar**

  Run: `npm run build -w services/accounts && npx vitest run packages/lambda/src/lazy.spec.ts services/accounts/test/bundle.int.spec.ts && npm run check && stat -c %s services/accounts/dist/authorizer/index.js`
  Expected:
  - pasan los 4 tests del bundle y los 2 de `lazy`;
  - `check` queda en verde;
  - el authorizer pesa mucho menos de 5,3 MB.

- [ ] **Paso 5: commit**

```bash
git add packages services/accounts
git commit -m "Keep Nest out of worker bundles" \
  -m "Nest code moves to /nest subpaths, and lazy() replaces the cache-with-retry copies."
```

---

### Task 2: los contratos de documentos y de eventos

**Archivos:**
- Crear:
  - `packages/contracts/src/http/documents.ts`;
  - `packages/contracts/src/events/index.ts` y `packages/contracts/src/events/documents.ts`.
- Modificar: `packages/contracts/src/index.ts`.
- Test: `packages/contracts/src/http/documents.spec.ts`.

**Interfaces:**
- **Produce, en `@answertrail/contracts`** (esquemas zod con su tipo del mismo nombre):
  - **Constante:** `MAX_DOCUMENT_BYTES = 20 * 1024 * 1024`.
  - **Tipos base:**
    - `DocumentId`: `/^d_[0-9A-HJKMNP-TV-Z]{26}$/`;
    - `DocumentStatus`: `PENDING | EXTRACTING | INDEXING | READY | FAILED`.
  - **API HTTP:**
    - `DocumentView`: `{ id, fileName, size, status, pages: number | null, failureReason: string | null, createdAt }`;
    - `DocumentList`: `{ items: DocumentView[], nextCursor: DocumentId | null }`;
    - `ListDocumentsQuery`: `{ cursor?: DocumentId }`;
    - `CreateUploadBody`: `{ fileName, size }`. `fileName` va recortado, de 1 a 200 caracteres y
      termina en `.pdf` sin importar mayúsculas. `size` es un entero de 1 a `MAX_DOCUMENT_BYTES`;
    - `UploadTicket`: `{ document: DocumentView, upload: { url, fields: Record<string, string>, expiresAt } }`.
  - **Eventos:**
    - `EventEnvelope`: `{ eventId, occurredAt, companyId, actorId: string | null, correlationId, version: 1 }`;
    - `DocumentTextExtracted`: `{ documentId, fileName, textKey, pages }`;
    - `DocumentDeleted`: `{ documentId }`;
    - `DocumentFailed`: `{ documentId, stage: 'extraction' | 'indexing', reason }`;
    - `DocumentText`: `{ pages: string[] }`, el formato de `text.json`.
  - **Registro de eventos:**
    - `Events = { DocumentTextExtracted, DocumentDeleted, DocumentFailed }` y
      `type EventType = keyof typeof Events`;
    - `type OutgoingEvent`, la unión por `type`, cada una con
      `{ type, companyId, actorId, correlationId, data }` tipado según `Events[type]`.

- [ ] **Paso 1: los tests**

```ts
it('CreateUploadBody acepta "Política.PDF" y recorta espacios', …);   // → fileName 'Política.PDF'
it('CreateUploadBody rechaza otra extensión, tamaño 0 y más de 20 MB', …); // 'foto.png'; 0; MAX + 1
it('DocumentId exige d_ más un ULID', …);       // 'd_01J…' (26 de Crockford) sí; 'd_123', 'D_…', minúsculas no
```

- [ ] **Paso 2: verlos fallar**

  Run: `npm test -w packages/contracts`
  Expected: falla, porque no existen los esquemas.

- [ ] **Paso 3: implementarlo**

  Implementa los esquemas, y expórtalos desde `src/index.ts`: `export * from './http/documents'` y
  `export * from './events'`.

- [ ] **Paso 4: verlos pasar**

  Run: `npm test -w packages/contracts && npm run typecheck -w packages/contracts && npm run typecheck -w web`
  Expected: pasan los tests y los tipos. La web sigue compilando con el índice ampliado.

- [ ] **Paso 5: commit**

```bash
git add packages/contracts
git commit -m "Add the documents contracts" \
  -m "HTTP schemas, the event envelope and the three document events, written once for API and web."
```

---

### Task 3: `createRelay`

**Archivos:**
- Crear: `packages/contracts/src/bus/index.ts` y `packages/contracts/src/bus/relay.ts`.
- Modificar: `packages/contracts/package.json`:
  - en `exports`, `"./bus": "./src/bus/index.ts"`;
  - dependencias `@aws-sdk/client-eventbridge`, `@aws-sdk/util-dynamodb` y `@answertrail/lambda`;
  - de desarrollo, `@types/aws-lambda`.
- Test: `packages/contracts/src/bus/relay.spec.ts`.

**Interfaces:**
- **Consume:** `Events` y `OutgoingEvent` (Tarea 2); `logger` (paso 1).
- **Produce, en `@answertrail/contracts/bus`:**

```ts
export type StreamChange = {
  eventName: 'INSERT' | 'MODIFY' | 'REMOVE';
  oldImage?: Record<string, unknown>; // ya sin el formato de DynamoDB (unmarshall)
  newImage?: Record<string, unknown>;
};
export function createRelay(options: {
  source: string;   // 'answertrail.documents'
  busName: string;
  eventBridge: { send(command: PutEventsCommand): Promise<PutEventsCommandOutput> };
  toEvents: (change: StreamChange) => OutgoingEvent[];
}): (event: DynamoDBStreamEvent) => Promise<DynamoDBBatchResponse>;
```

**Comportamiento**, registro a registro y en orden:
1. Valida `data` con `Events[type]`.
2. Arma el sobre:
   - `eventId`: `<record.eventID>-<i>`;
   - `occurredAt`: de `ApproximateCreationDateTime` (en segundos);
   - `version`: 1.
3. Hace un `PutEvents` con las entradas del registro. Cada entrada es `Source`, `DetailType` (el
   `type`), `EventBusName` y `Detail` (el JSON del sobre con `data`).
4. Si el registro falla, devuelve `batchItemFailures: [{ itemIdentifier: <SequenceNumber> }]` y no
   sigue con los demás. Fallar es:
   - que `PutEvents` lance;
   - que devuelva `FailedEntryCount > 0`;
   - que `data` no cumpla el contrato.

  Cada evento publicado deja un log con `type`, `eventId` y `correlationId`.

- [ ] **Paso 1: los tests** (con `streamRecord()` local, que aplica `marshall` a las imágenes, y un
  `eventBridge` falso que guarda los comandos)

```ts
it('publica lo que devuelven las reglas, con el sobre', …);
//   regla → DocumentDeleted { documentId } de 'acme', actorId null, correlationId 'c-1';
//   Entries[0] = { Source: 'answertrail.test', DetailType: 'DocumentDeleted', EventBusName: 'bus' }
//   y Detail = { eventId: 'ev-1-0', occurredAt: '2026-12-13T12:00:00.000Z', companyId: 'acme',
//   actorId: null, correlationId: 'c-1', version: 1, data: { documentId } }; batchItemFailures []
it('un cambio sin eventos no publica nada', …);
it('si EventBridge rechaza el 2.º registro, se reintenta desde él y el 3.º no sale', …);
//   FailedEntryCount 1 en el 2.º → batchItemFailures [{ itemIdentifier: '2' }]; send llamado 2 veces
it('datos que no cumplen el contrato: el registro falla sin publicar', …);
```

- [ ] **Paso 2: verlos fallar**

  Run: `npm test -w packages/contracts`
  Expected: fallan los 4, porque `createRelay` no existe.

- [ ] **Paso 3: implementarlo**

- [ ] **Paso 4: verlos pasar**

  Run: `npm test -w packages/contracts && npm run check`
  Expected: pasan los 7 de contracts, y `check` queda en verde.

- [ ] **Paso 5: commit**

```bash
git add packages/contracts package-lock.json
git commit -m "Add createRelay to publish table changes as events" \
  -m "Stream records become EventBridge events with the envelope; a failed record retries in order."
```

---

### Task 4: el bus, el tema de alarmas y el módulo `stream-relay`

**Archivos:**
- Crear:
  - `infra/shared/events.tf`;
  - `infra/modules/stream-relay/{versions,variables,main,outputs}.tf`.
- Modificar:
  - `infra/shared/api.tf`: la ruta `documents = { service = "documents", public = false }`;
  - `infra/shared/providers.tf`: los endpoints `events` y `sns`.

**Interfaces:**
- **Produce:**
  - el bus `answertrail-<env>` y el tema `answertrail-alarms-<env>`. Los servicios los buscan por
    nombre con `data`, igual que el API.
  - el módulo `stream-relay`:
    - **entradas:** `name`, `source_dir`, `environment` (map), `stream_arn`, `bus_arn` y
      `alarm_topic_arn`;
    - **salida:** `function_name`.

**Qué crea `stream-relay`:**
- **La Lambda relay**, con el módulo `lambda`. Sus permisos:
  - `dynamodb:DescribeStream`, `GetRecords`, `GetShardIterator` y `ListStreams` sobre
    `stream_arn`;
  - `events:PutEvents` sobre `bus_arn`;
  - `sqs:SendMessage` sobre la DLQ.
- **La cola `<name>-dlq`.**
- **El trigger**, con estos ajustes:
  - `starting_position = "LATEST"`;
  - `batch_size = 100`;
  - `maximum_retry_attempts = 10`;
  - `bisect_batch_on_function_error = true`;
  - `function_response_types = ["ReportBatchItemFailures"]`;
  - `destination_config.on_failure`, hacia la DLQ.
- **La alarma** `ApproximateNumberOfMessagesVisible > 0` en la DLQ, hacia `alarm_topic_arn`.

- [ ] **Paso 1: levantar el ensayo**

  Run, en `/home/javier/answertrail`:
  `LOCALSTACK_PORT=4567 docker compose -p answertrail-rehearsal up -d --wait`
  Expected: el contenedor queda `healthy`.

- [ ] **Paso 2: escribir el Terraform**

- [ ] **Paso 3: comprobarlo**

  Run, para `infra/shared` y para `infra/modules/stream-relay`:
  `terraform fmt -check -recursive`, `terraform -chdir=<dir> init -backend=false -input=false`,
  `terraform -chdir=<dir> validate` y `tflint --chdir=<dir>`.
  Expected: sin errores ni avisos.

- [ ] **Paso 4: desplegar `shared` en el ensayo, dos veces**

  Run: `LOCALSTACK_URL=http://localhost:4567 bash scripts/deploy.sh shared dev`
  Expected:
  - la primera vez crea el bus, el tema y los recursos de `/documents`;
  - la segunda vez, `No changes`.
  - `aws --endpoint-url http://localhost:4567 events describe-event-bus --name answertrail-dev`
    devuelve su `Arn`.

- [ ] **Paso 5: commit**

```bash
git add infra
git commit -m "Add the event bus, the alarms topic and the stream-relay module" \
  -m "Shared bus and SNS topic, the /documents route, and a module for relay, trigger, DLQ and alarm."
```

---

### Task 5: el almacén de `documents` (DynamoDB y S3)

**Archivos:**
- Crear:
  - `services/documents/package.json` y `services/documents/tsconfig.json`, con la misma forma que
    accounts;
  - en `services/documents/src/`: `domain/types.ts`, `domain/keys.ts`, `store/documents-store.ts`
    y `store/files.ts`.
- Test: `services/documents/test/store.int.spec.ts`.

**Interfaces:**
- **Consume:** `DocumentStatus`, `DocumentText` y `UploadTicket` (Tarea 2).
- **Produce:**

```ts
// domain/types.ts: los tipos y lo que el dominio necesita de fuera (como Deps en accounts)
export type DocumentRef = { companyId: string; documentId: string };
export type DocumentRecord = DocumentRef & {
  fileName: string; size: number; status: DocumentStatus; pages?: number; failureReason?: string;
  uploadedBy: string; correlationId: string; createdAt: string; expiresAt?: number;
};
export interface DocumentsStore {
  createDocument(record: DocumentRecord): Promise<void>;
  getDocument(ref: DocumentRef): Promise<DocumentRecord | undefined>;
  listDocuments(companyId: string, cursor?: string): Promise<{ items: DocumentRecord[]; nextCursor: string | null }>;
  removeDocument(ref: DocumentRef): Promise<boolean>;                    // false si no existía
  claimDocument(ref: DocumentRef): Promise<DocumentRecord | undefined>;  // PENDING|EXTRACTING → EXTRACTING, sin expiresAt
  finishExtraction(ref: DocumentRef, pages: number): Promise<boolean>;   // EXTRACTING → INDEXING
  failExtraction(ref: DocumentRef, reason: string): Promise<boolean>;    // EXTRACTING → FAILED
}
export interface DocumentFiles {
  presignUpload(key: string, size: number): Promise<UploadTicket['upload']>;
  readFile(key: string): Promise<Uint8Array>;
  writeText(key: string, text: DocumentText): Promise<void>;
  removeFiles(keys: string[]): Promise<void>;
}
// domain/keys.ts
export function documentFiles(ref: DocumentRef): { original: string; text: string };
// store/documents-store.ts y store/files.ts: las implementaciones
export function createDocumentsStore(doc: DynamoDBDocumentClient, tableName: string): DocumentsStore;
export function createDocumentFiles(options: { s3: S3Client; presignS3: S3Client; bucket: string }): DocumentFiles;
```

**Cómo se hace:**
- **La entidad de DynamoDB-Toolbox**, como en `accounts-store.ts`:
  - `companyId` → `PK` con `prefix('COMPANY')`, y `documentId` → `SK` con `prefix('DOC')`;
  - `entityAttributeSavedAs: 'type'` y `timestamps: false`.
- **`listDocuments`:**
  - un `QueryCommand` de la tabla sobre `COMPANY#<companyId>`, con `beginsWith: 'DOC#'`,
    `reverse: true` y `limit: 26`;
  - el `exclusiveStartKey` se arma con el `PK` de quien pregunta y el cursor;
  - si llegan 26, devuelve 25 y `nextCursor` = el id del 25.º.
- **`presignUpload`:** como en el importador (`/home/javier/aws-terraform-nestjs/app/src/imports/imports.service.ts`):
  - `createPresignedPost` con `Content-Type: application/pdf`;
  - `['content-length-range', size, size]`;
  - `Expires: 900`.
- **Clientes de S3:** los dos llevan `forcePathStyle: true`.

- [ ] **Paso 1: el paquete del servicio**

  Crea `package.json` y `tsconfig.json`. Los scripts son `typecheck`, `test`, `test:int` y
  `build` (`node ../../scripts/build-lambdas.mjs documents`). Instala:
  `npm install dynamodb-toolbox@^2.11.2 ulid@^3 zod@^4.6.7 @answertrail/contracts @aws-sdk/client-dynamodb @aws-sdk/lib-dynamodb @aws-sdk/client-s3 @aws-sdk/s3-presigned-post -w services/documents`.

- [ ] **Paso 2: los tests** (`beforeAll` crea su tabla `answertrail-documents-it-<ts>` y su bucket
  `answertrail-documents-it-<ts>` contra `LOCALSTACK_URL`; `afterAll` los vacía y los borra)

```ts
it('createDocument y getDocument: ida y vuelta, y el ítem guarda lo del diseño', …);
//   GetCommand crudo: { PK: 'COMPANY#acme', SK: 'DOC#d_…', type: 'document', fileName, size,
//   status: 'PENDING', uploadedBy, correlationId, createdAt, expiresAt } y nada más
it('listDocuments: de la más nueva a la más vieja, de 25 en 25 y con cursor', …);
//   27 documentos con ulid(t0 + i): 1.ª página 25 y nextCursor; 2.ª página 2 y nextCursor null
it('listDocuments con justo 25: nextCursor null', …);
it('listDocuments solo ve su empresa, aunque el cursor sea un id de otra', …);
it('claimDocument: PENDING y EXTRACTING se reclaman (sin expiresAt); INDEXING o borrado no', …);
it('finishExtraction y failExtraction solo desde EXTRACTING', …);
it('removeDocument: true la primera vez, false la segunda', …);
it('presignUpload: sube con el tamaño declarado; con otro, S3 responde 400 EntityTooLarge', …);
//   como en /home/javier/aws-terraform-nestjs/app/test/imports.int-spec.ts:271
it('writeText, readFile y removeFiles', …);
```

- [ ] **Paso 3: verlos fallar**

  Run: `LOCALSTACK_URL=http://localhost:4567 npx vitest run services/documents/test/store.int.spec.ts`
  Expected: falla, porque no existen el almacén ni los archivos.

- [ ] **Paso 4: implementarlo**

- [ ] **Paso 5: verlos pasar**

  Run: `LOCALSTACK_URL=http://localhost:4567 npx vitest run services/documents/test/store.int.spec.ts && npm run check`
  Expected: pasan los 9, y `check` queda en verde.

- [ ] **Paso 6: commit**

```bash
git add services/documents package-lock.json
git commit -m "Store documents in DynamoDB and S3" \
  -m "DynamoDB-Toolbox entity with claims and pagination, plus presigned POST and text files."
```

---

### Task 6: la API de `documents`

**Archivos:**
- Crear:
  - en `services/documents/src/`: `domain/documents.ts`, `domain/fake-deps.ts` (solo tests),
    `api/app.module.ts`, `api/documents.controller.ts`, `api/guard.ts`, `api/deps.ts`,
    `config.ts` y `handlers/api.ts`;
  - `services/documents/test/bundle.int.spec.ts`.
- Modificar: `packages/lambda/src/zod.pipe.ts`, que acepta su `code`.
- Test: `services/documents/src/domain/documents.spec.ts`, `packages/lambda/src/zod.pipe.spec.ts` y
  `services/documents/test/bundle.int.spec.ts`.

**Interfaces:**
- **Consume:** el almacén y los archivos (Tarea 5); `lazy` y `/nest` (Tarea 1); los contratos
  (Tarea 2).
- **Produce:**

```ts
// domain/types.ts (se añade)
export type DocumentsDeps =
  Pick<DocumentsStore, 'createDocument' | 'getDocument' | 'listDocuments' | 'removeDocument'> &
  Pick<DocumentFiles, 'presignUpload' | 'removeFiles'> &
  { newDocumentId(): string; newCorrelationId(): string; now(): Date };
// domain/documents.ts
export function startUpload(user: Principal, body: CreateUploadBody, deps: DocumentsDeps): Promise<UploadTicket>;
export function listDocuments(user: Principal, cursor: string | undefined, deps: DocumentsDeps): Promise<DocumentList>;
export function getDocument(user: Principal, documentId: string, deps: DocumentsDeps): Promise<DocumentView>;
export function deleteDocument(user: Principal, documentId: string, deps: DocumentsDeps): Promise<void>;
// packages/lambda: new ZodPipe(schema, code = 'invalid-body')
```

**Detalles:**
- **`startUpload`** guarda el documento en `PENDING` con:
  - `expiresAt` = ahora + 86 400 s;
  - `uploadedBy` = `user.userId`;
  - `correlationId` nuevo.

  Después firma `documentFiles(ref).original` con el `size` del body.
- **Si no existe:** `getDocument` y `deleteDocument` lanzan `HttpError(404, 'document-not-found',
  'No existe ese documento')`.
- **`deleteDocument`** borra el ítem y, después, los dos archivos.
- **Rutas**, todas con `@UseGuards(JwtGuard)` en el controller:
  - `POST /documents/uploads` → 201;
  - `GET /documents?cursor=` → `ZodPipe(ListDocumentsQuery, 'invalid-query')`;
  - `GET /documents/:id` → `ZodPipe(DocumentId, 'invalid-id')`;
  - `DELETE /documents/:id` → 204.
- **`deps.ts`:** `getDeps = lazy(build)`.
  - `build` lee la config `DocumentsApiConfig`: `TABLE_NAME`, `BUCKET_NAME`,
    `JWT_PUBLIC_KEY_PARAM` y `UPLOADS_ENDPOINT` opcional.
  - `presignS3` usa `UPLOADS_ENDPOINT`, la dirección de S3 que ve el navegador. Así lo hace el
    importador en `app/src/aws.ts`.
  - `newDocumentId` es `'d_' + ulid()`.
- **`guard.ts`:** `createJwtGuard(async () => (await getDeps()).verifyAccessToken)`.

- [ ] **Paso 1: los tests**

```ts
// domain/documents.spec.ts (con fakeDeps(): memoria, con las mismas condiciones que el almacén)
it('startUpload: guarda PENDING con caducidad de un día y firma su original.pdf', …);
//   ticket.document.status 'PENDING'; presign con 'companies/acme/documents/<id>/original.pdf' y el size
it('getDocument con el id de otra empresa: 404 document-not-found', …);
it('deleteDocument borra el ítem y sus dos archivos; la segunda vez, 404 y nada más', …);
it('listDocuments devuelve vistas y su nextCursor', …);
// zod.pipe.spec.ts
it('ZodPipe usa el code que se le da', …);   // new ZodPipe(z.string(), 'invalid-id') → 400 { code: 'invalid-id' }
// test/bundle.int.spec.ts (como el de accounts)
it('GET /documents sin cookie: 401 unauthorized', …);
```

- [ ] **Paso 2: verlos fallar**

  Run: `npm test -w services/documents && npm test -w packages/lambda`
  Expected: fallan, porque no existen el dominio ni el `code` del pipe.

- [ ] **Paso 3: implementarlo**

  Instala `@answertrail/lambda`, `@answertrail/auth` y `@nestjs/common` en el servicio.

- [ ] **Paso 4: verlos pasar**

  Run: `npm test -w services/documents && npm test -w packages/lambda && npm run build -w services/documents && npx vitest run services/documents/test/bundle.int.spec.ts && npm run check`
  Expected: todo en verde.

- [ ] **Paso 5: commit**

```bash
git add packages/lambda services/documents package-lock.json
git commit -m "Add the documents API" \
  -m "Upload tickets, list, get and delete, scoped by the caller's company in the key."
```

---

### Task 7: el extractor

**Archivos:**
- Crear:
  - en `services/documents/src/`: `domain/pdf.ts`, `domain/extract.ts`, `domain/test-pdfs.ts`
    (solo tests) y `handlers/extractor.ts`.
- Modificar:
  - en `services/documents/src/`: `domain/keys.ts` (`parseDocumentKey`), `domain/types.ts`,
    `domain/fake-deps.ts` y `config.ts`;
  - `services/documents/test/bundle.int.spec.ts`.
- Test: `services/documents/src/domain/{pdf,extract,keys}.spec.ts`.

**Interfaces:**

```ts
// domain/pdf.ts
export class UnreadablePdfError extends Error {}
export function extractPages(pdf: Uint8Array): Promise<string[]>; // unpdf, mergePages: false
// domain/keys.ts (se añade): decodifica la clave del aviso de S3 y la valida
export function parseDocumentKey(key: string): DocumentRef | undefined;
// domain/types.ts (se añade)
export type ExtractorDeps =
  Pick<DocumentsStore, 'claimDocument' | 'getDocument' | 'finishExtraction' | 'failExtraction'> &
  Pick<DocumentFiles, 'readFile' | 'writeText' | 'removeFiles'>;
// domain/extract.ts
export const MAX_PAGES = 300;
export function extractDocument(ref: DocumentRef, deps: ExtractorDeps):
  Promise<{ outcome: 'extracted' | 'failed' | 'skipped'; correlationId?: string }>;
// domain/test-pdfs.ts
export function pdfWithPages(texts: string[]): Promise<Uint8Array>; // '' = página en blanco
```

**`extractDocument`**, en orden:
1. **`claimDocument`.** Si no reclama y el documento no existe, borra el `original.pdf` huérfano.
   En los dos casos devuelve `skipped`.
2. **`readFile`.** Si falla, el error se relanza y S3 reintenta.
3. **`extractPages`.** Si lanza `UnreadablePdfError`, `failExtraction('no se pudo leer el PDF')`.
4. **Comprobaciones:**
   - más de `MAX_PAGES` → `failExtraction('demasiadas páginas (máximo 300)')`;
   - todas las páginas vacías tras `trim` → `failExtraction('sin texto (¿escaneado?)')`.
5. **`writeText`** en `text.json`, y **`finishExtraction`**. Si ya no estaba en `EXTRACTING`
   (otra copia terminó antes, o lo borraron), devuelve `skipped`.

   Nunca se borra `text.json` en ese caso: una copia simultánea escribe la misma clave.

**El handler** recorre los registros del `S3Event`:
- si `parseDocumentKey` no reconoce la clave, `logger.warn` y sigue;
- loguea `outcome`, `companyId`, `documentId` y `correlationId`.

`unpdf` 3.1.0 ya se probó al planificar: se empaqueta en CommonJS (2 MB) y funciona en Node 24.
- Una página en blanco sale `''`.
- Un PDF roto lanza `InvalidPDFException`.

- [ ] **Paso 1: los tests**

```ts
// pdf.spec.ts
it('una entrada por página, y la página en blanco vacía', …);     // ['A', '', 'C'] → ['A', '', 'C']
it('un archivo que no es PDF lanza UnreadablePdfError', …);
// keys.spec.ts
it('parseDocumentKey reconoce companies/<c>/documents/<id>/original.pdf', …);
it('parseDocumentKey rechaza otra ruta, otro archivo o un id mal formado', …);
// extract.spec.ts (fakeDeps con el documento en PENDING)
it('un PDF con texto: text.json con sus páginas y el documento en INDEXING', …);
//   writeText('companies/acme/documents/<id>/text.json', { pages: ['A', '', 'C'] }); pages 3
it('un PDF sin texto: FAILED "sin texto (¿escaneado?)"', …);
it('un archivo que no es PDF: FAILED "no se pudo leer el PDF"', …);
it('301 páginas: FAILED "demasiadas páginas (máximo 300)"', …);
it('S3 avisa dos veces a la vez: uno extracted y otro skipped, y un solo paso a INDEXING', …);
it('lo borran mientras se lee: skipped, sin revivirlo', …);
it('llega el PDF de un documento ya borrado: borra el original.pdf huérfano', …);
it('un fallo de S3 al leer se relanza y el documento sigue en EXTRACTING', …);
// test/bundle.int.spec.ts
it('el extractor no lleva Nest dentro', …);
```

- [ ] **Paso 2: verlos fallar**

  Run: `npm test -w services/documents`
  Expected: fallan los nuevos.

- [ ] **Paso 3: implementarlo**

  Instala `unpdf@^3.1.0` en el servicio y `pdf-lib@^1.17.1` como dependencia de desarrollo.
  `config.ts` gana `ExtractorConfig`: `TABLE_NAME` y `BUCKET_NAME`. El handler la carga al
  arrancar.

- [ ] **Paso 4: verlos pasar**

  Run: `npm test -w services/documents && npm run build -w services/documents && npx vitest run services/documents/test/bundle.int.spec.ts && npm run check`
  Expected: todo en verde.

- [ ] **Paso 5: commit**

```bash
git add services/documents package-lock.json
git commit -m "Extract the text of uploaded PDFs" \
  -m "S3 wakes the extractor; unpdf reads each page; empty, broken or huge PDFs fail with a reason."
```

---

### Task 8: el relay de `documents`

**Archivos:**
- Crear: en `services/documents/src/`, `domain/events.ts` y `handlers/relay.ts`.
- Modificar:
  - en `services/documents/src/`: `store/documents-store.ts` (`parseDocumentImage`),
    `domain/types.ts` y `config.ts`;
  - `services/documents/test/bundle.int.spec.ts`.
- Test: `services/documents/src/domain/events.spec.ts`,
  `services/documents/src/store/documents-store.spec.ts`.

**Interfaces:**

```ts
// domain/types.ts (se añade)
export type DocumentChange = { eventName: 'INSERT' | 'MODIFY' | 'REMOVE'; old?: DocumentRecord; new?: DocumentRecord };
// domain/events.ts
export function documentEvents(change: DocumentChange): OutgoingEvent[];
// store/documents-store.ts (se añade): un ítem crudo del stream → DocumentRecord, validado con la
// misma entidad (un Table sin cliente basta para formatear)
export function parseDocumentImage(image: Record<string, unknown>): DocumentRecord;
```

**Reglas:**
- **`EXTRACTING` → `INDEXING`:** `DocumentTextExtracted`, con:
  - `{ documentId, fileName, textKey: documentFiles(ref).text, pages }`;
  - `actorId` = `uploadedBy`.
- **Cualquier estado → `FAILED`** (si antes no lo era): `DocumentFailed` con `reason`.
  - `stage` es `indexing` si venía de `INDEXING`, y `extraction` si no.
- **`REMOVE` de un documento que no estaba en `PENDING`:** `DocumentDeleted` con `actorId: null`.
  - *(mía)* El `REMOVE` de un `PENDING` es una subida abandonada (TTL) y no publica nada: nadie más
    sabe de ese documento.
- **Nada más publica.**

**El handler:**
`createRelay({ source: 'answertrail.documents', busName, eventBridge, toEvents })`. `toEvents`
pasa las imágenes por `parseDocumentImage` y llama a `documentEvents`. La config es `RelayConfig`:
`EVENT_BUS_NAME`.

- [ ] **Paso 1: los tests**

```ts
// events.spec.ts
it('de EXTRACTING a INDEXING: DocumentTextExtracted con textKey y páginas', …);
it('a FAILED desde EXTRACTING: DocumentFailed de la etapa extraction', …);
it('se borra uno que estaba en INDEXING: DocumentDeleted con actorId null', …);
it('el TTL borra uno en PENDING: nada', …);
it('INSERT y PENDING → EXTRACTING: nada', …);
// documents-store.spec.ts
it('parseDocumentImage saca companyId y documentId de PK y SK', …);
it('parseDocumentImage rechaza un ítem sin los campos del documento', …);
// test/bundle.int.spec.ts
it('el relay no lleva Nest dentro', …);
```

- [ ] **Paso 2: verlos fallar**

  Run: `npm test -w services/documents`
  Expected: fallan los nuevos.

- [ ] **Paso 3: implementarlo**

  Instala `@aws-sdk/client-eventbridge` en el servicio.

- [ ] **Paso 4: verlos pasar**

  Run: `npm test -w services/documents && npm run build -w services/documents && npx vitest run services/documents/test/bundle.int.spec.ts && npm run check`
  Expected: todo en verde.

- [ ] **Paso 5: commit**

```bash
git add services/documents package-lock.json
git commit -m "Publish document events from the table stream" \
  -m "Extracted, failed and deleted documents become events through createRelay."
```

---

### Task 9: la infra de `documents`, desplegada y probada de punta a punta

**Archivos:**
- Crear:
  - `services/documents/infra/{providers,variables,table,bucket,lambdas}.tf` y su
    `.terraform.lock.hcl`;
  - `services/documents/test/api.int.spec.ts`.

**Qué crea:**
- **`table.tf`:** la tabla (`PK`/`SK` de tipo S), `PAY_PER_REQUEST`, con:
  - `stream_view_type = "NEW_AND_OLD_IMAGES"`;
  - TTL sobre `expiresAt`;
  - la misma precondición de workspace que accounts.
- **`bucket.tf`:**
  - el bucket, con `force_destroy = true` (es de LocalStack);
  - CORS con `POST` desde cualquier origen, como `/home/javier/aws-terraform-nestjs/infra/uploads.tf`;
  - el aviso `s3:ObjectCreated:*` (prefijo `companies/`, sufijo `/original.pdf`) hacia el
    extractor, con su `aws_lambda_permission`.
- **`lambdas.tf`:**
  - **`api`:**
    - entorno: `TABLE_NAME`, `BUCKET_NAME`, `JWT_PUBLIC_KEY_PARAM`,
      `UPLOADS_ENDPOINT = var.localstack_url` y `POWERTOOLS_SERVICE_NAME`;
    - permisos: `dynamodb:GetItem`, `PutItem`, `Query` y `DeleteItem`; `s3:PutObject` y
      `s3:DeleteObject` sobre `companies/*`; y `ssm:GetParameter` de la clave pública;
    - el permiso de invocación para el API Gateway.
  - **`extractor`** (1024 MB y 120 s):
    - permisos: `dynamodb:GetItem` y `UpdateItem`; `s3:GetObject`, `PutObject` y `DeleteObject`
      sobre `companies/*`;
    - una alarma de `Errors` de Lambda (`Sum ≥ 1` en 60 s) hacia el tema de alarmas.
  - **`relay`**, con el módulo `stream-relay` (`EVENT_BUS_NAME`).
  - El bus y el tema se buscan por nombre.
- **`providers.tf`:** los endpoints `apigateway`, `cloudwatch`, `dynamodb`, `events`, `iam`,
  `lambda`, `logs`, `s3`, `sns`, `sqs`, `ssm` y `sts`.

- [ ] **Paso 1: los tests de integración**

  Instala `@aws-sdk/client-ssm` y `@aws-sdk/client-sqs` como dependencias de desarrollo del
  servicio. Los PDFs salen de `pdfWithPages` (Tarea 7).

  El archivo arranca con lo que necesita:
  - firma sesiones de dos empresas, `it-a-<ts>` y `it-b-<ts>`, con la clave privada de SSM, como
    `services/accounts/test/api.int.spec.ts`;
  - en `beforeAll`, crea una cola SQS y una regla en el bus con
    `{ source: ['answertrail.documents'], detail: { companyId: [a, b] } }` hacia ella;
  - en `afterAll` borra la regla, la cola, los ítems y los archivos que creó.

```ts
it('subir un PDF: ticket 201, POST a S3 204, y el documento llega a INDEXING con 3 páginas', …);
//   espera con GET /documents/{id} (hasta 30 s); text.json en S3 = { pages: [...] }
it('sale DocumentTextExtracted con el sobre y el puntero al texto', …);
//   en la cola: detail-type 'DocumentTextExtracted', detail.companyId a, detail.data.textKey
it('un PDF sin texto: FAILED "sin texto (¿escaneado?)" y sale DocumentFailed', …);
it('otro tamaño que el declarado: S3 responde 400 y el documento sigue en PENDING', …);
it('la empresa B no ve el documento de A: GET 404, DELETE 404, y su lista no lo trae', …);
it('el id de A como cursor de B no le enseña nada de A', …);
it('borrar: 204, después 404, sin archivos en S3, y sale DocumentDeleted', …);
it('body no válido: 400 invalid-body (nombre .png, size 0, más de 20 MB)', …);
```

- [ ] **Paso 2: verlos fallar contra el ensayo sin `documents`**

  Run: `LOCALSTACK_URL=http://localhost:4567 bash scripts/secrets.sh dev && LOCALSTACK_URL=http://localhost:4567 npm run test:int -- documents dev`
  Expected: fallan los de `api.int`, porque la ruta `/documents` todavía no tiene Lambda.

- [ ] **Paso 3: escribir el Terraform y comprobarlo**

  Run: `terraform fmt -check -recursive services/documents/infra`, `init -backend=false`,
  `validate` y `tflint --chdir=services/documents/infra`.
  Expected: sin errores.

  Si LocalStack rechaza `destination_config` en el trigger del stream, quítalo del módulo y deja
  la alarma sobre los `Errors` del relay. Apúntalo como ruling.

- [ ] **Paso 4: desplegar, dos veces**

  Run: `LOCALSTACK_URL=http://localhost:4567 bash scripts/deploy.sh documents dev`
  Expected: la primera vez crea todo. La segunda, `No changes`.

- [ ] **Paso 5: verlos pasar**

  Run: `LOCALSTACK_URL=http://localhost:4567 npm run test:int -- documents dev`
  Expected:
  - pasan `store.int`, `bundle.int` y `api.int`;
  - después no queda nada de `it-` en la tabla ni bajo `companies/it-` en el bucket.

- [ ] **Paso 6: commit**

```bash
git add services/documents
git commit -m "Deploy documents and test it end to end" \
  -m "Table with stream, bucket with notifications, three Lambdas and integration tests on LocalStack."
```

---

### Task 10: la web: la página "Documentos" y el 401 global

**Archivos:**
- Crear:
  - `web/src/providers/query-client.ts`;
  - en `web/src/features/documents/`: `services/documents.ts`, `queries/use-documents.ts`,
    `mutations/use-upload-document.ts`, `mutations/use-delete-document.ts`,
    `components/documents-page.tsx` y `components/document-status.tsx`;
  - `web/src/app/(app)/documents/page.tsx`;
  - `web/src/components/ui/{badge,progress,table}.tsx`, con `npx shadcn@latest add badge progress table`.
- Modificar:
  - `web/src/providers/providers.tsx`;
  - en `web/src/features/auth/`: `components/session-gate.tsx`, `components/login-page.tsx` y
    `hooks/use-me.ts` (el comentario).
- Test: `web/src/providers/query-client.spec.ts` y
  `web/src/features/documents/services/documents.spec.ts`.

**Interfaces:**

```ts
// providers/query-client.ts
export function createQueryClient(onSignedOut: () => void): QueryClient;
//   QueryCache y MutationCache: onError con UnauthorizedError → onSignedOut()
//   queries.retry: no reintenta un ApiError con status < 500 (un 401 ya pasó por el refresco)
// features/documents/services/documents.ts
export function listDocuments(cursor?: string): Promise<DocumentList>;
export function createUpload(body: CreateUploadBody): Promise<UploadTicket>;
export function deleteDocument(id: string): Promise<void>;
export function uploadToS3(upload: UploadTicket['upload'], file: File, onProgress: (percent: number) => void): Promise<void>; // XHR
export function checkFile(file: { name: string; size: number }): string | null;
//   'Solo se aceptan PDF' · 'El archivo está vacío' · 'El PDF pasa de 20 MB'
```

**Detalles:**
- **`providers.tsx`:** `createQueryClient(() => router.replace('/login'))`.
- **`session-gate.tsx`:**
  - quita su `useEffect` de redirección (ahora es global) y mantiene el skeleton;
  - la cabecera gana enlaces a "Inicio" y "Documentos" con `next/link`.
- **`login-page.tsx`:** `queryClient.clear()` en vez de invalidar `['me']`, así nada de la cuenta
  anterior sobrevive.
- **La página:**
  - "Subir PDF": un `input type=file accept="application/pdf"` oculto tras un botón;
  - la barra de progreso mientras sube;
  - la tabla con nombre, tamaño, fecha y estado;
  - "Borrar", con `confirm()`;
  - "Cargar más" (`useInfiniteQuery`) y "Actualizar".
  - Si la lista está vacía, un mensaje que invita a subir el primero.
- **Estados:**
  - `PENDING` → "Esperando el archivo";
  - `EXTRACTING` → "Leyendo";
  - `INDEXING` → "Indexando";
  - `READY` → "Listo";
  - `FAILED` → "Falló", con el motivo debajo.
- **`uploadToS3`:** mete en el `FormData` todos los `fields` y, al final, `file`.

- [ ] **Paso 1: los tests**

```ts
// query-client.spec.ts
it('una consulta que da 401 avisa de que no hay sesión', …);   // fetchQuery rechaza con UnauthorizedError → 1 llamada
it('una mutación que da 401 también', …);
it('otros errores no', …);                                      // ApiError(500) → 0 llamadas
// documents.spec.ts
it('checkFile: acepta un PDF', …);                              // { name: 'a.PDF', size: 10 } → null
it('checkFile: rechaza otra extensión, vacío y más de 20 MB', …);
```

- [ ] **Paso 2: verlos fallar**

  Run: `npm test -w web`
  Expected: fallan los nuevos.

- [ ] **Paso 3: implementarlo**

- [ ] **Paso 4: verlos pasar**

  Run: `npm test -w web && npm run typecheck -w web && npm run build -w web && npm run check`
  Expected: todo en verde, y la exportación estática compila.

- [ ] **Paso 5: probarlo en un navegador**

  1. En el ensayo: `LOCALSTACK_URL=http://localhost:4567 bash scripts/deploy.sh accounts dev`.
  2. Crea una empresa con `create-company.sh` y siembra una sesión, como en la prueba de las dos
     pestañas del paso 1.
  3. Arranca la web en 3100: `LOCALSTACK_URL=http://localhost:4567 PORT=3100 bash scripts/web-dev.sh dev`.
  4. Con Chromium (playwright-core), comprueba:
     - subir un PDF de 3 páginas: la barra avanza, y tras "Actualizar" sale "Indexando";
     - subir un `.png`: aparece el mensaje y no se pide ningún ticket;
     - "Borrar": desaparece;
     - sin la cookie `at_refresh`, al recargar `/documents` acaba en `/login`.

  Expected: los cuatro.

- [ ] **Paso 6: commit**

```bash
git add web package-lock.json
git commit -m "Add the documents page and send any 401 to login" \
  -m "List, upload with progress and delete; a global handler sends expired sessions to login."
```

---

### Task 11: CI, scripts, documentación y cierre

**Archivos:**
- Crear: `.github/workflows/documents.yml` y `docs/adr/0005-outbox-con-streams.md`.
- Modificar:
  - `scripts/dev.sh`: despliega `documents` después de `accounts`;
  - `README.md`: qué hace el paso 2 y cómo probarlo;
  - `docs/adr/0001-monorepo-y-paquetes-tecnicos.md`: las subrutas `/nest` y `/bus`;
  - `docs/design/2026-12-13-answertrail.md`: los límites y nombres *(mía)* de Global Constraints,
    marcados "(decidido al planificar el paso 2)".

**El workflow** es una copia de `accounts.yml` con `services/documents` en sus `paths`, su
`workspace` y su `infra`.

**El ADR 0005:**
- **Contexto:** no hay Pipes.
- **Decisión:**
  - un relay por servicio con `createRelay`;
  - fallos parciales;
  - DLQ y alarma.
- **Consecuencias:**
  - entrega al menos una vez, con `eventId` estable;
  - consumidores idempotentes.

- [ ] **Paso 1: escribirlo**

- [ ] **Paso 2: la verificación completa**

  Run:
  - `npm run check`;
  - `LOCALSTACK_URL=http://localhost:4567 npm run test:int -- documents dev`;
  - `LOCALSTACK_URL=http://localhost:4567 npm run test:int -- accounts dev`;
  - los 8 de la API de accounts y los de documents, a través del proxy en 3100;
  - `act pull_request -W .github/workflows/<wf>.yml -P ubuntu-latest=-self-hosted`, para
    `repo`, `accounts`, `documents`, `shared` y `web`.

  Expected: todo en verde.

- [ ] **Paso 3: commit**

```bash
git add .github scripts README.md docs
git commit -m "Run documents in CI and document step 2" \
  -m "Workflow, up script, README, the outbox ADR and the limits decided while planning."
```

- [ ] **Paso 4: entregar**

  El ensayo sigue en pie hasta el arreglo de la revisión final, como en el paso 1. Después se apaga
  con `docker compose -p answertrail-rehearsal down`.

  Los pasos para el usuario:
  1. `npm run up`, que ahora también despliega `documents`.
  2. `npm run web`.
  3. En http://localhost:3000, abrir "Documentos" y subir un PDF.
