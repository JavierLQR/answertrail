// Prueba el bundle del indexer ya construido (dist/indexer/index.js), tal como lo ejecutará Lambda:
// que carga (LangChain, Gemini y Pinecone empaquetados en CommonJS) y responde a un lote vacío. No
// necesita LocalStack.
//   npm run build -w services/answering && npx vitest run services/answering/test/bundle.int.spec.ts
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';

type Handler = (event: unknown) => Promise<unknown>;
let handler: Handler;

beforeAll(() => {
  Object.assign(process.env, {
    QUEUE_URL: 'http://127.0.0.1:1/000000000000/no-existe',
    DLQ_URL: 'http://127.0.0.1:1/000000000000/no-existe-dlq',
    EVENT_BUS_NAME: 'no-existe',
    DOCUMENTS_BUCKET: 'no-existe',
    GEMINI_API_KEY_PARAM: '/no/existe',
    PINECONE_API_KEY_PARAM: '/no/existe',
    PINECONE_INDEX: 'no-existe',
    AWS_ENDPOINT_URL: 'http://127.0.0.1:1',
    AWS_REGION: 'us-east-1',
  });
  handler = createRequire(import.meta.url)('../dist/indexer/index.js').handler;
});

describe('el bundle del indexer', () => {
  it('carga y responde a un lote vacío sin fallos', async () => {
    await expect(handler({ Records: [] })).resolves.toEqual({ batchItemFailures: [] });
  });

  it('no lleva Nest dentro', () => {
    const bundle = readFileSync(new URL('../dist/indexer/index.js', import.meta.url), 'utf8');
    expect(bundle).not.toContain('NestFactory');
  });
});
