# Paso 1 · Cimientos y login: plan de implementación

> **Para agentes:** sub-skill obligatoria: superpowers:subagent-driven-development (recomendada) o
> superpowers:executing-plans para ejecutar este plan tarea a tarea. Los pasos usan casillas
> (`- [ ]`) para seguir el avance.

**Objetivo:** que Ana entre con Google en `http://localhost:3000` y vea "Hola, Ana (Acme)", con
una sesión en cookies servida por `accounts` en LocalStack, sobre un monorepo que ya trae sus
guardias de calidad.

**Arquitectura:**
- Un monorepo npm con paquetes técnicos (`contracts`, `auth` y `lambda`) que exportan TypeScript
  sin compilar.
- El servicio `accounts`, con dos Lambdas (`api` con Nest y `authorizer`), su tabla DynamoDB y su
  propio Terraform.
- `infra/shared`, con el API Gateway: una ruta `{proxy+}` por prefijo.
- La web Next.js llama a la API a través del proxy de `next dev`, así las cookies son del mismo
  origen.

**Stack:**
- **Lenguaje y monorepo:** Node 24, TypeScript ~5.9, npm workspaces.
- **Backend:** NestJS 11, `@codegenie/serverless-express`, zod 4, jose 6, google-auth-library 11,
  ulid 3, Powertools Logger, DynamoDB y SSM.
- **Infra:** Terraform ≥ 1.10 (proveedores aws ~> 6.0 y archive) y LocalStack 2026.11.1.
- **Build y tests:** esbuild y Vitest 5.
- **Web:** Next.js 16.5, React 19.3, TanStack Query 5, `@react-oauth/google`, Tailwind 4 y
  shadcn/ui.
- **Calidad y CI:** ESLint 10 (typescript-eslint, eslint-plugin-import-x, eslint-config-next),
  Prettier, Knip, jscpd, Husky con lint-staged, GitHub Actions y act.

**Spec:** [docs/design/2026-12-13-answertrail.md](../design/2026-12-13-answertrail.md). Las
secciones que mandan en este paso son Enfoques 3, 5, 11, 12 y 13; Auth; Modelo de datos ·
`accounts`; Buenas prácticas; y Estructura del repo.

## Alcance

**Entra:**
- el monorepo y sus guardias;
- `packages/contracts`, `packages/lambda` y `packages/auth`;
- `accounts`, con login con Google, refresh, logout, `/me` y el authorizer;
- `infra/modules/lambda` e `infra/shared` (API Gateway);
- la web, con login y sesión;
- el CI y el ensayo en LocalStack;
- los ADRs de lo que se decide aquí.

**Queda para pasos posteriores:**
- invitaciones, llaves de API, el rol `system`, `POST /auth/token` y `@Roles` (paso 7);
- el bus de eventos, `onEvent`, `publish`, `createRelay`, `parseJson` y `packages/testing`
  (paso 2);
- la web publicada en S3 y el CORS (cuando haya algo que enseñar);
- Pusher (paso 5).

## Antes de empezar

- Docker Desktop abierto. Pídeselo al usuario: sin Docker no hay LocalStack de ensayo ni `act`.
- El token de LocalStack para el ensayo se lee de `/home/javier/aws-terraform-nestjs/.env` con
  `--env-file`. Nunca se copia ni se imprime.
- **Commits:** el usuario solo hace commits cuando los pide. Antes de ejecutar, pregúntale si
  autoriza un commit por tarea con los mensajes de este plan (en inglés, sin co-autor, cuerpo de
  100 caracteres como máximo). Si no los autoriza, los cambios se quedan sin commit.

## Global Constraints

- **Versiones:**
  - Node 24 (`nodejs24.x` en Lambda), Terraform ≥ 1.10, proveedor AWS `~> 6.0` y LocalStack
    `localstack/localstack:2026.11.1`.
  - NestJS `^11.2.12`: no la 12, que solo se publica como ESM.
  - TypeScript `~5.9.3`: typescript-eslint no admite la 6.1 ni la 7.
- **Todo gratis y todo en LocalStack.** Nada toca AWS real.
- **Idioma:** comentarios, documentos y mensajes de error para personas en español; identificadores
  en inglés.
- **Validación siempre con zod:** nada de class-validator, ni de `JSON.parse(...) as X`.
- **Un servicio nunca importa otro servicio.** Los paquetes solo contienen lo técnico.
- **Calidad:** TypeScript estricto con `noUnusedLocals` y `noUnusedParameters`. Ninguna carpeta
  vacía, nada "por si acaso", y regla de tres antes de extraer algo compartido.
- **Nest sin inyección por el constructor.** Los controllers llaman a funciones normales, así que
  `emitDecoratorMetadata` va en `false` y esbuild empaqueta sin pasar por `tsc`.
- **Nombres:**
  - Lambdas: `answertrail-<servicio>-<pieza>-<env>`;
  - tablas: `answertrail-<servicio>-<env>`;
  - API: `answertrail-<env>`;
  - parámetros de SSM: `/answertrail/<env>/...`.
- **Cookies** (`HttpOnly` y `SameSite=Strict` en las dos; `Secure` solo con https):
  - `session`: el JWT ES256, válido 900 segundos, con `Path=/`;
  - `refresh`: válida 604800 segundos, con `Path=<prefijo>/auth/refresh`. El prefijo es `/api`
    con el proxy.
- **Ensayo:**
  - Todo comando contra LocalStack va con `LOCALSTACK_URL=http://localhost:4567`, y los scripts
    imprimen su destino.
  - Nunca se despliega ni se prueba contra el `4566` del usuario. Allí Terraform lo ejecuta él.

## Review Focus

1. **Dos peticiones reciben 401 a la vez:** debe salir un solo `/auth/refresh`. Con la rotación, un
   segundo refresco con el token viejo cerraría la sesión. Test: Tarea 9.
2. **Google devuelve `Ana@Acme.COM` y la cuenta es `ana@acme.com`:** debe ser la misma persona,
   porque el email se pasa a minúsculas a los dos lados. Tests: Tareas 4 y 5.
3. **Una cuenta de Google con `email_verified: false`:** debe responder 403 `email-not-verified`.
   Test: Tarea 4.
4. **Un refresh token usado dos veces** (robado, o dos pestañas refrescando a la vez): la segunda
   vez debe dar 401, y un solo token nunca puede abrir dos sesiones. Tests: Tareas 5 y 8.
5. **Un JWT falsificado** (payload cambiado, `alg: none`, otra clave, caducado u otra audiencia):
   debe dar 401. Test: Tarea 3.

---

## Mapa de archivos

```
answertrail/
├── package.json · tsconfig.base.json · eslint.config.mjs · .prettierrc.json · .prettierignore
├── knip.json · .jscpd.json · .gitignore · .env.example · docker-compose.yml · .husky/pre-commit
├── docs/adr/                      0001…0004 (Tarea 11)
├── packages/
│   ├── contracts/src/             index.ts, http/auth.ts (esquemas de la API de auth)
│   ├── lambda/src/                config.ts, http-error.ts, zod.pipe.ts, aws.ts, ssm.ts, logger.ts,
│   │                              http-exception.filter.ts, nest-handler.ts, index.ts
│   └── auth/src/                  tokens.ts, cookies.ts, authenticate.ts, authorizer.ts,
│                                  jwt.guard.ts, decorators.ts, index.ts
├── services/accounts/
│   ├── src/domain/                types.ts, hash.ts, session.ts, login.ts, refresh.ts, logout.ts,
│   │                              me.ts, fake-deps.ts (solo tests)
│   ├── src/api/                   cookies.ts, deps.ts, guard.ts, app.module.ts,
│   │                              auth.controller.ts, me.controller.ts
│   ├── src/store/                 accounts-store.ts
│   ├── src/google.ts · src/config.ts
│   ├── src/handlers/              api.ts, authorizer.ts
│   ├── scripts/create-company.ts
│   ├── test/                      store.int.spec.ts, bundle.int.spec.ts, api.int.spec.ts
│   └── infra/                     providers.tf, variables.tf, table.tf, lambdas.tf, outputs.tf
├── infra/
│   ├── modules/lambda/            versions.tf, variables.tf, main.tf, outputs.tf
│   └── shared/                    providers.tf, variables.tf, api.tf, outputs.tf
├── web/                           next.config.ts, src/app, src/providers, src/lib/api.ts,
│                                  src/features/auth, src/components/ui
├── scripts/                       lib.sh, deploy.sh, secrets.sh, create-company.sh, dev.sh,
│                                  web-dev.sh, build-lambdas.mjs
└── .github/workflows/             repo.yml, ci-service.yml, accounts.yml, shared.yml, web.yml
```

Los tests unitarios van al lado del código (`*.spec.ts`). Los de `test/` necesitan algo de fuera:
LocalStack o el bundle construido.

---

### Tarea 1: el repo y sus guardias de calidad

**Archivos:**
- Crear: `package.json`, `tsconfig.base.json`, `eslint.config.mjs`, `.prettierrc.json`,
  `.prettierignore`, `knip.json`, `.jscpd.json`, `.gitignore`, `.env.example`,
  `docker-compose.yml`, `.husky/pre-commit`.

**Interfaces:**
- **Produce:**
  - los scripts raíz `format:check`, `lint`, `typecheck`, `test`, `knip`, `cpd` y `check` (que los
    encadena todos);
  - la convención de cada workspace: `typecheck` (`tsc --noEmit`), `test`
    (`vitest run --dir src --passWithNoTests`) y, donde haga falta, `test:int`
    (`vitest run --dir test`) y `build`.

- [ ] **Paso 1: crear el repo y guardar lo que ya existe**

  En `/home/javier/answertrail`:
  - `git init -b main`;
  - `.gitignore` con `node_modules/`, `dist/`, `coverage/`, `.env`, `.env*.local`, `.next/`,
    `out/`, `next-env.d.ts`, `.terraform/`, `*.tfstate`, `*.tfstate.*`, `tfplan` y `.build/`.

  Si el usuario autorizó commits:

```bash
git add .gitignore README.md docs
git commit -m "Add the AnswerTrail design, README and diagram" \
  -m "Approved design for phase 1, the README and the architecture diagram generator."
git switch -c dev
```

- [ ] **Paso 2: `package.json` raíz e instalación**

  Campos:
  - `"name": "answertrail"`, `"private": true`, `"type": "module"`, `"engines": { "node": ">=24" }`;
  - `"workspaces": ["packages/*", "services/*", "web"]`.

  Scripts:
  - `format:check`: `prettier --check .`
  - `lint`: `eslint .`
  - `typecheck`: `npm run typecheck --workspaces --if-present`
  - `test`: `npm run test --workspaces --if-present`
  - `knip`: `knip`
  - `cpd`: `jscpd`
  - `check`: `npm run format:check && npm run lint && npm run typecheck && npm test && npm run knip && npm run cpd`
  - `prepare`: `husky`

  `lint-staged`:
  - `*.{ts,tsx,mjs}` → `["eslint --fix", "prettier --write"]`;
  - `*.{json,yml,css}` → `"prettier --write"`.

  `devDependencies` (herramientas compartidas):
  - `typescript@~5.9.3`, `@types/node@^24`;
  - `vitest@^5.1.2`, `esbuild@^0.28.2`, `tsx@^4.23.0`;
  - `eslint@^10`, `@eslint/js@^10`, `typescript-eslint@^8.75.0`, `eslint-plugin-import-x@^4.20.1`,
    `eslint-config-next@16.5.1`;
  - `prettier@^3.10.2`, `husky@^9.1.7`, `lint-staged@^17.7.0`, `knip@^6.55.0`, `jscpd@^5.4.3`.

  Run: `npm install`
  Expected: crea `package-lock.json` y termina sin errores. Si `@eslint/js@^10` no existe, usa la
  versión que pida `eslint@10` y anótalo como decisión.

- [ ] **Paso 3: `tsconfig.base.json`**

```json
{
  "compilerOptions": {
    "target": "ES2023", "lib": ["ES2023"], "module": "preserve", "moduleResolution": "bundler",
    "strict": true, "noUnusedLocals": true, "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true, "noUncheckedIndexedAccess": true,
    "verbatimModuleSyntax": true, "isolatedModules": true,
    "experimentalDecorators": true, "emitDecoratorMetadata": false,
    "resolveJsonModule": true, "skipLibCheck": true, "noEmit": true, "types": ["node"]
  }
}
```

- [ ] **Paso 4: ESLint y Prettier**

  `eslint.config.mjs`:
  - **Base:** `js.configs.recommended` y `tseslint.configs.recommended`.
  - **Next:** `eslint-config-next/core-web-vitals`, limitado a `web/**/*.{ts,tsx}` y con
    `settings.next.rootDir: 'web'`.
  - **Ignores:** `**/dist`, `**/.next`, `**/out`, `**/coverage`, `**/.terraform`, `**/.build` y
    `docs/architecture/**`.
  - **Fronteras:** la regla `import-x/no-restricted-paths` con las zonas que genera
    `siblingZones(dir)`. La función lee las subcarpetas de `dir` y, para cada una, devuelve
    `{ target: '<dir>/<x>', from: '<dir>', except: ['./<x>'] }`. Se aplica a `./services` y a
    `./web/src/features`. Resolver: `import-x/resolver-next` con
    `createNodeResolver({ extensions: ['.ts', '.tsx', '.js', '.mjs'] })`.

  Prettier:
  - `.prettierrc.json`: `{ "singleQuote": true, "trailingComma": "all", "printWidth": 100 }`.
  - `.prettierignore`: `docs/`, `*.md`, `package-lock.json`, `**/dist`, `**/.next`, `**/out`,
    `**/.terraform` y `**/.build`. Los documentos tienen su propio formato.

- [ ] **Paso 5: Knip, jscpd y Husky**

  `knip.json`:

```json
{
  "workspaces": {
    ".": { "entry": ["scripts/*.mjs"] },
    "services/*": { "entry": ["src/handlers/*.ts", "scripts/*.ts", "test/**/*.ts"] }
  }
}
```

  `.jscpd.json`:

```json
{
  "path": ["packages", "services", "web/src"],
  "pattern": "**/*.{ts,tsx}",
  "ignore": ["**/node_modules/**", "**/dist/**", "**/.next/**", "**/out/**", "**/*.spec.ts", "**/test/**"],
  "minLines": 8, "minTokens": 60, "gitignore": true, "reporters": ["console"], "exitCode": 1
}
```

  Husky: ejecuta `npx husky init` y deja `.husky/pre-commit` con una sola línea:
  `npx lint-staged`.

- [ ] **Paso 6: LocalStack y variables de entorno**

  `docker-compose.yml`: igual que el del importador, con estos cambios:
  - `name: answertrail`;
  - `ports: ["127.0.0.1:${LOCALSTACK_PORT:-4566}:4566"]`;
  - `LOCALSTACK_AUTH_TOKEN: ${LOCALSTACK_AUTH_TOKEN:?falta LOCALSTACK_AUTH_TOKEN en .env}`;
  - el volumen de `/var/run/docker.sock`.

  `.env.example`, con un comentario por variable:
  - `LOCALSTACK_AUTH_TOKEN=`
  - `GOOGLE_CLIENT_ID=`: el ID de cliente OAuth de tipo web, con origen autorizado
    `http://localhost:3000`.

- [ ] **Paso 7: comprobar que las fronteras muerden**

  1. Crea `services/tmp-a/src/a.ts`:
     `import { b } from '../../tmp-b/src/b'; export const a = b;`
  2. Crea `services/tmp-b/src/b.ts`: `export const b = 1;`
  3. Run: `npx eslint services/tmp-a`
     Expected: un error `import-x/no-restricted-paths`.
  4. Borra `services/tmp-a` y `services/tmp-b`.

- [ ] **Paso 8: comprobar que todo pasa en limpio**

  - Run: `npm run format:check && npm run lint && npm run knip && npm run cpd`
    Expected: los cuatro terminan con código 0.
  - Run: `LOCALSTACK_AUTH_TOKEN=x docker compose config --quiet`
    Expected: código 0.

- [ ] **Paso 9: commit**

```bash
git add -A
git commit -m "Set up the monorepo and its quality checks" \
  -m "Workspaces, strict TypeScript, ESLint boundaries, Prettier, Knip, jscpd, Husky and LocalStack."
```

---

### Tarea 2: `packages/contracts` y `packages/lambda`

**Archivos:**
- Crear:
  - `packages/contracts/{package.json,tsconfig.json,src/index.ts,src/http/auth.ts}`
  - `packages/lambda/{package.json,tsconfig.json}`
  - `packages/lambda/src/{index.ts,config.ts,http-error.ts,zod.pipe.ts,aws.ts,ssm.ts,logger.ts,http-exception.filter.ts,nest-handler.ts}`
- Test: `packages/lambda/src/{config.spec.ts,zod.pipe.spec.ts}`

**Interfaces:**
- **Produce `@answertrail/contracts`:**
  - `Role = z.enum(['admin', 'member'])` y su tipo `Role`;
  - `GoogleLoginBody = z.object({ idToken: z.string().min(1) })`;
  - `MeResponse = z.object({ userId: z.string(), email: z.email(), name: z.string(), role: Role, companyId: z.string(), companyName: z.string() })`;
  - `ErrorResponse = z.object({ code: z.string(), message: z.string() })`;
  - un tipo con el mismo nombre por cada esquema (`z.infer`).
- **Produce `@answertrail/lambda`:**
  - `loadConfig<S extends z.ZodType>(schema: S, env?: Record<string, string | undefined>): z.infer<S>`.
    Por defecto lee `process.env`.
  - `class HttpError extends Error { constructor(readonly status: number, readonly code: string, message: string) }`.
  - `class ZodPipe implements PipeTransform { constructor(schema: ZodType) }`.
  - `awsClientConfig(): { endpoint?: string }`.
  - `getParameter(name: string, options?: { decrypt?: boolean }): Promise<string>`.
  - `logger` (un `Logger` de Powertools).
  - `createNestHandler(module: Type<unknown>): Handler<APIGatewayProxyEvent, APIGatewayProxyResult>`.

Cada paquete lleva `"type": "module"`, `"exports": { ".": "./src/index.ts" }` y los scripts
`typecheck` y `test` de la Tarea 1. Dependencias:
- `contracts`: `zod@^4.6.7`.
- `lambda`:
  - `zod`;
  - `@nestjs/common@^11.2.12`, `@nestjs/core@^11.2.12`, `@nestjs/platform-express@^11.2.12`;
  - `reflect-metadata` y `rxjs`;
  - `@codegenie/serverless-express@^5.0.0`;
  - `@aws-sdk/client-ssm`, `@aws-lambda-powertools/logger`;
  - `@types/aws-lambda` (solo tipos).

- [ ] **Paso 1: tests de `loadConfig` y `ZodPipe`**

```ts
// config.spec.ts
const Schema = z.object({ TABLE_NAME: z.string(), COOKIE_SECURE: z.stringbool() });
it('devuelve los valores ya convertidos', () => {
  expect(loadConfig(Schema, { TABLE_NAME: 't', COOKIE_SECURE: 'false' }))
    .toEqual({ TABLE_NAME: 't', COOKIE_SECURE: false });
});
it('nombra todas las variables que faltan', () => {
  expect(() => loadConfig(Schema, {})).toThrow(/Configuración inválida:.*TABLE_NAME.*COOKIE_SECURE/);
});

// zod.pipe.spec.ts
it('devuelve el valor validado y sin campos de más', () => {
  expect(new ZodPipe(GoogleLoginBody).transform({ idToken: 'x', extra: 1 })).toEqual({ idToken: 'x' });
});
it('rechaza con 400 y code invalid-body', () => {
  const run = () => new ZodPipe(GoogleLoginBody).transform({});
  expect(run).toThrow(BadRequestException);
  try { run(); } catch (e) { expect((e as BadRequestException).getResponse()).toMatchObject({ code: 'invalid-body' }); }
});
```

- [ ] **Paso 2: verlos fallar**

  Run: `npm test -w packages/lambda`
  Expected: FAIL, porque no existen `loadConfig` ni `ZodPipe`.

- [ ] **Paso 3: implementar los contratos y el paquete `lambda`**

  - **`loadConfig`:** usa `safeParse`. Si falla, lanza
    `Error('Configuración inválida: ' + <rutas de las variables con error, separadas por coma>)`.
  - **`ZodPipe`:** no lleva decoradores. Si falla, lanza
    `BadRequestException({ code: 'invalid-body', message: 'Datos no válidos', errors: z.flattenError(error) })`.
  - **`awsClientConfig()`:** devuelve `{ endpoint: process.env.AWS_ENDPOINT_URL }` si la variable
    existe, y `{}` si no. LocalStack la define dentro de las Lambdas.
  - **`getParameter`:** usa `GetParameterCommand` con `WithDecryption = options.decrypt`, y guarda
    en un `Map` la promesa de cada nombre, así cada contenedor lee cada parámetro una sola vez.
  - **`HttpExceptionFilter`** (`@Catch()`):
    - un `HttpError` responde con su `status` y `{ code, message }`;
    - un `HttpException` de Nest responde con su status y su `getResponse()`;
    - cualquier otra cosa responde 500 `{ code: 'internal', message: 'Error interno' }` y deja el
      error en `logger.error`.
  - **`createNestHandler`:** sigue el patrón de `app/src/lambda.ts` del importador.
    - Importa `reflect-metadata`.
    - Arranca Nest una sola vez por contenedor, con `NestFactory.create(module, { logger: ['error', 'warn'] })`.
    - Añade `useGlobalFilters(new HttpExceptionFilter())`, llama a `init()` y envuelve con
      `serverlessExpress`.

- [ ] **Paso 4: verlos pasar**

  Run: `npm test -w packages/lambda && npm run typecheck -w packages/lambda -w packages/contracts`
  Expected: 4 tests pasan y el typecheck termina sin errores.

- [ ] **Paso 5: commit**

```bash
git add packages package-lock.json
git commit -m "Add the contracts and Lambda runtime packages" \
  -m "Zod contracts for auth, config loading, a zod pipe for Nest, SSM access and the Nest handler."
```

---

### Tarea 3: `packages/auth`

**Archivos:**
- Crear:
  - `packages/auth/{package.json,tsconfig.json}`
  - `packages/auth/src/{index.ts,tokens.ts,cookies.ts,authenticate.ts,authorizer.ts,jwt.guard.ts,decorators.ts}`
- Test: `packages/auth/src/{tokens.spec.ts,cookies.spec.ts,authenticate.spec.ts,authorizer.spec.ts}`

**Interfaces:**
- **Consume:** `Role` (contracts) y `HttpError` (lambda).
- **Produce:**
  - **Tipos:** `type Principal = { userId: string; companyId: string; role: Role }` y
    `type Verify = (token: string) => Promise<Principal>`.
  - **Constantes:** `ACCESS_TOKEN_TTL_SECONDS = 900`, `SESSION_COOKIE = 'session'` y
    `REFRESH_COOKIE = 'refresh'`.
  - **Firmar y verificar:**
    - `createAccessTokenSigner(privateKeyPem: string): (principal: Principal) => Promise<string>`.
      Firma ES256 con `sub = userId`, `companyId`, `role`, `iss = 'answertrail'`,
      `aud = 'answertrail'` y una validez de 900 segundos.
    - `createAccessTokenVerifier(publicKeyPem: string): Verify`. Solo acepta `ES256` con ese
      emisor y esa audiencia, y valida las claims con zod. Si algo falla, lanza
      `HttpError(401, 'invalid-token', …)`.
  - **Leer el token:**
    - `readCookie(header: string | undefined, name: string): string | undefined`.
    - `extractToken(headers: Record<string, string | undefined>): string | undefined`. Toma
      primero la cookie `session` y, si no está, `Authorization: Bearer`. Recibe los nombres de las
      cabeceras ya en minúsculas.
    - `authenticate(headers, getVerify: () => Promise<Verify>): Promise<Principal>`. Sin token,
      lanza `HttpError(401, 'unauthorized', …)` **sin llamar** a `getVerify`.
  - **`authorizeRequest(event: APIGatewayRequestAuthorizerEvent, verify: Verify): Promise<APIGatewayAuthorizerResult>`:**
    - pasa los nombres de las cabeceras a minúsculas;
    - si el token es válido, devuelve `Allow` sobre `<methodArn hasta el stage>/*`, con
      `principalId = userId` y el principal en `context`;
    - si no, lanza `Error('Unauthorized')`.
  - **Nest:**
    - `createJwtGuard(getVerify: () => Promise<Verify>): Type<CanActivate>`, que deja el principal
      en `request.principal`;
    - el decorador de parámetro `CurrentUser`, que devuelve el `Principal`. `@CompanyId()` llega en
      el paso 2, el primero que lo usa.

Dependencias:
- `jose@^6.3.1`;
- `@nestjs/common@^11.2.12`;
- `@answertrail/contracts` y `@answertrail/lambda` (`*`);
- `@types/aws-lambda` (solo tipos).

Los tests generan un par de claves en `beforeAll`, con `generateKeyPair('ES256', { extractable: true })`,
`exportPKCS8` y `exportSPKI`.

- [ ] **Paso 1: los tests**

```ts
// tokens.spec.ts
const ana = { userId: 'u_1', companyId: 'acme', role: 'admin' } as const;
it('firma y verifica: devuelve el mismo principal', async () => { expect(await verify(await sign(ana))).toEqual(ana); });
it('el token vale 15 minutos', async () => { const { iat, exp } = decodeJwt(await sign(ana)); expect(exp! - iat!).toBe(900); });
it('rechaza un payload cambiado', …);         // mismo header y firma, payload con companyId 'evil'
it('rechaza otra clave', …);                  // firmado con un segundo par de claves
it('rechaza alg none', …);                    // base64url('{"alg":"none"}') + '.' + payload + '.'
it('rechaza un token caducado', …);           // vi.setSystemTime(+16 minutos) antes de verificar
it('rechaza otra audiencia', …);              // firmado con jose y aud 'otra'
// todos los "rechaza": rejects.toMatchObject({ status: 401, code: 'invalid-token' })

// cookies.spec.ts
it('encuentra la cookie entre varias', () => expect(readCookie('a=1; session=abc; b=2', 'session')).toBe('abc'));
it('no confunde prefijos', () => expect(readCookie('xsession=1', 'session')).toBeUndefined());
it('sin cabecera devuelve undefined', () => expect(readCookie(undefined, 'session')).toBeUndefined());

// authenticate.spec.ts
it('usa la cookie session', …);                         // verify recibe 'abc' de 'session=abc'
it('sin cookie, usa Authorization: Bearer', …);
it('sin token: 401 unauthorized sin pedir el verificador', …); // getVerify no se llama

// authorizer.spec.ts
// event.headers = { Cookie: 'session=t' } (con mayúscula, para probar que no importa)
// methodArn = 'arn:aws:execute-api:us-east-1:000000000000:abc/dev/GET/me'
it('permite y pasa el principal en context', …);
//   Effect 'Allow', Resource 'arn:aws:execute-api:us-east-1:000000000000:abc/dev/*',
//   principalId 'u_1', context { userId, companyId, role }
it('con un token inválido lanza Unauthorized', …);
```

- [ ] **Paso 2: verlos fallar**

  Run: `npm test -w packages/auth`
  Expected: FAIL, porque los módulos todavía no existen.

- [ ] **Paso 3: implementarlo**

  - `jwt.guard.ts` y `decorators.ts` son envoltorios finos de `authenticate`. No llevan tests
    unitarios: los cubre la Tarea 8.
  - Ningún archivo con tests importa un archivo con decoradores.

- [ ] **Paso 4: verlos pasar**

  Run: `npm test -w packages/auth && npm run typecheck -w packages/auth`
  Expected: 15 tests pasan y el typecheck no da errores.

- [ ] **Paso 5: commit**

```bash
git add packages/auth package-lock.json
git commit -m "Add the auth package" \
  -m "ES256 access tokens, cookie reading, the Nest guard and the API Gateway authorizer."
```

---

### Tarea 4: el dominio de `accounts` (lógica pura)

**Archivos:**
- Crear:
  - `services/accounts/{package.json,tsconfig.json}`
  - `services/accounts/src/domain/{types.ts,hash.ts,session.ts,login.ts,refresh.ts,logout.ts,me.ts,fake-deps.ts}`
  - `services/accounts/src/api/cookies.ts`
- Test: `services/accounts/src/domain/{login,refresh,logout,me}.spec.ts` y
  `services/accounts/src/api/cookies.spec.ts`

**Interfaces:**
- **Consume:** `Principal` y `Role` (auth y contracts), `MeResponse` (contracts) y `HttpError`
  (lambda).
- **Produce** (en `domain/types.ts`):
  - `GoogleIdentity = { email: string; emailVerified: boolean; name: string }`
  - `EmailRecord = { companyId: string; userId: string }`
  - `UserRecord = { companyId: string; userId: string; email: string; name: string; role: Role }`
  - `RefreshRecord = { companyId: string; userId: string; expiresAt: number }`, con `expiresAt` en
    segundos epoch para el TTL de DynamoDB.
  - `IssuedSession = { accessToken: string; refreshToken: string }`
  - `interface Deps`, con estos miembros:
    - `verifyGoogleToken(idToken: string): Promise<GoogleIdentity>`
    - `getEmail(email: string): Promise<EmailRecord | undefined>`
    - `getUser(companyId: string, userId: string): Promise<UserRecord | undefined>`
    - `getUserWithCompany(companyId: string, userId: string): Promise<{ user: UserRecord; companyName: string } | undefined>`
    - `saveRefresh(hash: string, record: RefreshRecord): Promise<void>`
    - `getRefresh(hash: string): Promise<RefreshRecord | undefined>`
    - `rotateRefresh(oldHash: string, newHash: string, record: RefreshRecord): Promise<boolean>`
    - `deleteRefresh(hash: string): Promise<void>`
    - `signAccessToken(principal: Principal): Promise<string>`
    - `nowSeconds(): number`
    - `newToken(): string`
- **Produce** (funciones y constantes):
  - `REFRESH_TTL_SECONDS = 604800`;
  - `hashToken(token: string): string`, que es el sha256 en hexadecimal;
  - `issueSession(user: UserRecord, deps: Deps): Promise<IssuedSession>`;
  - `loginWithGoogle(idToken: string, deps: Deps): Promise<IssuedSession>`;
  - `refreshSession(refreshToken: string | undefined, deps: Deps): Promise<IssuedSession>`;
  - `logout(refreshToken: string | undefined, deps: Deps): Promise<void>`;
  - `getMe(principal: Principal, deps: Deps): Promise<MeResponse>`;
  - `type CookieOptions = { secure: boolean; pathPrefix: string }`;
  - `sessionCookies(session: IssuedSession, options: CookieOptions): string[]`;
  - `clearedCookies(options: CookieOptions): string[]`.

`fake-deps.ts` (solo para tests): `fakeDeps(overrides?)`. Usa una tabla en memoria, un firmador que
devuelve `signed:<userId>:<companyId>:<role>`, `nowSeconds() = 1_000_000` y tokens `t1`, `t2`, … en
orden.

`package.json` de `accounts`:
- dependencias: los tres paquetes; `@nestjs/*@^11.2.12`; `reflect-metadata`; `rxjs`;
  `@aws-sdk/client-dynamodb`; `@aws-sdk/lib-dynamodb`; `google-auth-library@^11.4.0`;
  `ulid@^3.0.2`; `zod`; `@types/aws-lambda`;
- scripts: `typecheck`, `test`, `test:int` y `build` (`node ../../scripts/build-lambdas.mjs accounts`).

- [ ] **Paso 1: los tests**

```ts
// login.spec.ts
it('entra con un email que existe: sesión con su empresa y su rol', …);
//   accessToken 'signed:u_1:acme:admin'; saveRefresh(hashToken('t1'), { companyId: 'acme', userId: 'u_1', expiresAt: 1_604_800 })
it('normaliza el email: Ana@Acme.COM entra como ana@acme.com', …);
it('email sin verificar: 403 email-not-verified, sin buscar el email', …);
it('email sin cuenta: 403 not-invited', …);

// refresh.spec.ts
it('rota: guarda el nuevo, borra el viejo y firma con el rol actual', …);
//   el usuario pasó a 'member' → accessToken 'signed:u_1:acme:member'
it('sin cookie: 401 no-refresh', …);
it('token desconocido: 401 invalid-refresh', …);
it('token caducado (expiresAt <= now): 401 invalid-refresh', …);
it('usuario eliminado: 401 user-removed y borra el refresh', …);
it('si la rotación pierde la carrera (rotateRefresh false): 401 invalid-refresh', …);

// logout.spec.ts
it('borra el refresh que llega', …);
it('sin cookie no falla', …);

// me.spec.ts
it('devuelve el perfil con el nombre de la empresa', …);   // MeResponse.parse(resultado) no lanza
it('usuario eliminado: 401 user-removed', …);

// cookies.spec.ts, con { secure: false, pathPrefix: '/api' }
expect(sessionCookies({ accessToken: 'A', refreshToken: 'R' }, opts)).toEqual([
  'session=A; Path=/; Max-Age=900; HttpOnly; SameSite=Strict',
  'refresh=R; Path=/api/auth/refresh; Max-Age=604800; HttpOnly; SameSite=Strict',
]);
it('con secure añade "; Secure" a las dos', …);
expect(clearedCookies(opts)).toEqual([
  'session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict',
  'refresh=; Path=/api/auth/refresh; Max-Age=0; HttpOnly; SameSite=Strict',
]);
```

- [ ] **Paso 2: verlos fallar**

  Run: `npm test -w services/accounts`
  Expected: FAIL, porque los módulos no existen.

- [ ] **Paso 3: implementarlo**

  - `issueSession`:
    1. crea un token con `newToken()`;
    2. guarda `saveRefresh(hashToken(token), { companyId, userId, expiresAt: now + REFRESH_TTL_SECONDS })`;
    3. firma el JWT con `{ userId, companyId, role }`.
  - `refreshSession`:
    1. comprueba el token y su ficha;
    2. comprueba que el usuario sigue en la empresa;
    3. rota a un token nuevo, que caduca dentro de 7 días contados desde ahora;
    4. firma el JWT con el rol que el usuario tiene **ahora**.
  - Errores: siempre `HttpError` con los códigos de los tests.

- [ ] **Paso 4: verlos pasar**

  Run: `npm test -w services/accounts && npm run typecheck -w services/accounts`
  Expected: 17 tests pasan y el typecheck no da errores.

- [ ] **Paso 5: commit**

```bash
git add services/accounts package-lock.json
git commit -m "Add the accounts domain: login, refresh, logout and me" \
  -m "Pure functions with injected dependencies; cookies built in one place."
```

---

### Tarea 5: el almacén de `accounts`, el verificador de Google y `create-company`

**Archivos:**
- Crear:
  - `services/accounts/src/store/accounts-store.ts`
  - `services/accounts/src/google.ts`
  - `services/accounts/scripts/create-company.ts`
- Test: `services/accounts/test/store.int.spec.ts` y `services/accounts/src/google.spec.ts`

**Interfaces:**
- **Consume:** las firmas de `Deps` (Tarea 4) y `HttpError`.
- **Produce:**
  - `createAccountsStore(doc: DynamoDBDocumentClient, tableName: string)`, que implementa
    `getEmail`, `getUser`, `getUserWithCompany`, `saveRefresh`, `getRefresh`, `rotateRefresh` y
    `deleteRefresh` de `Deps`, más
    `createCompany(input: { companyId: string; companyName: string; adminEmail: string; adminName: string }): Promise<{ userId: string }>`.
  - `createGoogleVerifier(clientId: string): (idToken: string) => Promise<GoogleIdentity>`.
  - `create-company.ts <companyId> <companyName> <adminEmail> <adminName>`, que lee `TABLE_NAME` y
    `AWS_ENDPOINT_URL` del entorno e imprime el `userId`.

**Ítems**, exactamente como en el diseño, con `type` en cada uno:

| PK | SK | type | Datos |
|---|---|---|---|
| `COMPANY#<id>` | `PROFILE` | `company` | `name`, `createdAt` |
| `COMPANY#<id>` | `USER#<userId>` | `user` | `email`, `name`, `role` |
| `EMAIL#<email en minúsculas>` | `EMAIL` | `email` | `companyId`, `userId`, `role` |
| `REFRESH#<hash>` | `REFRESH` | `refresh` | `companyId`, `userId`, `expiresAt` |

- **`userId`:** `'u_' + ulid()`.
- **`createCompany`:** una sola transacción con tres `Put`. `PROFILE` y `EMAIL` llevan la condición
  `attribute_not_exists(PK)`, y el `admin` tiene `role: 'admin'`. Si la transacción se cancela,
  lanza `HttpError(409, 'email-taken' | 'company-exists', …)` según cuál fue la condición que falló
  en `CancellationReasons`.
- **`rotateRefresh`:** una transacción con un `Delete` del viejo (condición
  `attribute_exists(PK)`) y un `Put` del nuevo. Si la condición falla, devuelve `false`.
- **`getUserWithCompany`:** un solo `BatchGet` que trae `USER#` y `PROFILE`.
- **`createGoogleVerifier`:** llama a `OAuth2Client.verifyIdToken({ idToken, audience: clientId })`.
  Si falla, lanza `HttpError(401, 'invalid-google-token', …)`. El email sale en minúsculas.

- [ ] **Paso 1: levantar el LocalStack de ensayo**

  Run, en `/home/javier/answertrail`:
  `LOCALSTACK_PORT=4567 docker compose -p answertrail-rehearsal --env-file /home/javier/aws-terraform-nestjs/.env up -d --wait`
  Expected: el contenedor queda `healthy`, y `curl -s http://localhost:4567/_localstack/health`
  responde JSON.

- [ ] **Paso 2: los tests**

```ts
// google.spec.ts (no sale a internet: un token malformado falla antes de bajar certificados)
it('un token basura: 401 invalid-google-token', async () => {
  await expect(createGoogleVerifier('cid')('basura')).rejects.toMatchObject({ status: 401, code: 'invalid-google-token' });
});

// test/store.int.spec.ts: crea en beforeAll su propia tabla `answertrail-accounts-it-<timestamp>`
// (PK y SK de tipo S, PAY_PER_REQUEST) contra LOCALSTACK_URL, y la borra en afterAll
it('createCompany crea empresa, admin y ficha de email en minúsculas', …);
//   adminEmail 'Ana@Acme.com' → getEmail('ana@acme.com') = { companyId, userId };
//   getUserWithCompany → companyName 'Acme', role 'admin'
it('un email repetido: 409 email-taken, sin dejar la segunda empresa a medias', …);
it('rotateRefresh: el viejo desaparece y el nuevo existe', …);
it('rotateRefresh dos veces con el mismo token viejo: la segunda devuelve false', …);
it('deleteRefresh se puede repetir', …);
```

- [ ] **Paso 3: verlos fallar**

  Run: `npm test -w services/accounts`, y después
  `LOCALSTACK_URL=http://localhost:4567 npm run test:int -w services/accounts`
  Expected: los dos fallan, porque no existen el almacén ni el verificador.

- [ ] **Paso 4: implementarlo**

  Implementa el almacén, el verificador y el script. El script valida sus argumentos con zod:
  `companyId` debe cumplir `^[a-z0-9-]{3,40}$`, y el email debe ser `z.email()`.

- [ ] **Paso 5: verlos pasar**

  Run: `npm test -w services/accounts && LOCALSTACK_URL=http://localhost:4567 npm run test:int -w services/accounts`
  Expected: pasan los 18 unitarios y los 5 de integración.

- [ ] **Paso 6: commit**

```bash
git add services/accounts package-lock.json
git commit -m "Store accounts data in DynamoDB" \
  -m "Company, user, email and refresh items, with transactions for creation and token rotation."
```

---

### Tarea 6: la API y el authorizer de `accounts` en Lambda, y el empaquetado

**Archivos:**
- Crear:
  - `services/accounts/src/config.ts`
  - `services/accounts/src/api/{deps.ts,guard.ts,app.module.ts,auth.controller.ts,me.controller.ts}`
  - `services/accounts/src/handlers/{api.ts,authorizer.ts}`
  - `scripts/build-lambdas.mjs`
- Test: `services/accounts/test/bundle.int.spec.ts`

**Interfaces:**
- **Consume:** todo lo de las Tareas 2 a 5.
- **Produce:**
  - **Configuración (`src/config.ts`):** `AccountsConfig = z.object({ TABLE_NAME, JWT_PRIVATE_KEY_PARAM, JWT_PUBLIC_KEY_PARAM, GOOGLE_CLIENT_ID: z.string(), COOKIE_SECURE: z.stringbool(), COOKIE_PATH_PREFIX: z.string().default('/api') })`
    y `AuthorizerConfig = z.object({ JWT_PUBLIC_KEY_PARAM: z.string() })`.
  - **Dependencias (`src/api/deps.ts`):**
    `getDeps(): Promise<Deps & { verifyAccessToken: Verify; cookieOptions: CookieOptions }>`.
    Se construye una sola vez: lee la configuración, las dos claves de SSM (la privada descifrada)
    y crea el almacén, el firmador, el verificador y el verificador de Google.
  - **Guard (`src/api/guard.ts`):**
    `export const JwtGuard = createJwtGuard(async () => (await getDeps()).verifyAccessToken)`.
  - **Rutas:**

    | Ruta | Respuesta | Qué hace |
    |---|---|---|
    | `POST /auth/google` | 204 | cuerpo `ZodPipe(GoogleLoginBody)`, hace login y pone las cookies con `sessionCookies` |
    | `POST /auth/refresh` | 204 | lee la cookie `refresh` y pone cookies nuevas; con un `HttpError` 401, pone las de `clearedCookies` y relanza el error |
    | `POST /auth/logout` | 204 | hace logout y pone las de `clearedCookies` |
    | `GET /me` | 200 | con `@UseGuards(JwtGuard)`, devuelve `getMe(@CurrentUser())` |

    Las cookies se escriben con `@Res({ passthrough: true })` y `res.setHeader('Set-Cookie', [...])`.
    Ningún controller recibe nada por el constructor.
  - **Handlers:**
    - `handlers/api.ts`: `export const handler = createNestHandler(AppModule)`.
    - `handlers/authorizer.ts`: la clave pública se lee una vez por contenedor, y el handler llama a
      `authorizeRequest(event, verify)`.
  - **Empaquetado:** `node scripts/build-lambdas.mjs <servicio>` vacía `services/<servicio>/dist` y
    empaqueta cada archivo `src/handlers/<nombre>.ts` en `dist/<nombre>/index.js`, con su `.map`.
    Opciones de esbuild:
    - `bundle: true`, `platform: 'node'`, `target: 'node24'`, `format: 'cjs'`, `sourcemap: true`;
    - `external`: `@nestjs/microservices`, `@nestjs/websockets`,
      `@nestjs/microservices/microservices-module`, `@nestjs/websockets/socket-module`,
      `class-transformer`, `class-transformer/storage` y `class-validator`.

    Esos módulos son opcionales: Nest los carga dentro de un `try` y aquí no los usamos.

- [ ] **Paso 1: el test del bundle** (no necesita LocalStack; está en `test/` porque usa el
  resultado del build)

```ts
// bundle.int.spec.ts: antes del require, define las variables de AccountsConfig con valores de
// mentira y AWS_ENDPOINT_URL = 'http://127.0.0.1:1', así nada llega a ninguna parte.
// Después carga dist/api/index.js con createRequire.
it('GET /me sin cookie: 401 { code: "unauthorized" }', …);
it('POST /auth/google con {}: 400 { code: "invalid-body" }', …);
// evento mínimo de API Gateway REST: httpMethod, path, headers, multiValueHeaders, body,
// isBase64Encoded y requestContext (con identity.sourceIp y stage 'dev')
```

- [ ] **Paso 2: verlo fallar**

  Run: `npm run build -w services/accounts`
  Expected: FAIL, porque faltan `src/handlers/*.ts`.

- [ ] **Paso 3: implementarlo**

  Implementa la configuración, las dependencias, el guard, los controllers, los handlers y el
  script de build.

- [ ] **Paso 4: build y test del bundle**

  Run: `npm run build -w services/accounts && npx vitest run services/accounts/test/bundle.int.spec.ts`
  Expected:
  - existen `services/accounts/dist/api/index.js` y `dist/authorizer/index.js`;
  - pasan los 2 tests.

  Si esbuild se queja de otro import opcional de Nest, añádelo a `external` y anótalo como
  decisión.

- [ ] **Paso 5: commit**

```bash
git add services/accounts scripts/build-lambdas.mjs package-lock.json
git commit -m "Serve the accounts API and authorizer from Lambda" \
  -m "Nest controllers without constructor injection, bundled per handler with esbuild."
```

---

### Tarea 7: Terraform y scripts (el módulo `lambda`, `infra/shared` y la infra de `accounts`)

**Archivos:**
- Crear:
  - `infra/modules/lambda/{versions.tf,variables.tf,main.tf,outputs.tf}`
  - `infra/shared/{providers.tf,variables.tf,api.tf,outputs.tf}`
  - `services/accounts/infra/{providers.tf,variables.tf,table.tf,lambdas.tf,outputs.tf}`
  - `scripts/{lib.sh,deploy.sh,secrets.sh,create-company.sh,dev.sh}`

**Interfaces:**
- **Consume:** `services/accounts/dist/{api,authorizer}` (Tarea 6) y `create-company.ts` (Tarea 5).
- **Produce:**
  - **Módulo `lambda`:**
    - entradas: `name`, `source_dir`, `environment` (`map(string)`, por defecto `{}`),
      `policy_statements` (`list(object({ actions = list(string), resources = list(string) }))`,
      por defecto `[]`), `timeout = 10` y `memory_size = 256`;
    - salidas: `function_name`, `arn` e `invoke_arn`.
  - **`infra/shared`:** la salida `api_url`. Los servicios encuentran el API por su nombre, así que
    no hace falta exportar nada más.
  - **Scripts:** `deploy.sh <shared|servicio> <dev|prod>` y `create-company.sh <env> …`, que se
    usan en adelante.

**Detalles que no se dejan a criterio:**

- **Endpoints (`providers.tf`):**
  - Las endpoints del proveedor AWS salen de `var.localstack_url`, con valor por defecto
    `http://localhost:4566`: `apigateway`, `dynamodb`, `iam`, `lambda`, `logs`, `s3`, `ssm` y `sts`.
  - Credenciales `test`/`test`, con las opciones `skip_*` y `s3_use_path_style` del importador.
  - El **backend S3 no lleva endpoint:** lo toma de `AWS_ENDPOINT_URL_S3`, que exporta `lib.sh`.
    Está comprobado con Terraform 1.14. Sin esa variable, `init` falla en lugar de escribir en otro
    sitio.
  - Las keys del backend son `answertrail/shared/terraform.tfstate` y
    `answertrail/accounts/terraform.tfstate`, con `use_lockfile = true` y el bucket
    `terraform-state`.
- **Módulo `lambda`:**
  - `archive_file` del proveedor `hashicorp/archive`, desde `source_dir` hasta
    `${path.root}/.build/${var.name}.zip`;
  - un rol con permiso de logs más `policy_statements`;
  - un log group `/aws/lambda/<name>` con retención de 14 días;
  - la función: `runtime = "nodejs24.x"`, `handler = "index.handler"`, `source_code_hash` desde el
    zip, y las variables de entorno unidas con `NODE_OPTIONS = "--enable-source-maps"`.
- **`infra/shared/api.tf`:**
  - **El API:** `aws_api_gateway_rest_api` `answertrail-${terraform.workspace}`, con la
    `precondition` de que el workspace sea `dev` o `prod`, como en el importador.
  - **Las rutas:**
    `locals.routes = { auth = { service = "accounts", public = true }, me = { service = "accounts", public = false } }`.
    Por cada prefijo hay:
    - un recurso `/<prefijo>` y otro `/<prefijo>/{proxy+}`, los dos con `ANY`;
    - una integración `AWS_PROXY` hacia `answertrail-<service>-api-<env>`, construida por nombre
      con `data.aws_caller_identity`;
    - `authorization`: `NONE` si `public`; si no, `CUSTOM` con el authorizer.
  - **El authorizer:** `jwt`, de tipo `REQUEST`, hacia `answertrail-accounts-authorizer-<env>`, con
    `identity_source = "method.request.header.Cookie"` y `authorizer_result_ttl_in_seconds = 0`.
    El Bearer de los sistemas se revisa en el paso 7.
  - **El despliegue:** un `aws_api_gateway_deployment` cuyo `triggers` hashea `local.routes`, los
    ids de las integraciones y el id del authorizer, con `create_before_destroy`. El stage se llama
    como el workspace.
  - **La salida `api_url`:** `"${var.localstack_url}/_aws/execute-api/${id}/${stage}"`. Es el
    formato por ruta de LocalStack: no depende del puerto ni de la cabecera `Host`, que es lo que
    necesita el proxy.
- **`services/accounts/infra`:**
  - **La tabla:** `answertrail-accounts-<env>`, con `PK`/`SK` de tipo `S`, `PAY_PER_REQUEST` y TTL
    sobre `expiresAt`.
  - **Las Lambdas:** módulos `api` y `authorizer` (128 MB y 5 s para el authorizer).
    - Variables de entorno de `api`: `TABLE_NAME`, `JWT_PRIVATE_KEY_PARAM` y
      `JWT_PUBLIC_KEY_PARAM` (`/answertrail/<env>/jwt/private-key` y `…/public-key`),
      `GOOGLE_CLIENT_ID`, `COOKIE_SECURE` y `COOKIE_PATH_PREFIX`, y además
      `POWERTOOLS_SERVICE_NAME = "accounts"`.
    - El authorizer solo recibe `JWT_PUBLIC_KEY_PARAM`.
    - Variables de Terraform: `google_client_id` (sin valor por defecto), `cookie_secure = false` y
      `cookie_path_prefix = "/api"`.
  - **Permisos:**
    - `api`: `dynamodb:GetItem`, `PutItem`, `DeleteItem`, `BatchGetItem` y `TransactWriteItems`
      sobre la tabla; `ssm:GetParameter` sobre `…/jwt/*`; y `kms:Decrypt` con la condición
      `kms:ViaService = ssm.us-east-1.amazonaws.com`.
    - El authorizer: solo `ssm:GetParameter` sobre la clave pública.
  - **`aws_lambda_permission`:**
    - para `api`, con `source_arn = "${execution_arn}/*/*"`;
    - para el authorizer, con `source_arn = "${execution_arn}/authorizers/*"`;
    - los dos con statement ids propios (`AllowApiGatewayInvoke`). Nunca los `FunctionURL*`.
    - El API se encuentra con `data "aws_api_gateway_rest_api"`, por nombre.
- **Scripts** (bash con `set -euo pipefail` y comentarios en español):
  - **`lib.sh`:**
    1. guarda el `LOCALSTACK_URL` del shell antes de cargar `.env`, así el shell manda;
    2. carga `.env`, si existe, con `set -a`;
    3. fija `LOCALSTACK_URL=${guardado:-${LOCALSTACK_URL:-http://localhost:4566}}`;
    4. exporta las credenciales `test`, `AWS_ENDPOINT_URL_S3`, `TF_VAR_localstack_url` y
       `TF_VAR_google_client_id` (de `GOOGLE_CLIENT_ID`);
    5. **imprime `Destino: <url>` por stderr;**
    6. define `aws_local`, `check_env`, `ensure_state_bucket` y `stack_dir`. Esta última devuelve
       `infra/shared` para `shared` y `services/<x>/infra` para un servicio.
  - **`deploy.sh <stack> <env>`:**
    1. comprueba el entorno y el bucket del state;
    2. si el stack es un servicio, ejecuta antes `build-lambdas.mjs`;
    3. ejecuta `terraform init -input=false -reconfigure`, `workspace select -or-create`,
       `plan -out=tfplan` y `apply tfplan`.
  - **`secrets.sh <env>`:**
    - crea las claves JWT solo si no existen, con `openssl ecparam -name prime256v1` → `pkcs8 -topk8 -nocrypt`
      y `ec -pubout`;
    - las sube con `put-parameter` (la privada como `SecureString` y la pública como `String`)
      usando `file://`, y borra los temporales con `trap`;
    - **nunca rota claves que ya existen.**
  - **`create-company.sh <env> <id> <nombre> <email> <nombre admin>`:** ejecuta
    `npx tsx services/accounts/scripts/create-company.ts`, con
    `TABLE_NAME=answertrail-accounts-<env>` y `AWS_ENDPOINT_URL=$LOCALSTACK_URL`.
  - **`dev.sh [env]`:**
    1. `docker compose up -d --wait`;
    2. `secrets.sh`;
    3. `deploy.sh shared`;
    4. `deploy.sh accounts`;
    5. imprime los siguientes pasos: `create-company.sh` y `web-dev.sh`.

- [ ] **Paso 1: escribir los `.tf` y comprobarlos en seco**

  Run: `terraform fmt -check -recursive infra services/accounts/infra`, y después
  `terraform -chdir=infra/shared init -backend=false && terraform -chdir=infra/shared validate`
  (lo mismo en `services/accounts/infra`).
  Expected: `fmt` sin cambios y `Success! The configuration is valid.` en los dos.

- [ ] **Paso 2: escribir los scripts y desplegar en el ensayo**

  Run (cada comando con `LOCALSTACK_URL=http://localhost:4567` y `GOOGLE_CLIENT_ID=rehearsal`):
  `bash scripts/secrets.sh dev`, después `bash scripts/deploy.sh shared dev` y después
  `bash scripts/deploy.sh accounts dev`.
  Expected:
  - cada script imprime `Destino: http://localhost:4567`;
  - los dos `apply` terminan con `Apply complete!`.

  Si `apply` de `shared` falla porque las Lambdas todavía no existen, despliega primero `accounts`
  sin las `aws_lambda_permission` y anótalo como decisión: el orden de `dev.sh` cambia.

- [ ] **Paso 3: idempotencia**

  Run: repite `secrets.sh dev` y los dos `deploy.sh`.
  Expected:
  - `secrets.sh` dice que las claves ya existen;
  - los dos `plan` muestran `No changes. Your infrastructure matches the configuration.`

- [ ] **Paso 4: crear la empresa de prueba**

  Run: `bash scripts/create-company.sh dev acme "Acme" ana@acme.com "Ana"` (con las mismas
  variables), y después repítelo.
  Expected: la primera vez imprime un `userId` (`u_…`); la segunda falla con `409 email-taken`.

- [ ] **Paso 5: la URL de la API**

  Run: `terraform -chdir=infra/shared output -raw api_url`, después de
  `terraform -chdir=infra/shared workspace select dev` y con las mismas variables.
  Expected: `http://localhost:4567/_aws/execute-api/<id>/dev`.

- [ ] **Paso 6: commit**

```bash
git add infra services/accounts/infra scripts
git commit -m "Deploy accounts behind the shared API Gateway" \
  -m "Lambda module, one proxy route per prefix, the accounts table and the setup scripts."
```

---

### Tarea 8: pruebas de integración de la API (cookies y refresh a través de API Gateway)

**Archivos:**
- Test: `services/accounts/test/api.int.spec.ts`

**Interfaces:**
- **Consume:** el stack desplegado (Tarea 7), `createAccountsStore` (para preparar datos),
  `createAccessTokenSigner` (con la clave privada leída de SSM) y `MeResponse`.
- **Entorno:** `LOCALSTACK_URL`, `API_BASE` (la URL del API Gateway, o `<web>/api` con el proxy) y
  `ENV_NAME = 'dev'`.

`beforeAll`:
1. crea con `createCompany` una empresa `it-<timestamp>` con un admin `it-<timestamp>@example.com`;
2. firma un JWT para ese usuario;
3. guarda un refresh con `saveRefresh(hashToken(r), { …, expiresAt: ahora + 604800 })`.

Las cookies se envían a mano en la cabecera `Cookie`. Las `Set-Cookie` se leen con
`res.headers.getSetCookie()`.

- [ ] **Paso 1: los tests**

```ts
it('GET /me sin cookie: 401 { code: "unauthorized" }', …);
it('GET /me con session: 200 con el perfil', …);            // MeResponse.parse y companyName correcto
it('POST /auth/refresh rota: 204 y dos Set-Cookie con sus atributos', …);
//   /^session=[^;]+; Path=\/; Max-Age=900; HttpOnly; SameSite=Strict$/
//   /^refresh=[^;]+; Path=\/api\/auth\/refresh; Max-Age=604800; HttpOnly; SameSite=Strict$/
it('reusar el refresh viejo: 401 y las cookies borradas (Max-Age=0)', …);
it('usuario eliminado (se borra su USER#): el refresh da 401 user-removed', …);
it('POST /auth/logout: 204, cookies borradas, y ese refresh ya no sirve', …);
it('POST /auth/google con un token basura: 401 invalid-google-token', …);
it('el authorizer desplegado permite un token válido y rechaza uno falso', …);
//   InvokeCommand contra answertrail-accounts-authorizer-dev, porque LocalStack no lo ejecuta en el API Gateway
```

- [ ] **Paso 2: ejecutarlos contra el API Gateway del ensayo**

  Run: `LOCALSTACK_URL=http://localhost:4567 API_BASE=<api_url> npm run test:int -w services/accounts`
  Expected: los 15 tests de integración pasan (5 del almacén, 2 del bundle y 8 de la API).

  Esto confirma el punto "por comprobar" del diseño: API Gateway deja pasar `Set-Cookie` y
  `Cookie`.

  Si fallan solo por la URL `_aws/execute-api`, cambia la salida `api_url` al formato del
  importador, `http://<id>.execute-api.localhost.localstack.cloud:<puerto>/<stage>`, y anótalo como
  decisión.

- [ ] **Paso 3: commit**

```bash
git add services/accounts/test
git commit -m "Test cookies and refresh through API Gateway" \
  -m "Integration suite for /me, refresh rotation, removed users, logout and the authorizer."
```

---

### Tarea 9: la web (login con Google, sesión y proxy)

**Archivos:**
- Crear:
  - `web/{package.json,tsconfig.json,next.config.ts,postcss.config.mjs,components.json}`
  - `web/src/app/{layout.tsx,globals.css,login/page.tsx,(app)/layout.tsx,(app)/page.tsx}`
  - `web/src/providers/providers.tsx`
  - `web/src/lib/api.ts`
  - `web/src/features/auth/{services/auth.ts,hooks/use-me.ts,components/login-page.tsx,components/session-gate.tsx,components/home.tsx}`
  - `web/src/components/ui/{button.tsx,card.tsx}`, generados con shadcn
  - `scripts/web-dev.sh`
- Test: `web/src/lib/api.spec.ts`

**Interfaces:**
- **Consume:** `GoogleLoginBody`, `MeResponse` y `ErrorResponse` (contracts), y la API (Tareas 6
  y 7).
- **Produce (en `lib/api.ts`):**
  - `class ApiError extends Error { constructor(readonly status: number, readonly code: string) }`
    y `class UnauthorizedError extends ApiError`;
  - `api<T = void>(path: string, options?: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown; schema?: z.ZodType<T> }): Promise<T>`,
    con base `'/api'` y `credentials: 'include'`;
  - el resto de las features reutiliza `api()`.

**Detalles:**

- **`next.config.ts`:**
  - En `next dev` (`NODE_ENV === 'development'`):
    - `rewrites: [{ source: '/api/:path*', destination: \`${API_URL}/:path*\` }]`;
    - `transpilePackages: ['@answertrail/contracts']`;
    - si falta `API_URL`, falla con un mensaje claro.
  - Al compilar: `output: 'export'`, `images: { unoptimized: true }` y el mismo
    `transpilePackages`, sin `rewrites`, porque no conviven con `export`.
- **El refresco, en un solo vuelo:**
  1. ante un 401 de una ruta que **no** empieza por `/auth/`, comparte una única promesa de
     `POST /api/auth/refresh` entre todas las peticiones que estén esperando;
  2. si el refresco responde 204, repite **una** vez la petición original;
  3. si no, lanza `UnauthorizedError`.

  Las rutas `/auth/*` nunca disparan un refresco.
- **Los errores:** un cuerpo de error se valida con `ErrorResponse` y da un
  `ApiError(status, code)`.
- **`features/auth`:**
  - **Servicios:** `loginWithGoogle(idToken)` (valida antes con `GoogleLoginBody.parse`),
    `getMe()` y `logout()`.
  - **`useMe()`:** `useQuery({ queryKey: ['me'], queryFn: getMe, retry: false })`.
  - **`LoginPage`:** el botón `GoogleLogin` de `@react-oauth/google`. Con un login correcto,
    invalida `['me']` y lleva a `/`. Los mensajes de error:
    - `not-invited`: "Tu email no tiene acceso a ninguna empresa. Pide una invitación."
    - `email-not-verified`: "Tu cuenta de Google no tiene el email verificado."
    - cualquier otro: "No pudimos iniciar sesión. Inténtalo de nuevo."
  - **`SessionGate`:** si `useMe` da `UnauthorizedError`, lleva a `/login`. Si no, muestra una
    cabecera con el nombre, la empresa y "Cerrar sesión".
  - **`Home`:** "Hola, {name} ({companyName})".
  - **Rutas:** finas, como en la skill del usuario.
- **`providers.tsx`:** `QueryClientProvider` y `GoogleOAuthProvider` con
  `process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID`.
- **`package.json`:**
  - dependencias: `next@16.5.1`, `react@19.3.1`, `react-dom@19.3.1`,
    `@tanstack/react-query@^5.108.7`, `@react-oauth/google@^0.13.5`, `zod` y
    `@answertrail/contracts`;
  - de desarrollo: `tailwindcss@^4.3.5`, `@tailwindcss/postcss@^4.3.5` y `@types/react*@^19`;
  - scripts: `dev`, `build`, `typecheck` y `test` (`vitest run --dir src`).
- **shadcn:** `npx shadcn@latest init`, aceptando los valores por defecto con Tailwind 4, y después
  `npx shadcn@latest add button card`.
- **`scripts/web-dev.sh [env]`:**
  - escribe `web/.env.development.local` con `API_URL` (la salida `api_url` de `infra/shared`) y
    `NEXT_PUBLIC_GOOGLE_CLIENT_ID` (de `.env`);
  - arranca `npm run dev -w web -- --port ${PORT:-3000}`.

- [ ] **Paso 1: los tests de `api.ts`**

  `fetch` se simula con `vi.stubGlobal`.

```ts
it('GET correcto: valida la respuesta con el esquema', …);
it('401 → refresca una vez y repite: devuelve los datos', …);
it('dos peticiones con 401 a la vez → un solo refresco y las dos resuelven', …); // fetch('/api/auth/refresh') llamado 1 vez
it('si el refresco falla → UnauthorizedError, sin bucle', …);
it('un 403 con { code: "not-invited" } → ApiError con code not-invited', …);
it('las rutas /auth/* no disparan refresco', …);
```

- [ ] **Paso 2: verlos fallar**

  Run: `npm test -w web`
  Expected: FAIL, porque no existe `src/lib/api.ts`.

- [ ] **Paso 3: implementar la web**

  Implementa la web y `web-dev.sh`.

- [ ] **Paso 4: tests, typecheck y build**

  Run: `npm test -w web && npm run typecheck -w web && npm run build -w web`
  Expected:
  - pasan los 6 tests;
  - el typecheck no da errores;
  - existe `web/out/index.html`.

- [ ] **Paso 5: la API a través del proxy**

  1. Arranca `PORT=3100 LOCALSTACK_URL=http://localhost:4567 bash scripts/web-dev.sh dev` en segundo
     plano.
  2. Run: `LOCALSTACK_URL=http://localhost:4567 API_BASE=http://localhost:3100/api npx vitest run services/accounts/test/api.int.spec.ts`
     Expected: pasan los 8 tests. Las cookies y las `Set-Cookie` cruzan el proxy de Next.
  3. Para el servidor por su PID.

  Si el proxy pierde las `Set-Cookie`, para y avisa al usuario: es el riesgo que este paso venía a
  descubrir.

- [ ] **Paso 6: commit**

```bash
git add web scripts/web-dev.sh package-lock.json
git commit -m "Add the web login with Google" \
  -m "Next.js with a dev proxy, a single-flight refresh on 401 and the session gate."
```

---

### Tarea 10: el CI

**Archivos:**
- Crear: `.github/workflows/{repo.yml,ci-service.yml,accounts.yml,shared.yml,web.yml}`

**Interfaces:**
- **Consume:** los scripts raíz (Tarea 1) y los `build` de los workspaces.
- **Produce:** `ci-service.yml`, un workflow reutilizable (`on: workflow_call`) con dos entradas
  opcionales, `workspace` e `infra` (strings, vacías por defecto). Los pasos siguientes lo
  reutilizan.

**Los workflows:**
- **`repo.yml`** (en cada `pull_request` y `push` a `main`):
  - `actions/checkout@v4`;
  - `actions/setup-node@v4` con Node 24 y caché de npm;
  - `npm ci` y `npm run check`.
- **`ci-service.yml`:**
  - si hay `workspace`: `npm ci` y `npm run build -w <workspace>`;
  - si hay `infra`: `hashicorp/setup-terraform@v3` (1.14.x), `terraform-linters/setup-tflint@v4`,
    `terraform fmt -check -recursive <infra>`, `terraform -chdir=<infra> init -backend=false`,
    `validate` y `tflint --chdir=<infra>`.
- **`accounts.yml`:**
  - paths: `services/accounts/**`, `packages/**`, `infra/modules/**`, `package-lock.json`, el
    propio archivo y `ci-service.yml`;
  - llama a `ci-service.yml` con `workspace: services/accounts` e `infra: services/accounts/infra`.
- **`shared.yml`:** paths `infra/shared/**` e `infra/modules/**`; `infra: infra/shared`.
- **`web.yml`:** paths `web/**` y `packages/contracts/**`; `workspace: web`.

Las pruebas de integración no corren en el CI de este paso, porque necesitan LocalStack con token.
Se ejecutan en el ensayo.

- [ ] **Paso 1: escribir los workflows**

- [ ] **Paso 2: ejecutarlos en local con act**

  Run: `act pull_request -W .github/workflows/repo.yml`, y después
  `act pull_request -W .github/workflows/accounts.yml`
  Expected: `Job succeeded` en los dos. Así tflint también se ejecuta, aunque no esté instalado
  en local.

- [ ] **Paso 3: commit**

```bash
git add .github
git commit -m "Run the quality checks and builds in CI" \
  -m "A reusable service workflow plus repo-wide checks for format, lint, types, tests, Knip and jscpd."
```

---

### Tarea 11: cerrar el paso (README, ADRs, apagar el ensayo y entregar)

**Archivos:**
- Modificar: `README.md`. Se añade la sección "Arrancar en local" y se cambia el "Estado" a "fase
  1, paso 1 de 7".
- Crear:
  - `docs/adr/0001-monorepo-y-paquetes-tecnicos.md`
  - `docs/adr/0002-auth-google-jwt-en-cookie.md`
  - `docs/adr/0003-vitest.md`
  - `docs/adr/0004-rutas-proxy-en-api-gateway.md`

  Cada ADR tiene tres secciones, Contexto, Decisión y Consecuencias, en 15 líneas como máximo, y
  enlaza a su apartado del diseño.

- [ ] **Paso 1: escribir el README y los ADRs**

- [ ] **Paso 2: la comprobación completa**

  Run: `npm run check`
  Expected: termina con código 0: formato, lint, tipos, tests, Knip y jscpd.

- [ ] **Paso 3: apagar el ensayo**

  Run: `docker compose -p answertrail-rehearsal down`
  Expected: el contenedor `answertrail-rehearsal-localstack-1` ya no aparece en `docker ps`.

- [ ] **Paso 4: commit**

```bash
git add README.md docs/adr
git commit -m "Document how to run step 1 and its decisions" \
  -m "README setup steps and ADRs for packages, auth, Vitest and API routes."
```

- [ ] **Paso 5: entregar al usuario lo que solo puede hacer él** (el login con Google necesita su
  cliente OAuth y su navegador)

  1. Crear `/home/javier/answertrail/.env` a partir de `.env.example`: su token de LocalStack y su
     `GOOGLE_CLIENT_ID`, de un cliente OAuth web con origen `http://localhost:3000`.
  2. Parar el LocalStack del importador si está en marcha, porque los dos usan el puerto 4566:
     `docker compose down` en `aws-terraform-nestjs`.
  3. `bash scripts/dev.sh`. Es él quien ejecuta Terraform.
  4. `bash scripts/create-company.sh dev <id> "<empresa>" <su email de Google> "<su nombre>"`.
  5. `bash scripts/web-dev.sh`, abrir `http://localhost:3000`, entrar con Google y ver
     "Hola, <nombre> (<empresa>)".
  6. **Comprobar el refresh a mano:** borrar la cookie `session` desde las herramientas del
     navegador y recargar. La página debe seguir dentro, porque el refresh pone una nueva.
  7. "Cerrar sesión" debe llevar a `/login`.
