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
import { FormAlert } from '@/components/form-alert';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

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
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Integrazioni"
        description="API pubblica versionata (/v1) e webhook firmati. Le chiavi hanno scope espliciti e si revocano subito. Le consegne usano HMAC-SHA256 con segreto ruotabile, retry con backoff e registro degli esiti."
      />

      {sp.error ? (
        <FormAlert>
          Operazione non riuscita: dati non validi, endpoint già registrato o limite di tentativi raggiunto.
        </FormAlert>
      ) : null}
      {sp.dispatched ? (
        <p className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
          Consegne elaborate.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <form action={dispatchWebhooksAction}>
          <Button type="submit">Elabora consegne</Button>
        </form>
        <span className="text-xs text-muted-foreground">
          Chiavi attive: {activeKeys.length} · Endpoint: {endpoints.data?.length ?? 0} · Ultime consegne:{' '}
          {deliveries.data?.length ?? 0}
        </span>
      </div>

      <Card data-testid="connectors">
        <CardHeader>
          <CardTitle>Connettori</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            Stato reale di ogni adapter, ricavato dai suoi log nelle ultime 24 ore. Un connettore in pausa degrada in modo esplicito:
            l&apos;invio ARI viene rifiutato, le email sono registrate come &quot;soppresse&quot;, l&apos;AI usa il testo deterministico.
          </p>
          <ul className="divide-y divide-border text-sm">
            {(connectors.data ?? []).map((c) => (
              <li key={c.key} data-testid={`connector-${c.key}`} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="flex flex-col gap-1">
                  <p className="font-medium">
                    {c.label}{' '}
                    <span className="ml-1 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                      {c.mode === 'live' ? 'live' : 'sandbox'}
                    </span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Stato: <span className="font-medium">{CONNECTOR_STATE_LABEL[c.state] ?? c.state}</span> · Tentativi 24h: {c.attempts24h} · Errori 24h: {c.failures24h}
                    {c.hoursSinceSuccess !== null ? ` · ultimo successo ${c.hoursSinceSuccess} h fa` : ' · nessun successo registrato'}
                  </p>
                  {c.lastError ? <p className="text-xs text-destructive">Ultimo errore: {c.lastError}</p> : null}
                  {c.pausedReason ? <p className="text-xs text-warning">In pausa: {c.pausedReason}</p> : null}
                </div>
                {c.pausable ? (
                  c.enabled ? (
                    <form action={toggleConnectorAction} className="flex items-end gap-2">
                      <input type="hidden" name="key" value={c.key} />
                      <input type="hidden" name="enabled" value="false" />
                      <div className="flex flex-col gap-2 text-xs">
                        <Label htmlFor={`connector-reason-${c.key}`}>Motivo</Label>
                        <Input id={`connector-reason-${c.key}`} name="reason" required minLength={3} />
                      </div>
                      <Button type="submit" variant="outline" size="sm" className="border-warning/40 text-warning">
                        Metti in pausa
                      </Button>
                    </form>
                  ) : (
                    <form action={toggleConnectorAction}>
                      <input type="hidden" name="key" value={c.key} />
                      <input type="hidden" name="enabled" value="true" />
                      <input type="hidden" name="reason" value="Ripresa manuale dal pannello integrazioni" />
                      <Button type="submit" size="sm">Riprendi</Button>
                    </form>
                  )
                ) : (
                  <span className="text-xs text-muted-foreground">Configurato da ambiente</span>
                )}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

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

      <Card id="api-keys">
        <CardHeader>
          <CardTitle>Chiavi API</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <form action={createApiKeyAction} className="grid gap-3 sm:grid-cols-5">
            <div className="flex flex-col gap-2 text-sm sm:col-span-2">
              <Label htmlFor="api-key-name">Nome</Label>
              <Input id="api-key-name" name="name" required />
            </div>
            <div className="flex flex-col gap-2 sm:col-span-3">
              <span className="text-sm">Scope</span>
              <div className="flex flex-wrap gap-3 text-sm">
                {Object.entries(SCOPE_LABEL).map(([scope, label]) => (
                  <label key={scope} className="flex items-center gap-1">
                    <input type="checkbox" name="scopes" value={scope} /> {label}
                  </label>
                ))}
              </div>
            </div>
            <Button type="submit" className="justify-self-start">
              Crea chiave
            </Button>
          </form>

          <ul className="divide-y divide-border text-sm">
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
                    <Button type="submit" variant="outline" size="sm" className="border-destructive/40 text-destructive">
                      Revoca
                    </Button>
                  </form>
                ) : null}
              </li>
            ))}
            {(keys.data ?? []).length === 0 ? <li className="py-2 text-muted-foreground">Nessuna chiave creata.</li> : null}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Webhook in uscita</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <form action={createWebhookEndpointAction} className="grid gap-3 sm:grid-cols-4">
            <div className="flex flex-col gap-2 text-sm sm:col-span-2">
              <Label htmlFor="webhook-url">URL del ricevitore</Label>
              <Input id="webhook-url" name="url" type="url" required placeholder="https://example.com/resmart" />
            </div>
            <div className="flex flex-col gap-2 text-sm">
              <Label htmlFor="webhook-description">Descrizione</Label>
              <Input id="webhook-description" name="description" />
            </div>
            <div className="flex flex-col gap-2 sm:col-span-4">
              <span className="text-sm">Eventi</span>
              <div className="grid gap-1 text-sm sm:grid-cols-2">
                {WEBHOOK_EVENT_TYPES.map((event) => (
                  <label key={event} className="flex items-center gap-1">
                    <input type="checkbox" name="events" value={event} /> {EVENT_LABEL[event] ?? event}
                  </label>
                ))}
              </div>
            </div>
            <Button type="submit" className="justify-self-start">
              Registra endpoint
            </Button>
          </form>

          <ul className="divide-y divide-border text-sm">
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
                    <Button type="submit" variant="outline" size="sm">
                      {endpoint.enabled ? 'Disattiva' : 'Attiva'}
                    </Button>
                  </form>
                  <form action={rotateWebhookSecretAction}>
                    <input type="hidden" name="id" value={endpoint.id} />
                    <Button type="submit" variant="outline" size="sm">
                      Ruota segreto
                    </Button>
                  </form>
                </div>
              </li>
            ))}
            {(endpoints.data ?? []).length === 0 ? <li className="py-2 text-muted-foreground">Nessun endpoint registrato.</li> : null}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Registro consegne</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Evento</TableHead>
                <TableHead>Endpoint</TableHead>
                <TableHead>Stato</TableHead>
                <TableHead>Tentativi</TableHead>
                <TableHead>Esito</TableHead>
                <TableHead>Azioni</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(deliveries.data ?? []).map((delivery) => (
                <TableRow key={delivery.id}>
                  <TableCell>
                    {delivery.eventType}
                    <span className="block text-xs text-muted-foreground">{delivery.aggregateId.slice(0, 8)}</span>
                  </TableCell>
                  <TableCell className="max-w-40 overflow-hidden text-xs">{delivery.endpointUrl}</TableCell>
                  <TableCell>{DELIVERY_LABEL[delivery.status]}</TableCell>
                  <TableCell>
                    {delivery.attempts}/{delivery.maxAttempts}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {delivery.responseStatus ? `HTTP ${delivery.responseStatus}` : delivery.lastError ?? '—'}
                    {delivery.replayOf ? <span className="block">replay</span> : null}
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-2">
                      {delivery.status !== 'delivered' && delivery.attempts < delivery.maxAttempts ? (
                        <form action={retryWebhookDeliveryAction}>
                          <input type="hidden" name="id" value={delivery.id} />
                          <Button type="submit" variant="outline" size="xs">
                            Riprova
                          </Button>
                        </form>
                      ) : null}
                      <form action={replayWebhookDeliveryAction}>
                        <input type="hidden" name="id" value={delivery.id} />
                        <Button type="submit" variant="outline" size="xs">
                          Replay
                        </Button>
                      </form>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
              {(deliveries.data ?? []).length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="h-20 text-center text-muted-foreground">
                    Nessuna consegna registrata.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
