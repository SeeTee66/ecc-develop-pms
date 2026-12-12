import { createStaffUser } from '@/app/actions';
import { apiFetch } from '@/lib/api';
import type { MeDto, UserDto } from '@resmart/contracts';

const ROLE_LABELS: Record<UserDto['role'], string> = {
  admin: 'Amministratore',
  duty_manager: 'Direttore',
  reception: 'Reception',
  housekeeping: 'Housekeeping',
  accounting: 'Contabilita'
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
  const list = users.status === 200 ? users.data : [];

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">Utenti</h2>
        <p className="text-sm text-stone-600">
          Account della proprieta e ruolo assegnato. Il ruolo decide cosa l'utente vede e puo fare: ogni
          operazione resta verificata dal server, la navigazione mostra solo le aree consentite.
        </p>
      </section>

      {sp.error ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {sp.error === 'invalid'
            ? 'Compila tutti i campi: la password deve avere almeno 8 caratteri.'
            : 'Creazione rifiutata: email gia registrata o ruolo non valido.'}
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
            </tr>
          </thead>
          <tbody>
            {list.map((user) => (
              <tr key={user.id} data-testid="user-row" className="border-t border-stone-100">
                <td className="px-4 py-2">{user.name}</td>
                <td className="px-4 py-2">{user.email}</td>
                <td className="px-4 py-2">{ROLE_LABELS[user.role] ?? user.role}</td>
              </tr>
            ))}
            {list.length === 0 ? (
              <tr>
                <td colSpan={3} className="px-4 py-6 text-center text-stone-500">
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
