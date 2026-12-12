import Link from 'next/link';
import { redirect } from 'next/navigation';

import type { MeDto } from '@resmart/contracts';

import { logout } from '@/app/actions';
import { apiFetch } from '@/lib/api';

const NAV = [
  { href: '/rooms', label: 'Camere' },
  { href: '/planning', label: 'Planning' },
  { href: '/reservations', label: 'Prenotazioni' },
  { href: '/stays', label: 'Soggiorni' },
  { href: '/guests', label: 'Ospiti' },
  { href: '/groups', label: 'Gruppi' },
  { href: '/revenue', label: 'Revenue' },
  { href: '/operations', label: 'Report' },
  { href: '/automation', label: 'Automazioni' },
  { href: '/integrations', label: 'Integrazioni' },
  { href: '/organization', label: 'Organizzazione' },
  { href: '/messages', label: 'Messaggi' },
  { href: '/housekeeping', label: 'Housekeeping' },
  { href: '/cashiering', label: 'Cassa' },
  { href: '/rates', label: 'Tariffe' },
  { href: '/upsells', label: 'Upselling' },
  { href: '/emails', label: 'Email' },
  { href: '/calendar', label: 'Calendario prezzi' },
  { href: '/restrictions', label: 'Restrizioni' },
  { href: '/analytics', label: 'Andamento' },
  { href: '/onboarding', label: 'Avvio' },
  { href: '/migration', label: 'Migrazione' },
  { href: '/close', label: 'Chiusura giornata' }
];

export default async function AppLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const me = await apiFetch<MeDto>('/me');
  if (me.status !== 200) redirect('/');

  const { user, tenant } = me.data;

  return (
    <div className="mx-auto flex min-h-screen max-w-5xl flex-col gap-6 px-4 py-6">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 pb-4">
        <div className="flex items-center gap-4">
          <span className="text-lg font-semibold tracking-tight">RESMART</span>
          <nav className="flex gap-1">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="rounded-lg px-3 py-1.5 text-sm text-stone-700 hover:bg-stone-200"
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>

        <div className="flex items-center gap-4 text-sm">
          <span className="text-stone-600">
            {tenant.name} · data aziendale <strong>{tenant.businessDate}</strong>
          </span>
          <span className="text-stone-500">
            {user.name} ({user.role})
          </span>
          <form action={logout}>
            <button type="submit" className="rounded-lg border border-stone-300 px-3 py-1.5 hover:bg-stone-200">
              Esci
            </button>
          </form>
        </div>
      </header>

      <main className="flex flex-col gap-6">{children}</main>
    </div>
  );
}
