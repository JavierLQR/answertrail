// La Lambda `parser`: S3 la despierta cuando llega un original.xlsx o .csv, y lee sus preguntas.
import { awsClientConfig, loadConfig, logger } from '@answertrail/lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { S3Event } from 'aws-lambda';

import { ParserConfig } from '../config';
import { parseQuestionnaireKey } from '../domain/keys';
import { parseQuestionnaire } from '../domain/parse-questionnaire';
import { createQuestionnaireFiles } from '../store/files';
import { createQuestionnairesStore } from '../store/questionnaires-store';

const config = loadConfig(ParserConfig);
const doc = DynamoDBDocumentClient.from(new DynamoDBClient(awsClientConfig()));
const s3 = new S3Client({ ...awsClientConfig(), forcePathStyle: true });
const deps = {
  ...createQuestionnairesStore(doc, config.TABLE_NAME),
  ...createQuestionnaireFiles({ s3, presignS3: s3, bucket: config.BUCKET_NAME }),
};

export async function handler(event: S3Event): Promise<void> {
  for (const record of event.Records) {
    const parsed = parseQuestionnaireKey(record.s3.object.key);
    if (!parsed) {
      logger.warn('Un archivo que no es el original de un cuestionario: se ignora', {
        key: record.s3.object.key,
      });
      continue;
    }
    const { outcome, correlationId } = await parseQuestionnaire(parsed.ref, parsed.format, deps);
    logger.info('Lectura terminada', { outcome, ...parsed.ref, correlationId });
  }
}
