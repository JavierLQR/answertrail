import type { Principal } from '@answertrail/auth';
import { describe, expect, it } from 'vitest';

import { fakeDeps } from './fake-deps';
import {
  cancelUpload,
  getQuestionnaire,
  listQuestionnaires,
  retryQuestionnaire,
  startUpload,
} from './questionnaires';

const ana: Principal = { userId: 'u_ana', companyId: 'acme', role: 'admin' };
const beto: Principal = { userId: 'u_beto', companyId: 'beta', role: 'admin' };
const citation = {
  documentId: 'd_01KCB8Z7V3M4N5P6Q7R8S9T0VW',
  documentName: 'politica.pdf',
  page: 3,
};

describe('la lógica de la API de questionnaires', () => {
  it('startUpload: PENDING con caducidad de un día, y firma su original con el formato del nombre', async () => {
    const { deps, presigned, questionnaires } = fakeDeps();

    const ticket = await startUpload(ana, { fileName: 'Seguridad.CSV', size: 900 }, deps);

    const id = ticket.questionnaire.id;
    expect(ticket.questionnaire).toEqual({
      id,
      fileName: 'Seguridad.CSV',
      size: 900,
      format: 'csv',
      status: 'PENDING',
      total: 0,
      done: 0,
      toReview: 0,
      failureReason: null,
      createdAt: '2026-12-13T12:00:00.000Z',
      approvedBy: null,
      approvedAt: null,
    });
    expect(questionnaires.get(`acme/${id}`)).toMatchObject({
      uploadedBy: 'u_ana',
      correlationId: expect.any(String),
      expiresAt: Date.parse('2026-12-14T12:00:00Z') / 1000,
    });
    expect(presigned).toEqual([
      { key: `companies/acme/questionnaires/${id}/original.csv`, size: 900, format: 'csv' },
    ]);
  });

  it('listQuestionnaires: solo los de su empresa', async () => {
    const { deps } = fakeDeps();
    const mine = await startUpload(ana, { fileName: 'a.xlsx', size: 1 }, deps);
    await startUpload(beto, { fileName: 'b.xlsx', size: 1 }, deps);

    await expect(listQuestionnaires(ana, undefined, deps)).resolves.toEqual({
      items: [mine.questionnaire],
      nextCursor: null,
    });
  });

  it('getQuestionnaire: la cabecera y sus preguntas en orden; el de otra empresa, 404', async () => {
    const { deps } = fakeDeps();
    const { questionnaire } = await startUpload(ana, { fileName: 'a.xlsx', size: 1 }, deps);
    const ref = { companyId: 'acme', questionnaireId: questionnaire.id };
    await deps.claimQuestionnaire(ref);
    await deps.saveQuestions((await deps.getQuestionnaire(ref))!, [
      { row: 2, text: '¿MFA?' },
      { row: 3, text: '¿Copias?' },
    ]);
    await deps.submitQuestionnaire(ref, 2);
    await deps.startAnswering(ref);
    await deps.releaseQuestions(ref);
    await deps.recordAnswer(ref, '0001', {
      status: 'ANSWERED',
      answer: 'Sí',
      citations: [citation],
    });

    const detail = await getQuestionnaire(ana, questionnaire.id, deps);

    expect(detail.questionnaire).toMatchObject({ status: 'ANSWERING', total: 2, done: 1 });
    expect(detail.questions).toEqual([
      {
        id: '0001',
        row: 2,
        text: '¿MFA?',
        status: 'ANSWERED',
        answer: 'Sí',
        citations: [citation],
        reason: null,
        nextAttemptAt: null,
        reviewedBy: null,
        reviewedAt: null,
      },
      {
        id: '0002',
        row: 3,
        text: '¿Copias?',
        status: 'PENDING',
        answer: null,
        citations: [],
        reason: null,
        nextAttemptAt: null,
        reviewedBy: null,
        reviewedAt: null,
      },
    ]);
    await expect(getQuestionnaire(beto, questionnaire.id, deps)).rejects.toMatchObject({
      status: 404,
      code: 'questionnaire-not-found',
    });
  });

  it('una llave (system) solo ve los aprobados: el detalle de otro, 403; la lista, sin los demás', async () => {
    const { deps, questionnaires } = fakeDeps();
    const erp: Principal = { userId: 'key:k_1', companyId: 'acme', role: 'system' };
    const draft = await startUpload(ana, { fileName: 'borrador.xlsx', size: 1 }, deps);
    const done = await startUpload(ana, { fileName: 'aprobado.xlsx', size: 1 }, deps);
    questionnaires.get(`acme/${done.questionnaire.id}`)!.status = 'APPROVED';

    await expect(getQuestionnaire(erp, draft.questionnaire.id, deps)).rejects.toMatchObject({
      status: 403,
      code: 'questionnaire-not-approved',
    });
    await expect(getQuestionnaire(erp, done.questionnaire.id, deps)).resolves.toMatchObject({
      questionnaire: { status: 'APPROVED' },
    });
    const list = await listQuestionnaires(erp, undefined, deps);
    expect(list.items.map((item) => item.id)).toEqual([done.questionnaire.id]);
    // Las personas siguen viendo los dos.
    expect((await listQuestionnaires(ana, undefined, deps)).items).toHaveLength(2);
  });

  it('retryQuestionnaire: uno sin cupo vuelve a esperar cupo; en otro estado, 409; de otra empresa, 404', async () => {
    const { deps, questionnaires } = fakeDeps();
    const { questionnaire } = await startUpload(ana, { fileName: 'a.xlsx', size: 1 }, deps);
    questionnaires.get(`acme/${questionnaire.id}`)!.status = 'NO_QUOTA';
    await expect(retryQuestionnaire(ana, questionnaire.id, deps)).resolves.toMatchObject({
      status: 'SUBMITTED',
    });
    await expect(retryQuestionnaire(ana, questionnaire.id, deps)).rejects.toMatchObject({
      status: 409,
      code: 'questionnaire-not-blocked',
    });
    await expect(retryQuestionnaire(beto, questionnaire.id, deps)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('cancelUpload: borra uno que sigue esperando su archivo; ya empezado, 409; de otra empresa, 404', async () => {
    const { deps, questionnaires } = fakeDeps();
    const waiting = await startUpload(ana, { fileName: 'a.xlsx', size: 1 }, deps);
    const started = await startUpload(ana, { fileName: 'b.xlsx', size: 1 }, deps);
    await deps.claimQuestionnaire({ companyId: 'acme', questionnaireId: started.questionnaire.id });

    await expect(cancelUpload(beto, waiting.questionnaire.id, deps)).rejects.toMatchObject({
      status: 404,
      code: 'questionnaire-not-found',
    });
    await cancelUpload(ana, waiting.questionnaire.id, deps);
    expect(questionnaires.has(`acme/${waiting.questionnaire.id}`)).toBe(false);
    await expect(cancelUpload(ana, started.questionnaire.id, deps)).rejects.toMatchObject({
      status: 409,
      code: 'questionnaire-not-pending',
    });
  });
});
