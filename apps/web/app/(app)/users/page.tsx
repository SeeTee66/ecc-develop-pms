import { createStaffInvite, createStaffUser, revokeStaffInvite, setStaffUserStatus } from '@/app/actions';
import { apiFetch } from '@/lib/api';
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
  'invite-rejected': 'Invito rifiutato: email già registrata o dati non validi.'
};

export default async function UsersPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string; invited?: string }>;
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
      <section className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">Utenti</h2>
        <p className="text-sm text-muted-foreground">
          Account della proprieta e ruolo assegnato. Il ruolo decide cosa l utente vede e puo fare: ogni
          operazione resta verificata dal server, la navigazione mostra solo le aree consentite.
        </p>
        <p className="text-sm text-muted-foreground">
          Un account disattivato non puo accedere e le sessioni gia aperte smettono di funzionare subito;
          lo storico resta consultabile nell audit. Riattivandolo servono nuove credenziali di accesso:
          i token precedenti restano revocati.
        </p>
      </section>

      {error ? (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {sp.invited ? (
        <p data-testid="invite-link" className="rounded-lg bg-success/10 px-3 py-2 text-sm text-success">
          Invito creato. Link da consegnare alla persona:{' '}
          <code className="break-all font-mono text-xs">{sp.invited}</code>
        </p>
      ) : null}

      {canManage ? (
        <section className="rounded-xl border border-border bg-card p-4">
          <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Nuovo utente</h3>
          <form action={createStaffUser} data-testid="user-form" className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-sm">
              Nome
              <input name="name" required className="rounded-lg border border-input px-3 py-2" />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Email
              <input name="email" type="email" required className="rounded-lg border border-input px-3 py-2" />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Ruolo
              <select name="role" required defaultValue="reception" className="rounded-lg border border-input px-3 py-2">
                {Object.entries(ROLE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Password iniziale
              <input name="password" type="password" required minLength={8} className="rounded-lg border border-input px-3 py-2" />
            </label>
            <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
              Crea utente
            </button>
          </form>

          <h3 className="mb-3 mt-6 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            Invita un collega (sceglie lui la password)
          </h3>
          <form action={createStaffInvite} data-testid="invite-form" className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-sm">
              Nome
              <input name="name" required className="rounded-lg border border-input px-3 py-2" />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Email
              <input name="email" type="email" required className="rounded-lg border border-input px-3 py-2" />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Ruolo
              <select name="role" required defaultValue="reception" className="rounded-lg border border-input px-3 py-2">
                {Object.entries(ROLE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="rounded-lg border border-input px-4 py-2 text-sm font-medium hover:bg-muted">
              Invia invito
            </button>
          </form>
        </section>
      ) : null}

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-4 py-2">Nome</th>
              <th className="px-4 py-2">Email</th>
              <th className="px-4 py-2">Ruolo</th>
              <th className="px-4 py-2">Stato</th>
              {canManage ? <th className="px-4 py-2">Azioni</th> : null}
            </tr>
          </thead>
          <tbody>
            {list.map((user) => (
              <tr key={user.id} data-testid="user-row" className="border-t border-border/60">
                <td className="px-4 py-2">{user.name}</td>
                <td className="px-4 py-2">{user.email}</td>
                <td className="px-4 py-2">{ROLE_LABELS[user.role] ?? user.role}</td>
                <td className="px-4 py-2" data-testid="user-status">
                  {user.status === 'disabled' ? (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-foreground/80">Disattivato</span>
                  ) : (
                    <span className="rounded-full bg-success/10 px-2 py-0.5 text-xs text-success">Attivo</span>
                  )}
                </td>
                {canManage ? (
                  <td className="px-4 py-2">
                    {user.id === ownId ? (
                      <span className="text-xs text-muted-foreground">Account corrente</span>
                    ) : (
                      <form action={setStaffUserStatus}>
                        <input type="hidden" name="id" value={user.id} />
                        <input type="hidden" name="status" value={user.status === 'active' ? 'disabled' : 'active'} />
                        <input
                          type="hidden"
                          name="reason"
                          value={user.status === 'active' ? 'disattivazione da elenco utenti' : 'riattivazione da elenco utenti'}
                        />
                        <button
                          type="submit"
                          className="rounded-lg border border-input px-3 py-1 text-xs hover:bg-muted"
                        >
                          {user.status === 'active' ? 'Disattiva' : 'Riattiva'}
                        </button>
                      </form>
                    )}
                  </td>
                ) : null}
              </tr>
            ))}
            {list.length === 0 ? (
              <tr>
                <td colSpan={canManage ? 5 : 4} className="px-4 py-6 text-center text-muted-foreground">
                  Nessun utente visibile.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </section>

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <h3 className="px-4 pt-4 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Inviti</h3>
        <table className="mt-2 w-full text-sm">
          <thead className="bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-4 py-2">Nome</th>
              <th className="px-4 py-2">Email</th>
              <th className="px-4 py-2">Ruolo</th>
              <th className="px-4 py-2">Stato</th>
              <th className="px-4 py-2">Scade</th>
              {canManage ? <th className="px-4 py-2">Azioni</th> : null}
            </tr>
          </thead>
          <tbody>
            {inviteList.map((invite) => (
              <tr key={invite.id} data-testid="invite-row" className="border-t border-border/60">
                <td className="px-4 py-2">{invite.name}</td>
                <td className="px-4 py-2">{invite.email}</td>
                <td className="px-4 py-2">{ROLE_LABELS[invite.role] ?? invite.role}</td>
                <td className="px-4 py-2">{INVITE_LABELS[invite.status] ?? invite.status}</td>
                <td className="px-4 py-2">{invite.expiresAt.slice(0, 10)}</td>
                {canManage ? (
                  <td className="px-4 py-2">
                    {invite.status === 'pending' ? (
                      <form action={revokeStaffInvite}>
                        <input type="hidden" name="id" value={invite.id} />
                        <button
                          type="submit"
                          className="rounded-lg border border-input px-3 py-1 text-xs hover:bg-muted"
                        >
                          Annulla invito
                        </button>
                      </form>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </td>
                ) : null}
              </tr>
            ))}
            {inviteList.length === 0 ? (
              <tr>
                <td colSpan={canManage ? 6 : 5} className="px-4 py-6 text-center text-muted-foreground">
                  Nessun invito inviato.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </section>
    </div>
  );
}
