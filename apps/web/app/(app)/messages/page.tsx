import Link from 'next/link';

import { apiFetch } from '@/lib/api';
import { generateAiDraft, sendGuestMessage } from '@/app/actions';
import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface Message {
  id: string;
  subject: string;
  body: string | null;
  status: string;
  createdAt: string;
}

interface AiSuggestion {
  id: string;
  kind: string;
  status: string;
  content: string;
}

interface Conversation {
  reservationId: string;
  guestName: string;
  guestEmail: string | null;
  checkIn: string;
  checkOut: string;
  portalToken: string | null;
  messages: Message[];
}

export default async function MessagesPage({
  searchParams
}: {
  searchParams: Promise<{ sent?: string; ai?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const inbox = await apiFetch<Conversation[]>('/messages');
  const conversations = inbox.status <= 299 ? inbox.data : [];
  const suggestions = new Map<string, AiSuggestion>();
  for (const conversation of conversations) {
    const list = await apiFetch<AiSuggestion[]>(`/ai/reservations/${conversation.reservationId}`);
    if (list.status <= 299 && list.data.length > 0) suggestions.set(conversation.reservationId, list.data[0]!);
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Messaggi ospiti"
        description="Le comunicazioni restano sulla prenotazione e sono visibili all’ospite nel portale. Provider in sandbox: lo stato registrato dice che il messaggio è stato preso in carico, non consegnato."
      />

      {sp.sent ? (
        <p role="status" className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
          Messaggio registrato sulla prenotazione.
        </p>
      ) : null}
      {sp.ai ? (
        <p role="status" className="rounded-lg border border-info/30 bg-info/10 px-3 py-2 text-sm text-info">
          Bozza AI generata: testo di supporto, nessun dato modificato.
        </p>
      ) : null}
      {sp.error ? (
        <FormAlert>Messaggio non inviato: la prenotazione ha un indirizzo email?</FormAlert>
      ) : null}

      {inbox.status > 299 ? (
        <p className="text-sm text-destructive">Inbox non disponibile.</p>
      ) : conversations.length === 0 ? (
        <Card>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              Nessuna conversazione: aggiungi un’email a una prenotazione per iniziare.
            </p>
          </CardContent>
        </Card>
      ) : (
        <ul className="flex flex-col gap-4">
          {conversations.map((conversation) => (
            <li key={conversation.reservationId}>
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <CardTitle>{conversation.guestName}</CardTitle>
                      <p className="text-xs text-muted-foreground">
                        {conversation.guestEmail ?? 'senza email'} · {conversation.checkIn} → {conversation.checkOut}
                      </p>
                    </div>
                    {conversation.portalToken ? (
                      <Link className="text-xs underline" href={`/stay/${conversation.portalToken}`}>
                        Portale ospite
                      </Link>
                    ) : null}
                  </div>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  {conversation.messages.length > 0 ? (
                    <ul className="flex flex-col gap-2 text-sm">
                      {conversation.messages.map((message) => (
                        <li key={message.id} className="border-b border-border/60 pb-2 last:border-0">
                          <p className="font-medium">{message.subject}</p>
                          <p className="whitespace-pre-line text-muted-foreground">{message.body}</p>
                          <p className="text-xs text-muted-foreground">
                            {message.createdAt.slice(0, 16).replace('T', ' ')} · {message.status}
                          </p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted-foreground">Nessun messaggio ancora inviato.</p>
                  )}

                  <form action={sendGuestMessage} className="flex flex-wrap items-end gap-2 text-sm">
                    <input type="hidden" name="reservationId" value={conversation.reservationId} />
                    <div className="flex flex-1 flex-col gap-2">
                      <Label htmlFor={`message-subject-${conversation.reservationId}`}>Oggetto</Label>
                      <Input
                        id={`message-subject-${conversation.reservationId}`}
                        name="subject"
                        placeholder={`Messaggio dalla struttura — ${conversation.checkIn}`}
                      />
                    </div>
                    <div className="flex flex-[2] flex-col gap-2">
                      <Label htmlFor={`message-body-${conversation.reservationId}`}>Testo</Label>
                      <Input id={`message-body-${conversation.reservationId}`} name="body" required />
                    </div>
                    <Button type="submit">Invia</Button>
                  </form>

                  <div className="flex flex-col gap-2 rounded-lg border border-info/30 bg-info/10 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-info">
                        Bozza AI (sola lettura)
                      </p>
                      <form action={generateAiDraft}>
                        <input type="hidden" name="reservationId" value={conversation.reservationId} />
                        <input type="hidden" name="intent" value="general" />
                        <Button type="submit" variant="outline" size="xs" className="border-info/40 text-info">
                          Suggerisci risposta
                        </Button>
                      </form>
                    </div>
                    {suggestions.get(conversation.reservationId) ? (
                      <pre data-testid="ai-draft" className="whitespace-pre-wrap text-xs text-info">
                        {suggestions.get(conversation.reservationId)!.content}
                      </pre>
                    ) : (
                      <p className="text-xs text-info">
                        Nessuna bozza generata. Il testo resta un suggerimento: non invia nulla e non modifica la prenotazione.
                      </p>
                    )}
                  </div>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
