# AnswerTrail

Responde cuestionarios de seguridad con IA, citando la evidencia. Una empresa sube sus políticas
(PDF) y el cuestionario de su cliente (Excel o CSV): la IA responde cada pregunta con el documento y
la página de donde lo saca, y marca "por revisar" lo que no puede respaldar, en vez de inventar.

![Arquitectura de AnswerTrail](docs/architecture/architecture.svg)

## Qué hace

- **Documentos:** el PDF sube directo a S3, se extrae su texto por página y se indexa en Pinecone
  (embeddings de Gemini), separado por empresa.
- **Cuestionarios:** un agente de LangGraph busca, evalúa y responde cada pregunta con sus citas, y
  el avance llega en vivo a la web (Pusher).
- **Revisión:** una persona corrige lo que quedó por revisar, aprueba y descarga el Excel del
  cliente respondido. El sistema de la empresa recibe un webhook firmado y se lleva el Excel.
- **SaaS completo:** equipo con roles, llaves de API, planes con cuotas y pagos con Stripe (modo
  test), correos con Brevo e historial de quién hizo qué.

## Cómo está hecho

Nueve microservicios serverless que se hablan por eventos, desplegados con Terraform en LocalStack.
Cada uno tiene su tabla de DynamoDB, su Terraform y su CI; solo comparten los contratos de eventos.

| Servicio         | Se encarga de                                                     |
| ---------------- | ----------------------------------------------------------------- |
| `accounts`       | empresas, equipo, llaves de API y login (Google + JWT en cookie)  |
| `documents`      | los PDF y su texto                                                |
| `answering`      | el índice en Pinecone y la IA (LangGraph + Gemini)                |
| `questionnaires` | cuestionarios, respuestas y el Excel exportado                    |
| `notifications`  | webhooks firmados y avisos en vivo                                |
| `emails`         | correos con Brevo                                                 |
| `usage`          | cuotas por plan: una saga reserva el cupo antes de responder      |
| `billing`        | suscripciones y pagos con Stripe                                  |
| `audit`          | el historial de actividad                                         |

- **Eventos:** EventBridge, con una cola SQS y su DLQ por consumidor, que es idempotente.
- **Outbox:** los cambios de cada tabla salen al bus desde su DynamoDB Stream.
- **Stack:** TypeScript, NestJS 11 en Lambda, Next.js 16, DynamoDB, S3, Terraform, LocalStack,
  LangChain.js y LangGraph.js, Gemini, Pinecone, Pusher, Stripe, Vitest y GitHub Actions.

El diseño completo está en [docs/design](docs/design/2026-12-13-answertrail.md), y cada decisión,
en [docs/adr](docs/adr).

## Probarlo en local

Necesitas Docker, Node 24, Terraform ≥ 1.10, la CLI de AWS y un token de LocalStack.

```bash
cp .env.example .env   # LOCALSTACK_AUTH_TOKEN y GOOGLE_CLIENT_ID; las demás claves son opcionales
npm install
npm run up             # LocalStack en el 4566 y los nueve servicios
npm run company -- dev <id> "<empresa>" <tu email> "<tu nombre>"
npm run web            # http://localhost:3000, entras con Google
```

Sube `docs/ejemplos/politica-de-seguridad.pdf` en "Documentos" y, cuando esté listo,
`docs/ejemplos/cuestionario-de-seguridad.xlsx` en "Cuestionarios". Sin las claves de Gemini y
Pinecone, las preguntas quedan "por revisar": `.env.example` explica cada clave, y todas las
opcionales tienen capa gratis.

- **Pagos:** con las claves de prueba de Stripe, `bash scripts/stripe-setup.sh` una vez y
  `bash scripts/stripe-listen.sh` mientras pruebas. Sin ellas, cambia el plan a mano:
  `bash scripts/set-plan.sh dev <id> pro`.
- **Tests:** `npm run check` (formato, lint, tipos, tests, Knip y jscpd) y
  `npm run test:int -- <servicio>` contra el LocalStack desplegado.

## Integrar un sistema

- **Llave de API** (Ajustes → Llaves de API): se cambia por un JWT con `POST /auth/token` y sirve
  para listar y exportar los cuestionarios aprobados
  ([ADR 0010](docs/adr/0010-roles-y-llaves-de-api.md)).
- **Webhook** (Ajustes → Webhook): cada aprobación llega firmada con
  [Standard Webhooks](https://www.standardwebhooks.com) y se reintenta si no responde
  ([ADR 0011](docs/adr/0011-webhooks-firmados.md)). Un cliente de ejemplo:
  [acme-webhooks](https://github.com/JavierLQR/acme-webhooks).

## Estructura

```
answertrail/
├── services/   un microservicio por carpeta: src, test e infra (Terraform)
├── packages/   contracts, auth, lambda y testing (solo lo técnico)
├── infra/      shared (API Gateway, bus y web) y los módulos de Terraform
├── web/        Next.js
├── docs/       diseño, planes, ADRs, ejemplos y el diagrama
└── scripts/    arrancar, desplegar y probar
```

El diagrama se genera con `python3 docs/architecture/diagram.py`, que solo usa la librería estándar.
