import { describe, expect, it } from 'vitest';

import { escapeHtml } from './escape';
import { invitationEmail } from './invitation';
import { paymentFailedEmail, quotaWarningEmail, trialEndingEmail } from './plan';
import { questionnaireReadyEmail } from './questionnaire-ready';

const invitation = {
  inviterName: 'Ana',
  companyName: 'Acme',
  role: 'member' as const,
  expiresAt: '2026-12-20T10:00:00.000Z',
  loginUrl: 'http://localhost:3000/login',
};

describe('las plantillas de los correos', () => {
  it('escapeHtml: & < > " y \' dejan de ser HTML', () => {
    expect(escapeHtml(`<b class="x">Tom & Jerry's</b>`)).toBe(
      '&lt;b class=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/b&gt;',
    );
  });

  it('la invitación: asunto con quién y a qué empresa, el enlace para entrar y cuándo caduca', () => {
    const email = invitationEmail(invitation);
    expect(email.subject).toBe('Ana te invitó a Acme en AnswerTrail');
    expect(email.optional).toBe(false); // esencial: se manda siempre
    expect(email.html).toContain('href="http://localhost:3000/login"');
    expect(email.html).toContain('como miembro');
    // Con la hora y la zona: una fecha sola, en UTC, engaña a quien está en otro huso.
    expect(email.html).toContain('20 de diciembre de 2026 a las 10:00 (UTC)');
  });

  it('un nombre con HTML sale escapado en el correo, y el asunto no lleva saltos de línea', () => {
    const email = invitationEmail({
      ...invitation,
      inviterName: '<script>alert(1)</script>',
      companyName: '"Acme" & <b>Co</b>\r\nBcc: x@y.z',
    });
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(email.html).toContain('&quot;Acme&quot; &amp; &lt;b&gt;Co&lt;/b&gt;');
    expect(email.subject).not.toMatch(/[\r\n]/);
  });

  it('sin el nombre de quien invita (una invitación de antes de la fase 2): "Te invitaron"', () => {
    expect(invitationEmail({ ...invitation, inviterName: '' }).subject).toBe(
      'Te invitaron a Acme en AnswerTrail',
    );
  });

  it('el cuestionario listo: opcional, con sus números, el enlace y el de darse de baja', () => {
    const email = questionnaireReadyEmail({
      name: 'Eva <3',
      answered: 7,
      toReview: 2,
      questionnaireUrl: 'http://localhost:3000/questionnaire?id=q_1&x=1',
      unsubscribeUrl: 'http://localhost:3000/api/emails/unsubscribe?token=abc.def',
    });
    expect(email.subject).toBe('Tu cuestionario está listo para revisar');
    expect(email.optional).toBe(true);
    expect(email.html).toContain('Eva &lt;3');
    expect(email.html).toContain('7 respondidas');
    expect(email.html).toContain('2 por revisar');
    const one = questionnaireReadyEmail({
      name: 'Eva',
      answered: 1,
      toReview: 1,
      questionnaireUrl: 'https://x',
      unsubscribeUrl: 'https://y',
    });
    expect(one.html).toContain('1 respondida y 1 por revisar');
    expect(email.html).toContain('href="http://localhost:3000/questionnaire?id=q_1&amp;x=1"');
    expect(email.html).toContain(
      'href="http://localhost:3000/api/emails/unsubscribe?token=abc.def"',
    );
  });

  it('la prueba que termina: esencial, con el plan, la fecha y hora (UTC) y el enlace al plan', () => {
    const email = trialEndingEmail({
      name: 'Ana',
      plan: 'pro',
      trialEndsAt: '2026-12-16T10:00:00.000Z',
      planUrl: 'https://app.test/settings/plan',
    });
    expect(email.optional).toBe(false);
    expect(email.subject).toBe('Tu prueba de Pro termina el 16 de diciembre de 2026');
    expect(email.html).toContain('Hola, Ana:');
    expect(email.html).toContain('16 de diciembre de 2026 a las 10:00 (UTC)');
    expect(email.html).toContain('vuelve al plan Free');
    expect(email.html).toContain('href="https://app.test/settings/plan"');
  });

  it('el cobro fallido: esencial, con el plan, cuándo y qué hacer', () => {
    const email = paymentFailedEmail({
      name: 'Ana',
      plan: 'business',
      attemptedAt: '2026-12-13T10:00:00.000Z',
      planUrl: 'https://app.test/settings/plan',
    });
    expect(email.optional).toBe(false);
    expect(email.subject).toBe('No pudimos cobrar tu plan Business');
    expect(email.html).toContain('13 de diciembre de 2026');
    expect(email.html).toContain('la tarjeta');
    expect(email.html).toContain('href="https://app.test/settings/plan"');
  });

  it('el 80 % de las preguntas: opcional, con lo usado, el enlace al plan y el de baja', () => {
    const email = quotaWarningEmail({
      name: 'Ana',
      used: 40,
      limit: 50,
      planUrl: 'https://app.test/settings/plan',
      unsubscribeUrl: 'https://api.test/unsubscribe?token=t',
    });
    expect(email.optional).toBe(true);
    expect(email.subject).toBe('Has usado el 80 % de tus preguntas de este mes');
    expect(email.html).toContain('40 de 50 preguntas');
    expect(email.html).toContain('200 preguntas más');
    expect(email.html).toContain('href="https://api.test/unsubscribe?token=t"');
  });

  it('el nombre sale escapado también en los avisos del plan', () => {
    const email = paymentFailedEmail({
      name: '<b>Ana</b>',
      plan: 'pro',
      attemptedAt: '2026-12-13T10:00:00.000Z',
      planUrl: 'https://app.test/settings/plan',
    });
    expect(email.html).toContain('&lt;b&gt;Ana&lt;/b&gt;');
    expect(email.html).not.toContain('<b>Ana</b>');
  });
});
