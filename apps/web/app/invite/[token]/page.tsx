import { acceptStaffInvite } from '@/app/actions';

const ERRORS: Record<string, string> = {
  short: 'La password deve avere almeno 8 caratteri.',
  INVITE_INVALID: 'Link non valido: chiedi un nuovo invito all amministratore.',
  INVITE_USED: 'Questo invito è già stato usato. Se non ricordi la password, chiedi un nuovo invito.',
  INVITE_REVOKED: 'Questo invito è stato annullato dalla struttura.',
  INVITE_EXPIRED: 'Questo invito è scaduto: chiedi un nuovo invito.',
  USER_EMAIL_TAKEN: 'Esiste già un account con questa email: accedi o chiedi assistenza.'
};

/**
 * Public acceptance page (FR-25-02): the invitee reads identity and role from the
 * invite and chooses the password. The API is the authority on expiry/use.
 */
export default async function InvitePage({
  params,
  searchParams
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const [{ token }, sp] = await Promise.all([params, searchParams]);
  const error = sp.error ? ERRORS[sp.error] ?? ERRORS.INVITE_INVALID : null;

  return (
    <main className="flex min-h-screen items-center justify-center px-6">
      <section className="flex w-full max-w-sm flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">RESMART PMS</h1>
          <p className="text-sm text-muted-foreground">
            Scegli la password del tuo account. Dopo di che potrai accedere con la tua email.
          </p>
        </header>

        {error ? (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        ) : null}

        <form action={acceptStaffInvite} className="flex flex-col gap-3">
          <input type="hidden" name="token" value={token} />
          <label className="flex flex-col gap-1 text-sm">
            Password
            <input
              name="password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              className="rounded-lg border border-input px-3 py-2"
            />
          </label>
          <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
            Attiva account
          </button>
        </form>
      </section>
    </main>
  );
}
