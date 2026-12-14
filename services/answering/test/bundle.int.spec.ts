// Prueba los bundles del indexer y del answerer ya construidos (dist/<handler>/index.js), tal como los
// ejecutará Lambda: que cargan (LangChain, LangGraph y Pinecone empaquetados en CommonJS) y responden a
// un lote vacío. No necesita LocalStack.
//   npm run build -w services/answering && npx vitest run services/answering/test/bundle.int.spec.ts
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';

type Handler = (event: unknown) => Promise<unknown>;
const load = (name: string): Handler =>
  createRequire(import.meta.url)(`../dist/${name}/index.js`).handler;

beforeAll(() => {
  Object.assign(process.env, {
    QUEUE_URL: 'http://127.0.0.1:1/000000000000/no-existe',
    DLQ_URL: 'http://127.0.0.1:1/000000000000/no-existe-dlq',
    EVENT_BUS_NAME: 'no-existe',
    DOCUMENTS_BUCKET: 'no-existe',
    GEMINI_API_KEY_PARAM: '/no/existe',
    PINECONE_API_KEY_PARAM: '/no/existe',
    PINECONE_INDEX: 'no-existe',
    GEMINI_CHAT_MODEL: 'no-existe',
    AWS_ENDPOINT_URL: 'http://127.0.0.1:1',
    AWS_REGION: 'us-east-1',
  });
});

describe.each(['indexer', 'answerer'])('el bundle del %s', (name) => {
  it('carga y responde a un lote vacío sin fallos', async () => {
    await expect(load(name)({ Records: [] })).resolves.toEqual({ batchItemFailures: [] });
  });

  it('no lleva Nest dentro', () => {
    const bundle = readFileSync(new URL(`../dist/${name}/index.js`, import.meta.url), 'utf8');
    expect(bundle).not.toContain('NestFactory');
  });
});
