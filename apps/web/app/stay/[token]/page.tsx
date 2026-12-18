import { apiFetch } from '@/lib/api';
import { FormAlert } from '@/components/form-alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { nativeSelectClass, nativeTextareaClass } from '@/lib/ui';

import { saveArrival, sendRequest } from './actions';

interface StayPortalDto {
  hotelName: string;
  guestName: string;
  roomName: string;
  checkIn: string;
  checkOut: string;
  state: string;
  arrivalTime: string | null;
  notes: string | null;
  requests: { id: string; kind: string; note: string | null; status: string; createdAt: string }[];
}

const KIND_LABEL: Record<string, string> = {
  late_checkin: 'Check-in tardivo',
  extra_bed: 'Letto aggiuntivo',
  crib: 'Culla',
  transfer: 'Transfer',
  other: 'Altro'
};

const STATE_LABEL: Record<string, string> = {
  provisional: 'In attesa di conferma',
  confirmed: 'Confermata',
  cancelled: 'Annullata',
  no_show: 'No-show',
  completed: 'Conclusa'
};

export default async function StayPortalPage({
  params,
  searchParams
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ saved?: string; sent?: string; error?: string }>;
}) {
  const { token } = await params;
  const sp = await searchParams;
  const stay = await apiFetch<StayPortalDto>(`/public/stay/${encodeURIComponent(token)}`);

  if (stay.status !== 200) {
    return (
      <main className="mx-auto max-w-2xl p-8">
        <h1 className="text-2xl font-semibold">Soggiorno non trovato</h1>
        <p className="mt-2 text-muted-foreground">Il link potrebbe essere scaduto o incompleto.</p>
      </main>
    );
  }

  const data = stay.data;
  const closed = !['provisional', 'confirmed'].includes(data.state);

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 p-8">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{data.hotelName}</h1>
        <p className="text-sm text-muted-foreground">
          Ciao {data.guestName} · {data.roomName} · {data.checkIn} → {data.checkOut}
        </p>
        <p className="text-sm text-muted-foreground">Stato prenotazione: {STATE_LABEL[data.state] ?? data.state}</p>
      </header>

      {sp.saved ? (
        <p role="status" className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
          Orario di arrivo salvato.
        </p>
      ) : null}
      {sp.sent ? (
        <p role="status" className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
          Richiesta inviata alla reception.
        </p>
      ) : null}
      {sp.error ? (
        <FormAlert>Non è stato possibile salvare: controlla i dati e riprova.</FormAlert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Il tuo arrivo</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {closed ? (
            <p className="text-sm text-muted-foreground">La prenotazione non accetta più modifiche.</p>
          ) : (
            <form action={saveArrival} className="flex flex-col gap-3 text-sm">
              <input type="hidden" name="token" value={token} />
              <div className="flex flex-col gap-2">
                <Label htmlFor="stay-arrival-time">Orario previsto</Label>
                <Input
                  id="stay-arrival-time"
                  name="arrivalTime"
                  type="time"
                  required
                  defaultValue={data.arrivalTime ?? ''}
                />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="stay-notes">Note per la reception</Label>
                <textarea
                  id="stay-notes"
                  name="notes"
                  rows={2}
                  defaultValue={data.notes ?? ''}
                  className={nativeTextareaClass}
                />
              </div>
              <Button type="submit" className="self-start">
                Salva orario
              </Button>
            </form>
          )}
          {data.arrivalTime ? (
            <p className="text-sm text-muted-foreground">Arrivo dichiarato: {data.arrivalTime}</p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Richieste</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {closed ? null : (
            <form action={sendRequest} className="flex flex-wrap items-end gap-3 text-sm">
              <input type="hidden" name="token" value={token} />
              <div className="flex flex-col gap-2">
                <Label htmlFor="stay-request-kind">Cosa ti serve</Label>
                <select id="stay-request-kind" name="kind" className={`${nativeSelectClass} w-48`}>
                  <option value="late_checkin">Check-in tardivo</option>
                  <option value="extra_bed">Letto aggiuntivo</option>
                  <option value="crib">Culla</option>
                  <option value="transfer">Transfer</option>
                  <option value="other">Altro</option>
                </select>
              </div>
              <div className="flex flex-1 flex-col gap-2">
                <Label htmlFor="stay-request-note">Dettagli</Label>
                <Input id="stay-request-note" name="note" placeholder="facoltativo" />
              </div>
              <Button type="submit" variant="outline">
                Invia richiesta
              </Button>
            </form>
          )}

          {data.requests.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nessuna richiesta inviata.</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {data.requests.map((request) => (
                <li
                  key={request.id}
                  className="flex items-center justify-between border-b border-border/60 pb-2 last:border-0"
                >
                  <span>
                    {KIND_LABEL[request.kind] ?? request.kind}
                    {request.note ? ` — ${request.note}` : ''}
                  </span>
                  <span className={request.status === 'open' ? 'text-warning' : 'text-success'}>
                    {request.status === 'open' ? 'In attesa' : request.status === 'done' ? 'Gestita' : 'Rifiutata'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
