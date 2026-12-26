import Link from 'next/link';

import { createStaffInvite, createStaffUser, revokeStaffInvite, revokeStaffSessions, setStaffUserStatus } from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';
import { nativeSelectClass } from '@/lib/ui';
import type { MeDto, UserDto, UserInviteDto } from '@resmart/contracts';

const ROLE_LABELS: Record<UserDto['role'], string> = {
  admin: 'Amministratore',
  duty_manager: 'Direttore',
  reception: 'Reception',
  housekeeping: 'Housekeeping',
  accounting: 'Contabilita'
};

const INVITE_LABELS: Record<UserInviteDto['status'], string> = {
  pending: 'In attesa',
  accepted: 'Accettato',
  revoked: 'Annullato',
  expired: 'Scaduto'
};

const ERROR_MESSAGES: Record<string, string> = {
  invalid: 'Compila tutti i campi: la password deve avere almeno 8 caratteri.',
  rejected: 'Operazione rifiutata: email gia registrata, ruolo o utente non valido.',
  self: 'Non puoi disattivare il tuo stesso account.',
  'invite-invalid': 'Compila nome, email e ruolo per inviare l invito.',
  'invite-rejected': 'Invito rifiutato: email già registrata o dati non validi.',
  'session-dead': 'La sessione scelta era già chiusa: nessuna azione eseguita.'
};

export default async function UsersPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string; invited?: string; revoked?: string }>;
}) {
  const [sp, me] = await Promise.all([searchParams, apiFetch<MeDto>('/me')]);
  const canRead = me.status === 200 && me.data.permissions.includes('users.read');
  const canManage = me.status === 200 && me.data.permissions.includes('users.manage');
  const ownId = me.status === 200 ? me.data.user.id : null;

  const [users, invites] = canRead
    ? await Promise.all([apiFetch<UserDto[]>('/users'), apiFetch<UserInviteDto[]>('/users/invites')])
    : [{ status: 0, data: [] as UserDto[] }, { status: 0, data: [] as UserInviteDto[] }];

  const list = users.status === 200 ? users.data : [];
  const inviteList = invites.status === 200 ? invites.data : [];
  const error = sp.error ? ERROR_MESSAGES[sp.error] ?? ERROR_MESSAGES.rejected : null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <PageHeader
          title="Utenti"
          description="Account della proprieta e ruolo assegnato. Il ruolo decide cosa l utente vede e puo fare: ogni operazione resta verificata dal server, la navigazione mostra solo le aree consentite."
        />
        <p className="text-sm text-muted-foreground">
          Un account disattivato non puo accedere e le sessioni gia aperte smettono di funzionare subito;
          lo storico resta consultabile nell audit. Riattivandolo servono nuove credenziali di accesso:
          i token precedenti restano revocati. Le sessioni aperte di un collega si possono anche
          revocare senza disattivarlo: l account resta attivo e la persona accede di nuovo.
        </p>
      </div>

      {error ? <FormAlert>{error}</FormAlert> : null}

      {sp.invited ? (
        <p data-testid="invite-link" className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
          Invito creato. Link da consegnare alla persona:{' '}
          <code className="break-all font-mono text-xs">{sp.invited}</code>
        </p>
      ) : null}

      {sp.revoked !== undefined ? (
        <p data-testid="sessions-revoked" className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
          Sessioni revocate: {sp.revoked}
        </p>
      ) : null}

      {canManage ? (
        <Card>
          <CardHeader>
            <CardTitle>Nuovo utente</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-6">
            <form action={createStaffUser} data-testid="user-form" className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-2 text-sm">
                <Label htmlFor="user-name">Nome</Label>
                <Input id="user-name" name="name" required />
              </div>
              <div className="flex flex-col gap-2 text-sm">
                <Label htmlFor="user-email">Email</Label>
                <Input id="user-email" name="email" type="email" required />
              </div>
              <div className="flex flex-col gap-2 text-sm">
                <Label htmlFor="user-role">Ruolo</Label>
                <select id="user-role" name="role" required defaultValue="reception" className={`${nativeSelectClass} w-44`}>
                  {Object.entries(ROLE_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-2 text-sm">
                <Label htmlFor="user-password">Password iniziale</Label>
                <Input id="user-password" name="password" type="password" required minLength={8} />
              </div>
              <Button type="submit">Crea utente</Button>
            </form>

            <div className="flex flex-col gap-3">
              <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                Invita un collega (sceglie lui la password)
              </h3>
              <form action={createStaffInvite} data-testid="invite-form" className="flex flex-wrap items-end gap-3">
                <div className="flex flex-col gap-2 text-sm">
                  <Label htmlFor="invite-name">Nome</Label>
                  <Input id="invite-name" name="name" required />
                </div>
                <div className="flex flex-col gap-2 text-sm">
                  <Label htmlFor="invite-email">Email</Label>
                  <Input id="invite-email" name="email" type="email" required />
                </div>
                <div className="flex flex-col gap-2 text-sm">
                  <Label htmlFor="invite-role">Ruolo</Label>
                  <select id="invite-role" name="role" required defaultValue="reception" className={`${nativeSelectClass} w-44`}>
                    {Object.entries(ROLE_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <Button type="submit" variant="outline">
                  Invia invito
                </Button>
              </form>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Ruolo</TableHead>
                <TableHead>Stato</TableHead>
                {canManage ? <TableHead>Azioni</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((user) => (
                <TableRow key={user.id} data-testid="user-row">
                  <TableCell>{user.name}</TableCell>
                  <TableCell>{user.email}</TableCell>
                  <TableCell>{ROLE_LABELS[user.role] ?? user.role}</TableCell>
                  <TableCell data-testid="user-status">
                    {user.status === 'disabled' ? (
                      <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-foreground/80">Disattivato</span>
                    ) : (
                      <span className="rounded-full bg-success/10 px-2 py-0.5 text-xs text-success">Attivo</span>
                    )}
                  </TableCell>
                  {canManage ? (
                    <TableCell>
                      {user.id === ownId ? (
                        <span className="text-xs text-muted-foreground">Account corrente</span>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                        <Button asChild variant="ghost" size="xs">
                          <Link href={'/users/' + user.id + '/sessions'}>Sessioni</Link>
                        </Button>
                        <form action={setStaffUserStatus}>
                          <input type="hidden" name="id" value={user.id} />
                          <input type="hidden" name="status" value={user.status === 'active' ? 'disabled' : 'active'} />
                          <input
                            type="hidden"
                            name="reason"
                            value={user.status === 'active' ? 'disattivazione da elenco utenti' : 'riattivazione da elenco utenti'}
                          />
                          <Button type="submit" variant="outline" size="xs">
                            {user.status === 'active' ? 'Disattiva' : 'Riattiva'}
                          </Button>
                        </form>
                        {user.status === 'active' ? (
                          <form action={revokeStaffSessions}>
                            <input type="hidden" name="id" value={user.id} />
                            <Button type="submit" variant="ghost" size="xs">
                              Revoca sessioni
                            </Button>
                          </form>
                        ) : null}
                        </div>
                      )}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
              {list.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={canManage ? 5 : 4} className="h-20 text-center text-muted-foreground">
                    Nessun utente visibile.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Inviti</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Ruolo</TableHead>
                <TableHead>Stato</TableHead>
                <TableHead>Scade</TableHead>
                {canManage ? <TableHead>Azioni</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {inviteList.map((invite) => (
                <TableRow key={invite.id} data-testid="invite-row">
                  <TableCell>{invite.name}</TableCell>
                  <TableCell>{invite.email}</TableCell>
                  <TableCell>{ROLE_LABELS[invite.role] ?? invite.role}</TableCell>
                  <TableCell>{INVITE_LABELS[invite.status] ?? invite.status}</TableCell>
                  <TableCell>{invite.expiresAt.slice(0, 10)}</TableCell>
                  {canManage ? (
                    <TableCell>
                      {invite.status === 'pending' ? (
                        <form action={revokeStaffInvite}>
                          <input type="hidden" name="id" value={invite.id} />
                          <Button type="submit" variant="outline" size="xs">
                            Annulla invito
                          </Button>
                        </form>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
              {inviteList.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={canManage ? 6 : 5} className="h-20 text-center text-muted-foreground">
                    Nessun invito inviato.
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
