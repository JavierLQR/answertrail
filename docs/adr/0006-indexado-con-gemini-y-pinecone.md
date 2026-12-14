# 0006 · Indexado con Gemini y Pinecone, en una cola con esperas de cuota

Fecha: 2026-12-13 · Estado: aceptada · Diseño: Enfoques 1 y 6; IA.

## Contexto

`answering` es dueño del índice: indexa y, más adelante, busca. La capa gratis de Gemini tiene una
cuota diaria, y un documento puede tardar más que lo que dura una petición. Pinecone y Gemini viven
fuera de LocalStack y necesitan claves que no todo el mundo tiene.

## Decisión

- **El indexer es un consumidor de cola** (`event-consumer`): `DocumentTextExtracted` y
  `DocumentDeleted` llegan a su cola SQS, de uno en uno.
- **Trozos de 1.000 caracteres con 150 de solape, página a página**, con ids `<documentId>#<n>` en
  el namespace de la empresa. Indexar dos veces reescribe los mismos ids, y borrar es listar por
  prefijo.
- **Embeddings `gemini-embedding-001` a 768 dimensiones** (por la API REST de Gemini: la clase de
  LangChain se traga los errores) y **el SDK oficial de Pinecone** (`@langchain/pinecone` solo
  admite el SDK 5).
- **La cuota diaria no es un fallo:** el indexer avisa con `waitingUntil`, esconde el mensaje una
  hora y lo intenta otra vez. La cola admite 30 intentos (un día de esperas).
- **Nada se queda colgado:**
  - un error permanente (no hay texto, faltan las claves) falla al momento;
  - otro error falla al tercer intento;
  - y cualquier cosa, al trigésimo.
  - Fallar es publicar `DocumentIndexFailed`, y `documents/indexed` deja el documento en "Falló"
    con el motivo.
- **Las claves van en SSM** (SecureString), las pone `scripts/secrets.sh` desde `.env` y nunca se
  imprimen. Sin ellas, todo despliega y el motivo lo dice.

## Consecuencias

- La tubería entera (S3, extractor, relay, bus, colas y las dos Lambdas) se prueba en LocalStack sin
  Gemini ni Pinecone; el camino con IA real se prueba cuando están las claves.
- Un documento grande puede tardar varios minutos; el avance sale en `DocumentIndexingProgress`
  (Pusher lo enseñará en el paso 5).
- Si se borra un documento mientras se indexa, el indexer borra los vectores que acaba de escribir.

## Cambios en el paso 4

- El límite por minuto de Gemini que no se pasa esperando ya no cuenta como error: el mensaje
  vuelve en un minuto.
- La entrega 30 ya no intenta indexar: publica `DocumentIndexFailed` ("se agotaron los intentos de
  indexarlo"). Un intento que muere por el timeout no llega a publicar el fallo, y sin esto el
  último dejaría el documento en "Indexando" para siempre.
