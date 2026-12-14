// "Tu cuestionario está listo para revisar" (opcional: lleva el enlace para darse de baja).
import { escapeHtml } from './escape';
import { button, type Email, layout } from './layout';

/** "1 respondida", "7 respondidas". */
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function questionnaireReadyEmail(input: {
  name: string;
  answered: number;
  toReview: number;
  questionnaireUrl: string;
  unsubscribeUrl: string;
}): Email {
  return {
    subject: 'Tu cuestionario está listo para revisar',
    optional: true,
    html: layout(
      [
        `<p>Hola, ${escapeHtml(input.name)}:</p>`,
        `<p>Tu cuestionario ya está respondido: ${count(input.answered, 'respondida', 'respondidas')} y ${input.toReview} por revisar.</p>`,
        `<p>${button(input.questionnaireUrl, 'Revisar el cuestionario')}</p>`,
      ].join(''),
      `¿No quieres estos avisos? <a href="${escapeHtml(input.unsubscribeUrl)}" style="color:#6b7280">Darme de baja</a>.`,
    ),
  };
}
