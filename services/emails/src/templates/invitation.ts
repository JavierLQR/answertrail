// La invitación (esencial: se envía siempre). La persona entra con Google con este email.
import type { MemberRole } from '@answertrail/contracts';

import { escapeHtml, oneLine } from './escape';
import { button, type Email, layout } from './layout';

const ROLES: Record<MemberRole, string> = { admin: 'como admin', member: 'como miembro' };

export function invitationEmail(input: {
  inviterName: string;
  companyName: string;
  role: MemberRole;
  expiresAt: string;
  loginUrl: string;
}): Email {
  const { inviterName, companyName } = input;
  const subject = inviterName
    ? `${inviterName} te invitó a ${companyName} en AnswerTrail`
    : `Te invitaron a ${companyName} en AnswerTrail`;
  // Con la hora y la zona: una fecha sola engaña a quien está en otro huso (caduca a esa hora).
  const expires = `${new Date(input.expiresAt).toLocaleString('es', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'UTC',
  })} (UTC)`;
  const who = inviterName ? `${escapeHtml(inviterName)} te invitó` : 'Te invitaron';
  return {
    subject: oneLine(subject),
    optional: false,
    html: layout(
      [
        `<p>${who} a <strong>${escapeHtml(companyName)}</strong> en AnswerTrail, ${ROLES[input.role]}.</p>`,
        '<p>AnswerTrail responde cuestionarios de seguridad con la evidencia de vuestros documentos.</p>',
        `<p>${button(input.loginUrl, 'Entrar con Google')}</p>`,
        `<p style="color:#6b7280">Entra con la cuenta de Google de este email. La invitación caduca el ${expires}.</p>`,
      ].join(''),
    ),
  };
}
