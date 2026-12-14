import { describe, expect, it } from 'vitest';

import { noQuotaMessage, shownQuestionStatus } from './quota';

describe('un cuestionario sin cupo, en la web', () => {
  it('dice cuántas faltan y cuántos paquetes de 200 hacen falta', () => {
    expect(noQuotaMessage(51, 50)).toBe(
      'Sin cupo: tiene 51 preguntas y este mes quedan 50 (faltan 1). Un admin puede comprar el paquete de 200 preguntas o cambiar de plan en Ajustes → Plan; después, reintenta.',
    );
    expect(noQuotaMessage(500, 50)).toContain(
      'faltan 450). Un admin puede comprar 3 paquetes de 200',
    );
  });

  it('sin saber cuántas quedaban (de antes de guardarlo), el texto de siempre', () => {
    expect(noQuotaMessage(30, undefined)).toBe(
      'Sin cupo: este mes no quedan preguntas para sus 30. Un admin puede comprar 200 preguntas más o cambiar de plan en Ajustes → Plan; después, reintenta.',
    );
  });

  it('una pregunta aún retenida con el cuestionario ya respondiéndose sale como pendiente', () => {
    expect(shownQuestionStatus('HELD', 'ANSWERING')).toBe('PENDING');
    expect(shownQuestionStatus('HELD', 'SUBMITTED')).toBe('HELD');
    expect(shownQuestionStatus('HELD', 'NO_QUOTA')).toBe('HELD');
    expect(shownQuestionStatus('ANSWERED', 'ANSWERING')).toBe('ANSWERED');
  });
});
