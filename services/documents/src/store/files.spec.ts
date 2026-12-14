import type { S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';

import { createDocumentFiles } from './files';

describe('createDocumentFiles', () => {
  it('removeFiles falla si S3 no pudo borrar alguno (DeleteObjects responde 200 con Errors)', async () => {
    const s3 = {
      send: async () => ({ Errors: [{ Key: 'a/text.json', Code: 'AccessDenied' }] }),
    } as unknown as S3Client;
    const files = createDocumentFiles({ s3, presignS3: s3, bucket: 'b' });

    await expect(files.removeFiles(['a/original.pdf', 'a/text.json'])).rejects.toThrow(
      'a/text.json',
    );
  });
});
