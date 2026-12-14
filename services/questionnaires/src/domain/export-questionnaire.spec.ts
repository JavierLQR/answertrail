import type { Principal } from '@answertrail/auth';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';

import { fakeDeps } from './fake-deps';
import { questionnaireFile } from './keys';
import { exportQuestionnaire } from './questionnaires';
import { xlsxWith, xlsxWithSheets } from './test-files';
import type { QuestionnaireRecord } from './types';

const QNR = 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW';
const ref = { companyId: 'acme', questionnaireId: QNR };
const ana: Principal = { userId: 'u_ana', companyId: 'acme', role: 'member' };
const beto: Principal = { userId: 'u_beto', companyId: 'beta', role: 'member' };

async function withQuestionnaire(status: QuestionnaireRecord['status']) {
  const fake = fakeDeps();
  await fake.deps.createQuestionnaire({
    ...ref,
    fileName: 'Seguridad 2026.xlsx',
    size: 1,
    format: 'xlsx',
    status,
    total: 1,
    done: 1,
    toReview: 0,
    uploadedBy: 'u_ana',
    correlationId: 'c-1',
    createdAt: '2026-12-13T11:00:00.000Z',
    sheet: 0,
    headerRow: 1,
  });
  fake.files.set(questionnaireFile(ref, 'xlsx'), await xlsxWith([['Pregunta'], ['¿MFA?']]));
  return fake;
}

describe('exportQuestionnaire', () => {
  it('listo: escribe export.xlsx y da su URL de descarga, con el nombre "<original>-respondido.xlsx"', async () => {
    const fake = await withQuestionnaire('READY');

    const ticket = await exportQuestionnaire(ana, QNR, fake.deps);

    const key = `companies/acme/questionnaires/${QNR}/export.xlsx`;
    expect(fake.files.has(key)).toBe(true);
    expect(fake.downloads).toEqual([{ key, fileName: 'Seguridad 2026-respondido.xlsx' }]);
    expect(ticket).toEqual({
      url: `https://s3.test/download/${key}`,
      expiresAt: '2026-12-13T12:15:00.000Z',
    });
  });

  it('fase 4: descargar apunta quién y cuándo (una persona o una llave), para el historial', async () => {
    const fake = await withQuestionnaire('APPROVED');
    await exportQuestionnaire(ana, QNR, fake.deps);
    await expect(fake.deps.getQuestionnaire(ref)).resolves.toMatchObject({
      lastExportedBy: 'u_ana',
      lastExportedAt: '2026-12-13T12:00:00.000Z',
    });
    const erp: Principal = { userId: 'key:k_1', companyId: 'acme', role: 'system' };
    await exportQuestionnaire(erp, QNR, fake.deps);
    await expect(fake.deps.getQuestionnaire(ref)).resolves.toMatchObject({
      lastExportedBy: 'key:k_1',
    });
  });

  it('una llave (system) solo exporta los aprobados: uno listo sin aprobar, 403', async () => {
    const erp: Principal = { userId: 'key:k_1', companyId: 'acme', role: 'system' };
    const ready = await withQuestionnaire('READY');
    await expect(exportQuestionnaire(erp, QNR, ready.deps)).rejects.toMatchObject({
      status: 403,
      code: 'questionnaire-not-approved',
    });
    expect(ready.downloads).toEqual([]);

    const approved = await withQuestionnaire('APPROVED');
    await expect(exportQuestionnaire(erp, QNR, approved.deps)).resolves.toMatchObject({
      url: expect.stringContaining('export.xlsx'),
    });

    // Ni con su llave ve los de otra empresa.
    const other: Principal = { ...erp, companyId: 'beta' };
    await expect(exportQuestionnaire(other, QNR, approved.deps)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('una llave (system) y uno que aún se responde: también 403 questionnaire-not-approved', async () => {
    const erp: Principal = { userId: 'key:k_1', companyId: 'acme', role: 'system' };
    for (const status of ['PENDING', 'ANSWERING', 'FAILED'] as const) {
      const fake = await withQuestionnaire(status);
      await expect(exportQuestionnaire(erp, QNR, fake.deps), status).rejects.toMatchObject({
        status: 403,
        code: 'questionnaire-not-approved',
      });
    }
  });

  it('mientras se responde: 409 questionnaire-not-ready; el de otra empresa: 404', async () => {
    const fake = await withQuestionnaire('ANSWERING');

    await expect(exportQuestionnaire(ana, QNR, fake.deps)).rejects.toMatchObject({
      status: 409,
      code: 'questionnaire-not-ready',
    });
    await expect(exportQuestionnaire(beto, QNR, fake.deps)).rejects.toMatchObject({
      status: 404,
      code: 'questionnaire-not-found',
    });
  });

  it('lee la cabecera y las preguntas con lectura fuerte: el Excel lleva lo último guardado', async () => {
    const fake = await withQuestionnaire('READY');

    await exportQuestionnaire(ana, QNR, fake.deps);

    expect(fake.consistentReads.sort()).toEqual(['questionnaire', 'questions']);
  });

  it('uno de antes del paso 6 (sin hoja guardada) con instrucciones delante: las respuestas en la hoja buena', async () => {
    const fake = await withQuestionnaire('READY');
    const record = fake.questionnaires.get(`acme/${QNR}`)!;
    delete record.sheet;
    delete record.headerRow;
    fake.files.set(
      questionnaireFile(ref, 'xlsx'),
      await xlsxWithSheets({
        Instrucciones: [['Responde en la hoja Cuestionario.']],
        Cuestionario: [['Pregunta'], ['¿MFA?']],
      }),
    );
    await fake.deps.saveQuestions(record, [{ row: 2, text: '¿MFA?' }]);

    await exportQuestionnaire(ana, QNR, fake.deps);

    const workbook = new ExcelJS.Workbook();
    type XlsxInput = Parameters<typeof workbook.xlsx.load>[0];
    const bytes = fake.files.get(`companies/acme/questionnaires/${QNR}/export.xlsx`)!;
    await workbook.xlsx.load(Buffer.from(bytes) as unknown as XlsxInput);
    expect((workbook.worksheets[0]!.getRow(1).values as unknown[]).slice(1)).toEqual([
      'Responde en la hoja Cuestionario.',
    ]);
    expect((workbook.worksheets[1]!.getRow(1).values as unknown[]).slice(1)).toEqual([
      'Pregunta',
      'Respuesta',
      'Evidencia',
      'Estado',
    ]);
  });
});
