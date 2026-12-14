// Las reglas de EventBridge filtran por origen: un consumidor que espera un evento de un servicio
// que no lo publica nunca lo recibe, sin error, DLQ ni alarma (así se perdió DocumentIndexed en
// usage). Este test cruza cada regla de services/*/infra/lambdas.tf con el código que publica.
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

const root = new URL('../../../../', import.meta.url).pathname;
const services = readdirSync(`${root}services`);

/** Quién publica cada tipo: el servicio cuyo código (sin tests) arma un evento con ese `type`. */
function publishers(): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  for (const service of services) {
    const code = execSync(
      `grep -rhoE "type: '[A-Z][A-Za-z]+'" ${root}services/${service}/src --include=*.ts --exclude=*.spec.ts || true`,
    ).toString();
    for (const [, type] of code.matchAll(/type: '([A-Za-z]+)'/g)) {
      found.set(type!, (found.get(type!) ?? new Set()).add(service));
    }
  }
  return found;
}

it('cada regla escucha cada evento del servicio que de verdad lo publica', () => {
  const published = publishers();
  const wrong: string[] = [];
  let checked = 0;
  for (const service of services) {
    const file = `${root}services/${service}/infra/lambdas.tf`;
    if (!existsSync(file)) continue;
    const rules = readFileSync(file, 'utf8').matchAll(
      /source\s*=\s*\[\s*"answertrail\.([a-z]+)"\s*\]\s*"detail-type"\s*=\s*\[([^\]]*)\]/g,
    );
    for (const [, source, list] of rules) {
      for (const [, type] of list!.matchAll(/"(\w+)"/g)) {
        checked += 1;
        const from = [...(published.get(type!) ?? [])];
        if (!from.includes(source!)) {
          wrong.push(
            `${service} espera ${type} de ${source}, y lo publica: ${from.join(', ') || 'nadie'}`,
          );
        }
      }
    }
  }
  expect(checked).toBeGreaterThan(40); // el test de verdad lee las reglas (no pasa por no ver nada)
  expect(wrong).toEqual([]);
});
