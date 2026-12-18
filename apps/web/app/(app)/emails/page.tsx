import { apiFetch } from '@/lib/api';
import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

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
      <PageHeader
        title="Registro email"
        description="Sola lettura: ogni tentativo di invio transazionale con destinatario, oggetto, provider e stato reale. In sandbox lo stato è “registrata” e non viene presentato come consegnato."
      />

      {emails.status !== 200 ? (
        <FormAlert>Registro non disponibile: verifica i permessi del tuo ruolo.</FormAlert>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nessun invio registrato.</p>
      ) : (
        <Card>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Data</TableHead>
                  <TableHead>Destinatario</TableHead>
                  <TableHead>Oggetto</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead>Provider</TableHead>
                  <TableHead>Stato</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((email) => (
                  <TableRow key={email.id} data-testid="email-log-row">
                    <TableCell className="whitespace-nowrap text-muted-foreground">{when(email.createdAt)}</TableCell>
                    <TableCell>{email.recipient}</TableCell>
                    <TableCell>
                      <span className="font-medium">{email.subject}</span>
                      {email.body ? (
                        <details className="mt-1 text-xs text-muted-foreground">
                          <summary className="cursor-pointer">Anteprima</summary>
                          <pre className="mt-1 whitespace-pre-wrap font-sans">{email.body}</pre>
                        </details>
                      ) : null}
                    </TableCell>
                    <TableCell>{KIND_LABEL[email.kind] ?? email.kind}</TableCell>
                    <TableCell>{email.provider}</TableCell>
                    <TableCell data-testid="email-log-status">
                      {STATUS_LABEL[email.status] ?? email.status}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
