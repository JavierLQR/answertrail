'use client';

import {
  type BillingView,
  type Interval,
  PACK_CREDITS,
  PLANS,
  PRICES,
  TRIAL_DAYS,
  type UsageView,
} from '@answertrail/contracts';
import { useState } from 'react';

import { ListSkeleton } from '@/components/list-skeleton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { lastError } from '@/lib/last-error';
import { INTERVAL_LABELS, PLAN_LABELS } from '@/lib/plan-labels';
import { cn } from '@/lib/utils';

import { usePlanActions } from '../mutations/use-plan-actions';
import { useBilling, useUsage } from '../queries/use-plan';
import {
  billingNote,
  canChoosePlan,
  formatUsd,
  limitText,
  planErrorText,
  usagePercent,
} from '../services/plan';

const PAID = ['pro', 'business', 'enterprise'] as const;
/** Con una suscripción en marcha, el plan se cambia en el portal de Stripe (con prorrateo). */
const LIVE = new Set<BillingView['status']>(['trialing', 'active', 'past_due']);

/**
 * "Plan": el plan y su estado, lo usado este mes, los créditos del paquete y el coste estimado de
 * la IA; pagar un plan, comprar el paquete y el portal de Stripe. `returned`: se vuelve de Stripe.
 */
export function PlanPage({ returned }: { returned: 'checkout' | 'pack' | null }) {
  const usage = useUsage();
  const billing = useBilling();
  const { checkout, pack, portal } = usePlanActions();
  const failed = lastError([checkout, pack, portal]);
  const busy = checkout.isPending || pack.isPending || portal.isPending;

  if (usage.isPending || billing.isPending) return <ListSkeleton />;
  if (usage.isError || billing.isError) {
    return (
      <p className="text-sm text-destructive">No pudimos cargar el plan. Recarga la página.</p>
    );
  }
  const refresh = () => Promise.all([usage.refetch(), billing.refetch()]);

  return (
    <div className="flex flex-col gap-6">
      {returned && (
        <div role="status" className="flex items-center gap-2 rounded-md border p-3 text-sm">
          {returned === 'pack'
            ? `Pago hecho: las ${PACK_CREDITS} preguntas llegan en unos segundos.`
            : 'Listo: el plan nuevo se aplica en unos segundos.'}
          <Button variant="link" onClick={refresh}>
            Actualizar
          </Button>
        </div>
      )}
      {!billing.data.configured && (
        <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
          Los cobros no están configurados: faltan las claves de Stripe (modo test). Mientras tanto,
          el plan se cambia a mano con scripts/set-plan.sh.
        </p>
      )}
      <Current
        usage={usage.data}
        billing={billing.data}
        busy={busy}
        onPack={() => pack.mutate()}
        onPortal={() => portal.mutate()}
      />
      {billing.data.configured && canChoosePlan(billing.data, returned) && (
        <Plans
          current={usage.data.plan}
          busy={busy}
          onChoose={(plan, interval) => checkout.mutate({ plan, interval })}
        />
      )}
      {billing.data.configured && LIVE.has(billing.data.status) && (
        <p className="text-sm text-muted-foreground">
          Para cambiar de plan (con prorrateo), la tarjeta o cancelar, usa el portal de pagos.
        </p>
      )}
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {planErrorText(failed)}
        </p>
      )}
    </div>
  );
}

function Current({
  usage,
  billing,
  busy,
  onPack,
  onPortal,
}: {
  usage: UsageView;
  billing: BillingView;
  busy: boolean;
  onPack: () => void;
  onPortal: () => void;
}) {
  const note = billingNote(billing);
  const { limits } = usage;
  return (
    <section className="flex flex-col gap-3 rounded-md border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-medium">
          {PLAN_LABELS[usage.plan]}
          {billing.interval && ` · ${INTERVAL_LABELS[billing.interval]}`}
        </h2>
        {note && <Badge variant={note.variant}>{note.text}</Badge>}
      </div>
      <div className="flex flex-col gap-1">
        <p className="text-sm">
          Preguntas este mes: {usage.questionsUsed} de {limits.questionsPerMonth}
        </p>
        <Progress
          value={usagePercent(usage.questionsUsed, limits.questionsPerMonth)}
          aria-label="Preguntas usadas este mes"
        />
        {usage.credits > 0 && (
          <p className="text-sm text-muted-foreground">
            Y {usage.credits} preguntas del paquete, que no caducan.
          </p>
        )}
      </div>
      <p className="text-sm">
        Documentos listos: {usage.documents} · Límite de documentos:{' '}
        {limits.documents === null
          ? 'sin límite'
          : `${limits.documents} (cuentan todos los subidos, también los que fallaron o se están leyendo)`}{' '}
        · Personas: {limits.seats === null ? 'sin límite' : `hasta ${limits.seats}`}
      </p>
      <p className="text-sm text-muted-foreground">
        Coste estimado de la IA este mes: {formatUsd(usage.estimatedCostUsd)} (
        {usage.tokens.toLocaleString('es')} tokens)
      </p>
      {billing.configured && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={busy} onClick={onPack}>
            Comprar {PACK_CREDITS} preguntas ({PRICES.pack} US$)
          </Button>
          <Button variant="outline" disabled={busy} onClick={onPortal}>
            Portal de pagos
          </Button>
        </div>
      )}
    </section>
  );
}

function Plans({
  current,
  busy,
  onChoose,
}: {
  current: UsageView['plan'];
  busy: boolean;
  onChoose: (plan: (typeof PAID)[number], interval: Interval) => void;
}) {
  const [period, setPeriod] = useState<Interval>('month');
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-medium">Cambiar de plan</h2>
        <div role="group" aria-label="Periodo de pago" className="flex gap-1">
          {(['month', 'year'] as const).map((option) => (
            <Button
              key={option}
              size="sm"
              variant={period === option ? 'default' : 'outline'}
              aria-pressed={period === option}
              onClick={() => setPeriod(option)}
            >
              {option === 'month' ? 'Mensual' : 'Anual'}
            </Button>
          ))}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {PAID.map((plan) => {
          const limits = PLANS[plan];
          return (
            <div
              key={plan}
              className={cn(
                'flex flex-col gap-2 rounded-md border p-4',
                plan === current && 'border-foreground',
              )}
            >
              <h3 className="font-medium">{PLAN_LABELS[plan]}</h3>
              <p className="text-sm">
                {PRICES[plan][period]} US$ / {period === 'month' ? 'mes' : 'año'}
              </p>
              <ul className="text-sm text-muted-foreground">
                <li>{limits.questionsPerMonth.toLocaleString('es')} preguntas al mes</li>
                <li>Documentos: {limitText(limits.documents)}</li>
                <li>Personas: {limitText(limits.seats)}</li>
              </ul>
              {plan === 'pro' && (
                <p className="text-xs text-muted-foreground">
                  {TRIAL_DAYS} días de prueba sin tarjeta, la primera vez.
                </p>
              )}
              <Button
                className="mt-auto"
                disabled={busy || plan === current}
                onClick={() => onChoose(plan, period)}
              >
                {plan === current ? 'Tu plan' : 'Elegir'}
              </Button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
