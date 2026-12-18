import { apiFetch } from '@/lib/api';

interface EmailLogDto {
  id: string;
  kind: string;
  reservationId: string | null;
  body: string | null;
  recipient: string;
  subject: string;
  provider: string;
  status: string;
  createdAt: string;
}

const KIND_LABEL: Record<string, string> = {
  booking_confirmation: 'Conferma prenotazione',
  guest_message: 'Messaggio all’ospite'
};

/** 'recorded' is the sandbox outcome: the message was logged, not delivered. */
const STATUS_LABEL: Record<string, string> = {
  recorded: 'Registrata (sandbox)',
  sent: 'Inviata',
  failed: 'Non riuscita',
  suppressed: 'Soppressa (connettore in pausa)'
};

function when(iso: string): string {
  return iso.replace('T', ' ').slice(0, 16);
}

export default async function EmailsPage() {
  const emails = await apiFetch<EmailLogDto[]>('/emails?limit=50');
  const rows = emails.status === 200 ? emails.data : [];

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">Registro email</h2>
        <p className="text-sm text-muted-foreground">
          Sola lettura: ogni tentativo di invio transazionale con destinatario, oggetto, provider e stato reale.
          In sandbox lo stato è “registrata” e non viene presentato come consegnato.
        </p>
      </header>

      {emails.status !== 200 ? (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          Registro non disponibile: verifica i permessi del tuo ruolo.
        </p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nessun invio registrato.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th className="px-4 py-3 font-medium">Data</th>
                <th className="px-4 py-3 font-medium">Destinatario</th>
                <th className="px-4 py-3 font-medium">Oggetto</th>
                <th className="px-4 py-3 font-medium">Tipo</th>
                <th className="px-4 py-3 font-medium">Provider</th>
                <th className="px-4 py-3 font-medium">Stato</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((email) => (
                <tr key={email.id} data-testid="email-log-row" className="border-b border-border/60 last:border-0">
                  <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">{when(email.createdAt)}</td>
                  <td className="px-4 py-3">{email.recipient}</td>
                  <td className="px-4 py-3">
                    <span className="font-medium">{email.subject}</span>
                    {email.body ? (
                      <details className="mt-1 text-xs text-muted-foreground">
                        <summary className="cursor-pointer">Anteprima</summary>
                        <pre className="mt-1 whitespace-pre-wrap font-sans">{email.body}</pre>
                      </details>
                    ) : null}
                  </td>
                  <td className="px-4 py-3">{KIND_LABEL[email.kind] ?? email.kind}</td>
                  <td className="px-4 py-3">{email.provider}</td>
                  <td className="px-4 py-3" data-testid="email-log-status">
                    {STATUS_LABEL[email.status] ?? email.status}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
