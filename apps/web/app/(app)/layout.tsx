import { redirect } from 'next/navigation';

import type { MeDto } from '@resmart/contracts';

import { AppSidebar, type NavItem } from '@/components/app-sidebar';
import { Separator } from '@/components/ui/separator';
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar';
import { apiFetch } from '@/lib/api';

type NavEntry = NavItem & { permission: string };

// Each entry declares the permission the target page needs (spec §2.2, UX-01:
// out-of-scope areas do not appear). The API re-checks every call server-side.
const NAV: NavEntry[] = [
  { href: '/rooms', label: 'Camere', group: 'Front office', permission: 'rooms.list' },
  { href: '/planning', label: 'Planning', group: 'Front office', permission: 'planning.read' },
  { href: '/reservations', label: 'Prenotazioni', group: 'Front office', permission: 'reservations.list' },
  { href: '/stays', label: 'Soggiorni', group: 'Front office', permission: 'stays.list' },
  { href: '/housekeeping', label: 'Housekeeping', group: 'Front office', permission: 'housekeeping.read' },
  { href: '/cashiering', label: 'Cassa', group: 'Front office', permission: 'folios.read' },
  { href: '/close', label: 'Chiusura giornata', group: 'Front office', permission: 'close.get' },
  { href: '/rates', label: 'Tariffe', group: 'Pricing', permission: 'rates.list' },
  { href: '/restrictions', label: 'Restrizioni', group: 'Pricing', permission: 'restrictions.read' },
  { href: '/calendar', label: 'Calendario prezzi', group: 'Pricing', permission: 'calendar.read' },
  { href: '/guests', label: 'Ospiti', group: 'Ricavi e ospiti', permission: 'guests.read' },
  { href: '/groups', label: 'Gruppi', group: 'Ricavi e ospiti', permission: 'groups.read' },
  { href: '/revenue', label: 'Revenue', group: 'Ricavi e ospiti', permission: 'revenue.read' },
  { href: '/upsells', label: 'Upselling', group: 'Ricavi e ospiti', permission: 'upsells.read' },
  { href: '/messages', label: 'Messaggi', group: 'Ricavi e ospiti', permission: 'messages.read' },
  { href: '/operations', label: 'Report', group: 'Ricavi e ospiti', permission: 'reports.operations' },
  { href: '/analytics', label: 'Andamento', group: 'Ricavi e ospiti', permission: 'analytics.read' },
  { href: '/automation', label: 'Automazioni', group: 'Sistema', permission: 'automation.read' },
  { href: '/integrations', label: 'Integrazioni', group: 'Sistema', permission: 'integrations.read' },
  { href: '/organization', label: 'Organizzazione', group: 'Sistema', permission: 'organization.read' },
  { href: '/users', label: 'Utenti', group: 'Sistema', permission: 'users.read' },
  { href: '/emails', label: 'Email', group: 'Sistema', permission: 'emails.read' },
  { href: '/migration', label: 'Migrazione', group: 'Sistema', permission: 'migration.read' },
  { href: '/onboarding', label: 'Avvio', group: 'Sistema', permission: 'rooms.list' }
];

export default async function AppLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const me = await apiFetch<MeDto>('/me');
  if (me.status !== 200) redirect('/');

  const { user, tenant } = me.data;
  const allowed = new Set(me.data.permissions);
  // UX-01: only the areas this role can actually use are offered.
  const nav: NavItem[] = NAV.filter((item) => allowed.has(item.permission)).map(({ href, label, group }) => ({
    href,
    label,
    group
  }));

  return (
    <SidebarProvider>
      <AppSidebar items={nav} user={{ name: user.name, role: user.role }} />
      <SidebarInset>
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-4">
          <SidebarTrigger aria-label="Apri o chiudi la navigazione" />
          <Separator orientation="vertical" className="h-5" />
          <div className="flex min-w-0 flex-col leading-tight">
            <span className="truncate text-sm font-medium">{tenant.name}</span>
            <span className="truncate text-xs text-muted-foreground">Gestione operativa</span>
          </div>
          <span className="ml-auto shrink-0 text-sm text-muted-foreground">
            Data aziendale <strong className="font-medium text-foreground">{tenant.businessDate}</strong>
          </span>
        </header>

        <main className="flex flex-1 flex-col gap-6 p-4 md:p-6">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">{children}</div>
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}
