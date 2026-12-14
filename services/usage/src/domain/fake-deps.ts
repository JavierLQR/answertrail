// Solo para tests: unas UsageDeps en memoria, con las mismas condiciones que la tabla (comprobar y
// escribir sin awaits por medio es atómico en JavaScript).
import { type Plan, PLANS } from '@answertrail/contracts';

import type { Account, MonthUsage, Reservation, UsageDeps } from './types';

export function fakeUsageDeps(options: { plan?: Plan; credits?: number } = {}) {
  const accounts = new Map<string, Account>();
  const months = new Map<string, MonthUsage>();
  const reservations = new Map<string, Reservation>();
  const purchases = new Set<string>();
  const documents = new Set<string>();
  const planAts = new Map<string, string>();

  const account = (companyId: string): Account => {
    let found = accounts.get(companyId);
    if (!found) {
      const plan = options.plan ?? 'free';
      found = {
        plan,
        interval: null,
        limits: PLANS[plan],
        credits: options.credits ?? 0,
        trialEndsAt: null,
      };
      accounts.set(companyId, found);
    }
    return found;
  };
  const month = (companyId: string, key: string): MonthUsage => {
    let found = months.get(`${companyId}#${key}`);
    if (!found) {
      found = { questionsUsed: 0, tokens: 0, warned: false };
      months.set(`${companyId}#${key}`, found);
    }
    return found;
  };

  const deps: UsageDeps = {
    getAccount: async (companyId) => ({ ...account(companyId) }),
    getMonth: async (companyId, key) => ({ ...month(companyId, key) }),
    getReservation: async (companyId, questionnaireId) =>
      reservations.get(`${companyId}#${questionnaireId}`),
    commitReservation: async (input) => {
      const key = `${input.companyId}#${input.questionnaireId}`;
      const used = month(input.companyId, input.month);
      const owner = account(input.companyId);
      if (reservations.get(key)?.status === 'RESERVED') return false;
      if (input.fromMonth > 0 && used.questionsUsed + input.fromMonth > input.monthLimit) {
        return false;
      }
      if (owner.credits < input.fromCredits) return false;
      used.questionsUsed += input.fromMonth;
      owner.credits -= input.fromCredits;
      const { questions, fromMonth, fromCredits } = input;
      reservations.set(key, {
        status: 'RESERVED',
        questions,
        month: input.month,
        fromMonth,
        fromCredits,
      });
      return true;
    },
    recordRejection: async (input) => {
      const key = `${input.companyId}#${input.questionnaireId}`;
      if (reservations.get(key)?.status === 'RESERVED') return false;
      const { questions, available } = input;
      reservations.set(key, { status: 'REJECTED', questions, month: input.month, available });
      return true;
    },
    markWarned: async (companyId, key, threshold) => {
      const used = month(companyId, key);
      if (used.warned || used.questionsUsed < threshold) return null;
      used.warned = true;
      return used.questionsUsed;
    },
    applyPlan: async (companyId, change, planAt) => {
      const last = planAts.get(companyId);
      if (last && last > planAt) return false;
      planAts.set(companyId, planAt);
      Object.assign(account(companyId), change);
      return true;
    },
    addCredits: async (companyId, eventId, credits) => {
      if (purchases.has(`${companyId}#${eventId}`)) return false;
      purchases.add(`${companyId}#${eventId}`);
      account(companyId).credits += credits;
      return true;
    },
    addTokens: async (companyId, key, tokens) => {
      month(companyId, key).tokens += tokens;
    },
    addDocument: async (companyId, documentId) => {
      documents.add(`${companyId}#${documentId}`);
    },
    removeDocument: async (companyId, documentId) => {
      documents.delete(`${companyId}#${documentId}`);
    },
    countDocuments: async (companyId) =>
      [...documents].filter((key) => key.startsWith(`${companyId}#`)).length,
  };
  return { deps, account, month, reservations };
}
