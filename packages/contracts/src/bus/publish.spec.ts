import { logger } from '@answertrail/lambda';
import type { PutEventsCommand, PutEventsCommandOutput } from '@aws-sdk/client-eventbridge';
import { beforeAll, describe, expect, it } from 'vitest';

import { publish } from './publish';

const DOC = 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW';

function fakeEventBridge(failed = 0) {
  const commands: PutEventsCommand[] = [];
  return {
    commands,
    async send(command: PutEventsCommand): Promise<PutEventsCommandOutput> {
      commands.push(command);
      return { FailedEntryCount: failed, Entries: [], $metadata: {} };
    },
  };
}

const indexed = {
  type: 'DocumentIndexed' as const,
  companyId: 'acme',
  actorId: 'u_ana',
  correlationId: 'c-1',
  data: { documentId: DOC, chunks: 12 },
};

describe('publish', () => {
  beforeAll(() => logger.setLogLevel('SILENT'));

  it('arma el sobre (eventId nuevo, occurredAt de ahora, version 1) y publica', async () => {
    const eventBridge = fakeEventBridge();
    const before = Date.now();
    await publish({ eventBridge, busName: 'bus', source: 'answertrail.answering' }, indexed);

    const [entry] = eventBridge.commands[0]!.input.Entries!;
    expect(entry).toMatchObject({
      Source: 'answertrail.answering',
      DetailType: 'DocumentIndexed',
      EventBusName: 'bus',
    });
    const detail = JSON.parse(entry!.Detail!);
    expect(detail).toMatchObject({
      companyId: 'acme',
      actorId: 'u_ana',
      correlationId: 'c-1',
      version: 1,
      data: { documentId: DOC, chunks: 12 },
    });
    expect(detail.eventId).toMatch(/^[0-9a-f-]{36}$/);
    expect(Date.parse(detail.occurredAt)).toBeGreaterThanOrEqual(before - 1000);
  });

  it('si EventBridge lo rechaza, falla', async () => {
    await expect(
      publish({ eventBridge: fakeEventBridge(1), busName: 'bus', source: 's' }, indexed),
    ).rejects.toThrow('EventBridge');
  });
});
