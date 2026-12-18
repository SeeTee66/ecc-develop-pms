import type { MeDto } from '@resmart/contracts';

import { apiFetch } from '@/lib/api';

import { MfaPanel } from './mfa-panel';

/**
 * Self-service security page (FR-25-02, NFR-02): the factor belongs to the user,
 * so anyone can enrol. Disabling requires the password, and administrators can
 * reset a lost device from /users (audited) — no secret is ever displayed again.
 */
export default async function SecurityPage() {
  const [me, status] = await Promise.all([
    apiFetch<MeDto>('/me'),
    apiFetch<{ enabled: boolean; pending: boolean; recoveryCodesLeft: number }>('/auth/mfa/status')
  ]);

  const profile = me.status === 200 ? me.data : null;
  const mfa = status.status === 200 ? status.data : { enabled: false, pending: false, recoveryCodesLeft: 0 };

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">Sicurezza</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          {profile ? `${profile.user.name} · ${profile.user.role}` : 'Profilo non disponibile'} — la MFA protegge l’accesso anche se la
          password viene rubata. È fortemente consigliata per amministratore e direttore.
        </p>
      </header>

      <MfaPanel enabled={mfa.enabled} recoveryCodesLeft={mfa.recoveryCodesLeft} />

      <section className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Sessione</h2>
        <p className="mt-2">
          Ogni accesso crea una sessione revocabile lato server. Uscendo, la sessione viene chiusa subito; disattivare un
          account revoca tutte le sue sessioni.
        </p>
      </section>
    </div>
  );
}
