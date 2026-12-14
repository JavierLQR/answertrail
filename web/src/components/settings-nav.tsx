'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { cn } from '@/lib/utils';

const SECTIONS = [
  { href: '/settings/team', label: 'Equipo' },
  { href: '/settings/keys', label: 'Llaves de API' },
  { href: '/settings/webhook', label: 'Webhook' },
  { href: '/settings/plan', label: 'Plan' },
  { href: '/settings/activity', label: 'Actividad' },
];

/** Las secciones de "Ajustes" (solo admin). */
export function SettingsNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Ajustes" className="flex gap-4 border-b text-sm">
      {SECTIONS.map(({ href, label }) => {
        const current = pathname.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={current ? 'page' : undefined}
            className={cn(
              '-mb-px border-b-2 px-1 pb-2',
              current
                ? 'border-foreground font-medium'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
