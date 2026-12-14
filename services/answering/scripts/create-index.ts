// Crea el índice de Pinecone de un entorno si no existe: 768 dimensiones (gemini-embedding-001),
// coseno y serverless en AWS us-east-1 (el plan gratis). Sin PINECONE_API_KEY, avisa y no hace nada.
//   PINECONE_API_KEY=… npm run -s create-index -w services/answering -- dev
import { Pinecone } from '@pinecone-database/pinecone';
import { z } from 'zod';

const env = z.enum(['dev', 'prod']).parse(process.argv[2]);
const apiKey = process.env.PINECONE_API_KEY;
if (!apiKey) {
  console.log('Sin PINECONE_API_KEY en .env: no se crea el índice de Pinecone');
} else {
  const name = `answertrail-${env}`;
  await new Pinecone({ apiKey }).createIndex({
    name,
    dimension: 768,
    metric: 'cosine',
    spec: { serverless: { cloud: 'aws', region: 'us-east-1' } },
    suppressConflicts: true, // si ya existe, no es un error
    waitUntilReady: true,
  });
  console.log(`Índice de Pinecone ${name} listo`);
}
