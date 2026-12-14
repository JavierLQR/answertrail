// Lo que escucha audit está escrito dos veces: AUDITED_EVENTS (el código) y el patrón de su regla en
// Terraform. Un tipo que falte en Terraform nunca llegaría, sin DLQ ni alarma: este test lo impide.
import { readFileSync } from 'node:fs';

import { AUDITED_EVENTS } from '@answertrail/contracts';
import { expect, it } from 'vitest';

it('el patrón de Terraform escucha justo los AUDITED_EVENTS', () => {
  const terraform = readFileSync(new URL('../../infra/lambdas.tf', import.meta.url), 'utf8');
  const lists = [...terraform.matchAll(/"detail-type"\s*=\s*\[([^\]]*)\]/g)].map(
    ([, list]) => list!,
  );
  const listened = lists.flatMap((list) => [...list.matchAll(/"(\w+)"/g)].map(([, type]) => type));
  expect(listened.sort()).toEqual([...AUDITED_EVENTS].sort());
});
