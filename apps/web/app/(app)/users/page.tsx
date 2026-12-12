import { createStaffUser, setStaffUserStatus } from '@/app/actions';
import { apiFetch } from '@/lib/api';
import type { MeDto, UserDto } from '@resmart/contracts';

const ROLE_LABELS: Record<UserDto['role'], string> = {
  admin: 'Amministratore',
  duty_manager: 'Direttore',
  reception: 'Reception',
  housekeeping: 'Housekeeping',
  accounting: 'Contabilita'
};

const ERROR_MESSAGES: Record<string, string> = {
  invalid: 'Compila tutti i campi: la password deve avere almeno 8 caratteri.',
  rejected: 'Operazione rifiutata: email gia registrata, ruolo o utente non valido.',
  self: 'Non puoi disattivare il tuo stesso account.',
  lastadmin: 'Non puoi disattivare l ultimo amministratore attivo della struttura.'
};

export default async function UsersPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const [sp, me, users] = await Promise.all([
    searchParams,
    apiFetch<MeDto>('/me'),
    apiFetch<UserDto[]>('/users')
  ]);

  const canManage = me.status === 200 && me.data.permissions.includes('users.manage');
  const ownId = me.status === 200 ? me.data.user.id : null;
  const list = users.status === 200 ? users.data : [];
  const error = sp.error ? ERROR_MESSAGES[sp.error] ?? ERROR_MESSAGES.rejected : null;

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">Utenti</h2>
        <p className="text-sm text-stone-600">
          Account della proprieta e ruolo assegnato. Il ruolo decide cosa l utente vede e puo fare: ogni
          operazione resta verificata dal server, la navigazione mostra solo le aree consentite.
        </p>
        <p className="text-sm text-stone-600">
          Un account disattivato non puo accedere e le sessioni gia aperte smettono di funzionare subito;
          lo storico resta consultabile nell audit. Riattivandolo servono nuove credenziali di accesso:
          i token precedenti restano revocati.
        </p>
      </section>

      {error ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      ) : null}

      {canManage ? (
        <section className="rounded-xl border border-stone-200 bg-white p-4">
          <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">Nuovo utente</h3>
          <form action={createStaffUser} data-testid="user-form" className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-sm">
              Nome
              <input name="name" required className="rounded-lg border border-stone-300 px-3 py-2" />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Email
              <input name="email" type="email" required className="rounded-lg border border-stone-300 px-3 py-2" />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Ruolo
              <select name="role" required defaultValue="reception" className="rounded-lg border border-stone-300 px-3 py-2">
                {Object.entries(ROLE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Password iniziale
              <input name="password" type="password" required minLength={8} className="rounded-lg border border-stone-300 px-3 py-2" />
            </label>
            <button type="submit" className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white">
              Crea utente
            </button>
          </form>
        </section>
      ) : null}

      <section className="overflow-hidden rounded-xl border border-stone-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-stone-100 text-left text-xs uppercase tracking-wide text-stone-500">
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
              <tr key={user.id} data-testid="user-row" className="border-t border-stone-100">
                <td className="px-4 py-2">{user.name}</td>
                <td className="px-4 py-2">{user.email}</td>
                <td className="px-4 py-2">{ROLE_LABELS[user.role] ?? user.role}</td>
                <td className="px-4 py-2" data-testid="user-status">
                  {user.status === 'disabled' ? (
                    <span className="rounded-full bg-stone-200 px-2 py-0.5 text-xs text-stone-700">Disattivato</span>
                  ) : (
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs text-emerald-700">Attivo</span>
                  )}
                </td>
                {canManage ? (
                  <td className="px-4 py-2">
                    {user.id === ownId ? (
                      <span className="text-xs text-stone-400">Account corrente</span>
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
                          className="rounded-lg border border-stone-300 px-3 py-1 text-xs hover:bg-stone-200"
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
                <td colSpan={canManage ? 5 : 4} className="px-4 py-6 text-center text-stone-500">
                  Nessun utente visibile.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </section>
    </div>
  );
}
