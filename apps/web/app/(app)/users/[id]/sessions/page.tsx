import Link from 'next/link';
import { notFound } from 'next/navigation';

import type { MeDto, UserDto, UserSessionDto } from '@resmart/contracts';

import { revokeStaffSession } from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';

const STATUS_LABELS: Record<UserSessionDto['status'], string> = {
  active: 'Attiva',
  revoked: 'Revocata',
  expired: 'Scaduta'
};

const STATUS_BADGE: Record<UserSessionDto['status'], 'default' | 'secondary' | 'outline'> = {
  active: 'default',
  revoked: 'outline',
  expired: 'secondary'
};

const ERROR_MESSAGES: Record<string, string> = {
  'session-dead': 'La sessione scelta era gia chiusa: nessuna azione eseguita.',
  rejected: 'Operazione rifiutata: utente o sessione non validi.'
};

function formatInstant(iso: string): string {
  return iso.replace('T', ' ').slice(0, 16);
}

/**
 * Sessions of a colleague (FR-25-02, T3.20): an administrator revokes one
 * chosen session without disabling the account. The API stays the authority.
 */
export default async function UserSessionsPage({
  params,
  searchParams
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; revoked?: string }>;
}) {
  const [{ id }, sp, me] = await Promise.all([params, searchParams, apiFetch<MeDto>('/me')]);
  const canRead = me.status === 200 && me.data.permissions.includes('users.read');
  const canManage = me.status === 200 && me.data.permissions.includes('users.manage');

  const encoded = encodeURIComponent(id);
  const [sessions, users] = canRead
    ? await Promise.all([
        apiFetch<UserSessionDto[]>('/users/' + encoded + '/sessions'),
        apiFetch<UserDto[]>('/users')
      ])
    : [{ status: 0, data: [] as UserSessionDto[] }, { status: 0, data: [] as UserDto[] }];

  if (canRead && sessions.status === 404) notFound();

  const target = users.status === 200 ? users.data.find((u) => u.id === id) : undefined;
  const rows = sessions.status === 200 ? sessions.data : [];
  const error = sp.error ? ERROR_MESSAGES[sp.error] ?? ERROR_MESSAGES.rejected : null;
  const activeCount = rows.filter((s) => s.status === 'active').length;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <PageHeader
          title={target ? 'Sessioni di ' + target.name : 'Sessioni'}
          description="Accessi registrati per questo account: qui si revoca una singola sessione scelta senza disattivare la persona. L account e le altre sessioni restano attivi, la sessione revocata smette di funzionare subito."
          actions={
            <Button asChild variant="outline" size="sm">
              <Link href="/users">Torna agli utenti</Link>
            </Button>
          }
        />
        <p className="text-sm text-muted-foreground" data-testid="sessions-summary">
          Sessioni attive: {activeCount} su {rows.length} registrate.
        </p>
      </div>

      {error ? <FormAlert>{error}</FormAlert> : null}

      {sp.revoked ? (
        <p
          data-testid="session-revoked"
          className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success"
        >
          Sessione revocata. L account resta attivo.
        </p>
      ) : null}

      <Card>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Sessione</TableHead>
                <TableHead>Iniziata</TableHead>
                <TableHead>Scade</TableHead>
                <TableHead>Stato</TableHead>
                {canManage ? <TableHead>Azioni</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((session) => (
                <TableRow key={session.id} data-testid="session-row">
                  <TableCell className="font-mono text-xs">{session.id.slice(0, 8)}</TableCell>
                  <TableCell>{formatInstant(session.issuedAt)}</TableCell>
                  <TableCell>{formatInstant(session.expiresAt)}</TableCell>
                  <TableCell data-testid="session-status">
                    <Badge variant={STATUS_BADGE[session.status]}>
                      {STATUS_LABELS[session.status] ?? session.status}
                    </Badge>
                  </TableCell>
                  {canManage ? (
                    <TableCell>
                      {session.status === 'active' ? (
                        <form action={revokeStaffSession}>
                          <input type="hidden" name="id" value={id} />
                          <input type="hidden" name="sessionId" value={session.id} />
                          <Button type="submit" variant="outline" size="xs">
                            Revoca sessione
                          </Button>
                        </form>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={canManage ? 5 : 4} className="h-20 text-center text-muted-foreground">
                    Nessuna sessione registrata per questo account.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
