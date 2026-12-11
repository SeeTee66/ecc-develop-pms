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
  const [keys, endpoints, deliveries] = await Promise.all([
    apiFetch<ApiKeyView[]>('/integrations/api-keys'),
    apiFetch<EndpointView[]>('/integrations/webhooks'),
    apiFetch<DeliveryView[]>('/integrations/deliveries?limit=30')
  ]);
  const jar = await cookies();
  const newKey = jar.get('resmart_new_api_key')?.value;
  const newSecret = jar.get('resmart_new_webhook_secret')?.value;
  const activeKeys = keys.data?.filter((k) => !k.revokedAt) ?? [];

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h2 className="text-xl font-semibold">Integrazioni</h2>
        <p className="text-sm text-stone-600">
          API pubblica versionata (<code>/v1</code>) e webhook firmati. Le chiavi hanno scope espliciti e si revocano subito.
          Le consegne usano HMAC-SHA256 con segreto ruotabile, retry con backoff e registro degli esiti.
        </p>
        {sp.error ? (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            Operazione non riuscita: dati non validi, endpoint già registrato o limite di tentativi raggiunto.
          </p>
        ) : null}
        {sp.dispatched ? (
          <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Consegne elaborate.</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <form action={dispatchWebhooksAction}>
            <button type="submit" className="rounded-lg bg-stone-900 px-4 py-2 text-sm text-white hover:bg-stone-700">
              Elabora consegne
            </button>
          </form>
          <span className="text-xs text-stone-500">
            Chiavi attive: {activeKeys.length} · Endpoint: {endpoints.data?.length ?? 0} · Ultime consegne:{' '}
            {deliveries.data?.length ?? 0}
          </span>
        </div>
      </header>

      {newKey ? (
        <section data-testid="new-api-key" className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm">
          <p className="font-semibold text-emerald-900">Nuova chiave API — copiala ora, non sarà più mostrata.</p>
          <code className="mt-2 block break-all rounded bg-white px-3 py-2 text-xs">{newKey}</code>
        </section>
      ) : null}

      {newSecret ? (
        <section data-testid="new-webhook-secret" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm">
          <p className="font-semibold text-amber-900">Segreto di firma webhook — copialo nel tuo ricevitore.</p>
          <code className="mt-2 block break-all rounded bg-white px-3 py-2 text-xs">{newSecret}</code>
        </section>
      ) : null}

      <section id="api-keys" className="rounded-xl border border-stone-200 bg-white p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">Chiavi API</h3>
        <form action={createApiKeyAction} className="grid gap-3 sm:grid-cols-5">
          <label className="flex flex-col gap-1 text-sm sm:col-span-2">
            Nome
            <input name="name" required className="rounded-lg border border-stone-300 px-3 py-2" />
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
          <button type="submit" className="justify-self-start rounded-lg bg-stone-900 px-4 py-2 text-white hover:bg-stone-700">
            Crea chiave
          </button>
        </form>

        <ul className="mt-4 divide-y divide-stone-100 text-sm">
          {(keys.data ?? []).map((key) => (
            <li key={key.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div>
                <p className="font-medium">{key.name}</p>
                <p className="text-xs text-stone-500">
                  {key.prefix} · {key.scopes.map((s) => SCOPE_LABEL[s] ?? s).join(', ')}
                  {key.revokedAt ? ' · revocata' : key.lastUsedAt ? ` · ultimo uso ${key.lastUsedAt.slice(0, 10)}` : ' · mai usata'}
                </p>
              </div>
              {!key.revokedAt ? (
                <form action={revokeApiKeyAction}>
                  <input type="hidden" name="id" value={key.id} />
                  <button type="submit" className="rounded-lg border border-red-300 px-3 py-1.5 text-xs text-red-700 hover:bg-red-50">
                    Revoca
                  </button>
                </form>
              ) : null}
            </li>
          ))}
          {(keys.data ?? []).length === 0 ? <li className="py-2 text-stone-500">Nessuna chiave creata.</li> : null}
        </ul>
      </section>

      <section className="rounded-xl border border-stone-200 bg-white p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">Webhook in uscita</h3>
        <form action={createWebhookEndpointAction} className="grid gap-3 sm:grid-cols-4">
          <label className="flex flex-col gap-1 text-sm sm:col-span-2">
            URL del ricevitore
            <input name="url" type="url" required placeholder="https://example.com/resmart" className="rounded-lg border border-stone-300 px-3 py-2" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Descrizione
            <input name="description" className="rounded-lg border border-stone-300 px-3 py-2" />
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
          <button type="submit" className="justify-self-start rounded-lg bg-stone-900 px-4 py-2 text-white hover:bg-stone-700">
            Registra endpoint
          </button>
        </form>

        <ul className="mt-4 divide-y divide-stone-100 text-sm">
          {(endpoints.data ?? []).map((endpoint) => (
            <li key={endpoint.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div>
                <p className="font-medium break-all">{endpoint.url}</p>
                <p className="text-xs text-stone-500">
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
                  <button type="submit" className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs hover:bg-stone-50">
                    {endpoint.enabled ? 'Disattiva' : 'Attiva'}
                  </button>
                </form>
                <form action={rotateWebhookSecretAction}>
                  <input type="hidden" name="id" value={endpoint.id} />
                  <button type="submit" className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs hover:bg-stone-50">
                    Ruota segreto
                  </button>
                </form>
              </div>
            </li>
          ))}
          {(endpoints.data ?? []).length === 0 ? <li className="py-2 text-stone-500">Nessun endpoint registrato.</li> : null}
        </ul>
      </section>

      <section className="rounded-xl border border-stone-200 bg-white p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">Registro consegne</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-stone-500">
              <tr>
                <th className="py-2">Evento</th>
                <th className="py-2">Endpoint</th>
                <th className="py-2">Stato</th>
                <th className="py-2">Tentativi</th>
                <th className="py-2">Esito</th>
                <th className="py-2">Azioni</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {(deliveries.data ?? []).map((delivery) => (
                <tr key={delivery.id}>
                  <td className="py-2">
                    {delivery.eventType}
                    <span className="block text-xs text-stone-500">{delivery.aggregateId.slice(0, 8)}</span>
                  </td>
                  <td className="max-w-40 overflow-hidden whitespace-nowrap py-2 text-xs">{delivery.endpointUrl}</td>
                  <td className="py-2">{DELIVERY_LABEL[delivery.status]}</td>
                  <td className="py-2">
                    {delivery.attempts}/{delivery.maxAttempts}
                  </td>
                  <td className="py-2 text-xs text-stone-600">
                    {delivery.responseStatus ? `HTTP ${delivery.responseStatus}` : delivery.lastError ?? '—'}
                    {delivery.replayOf ? <span className="block">replay</span> : null}
                  </td>
                  <td className="py-2">
                    <div className="flex gap-2">
                      {delivery.status !== 'delivered' && delivery.attempts < delivery.maxAttempts ? (
                        <form action={retryWebhookDeliveryAction}>
                          <input type="hidden" name="id" value={delivery.id} />
                          <button type="submit" className="rounded border border-stone-300 px-2 py-1 text-xs hover:bg-stone-50">
                            Riprova
                          </button>
                        </form>
                      ) : null}
                      <form action={replayWebhookDeliveryAction}>
                        <input type="hidden" name="id" value={delivery.id} />
                        <button type="submit" className="rounded border border-stone-300 px-2 py-1 text-xs hover:bg-stone-50">
                          Replay
                        </button>
                      </form>
                    </div>
                  </td>
                </tr>
              ))}
              {(deliveries.data ?? []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-2 text-stone-500">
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
