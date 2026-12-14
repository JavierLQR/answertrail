// El texto de los documentos, en el bucket de documents: el evento solo trae el puntero (claim check).
import { DocumentText, parseJson } from '@answertrail/contracts';
import { GetObjectCommand, HeadObjectCommand, type S3Client } from '@aws-sdk/client-s3';

const isNotFound = (error: unknown) =>
  error instanceof Error && (error.name === 'NoSuchKey' || error.name === 'NotFound');

export function createTextStore(s3: S3Client, bucket: string) {
  return {
    async readText(key: string): Promise<DocumentText | undefined> {
      try {
        const { Body } = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        return Body && parseJson(DocumentText, await Body.transformToString());
      } catch (error) {
        if (isNotFound(error)) return undefined;
        throw error;
      }
    },

    async textExists(key: string): Promise<boolean> {
      try {
        await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return true;
      } catch (error) {
        if (isNotFound(error)) return false;
        throw error;
      }
    },
  };
}
