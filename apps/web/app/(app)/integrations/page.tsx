import { cookies } from 'next/headers';

import { WEBHOOK_EVENT_TYPES } from '@resmart/contracts';

import { apiFetch } from '@/lib/api';
import {
  createApiKeyAction,
  createWebhookEndpointAction,
  dispatchWebhooksAction,
  replayWebhookDeliveryAction,
  retryWebhookDeliveryAction,
  revokeApiKeyAction,
  rotateWebhookSecretAction,
  toggleConnectorAction,
  toggleWebhookEndpointAction
} from '@/app/actions';

interface ApiKeyView {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

interface EndpointView {
  id: string;
  url: string;
  description: string | null;
  events: string[];
  enabled: boolean;
  secretHint: string;
  lastDeliveryAt: string | null;
  lastDeliveryStatus: 'pending' | 'delivered' | 'failed' | null;
}

interface DeliveryView {
  id: string;
  endpointUrl: string;
  eventType: string;
  aggregateId: string;
  status: 'pending' | 'delivered' | 'failed';
  attempts: number;
  maxAttempts: number;
  responseStatus: number | null;
  lastError: string | null;
  replayOf: string | null;
  createdAt: string;
}
interface ConnectorView {
  key: string;
  label: string;
  mode: 'sandbox' | 'live';
  pausable: boolean;
  enabled: boolean;
  state: 'ok' | 'degraded' | 'paused' | 'off';
  pausedReason: string | null;
  pausedAt: string | null;
  lastEventAt: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  hoursSinceSuccess: number | null;
  attempts24h: number;
  failures24h: number;
}

const SCOPE_LABEL: Record<string, string> = {
  'rooms:read': 'Camere (lettura)',
  'reservations:read': 'Prenotazioni (lettura)',
  'reservations:write': 'Prenotazioni (scrittura)',
  'availability:read': 'Disponibilità (lettura)'
};

const DELIVERY_LABEL: Record<string, string> = {
  pending: 'In attesa',
  delivered: 'Consegnata',
  failed: 'Fallita'
};

const CONNECTOR_STATE_LABEL: Record<string, string> = {
  ok: 'Operativo',
  degraded: 'Degradato',
  paused: 'In pausa',
  off: 'Non configurato'
};
const EVENT_LABEL: Record<string, string> = {
  'reservation.created': 'Prenotazione creata',
  'reservation.confirmed': 'Prenotazione confermata',
  'reservation.cancelled': 'Prenotazione annullata',
  'reservation.no_show': 'No-show',
  'reservation.completed': 'Prenotazione completata',
  'stay.created': 'Soggiorno creato',
  'stay.in_house': 'Check-in',
  'stay.finished': 'Check-out',
  'payment.succeeded': 'Pagamento riuscito',
  'business_date.closed': 'Chiusura giornata'
};

export default async function IntegrationsPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string; created?: string; rotated?: string; dispatched?: string }>;
}) {
  const sp = await searchParams;
  const [keys, endpoints, deliveries, connectors] = await Promise.all([
    apiFetch<ApiKeyView[]>('/integrations/api-keys'),
    apiFetch<EndpointView[]>('/integrations/webhooks'),
    apiFetch<DeliveryView[]>('/integrations/deliveries?limit=30'),
    apiFetch<ConnectorView[]>('/integrations/connectors')
  ]);
  const jar = await cookies();
  const newKey = jar.get('resmart_new_api_key')?.value;
  const newSecret = jar.get('resmart_new_webhook_secret')?.value;
  const activeKeys = keys.data?.filter((k) => !k.revokedAt) ?? [];

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h2 className="text-xl font-semibold">Integrazioni</h2>
        <p className="text-sm text-muted-foreground">
          API pubblica versionata (<code>/v1</code>) e webhook firmati. Le chiavi hanno scope espliciti e si revocano subito.
          Le consegne usano HMAC-SHA256 con segreto ruotabile, retry con backoff e registro degli esiti.
        </p>
        {sp.error ? (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            Operazione non riuscita: dati non validi, endpoint già registrato o limite di tentativi raggiunto.
          </p>
        ) : null}
        {sp.dispatched ? (
          <p className="rounded-lg bg-success/10 px-3 py-2 text-sm text-success">Consegne elaborate.</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <form action={dispatchWebhooksAction}>
            <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground hover:bg-primary/85">
              Elabora consegne
            </button>
          </form>
          <span className="text-xs text-muted-foreground">
            Chiavi attive: {activeKeys.length} · Endpoint: {endpoints.data?.length ?? 0} · Ultime consegne:{' '}
            {deliveries.data?.length ?? 0}
          </span>
        </div>
      </header>

      <section data-testid="connectors" className="rounded-xl border border-border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Connettori</h3>
        <p className="mb-3 text-sm text-muted-foreground">
          Stato reale di ogni adapter, ricavato dai suoi log nelle ultime 24 ore. Un connettore in pausa degrada in modo esplicito:
          l&apos;invio ARI viene rifiutato, le email sono registrate come &quot;soppresse&quot;, l&apos;AI usa il testo deterministico.
        </p>
        <ul className="divide-y divide-border text-sm">
          {(connectors.data ?? []).map((c) => (
            <li key={c.key} data-testid={`connector-${c.key}`} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="space-y-1">
                <p className="font-medium">
                  {c.label}{" "}
                  <span className="ml-1 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{c.mode === "live" ? "live" : "sandbox"}</span>
                </p>
                <p className="text-xs text-muted-foreground">
                  Stato: <span className="font-medium">{CONNECTOR_STATE_LABEL[c.state] ?? c.state}</span> · Tentativi 24h: {c.attempts24h} · Errori 24h: {c.failures24h}
                  {c.hoursSinceSuccess !== null ? ` · ultimo successo ${c.hoursSinceSuccess} h fa` : " · nessun successo registrato"}
                </p>
                {c.lastError ? <p className="text-xs text-destructive">Ultimo errore: {c.lastError}</p> : null}
                {c.pausedReason ? <p className="text-xs text-warning">In pausa: {c.pausedReason}</p> : null}
              </div>
              {c.pausable ? (
                c.enabled ? (
                  <form action={toggleConnectorAction} className="flex items-end gap-2">
                    <input type="hidden" name="key" value={c.key} />
                    <input type="hidden" name="enabled" value="false" />
                    <label className="flex flex-col gap-1 text-xs">
                      Motivo
                      <input name="reason" required minLength={3} className="rounded-lg border border-input px-2 py-1" />
                    </label>
                    <button type="submit" className="rounded-lg border border-warning/40 px-3 py-1.5 text-xs text-warning hover:bg-warning/10">
                      Metti in pausa
                    </button>
                  </form>
                ) : (
                  <form action={toggleConnectorAction}>
                    <input type="hidden" name="key" value={c.key} />
                    <input type="hidden" name="enabled" value="true" />
                    <input type="hidden" name="reason" value="Ripresa manuale dal pannello integrazioni" />
                    <button type="submit" className="rounded-lg bg-primary px-3 py-1.5 text-xs text-primary-foreground hover:bg-primary/85">Riprendi</button>
                  </form>
                )
              ) : (
                <span className="text-xs text-muted-foreground">Configurato da ambiente</span>
              )}
            </li>
          ))}
        </ul>
      </section>

      {newKey ? (
        <section data-testid="new-api-key" className="rounded-xl border border-success/40 bg-success/10 p-4 text-sm">
          <p className="font-semibold text-success">Nuova chiave API — copiala ora, non sarà più mostrata.</p>
          <code className="mt-2 block break-all rounded bg-card px-3 py-2 text-xs">{newKey}</code>
        </section>
      ) : null}

      {newSecret ? (
        <section data-testid="new-webhook-secret" className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">
          <p className="font-semibold text-warning">Segreto di firma webhook — copialo nel tuo ricevitore.</p>
          <code className="mt-2 block break-all rounded bg-card px-3 py-2 text-xs">{newSecret}</code>
        </section>
      ) : null}

      <section id="api-keys" className="rounded-xl border border-border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Chiavi API</h3>
        <form action={createApiKeyAction} className="grid gap-3 sm:grid-cols-5">
          <label className="flex flex-col gap-1 text-sm sm:col-span-2">
            Nome
            <input name="name" required className="rounded-lg border border-input px-3 py-2" />
          </label>
          <div className="sm:col-span-3">
            <span className="mb-1 block text-sm">Scope</span>
            <div className="flex flex-wrap gap-3 text-sm">
              {Object.entries(SCOPE_LABEL).map(([scope, label]) => (
                <label key={scope} className="flex items-center gap-1">
                  <input type="checkbox" name="scopes" value={scope} /> {label}
                </label>
              ))}
            </div>
          </div>
          <button type="submit" className="justify-self-start rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
            Crea chiave
          </button>
        </form>

        <ul className="mt-4 divide-y divide-border text-sm">
          {(keys.data ?? []).map((key) => (
            <li key={key.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div>
                <p className="font-medium">{key.name}</p>
                <p className="text-xs text-muted-foreground">
                  {key.prefix} · {key.scopes.map((s) => SCOPE_LABEL[s] ?? s).join(', ')}
                  {key.revokedAt ? ' · revocata' : key.lastUsedAt ? ` · ultimo uso ${key.lastUsedAt.slice(0, 10)}` : ' · mai usata'}
                </p>
              </div>
              {!key.revokedAt ? (
                <form action={revokeApiKeyAction}>
                  <input type="hidden" name="id" value={key.id} />
                  <button type="submit" className="rounded-lg border border-destructive/40 px-3 py-1.5 text-xs text-destructive hover:bg-destructive/10">
                    Revoca
                  </button>
                </form>
              ) : null}
            </li>
          ))}
          {(keys.data ?? []).length === 0 ? <li className="py-2 text-muted-foreground">Nessuna chiave creata.</li> : null}
        </ul>
      </section>

      <section className="rounded-xl border border-border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Webhook in uscita</h3>
        <form action={createWebhookEndpointAction} className="grid gap-3 sm:grid-cols-4">
          <label className="flex flex-col gap-1 text-sm sm:col-span-2">
            URL del ricevitore
            <input name="url" type="url" required placeholder="https://example.com/resmart" className="rounded-lg border border-input px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Descrizione
            <input name="description" className="rounded-lg border border-input px-3 py-2" />
          </label>
          <div className="sm:col-span-4">
            <span className="mb-1 block text-sm">Eventi</span>
            <div className="grid gap-1 text-sm sm:grid-cols-2">
              {WEBHOOK_EVENT_TYPES.map((event) => (
                <label key={event} className="flex items-center gap-1">
                  <input type="checkbox" name="events" value={event} /> {EVENT_LABEL[event] ?? event}
                </label>
              ))}
            </div>
          </div>
          <button type="submit" className="justify-self-start rounded-lg bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/85">
            Registra endpoint
          </button>
        </form>

        <ul className="mt-4 divide-y divide-border text-sm">
          {(endpoints.data ?? []).map((endpoint) => (
            <li key={endpoint.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div>
                <p className="font-medium break-all">{endpoint.url}</p>
                <p className="text-xs text-muted-foreground">
                  {endpoint.description ? `${endpoint.description} · ` : ''}
                  segreto {endpoint.secretHint} · {endpoint.events.length} eventi
                  {endpoint.lastDeliveryAt
                    ? ` · ultima consegna ${endpoint.lastDeliveryAt.slice(0, 16).replace('T', ' ')} (${DELIVERY_LABEL[endpoint.lastDeliveryStatus ?? 'pending']})`
                    : ' · nessuna consegna'}
                  {endpoint.enabled ? '' : ' · disattivato'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <form action={toggleWebhookEndpointAction}>
                  <input type="hidden" name="id" value={endpoint.id} />
                  <input type="hidden" name="enabled" value={endpoint.enabled ? 'false' : 'true'} />
                  <button type="submit" className="rounded-lg border border-input px-3 py-1.5 text-xs hover:bg-muted/50">
                    {endpoint.enabled ? 'Disattiva' : 'Attiva'}
                  </button>
                </form>
                <form action={rotateWebhookSecretAction}>
                  <input type="hidden" name="id" value={endpoint.id} />
                  <button type="submit" className="rounded-lg border border-input px-3 py-1.5 text-xs hover:bg-muted/50">
                    Ruota segreto
                  </button>
                </form>
              </div>
            </li>
          ))}
          {(endpoints.data ?? []).length === 0 ? <li className="py-2 text-muted-foreground">Nessun endpoint registrato.</li> : null}
        </ul>
      </section>

      <section className="rounded-xl border border-border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Registro consegne</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="py-2">Evento</th>
                <th className="py-2">Endpoint</th>
                <th className="py-2">Stato</th>
                <th className="py-2">Tentativi</th>
                <th className="py-2">Esito</th>
                <th className="py-2">Azioni</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(deliveries.data ?? []).map((delivery) => (
                <tr key={delivery.id}>
                  <td className="py-2">
                    {delivery.eventType}
                    <span className="block text-xs text-muted-foreground">{delivery.aggregateId.slice(0, 8)}</span>
                  </td>
                  <td className="max-w-40 overflow-hidden whitespace-nowrap py-2 text-xs">{delivery.endpointUrl}</td>
                  <td className="py-2">{DELIVERY_LABEL[delivery.status]}</td>
                  <td className="py-2">
                    {delivery.attempts}/{delivery.maxAttempts}
                  </td>
                  <td className="py-2 text-xs text-muted-foreground">
                    {delivery.responseStatus ? `HTTP ${delivery.responseStatus}` : delivery.lastError ?? '—'}
                    {delivery.replayOf ? <span className="block">replay</span> : null}
                  </td>
                  <td className="py-2">
                    <div className="flex gap-2">
                      {delivery.status !== 'delivered' && delivery.attempts < delivery.maxAttempts ? (
                        <form action={retryWebhookDeliveryAction}>
                          <input type="hidden" name="id" value={delivery.id} />
                          <button type="submit" className="rounded border border-input px-2 py-1 text-xs hover:bg-muted/50">
                            Riprova
                          </button>
                        </form>
                      ) : null}
                      <form action={replayWebhookDeliveryAction}>
                        <input type="hidden" name="id" value={delivery.id} />
                        <button type="submit" className="rounded border border-input px-2 py-1 text-xs hover:bg-muted/50">
                          Replay
                        </button>
                      </form>
                    </div>
                  </td>
                </tr>
              ))}
              {(deliveries.data ?? []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-2 text-muted-foreground">
                    Nessuna consegna registrata.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
