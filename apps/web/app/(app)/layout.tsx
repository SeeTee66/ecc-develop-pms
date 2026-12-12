import Link from 'next/link';
import { redirect } from 'next/navigation';

import type { MeDto } from '@resmart/contracts';

import { logout } from '@/app/actions';
import { apiFetch } from '@/lib/api';

type NavItem = { href: string; label: string; permission: string };

// Each entry declares the permission the target page needs (spec §2.2, UX-01:
// out-of-scope areas do not appear). The API re-checks every call server-side.
const NAV: NavItem[] = [
  { href: '/rooms', label: 'Camere', permission: 'rooms.list' },
  { href: '/planning', label: 'Planning', permission: 'planning.read' },
  { href: '/reservations', label: 'Prenotazioni', permission: 'reservations.list' },
  { href: '/stays', label: 'Soggiorni', permission: 'stays.list' },
  { href: '/guests', label: 'Ospiti', permission: 'guests.read' },
  { href: '/groups', label: 'Gruppi', permission: 'groups.read' },
  { href: '/revenue', label: 'Revenue', permission: 'revenue.read' },
  { href: '/operations', label: 'Report', permission: 'reports.operations' },
  { href: '/automation', label: 'Automazioni', permission: 'automation.read' },
  { href: '/integrations', label: 'Integrazioni', permission: 'integrations.read' },
  { href: '/organization', label: 'Organizzazione', permission: 'organization.read' },
  { href: '/users', label: 'Utenti', permission: 'users.read' },
  { href: '/messages', label: 'Messaggi', permission: 'messages.read' },
  { href: '/housekeeping', label: 'Housekeeping', permission: 'housekeeping.read' },
  { href: '/cashiering', label: 'Cassa', permission: 'folios.read' },
  { href: '/rates', label: 'Tariffe', permission: 'rates.list' },
  { href: '/upsells', label: 'Upselling', permission: 'upsells.read' },
  { href: '/emails', label: 'Email', permission: 'emails.read' },
  { href: '/calendar', label: 'Calendario prezzi', permission: 'calendar.read' },
  { href: '/restrictions', label: 'Restrizioni', permission: 'restrictions.read' },
  { href: '/analytics', label: 'Andamento', permission: 'analytics.read' },
  { href: '/onboarding', label: 'Avvio', permission: 'rooms.list' },
  { href: '/migration', label: 'Migrazione', permission: 'migration.read' },
  { href: '/close', label: 'Chiusura giornata', permission: 'close.get' }
];

export default async function AppLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const me = await apiFetch<MeDto>('/me');
  if (me.status !== 200) redirect('/');

  const { user, tenant } = me.data;
  const allowed = new Set(me.data.permissions);
  // UX-01: only the areas this role can actually use are offered.
  const nav = NAV.filter((item) => allowed.has(item.permission));

  return (
    <div className="mx-auto flex min-h-screen max-w-5xl flex-col gap-6 px-4 py-6">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 pb-4">
        <div className="flex items-center gap-4">
          <span className="text-lg font-semibold tracking-tight">RESMART</span>
          <nav className="flex gap-1">
            {nav.map((item) => (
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
