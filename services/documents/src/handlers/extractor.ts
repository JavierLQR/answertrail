// La Lambda `extractor`: S3 la despierta cuando llega un original.pdf, y saca su texto.
import { awsClientConfig, loadConfig, logger } from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { S3Event } from 'aws-lambda';

import { ExtractorConfig } from '../config';
import { extractDocument } from '../domain/extract';
import { parseDocumentKey } from '../domain/keys';
import { createDocumentsStore } from '../store/documents-store';
import { createDocumentFiles } from '../store/files';

const config = loadConfig(ExtractorConfig);
const doc = DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig()));
const s3 = new S3Client({ ...awsClientConfig(), forcePathStyle: true });
const deps = {
  ...createDocumentsStore(doc, config.TABLE_NAME),
  ...createDocumentFiles({ s3, presignS3: s3, bucket: config.BUCKET_NAME }),
};

export async function handler(event: S3Event): Promise<void> {
  for (const record of event.Records) {
    const ref = parseDocumentKey(record.s3.object.key);
    if (!ref) {
      logger.warn('Un archivo que no es el PDF de un documento: se ignora', {
        key: record.s3.object.key,
      });
      continue;
    }
    const { outcome, correlationId } = await extractDocument(ref, deps);
    logger.info('Extracción terminada', { outcome, ...ref, correlationId });
  }
}
