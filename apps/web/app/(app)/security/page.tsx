import type { MeDto } from '@resmart/contracts';

import { apiFetch } from '@/lib/api';
import { PageHeader } from '@/components/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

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
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Sicurezza"
        description={`${profile ? `${profile.user.name} · ${profile.user.role}` : 'Profilo non disponibile'} — la MFA protegge l’accesso anche se la password viene rubata. È fortemente consigliata per amministratore e direttore.`}
      />

      <MfaPanel enabled={mfa.enabled} recoveryCodesLeft={mfa.recoveryCodesLeft} />

      <Card>
        <CardHeader>
          <CardTitle>Sessione</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            Ogni accesso crea una sessione revocabile lato server. Uscendo, la sessione viene chiusa subito; disattivare un
            account revoca tutte le sue sessioni.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
