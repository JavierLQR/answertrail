import { describe, expect, it } from 'vitest';

import { fakeDeps } from './fake-deps';
import { parseQuestionnaireKey, questionnaireFile } from './keys';
import { parseQuestionnaire } from './parse-questionnaire';
import { csvWith, xlsxWith } from './test-files';
import type { QuestionnaireRecord } from './types';

const ref = { companyId: 'acme', questionnaireId: 'q_01KCB8Z7V3M4N5P6Q7R8S9T0VW' };

async function arrived(file: Uint8Array, status: QuestionnaireRecord['status'] = 'PENDING') {
  const fake = fakeDeps();
  await fake.deps.createQuestionnaire({
    ...ref,
    fileName: 'seguridad.xlsx',
    size: file.length,
    format: 'xlsx',
    status,
    total: 0,
    done: 0,
    toReview: 0,
    uploadedBy: 'u_ana',
    correlationId: 'c-1',
    createdAt: '2026-12-13T12:00:00.000Z',
    expiresAt: 2_000_000_000,
  });
  fake.files.set(questionnaireFile(ref, 'xlsx'), file);
  return fake;
}
const current = (fake: ReturnType<typeof fakeDeps>) => fake.deps.getQuestionnaire(ref);

describe('parseQuestionnaire', () => {
  it('un Excel bueno: guarda sus preguntas y pasa a ANSWERING con su total', async () => {
    const fake = await arrived(await xlsxWith([['Pregunta'], ['¿MFA?'], ['¿Copias?']]));

    await expect(parseQuestionnaire(ref, 'xlsx', fake.deps)).resolves.toEqual({
      outcome: 'parsed',
      correlationId: 'c-1',
    });
    // Y dónde estaban: la primera hoja, con la cabecera en la fila 1 (para exportar).
    await expect(current(fake)).resolves.toMatchObject({
      status: 'ANSWERING',
      total: 2,
      sheet: 0,
      headerRow: 1,
    });
    expect((await fake.deps.getQuestions(ref.questionnaireId)).map((q) => q.text)).toEqual([
      '¿MFA?',
      '¿Copias?',
    ]);
  });

  it('un archivo malo: FAILED con el motivo', async () => {
    const fake = await arrived(new TextEncoder().encode('no soy un excel'));

    await expect(parseQuestionnaire(ref, 'xlsx', fake.deps)).resolves.toMatchObject({
      outcome: 'failed',
    });
    await expect(current(fake)).resolves.toMatchObject({
      status: 'FAILED',
      failureReason: 'el archivo no se pudo leer',
    });
  });

  it('S3 avisa otra vez de uno que ya se está respondiendo: skipped sin tocar sus preguntas', async () => {
    const fake = await arrived(await xlsxWith([['¿MFA?']]), 'ANSWERING');
    fake.questionnaires.get(`acme/${ref.questionnaireId}`)!.total = 2;

    await expect(parseQuestionnaire(ref, 'xlsx', fake.deps)).resolves.toEqual({
      outcome: 'skipped',
    });
    expect(await fake.deps.getQuestions(ref.questionnaireId)).toEqual([]);
    await expect(current(fake)).resolves.toMatchObject({ status: 'ANSWERING' });
  });

  it('el reintento de S3 de uno que se quedó en ANSWERING con todas sus respuestas: lo cierra', async () => {
    // La primera vez, todas las respuestas llegaron antes de startAnswering y markReadyIfDone falló.
    const fake = await arrived(await xlsxWith([['¿MFA?']]), 'ANSWERING');
    Object.assign(fake.questionnaires.get(`acme/${ref.questionnaireId}`)!, { total: 1, done: 1 });

    await expect(parseQuestionnaire(ref, 'xlsx', fake.deps)).resolves.toEqual({
      outcome: 'skipped',
    });
    await expect(current(fake)).resolves.toMatchObject({ status: 'READY' });
  });

  it('si todas las respuestas llegan antes de que termine, lo deja READY', async () => {
    const fake = await arrived(await xlsxWith([['¿MFA?'], ['¿Copias?']]));
    const save = fake.deps.saveQuestions;
    fake.deps.saveQuestions = async (questionnaire, questions) => {
      await save(questionnaire, questions);
      // El answerer es más rápido que el parser: las dos respuestas llegan antes de startAnswering.
      for (const id of ['0001', '0002']) {
        await fake.deps.recordAnswer(questionnaire, id, {
          status: 'ANSWERED',
          answer: 'Sí',
          citations: [],
        });
      }
    };

    await parseQuestionnaire(ref, 'xlsx', fake.deps);

    await expect(current(fake)).resolves.toMatchObject({ status: 'READY', done: 2, total: 2 });
  });
});

describe('parseQuestionnaireKey', () => {
  it('reconoce companies/<c>/questionnaires/<id>/original.xlsx o .csv', () => {
    expect(
      parseQuestionnaireKey(`companies/acme/questionnaires/${ref.questionnaireId}/original.csv`),
    ).toEqual({
      ref,
      format: 'csv',
    });
  });

  it('rechaza otra ruta, otro archivo o un id mal formado', () => {
    for (const key of [
      `companies/acme/documents/${ref.questionnaireId}/original.xlsx`,
      `companies/acme/questionnaires/${ref.questionnaireId}/export.xlsx`,
      'companies/acme/questionnaires/q_123/original.xlsx',
    ]) {
      expect(parseQuestionnaireKey(key)).toBeUndefined();
    }
  });
});

it('csvWith se lee igual por el flujo completo', async () => {
  const fake = await arrived(csvWith(['Pregunta', '¿Hay MFA?']));
  fake.files.set(questionnaireFile(ref, 'csv'), csvWith(['Pregunta', '¿Hay MFA?']));

  await expect(parseQuestionnaire(ref, 'csv', fake.deps)).resolves.toMatchObject({
    outcome: 'parsed',
  });
});
