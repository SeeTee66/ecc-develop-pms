import { apiFetch } from '@/lib/api';
import { anonymiseGuest, createGuest, setGuestConsent } from '@/app/actions';

interface GuestDto {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  marketingConsent: boolean;
  anonymisedAt: string | null;
}

export default async function GuestsPage({
  searchParams
}: {
  searchParams: Promise<{ q?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const guests = await apiFetch<GuestDto[]>(`/guests${sp.q ? `?q=${encodeURIComponent(sp.q)}` : ''}`);

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h2 className="text-xl font-semibold">Ospiti</h2>
        <p className="text-sm text-muted-foreground">
          Anagrafica unica della struttura. Il consenso marketing è registrato con fonte e data; la cancellazione GDPR mantiene lo storico del soggiorno.
        </p>
        <form method="get" className="flex flex-wrap items-end gap-3 text-sm">
          <label className="flex flex-col gap-1">
            Cerca
            <input
              name="q"
              defaultValue={sp.q ?? ''}
              placeholder="nome o email"
              className="rounded-lg border border-input px-3 py-2"
            />
          </label>
          <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
            Cerca
          </button>
        </form>
        {sp.error ? (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            Operazione non riuscita: email già censita o dato non valido.
          </p>
        ) : null}
      </header>

      <section className="rounded-xl border border-border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Nuovo ospite</h3>
        <form action={createGuest} className="grid gap-3 sm:grid-cols-5">
          <label className="flex flex-col gap-1 text-sm">
            Nome
            <input name="firstName" required className="rounded-lg border border-input px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Cognome
            <input name="lastName" required className="rounded-lg border border-input px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Email
            <input name="email" type="email" className="rounded-lg border border-input px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Telefono
            <input name="phone" className="rounded-lg border border-input px-3 py-2" />
          </label>
          <button type="submit" className="self-end rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
            Aggiungi ospite
          </button>
        </form>
      </section>

      <section className="rounded-xl border border-border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Registro</h3>
        {guests.status > 299 ? (
          <p className="text-sm text-destructive">Registro non disponibile.</p>
        ) : guests.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nessun ospite censito.</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="py-2">Ospite</th>
                <th className="py-2">Email</th>
                <th className="py-2">Consenso</th>
                <th className="py-2">Azioni</th>
              </tr>
            </thead>
            <tbody>
              {guests.data.map((guest) => (
                <tr key={guest.id} className="border-b border-border/60 last:border-0">
                  <td className="py-2">
                    {guest.firstName} {guest.lastName}
                  </td>
                  <td className="py-2">{guest.email ?? '—'}</td>
                  <td className="py-2">
                    <span className={guest.marketingConsent ? 'text-success' : 'text-muted-foreground'}>
                      {guest.marketingConsent ? 'Marketing sì' : 'Marketing no'}
                    </span>
                  </td>
                  <td className="flex flex-wrap gap-2 py-2">
                    <form action={setGuestConsent}>
                      <input type="hidden" name="id" value={guest.id} />
                      <input type="hidden" name="granted" value={guest.marketingConsent ? 'false' : 'true'} />
                      <button type="submit" className="rounded-lg border border-input px-3 py-1 text-xs hover:bg-muted/50">
                        {guest.marketingConsent ? 'Revoca consenso' : 'Registra consenso'}
                      </button>
                    </form>
                    <form action={anonymiseGuest}>
                      <input type="hidden" name="id" value={guest.id} />
                      <button type="submit" className="rounded-lg border border-destructive/30 px-3 py-1 text-xs text-destructive hover:bg-destructive/10">
                        Anonimizza (GDPR)
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
