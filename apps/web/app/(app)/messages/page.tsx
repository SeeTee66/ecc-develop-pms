import Link from 'next/link';

import { apiFetch } from '@/lib/api';
import { generateAiDraft, sendGuestMessage } from '@/app/actions';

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
    <div className="space-y-6">
      <header className="space-y-2">
        <h2 className="text-xl font-semibold">Messaggi ospiti</h2>
        <p className="text-sm text-muted-foreground">
          Le comunicazioni restano sulla prenotazione e sono visibili all&apos;ospite nel portale. Provider in sandbox: lo stato
          registrato dice che il messaggio è stato preso in carico, non consegnato.
        </p>
      </header>

      {sp.sent ? (
        <p role="status" className="rounded-lg bg-success/10 px-3 py-2 text-sm text-success">
          Messaggio registrato sulla prenotazione.
        </p>
      ) : null}
      {sp.ai ? (
        <p role="status" className="rounded-lg bg-info/10 px-3 py-2 text-sm text-info">
          Bozza AI generata: testo di supporto, nessun dato modificato.
        </p>
      ) : null}
      {sp.error ? (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          Messaggio non inviato: la prenotazione ha un indirizzo email?
        </p>
      ) : null}

      {inbox.status > 299 ? (
        <p className="text-sm text-destructive">Inbox non disponibile.</p>
      ) : conversations.length === 0 ? (
        <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
          Nessuna conversazione: aggiungi un&apos;email a una prenotazione per iniziare.
        </p>
      ) : (
        <ul className="space-y-4">
          {conversations.map((conversation) => (
            <li key={conversation.reservationId} className="rounded-xl border border-border bg-card p-4">
              <header className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold">{conversation.guestName}</h3>
                  <p className="text-xs text-muted-foreground">
                    {conversation.guestEmail ?? 'senza email'} · {conversation.checkIn} → {conversation.checkOut}
                  </p>
                </div>
                {conversation.portalToken ? (
                  <Link className="text-xs underline" href={`/stay/${conversation.portalToken}`}>
                    Portale ospite
                  </Link>
                ) : null}
              </header>

              {conversation.messages.length > 0 ? (
                <ul className="mb-3 space-y-2 text-sm">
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
                <p className="mb-3 text-sm text-muted-foreground">Nessun messaggio ancora inviato.</p>
              )}

              <form action={sendGuestMessage} className="flex flex-wrap items-end gap-2 text-sm">
                <input type="hidden" name="reservationId" value={conversation.reservationId} />
                <label className="flex flex-1 flex-col gap-1">
                  Oggetto
                  <input
                    name="subject"
                    placeholder={`Messaggio dalla struttura — ${conversation.checkIn}`}
                    className="rounded-lg border border-input px-3 py-2"
                  />
                </label>
                <label className="flex flex-[2] flex-col gap-1">
                  Testo
                  <input name="body" required className="rounded-lg border border-input px-3 py-2" />
                </label>
                <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
                  Invia
                </button>
              </form>

              <div className="mt-3 space-y-2 rounded-lg bg-info/10 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-info">
                    Bozza AI (sola lettura)
                  </p>
                  <form action={generateAiDraft}>
                    <input type="hidden" name="reservationId" value={conversation.reservationId} />
                    <input type="hidden" name="intent" value="general" />
                    <button type="submit" className="rounded-lg border border-info/40 px-3 py-1 text-xs text-info hover:bg-info/15">
                      Suggerisci risposta
                    </button>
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
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
