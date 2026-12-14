import { routesFor } from '@answertrail/auth/testing';
import { describe, expect, it } from 'vitest';

import { QuestionnairesController } from './questionnaires.controller';

describe('quién pasa por cada ruta de questionnaires', () => {
  it('una llave (system) solo lista, ve y exporta: subir, cancelar, corregir y aprobar, 403', async () => {
    expect(await routesFor('system', QuestionnairesController)).toEqual(['export', 'get', 'list']);
  });

  it('las personas, admin o member, por todas', async () => {
    const all = ['approve', 'cancel', 'export', 'get', 'list', 'retry', 'review', 'upload'];
    expect(await routesFor('member', QuestionnairesController)).toEqual(all);
    expect(await routesFor('admin', QuestionnairesController)).toEqual(all);
  });
});
