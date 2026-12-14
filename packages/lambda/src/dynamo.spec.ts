import { describe, expect, it } from 'vitest';

import { ifConditionHolds, PAGE_SIZE, toPage } from './dynamo';

describe('ayudas de DynamoDB', () => {
  it('ifConditionHolds: true si se escribe, false si falla la condición, y relanza lo demás', async () => {
    const conditionFailed = Object.assign(new Error('x'), {
      name: 'ConditionalCheckFailedException',
    });
    await expect(ifConditionHolds(Promise.resolve())).resolves.toBe(true);
    await expect(ifConditionHolds(Promise.reject(conditionFailed))).resolves.toBe(false);
    await expect(ifConditionHolds(Promise.reject(new Error('red')))).rejects.toThrow('red');
  });

  it('toPage: 25 y el cursor del último si había uno más; si no, sin cursor', () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `id${i}`);
    expect(toPage(ids(PAGE_SIZE + 1), (id) => id)).toEqual({
      items: ids(PAGE_SIZE),
      nextCursor: 'id24',
    });
    expect(toPage(ids(PAGE_SIZE), (id) => id)).toEqual({ items: ids(PAGE_SIZE), nextCursor: null });
  });
});
