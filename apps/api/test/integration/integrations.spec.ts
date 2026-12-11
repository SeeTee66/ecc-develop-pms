/**
 * Public API + signed webhooks (T4.2, FR-25-04/05/06).
 *
 * Covers: API-key authentication and scopes, tenant isolation, pagination,
 * idempotent writes, signed delivery to a real local receiver, retry with
 * backoff, replay policy (30-day window, disabled endpoint) and secret rotation.
 * The receiver is a loopback HTTP server — no external provider is contacted.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';

import { bootApp, shutdownApp, type TestApp } from './app';
import { runAsSuperuser } from './setup';
import { ApiClient, isoDateFromNow } from './index';
import { verifyWebhookSignature } from '../../src/integrations/secrets';
import { WebhookDeliveryScheduler } from '../../src/integrations/webhook-scheduler';

interface Received {
  headers: http.IncomingHttpHeaders;
  body: string;
}

function startReceiver(responder: (attempt: number, body: string) => number): Promise<{
  url: string;
  requests: Received[];
  close: () => Promise<void>;
}> {
  const requests: Received[] = [];
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        requests.push({ headers: req.headers, body });
        res.statusCode = responder(requests.length, body);
        res.end('ok');
      });
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('receiver did not bind'));
        return;
      }
      resolve({
        url: `http://127.0.0.1:${address.port}/hook`,
        requests,
        close: () => new Promise((done) => server.close(() => done()))
      });
    });
  });
}

describe('public API and webhooks (T4.2)', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let other: ApiClient;
  let roomId: string;
  let fullKey: string;
  let readOnlyKeyId: string;
  let readOnlyKey: string;
  let tenantBKey: string;
  let endpointId: string;
  let endpointSecret: string;
  let endpoint2Id: string;
  let receiver: Awaited<ReturnType<typeof startReceiver>>;
  let flakyReceiver: Awaited<ReturnType<typeof startReceiver>>;
  let schedulerReceiver: Awaited<ReturnType<typeof startReceiver>>;
  let schedulerFail = true;

  beforeAll(async () => {
    // This suite uses a loopback receiver on purpose: opt in to private targets.
    process.env.WEBHOOK_ALLOW_PRIVATE_TARGETS = 'true';
    testApp = await bootApp();
    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel Integrazioni',
      timezone: 'Europe/Rome',
      adminEmail: 'integrations@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Integrations Admin'
    });
    admin.setToken(tenant.data.token);
    roomId = (await admin.createRoom({ name: 'Camera A', baseRate: { amount: 10000, currency: 'EUR' } })).data.id;
    await admin.createRoom({ name: 'Camera B', baseRate: { amount: 11000, currency: 'EUR' } });
    await admin.createRoom({ name: 'Camera C', baseRate: { amount: 12000, currency: 'EUR' } });
    await admin.createRoom({ name: 'Camera D', baseRate: { amount: 13000, currency: 'EUR' } });

    const full = await admin.createApiKey({
      name: 'Integrazione completa',
      scopes: ['reservations:read', 'reservations:write', 'availability:read', 'rooms:read']
    });
    fullKey = full.data.key;
    const readOnly = await admin.createApiKey({ name: 'Sola lettura camere', scopes: ['rooms:read'] });
    readOnlyKeyId = readOnly.data.id;
    readOnlyKey = readOnly.data.key;

    other = new ApiClient(testApp.baseUrl);
    const tenantB = await other.createTenant({
      name: 'Hotel Integrazioni B',
      timezone: 'Europe/Rome',
      adminEmail: 'integrations-b@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'B Admin'
    });
    other.setToken(tenantB.data.token);
    await other.createRoom({ name: 'Camera B1', baseRate: { amount: 7000, currency: 'EUR' } });
    tenantBKey = (
      await other.createApiKey({ name: 'Chiave B', scopes: ['reservations:read', 'rooms:read'] })
    ).data.key;

    receiver = await startReceiver(() => 200);
    flakyReceiver = await startReceiver((attempt) => (attempt === 1 ? 500 : 200));
    schedulerReceiver = await startReceiver(() => (schedulerFail ? 500 : 200));
  }, 240_000);

  afterAll(async () => {
    await receiver?.close();
    await flakyReceiver?.close();
    await schedulerReceiver?.close();
    delete process.env.WEBHOOK_ALLOW_PRIVATE_TARGETS;
    await shutdownApp(testApp);
  }, 120_000);

  it('authenticates API keys and enforces scopes', async () => {
    const noKey = await admin.raw('GET', '/v1/rooms');
    expect(noKey.status).toBe(401);
    expect(ApiClient.errorOf(noKey).code).toBe('API_KEY_MISSING');

    const malformed = await admin.withApiKey('GET', '/v1/rooms', 'not-a-key');
    expect(malformed.status).toBe(401);
    expect(ApiClient.errorOf(malformed).code).toBe('API_KEY_INVALID');

    const rooms = await admin.publicRooms(readOnlyKey);
    expect(rooms.status).toBe(200);
    expect(rooms.data.total).toBe(4);

    const denied = await admin.publicReservations(readOnlyKey);
    expect(denied.status).toBe(403);
    expect(ApiClient.errorOf(denied).code).toBe('API_SCOPE_DENIED');
  });

  it('isolates tenants through the key itself', async () => {
    const bRooms = await other.publicRooms(tenantBKey);
    expect(bRooms.status).toBe(200);
    expect(bRooms.data.total).toBe(1);
    expect(bRooms.data.data[0]!.name).toBe('Camera B1');

    const bReservations = await other.publicReservations(tenantBKey);
    expect(bReservations.data.total).toBe(0);
  });

  it('paginates the public collections', async () => {
    const page1 = await admin.publicRooms(fullKey, '?page=1&limit=2');
    expect(page1.data.data).toHaveLength(2);
    expect(page1.data.total).toBe(4);
    expect(page1.data.hasMore).toBe(true);

    const page2 = await admin.publicRooms(fullKey, '?page=2&limit=2');
    expect(page2.data.data).toHaveLength(2);
    expect(page2.data.hasMore).toBe(false);
  });

  it('creates a reservation idempotently and rejects key reuse with another payload', async () => {
    const body = { roomId, guestName: 'Ospite API', checkIn: isoDateFromNow(40), checkOut: isoDateFromNow(42) };
    const first = await admin.publicCreateReservation(fullKey, 'public-key-0001', body);
    expect(first.status).toBe(201);
    expect(first.data.state).toBe('provisional');

    const replay = await admin.publicCreateReservation(fullKey, 'public-key-0001', body);
    expect(replay.status).toBe(201);
    expect(replay.data.id).toBe(first.data.id);

    const afterReplay = await admin.publicReservations(fullKey);
    expect(afterReplay.data.total).toBe(1);

    const conflict = await admin.publicCreateReservation(fullKey, 'public-key-0001', { ...body, guestName: 'Altro Ospite' });
    expect(conflict.status).toBe(409);
    expect(ApiClient.errorOf(conflict).code).toBe('IDEMPOTENCY_CONFLICT');

    const missing = await admin.publicCreateReservation(fullKey, undefined, {
      ...body,
      checkIn: isoDateFromNow(43),
      checkOut: isoDateFromNow(44)
    });
    expect(missing.status).toBe(422);

    const shortKey = await admin.publicCreateReservation(fullKey, 'short', {
      ...body,
      checkIn: isoDateFromNow(45),
      checkOut: isoDateFromNow(46)
    });
    expect(shortKey.status).toBe(422);
  });

  it('registers an endpoint, refuses duplicates and keeps the secret out of the create response', async () => {
    const created = await admin.createWebhookEndpoint({
      url: receiver.url,
      description: 'Ricevitore test',
      events: ['reservation.created']
    });
    expect(created.status).toBe(201);
    expect(created.data.enabled).toBe(true);
    expect((created.data as unknown as { secret?: string }).secret).toBeUndefined();
    endpointId = created.data.id;

    const duplicate = await admin.createWebhookEndpoint({ url: receiver.url, events: ['reservation.created'] });
    expect(duplicate.status).toBe(409);
    expect(ApiClient.errorOf(duplicate).code).toBe('ENDPOINT_EXISTS');

    const unknownEvent = await admin.createWebhookEndpoint({ url: `${receiver.url}?x=1`, events: ['not.an.event'] });
    expect(unknownEvent.status).toBe(422);

    const revealed = await admin.revealWebhookSecret(endpointId);
    expect(revealed.status).toBe(200);
    endpointSecret = revealed.data.secret;
    expect(endpointSecret.startsWith('whsec_')).toBe(true);
  });

  it('delivers an outbox event with a valid HMAC signature and logs the result', async () => {
    const reservation = await admin.createReservation({
      roomId,
      guestName: 'Ospite Webhook',
      checkIn: isoDateFromNow(50),
      checkOut: isoDateFromNow(52)
    });
    expect(reservation.status).toBe(201);

    const dispatched = await admin.dispatchWebhooks();
    expect(dispatched.status).toBe(201);
    expect(dispatched.data.enqueued).toBeGreaterThanOrEqual(1);
    expect(dispatched.data.delivered).toBeGreaterThanOrEqual(1);

    const deliveries = await admin.listWebhookDeliveries();
    const delivery = deliveries.data.find((d) => d.aggregateId === reservation.data.id);
    expect(delivery).toBeTruthy();
    expect(delivery!.status).toBe('delivered');
    expect(delivery!.attempts).toBe(1);
    expect(delivery!.responseStatus).toBe(200);

    const received = receiver.requests.find((r) => JSON.parse(r.body).aggregateId === reservation.data.id);
    expect(received).toBeTruthy();
    const payload = JSON.parse(received!.body) as { type: string; aggregateId: string; data: { roomId: string } };
    expect(payload.type).toBe('reservation.created');
    expect(payload.aggregateId).toBe(reservation.data.id);
    expect(payload.data.roomId).toBe(roomId);

    const signature = String(received!.headers['x-resmart-signature'] ?? '');
    expect(signature).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    expect(verifyWebhookSignature(endpointSecret, signature, received!.body)).toBe(true);
    expect(verifyWebhookSignature('whsec_wrong', signature, received!.body)).toBe(false);
  });

  it('retries a failed delivery and records each attempt', async () => {
    const created = await admin.createWebhookEndpoint({ url: flakyReceiver.url, events: ['reservation.confirmed'] });
    expect(created.status).toBe(201);
    endpoint2Id = created.data.id;

    const reservation = await admin.createReservation({
      roomId,
      guestName: 'Ospite Retry',
      checkIn: isoDateFromNow(60),
      checkOut: isoDateFromNow(62)
    });
    const confirmed = await admin.updateReservationState(reservation.data.id, { to: 'confirmed', reason: 'test retry' });
    expect(confirmed.status).toBe(200);

    const dispatched = await admin.dispatchWebhooks();
    expect(dispatched.data.retrying).toBeGreaterThanOrEqual(1);

    const deliveries = await admin.listWebhookDeliveries();
    const pending = deliveries.data.find((d) => d.aggregateId === reservation.data.id);
    expect(pending).toBeTruthy();
    expect(pending!.status).toBe('pending');
    expect(pending!.attempts).toBe(1);
    expect(pending!.lastError).toContain('500');

    const retried = await admin.retryWebhookDelivery(pending!.id);
    expect(retried.status).toBe(201);
    expect(retried.data.status).toBe('delivered');
    expect(retried.data.attempts).toBe(2);
    expect(flakyReceiver.requests).toHaveLength(2);
  });

  it('drains due retries automatically through the webhook scheduler', async () => {
    const created = await admin.createWebhookEndpoint({
      url: schedulerReceiver.url,
      events: ['reservation.confirmed']
    });
    expect(created.status).toBe(201);

    const reservation = await admin.createReservation({
      roomId,
      guestName: 'Ospite Scheduler',
      checkIn: isoDateFromNow(70),
      checkOut: isoDateFromNow(72)
    });
    const confirmed = await admin.updateReservationState(reservation.data.id, {
      to: 'confirmed',
      reason: 'scheduler test'
    });
    expect(confirmed.status).toBe(200);

    const dispatched = await admin.dispatchWebhooks();
    expect(dispatched.data.retrying).toBeGreaterThanOrEqual(1);

    const deliveries = await admin.listWebhookDeliveries();
    const pending = deliveries.data.find(
      (d) => d.aggregateId === reservation.data.id && d.endpointId === created.data.id
    );
    expect(pending).toBeTruthy();
    expect(pending!.status).toBe('pending');
    expect(pending!.attempts).toBe(1);

    // The receiver recovers, and the backoff window opens the way a minute would.
    schedulerFail = false;
    await runAsSuperuser(
      `update webhook_deliveries set next_attempt_at = now() - interval '1 second' where id = '${pending!.id}'`
    );

    const scheduler = testApp.app.get(WebhookDeliveryScheduler);
    const run = await scheduler.runOnce();
    expect(run.skipped).toBe(false);
    expect(run.tenants).toBeGreaterThanOrEqual(1);
    expect(run.delivered).toBeGreaterThanOrEqual(1);

    const after = await admin.listWebhookDeliveries();
    const done = after.data.find((d) => d.id === pending!.id);
    expect(done!.status).toBe('delivered');
    expect(done!.attempts).toBe(2);
    const attemptsAtReceiver = schedulerReceiver.requests.filter(
      (r) => JSON.parse(r.body).aggregateId === reservation.data.id
    );
    expect(attemptsAtReceiver).toHaveLength(2);
  });

  it('replays a delivery as a new logged attempt within policy', async () => {
    const deliveries = await admin.listWebhookDeliveries();
    const original = deliveries.data.find((d) => d.endpointId === endpointId && d.status === 'delivered')!;
    expect(original).toBeTruthy();

    const replay = await admin.replayWebhookDelivery(original.id);
    expect(replay.status).toBe(201);
    expect(replay.data.id).not.toBe(original.id);
    expect(replay.data.replayOf).toBe(original.id);
    expect(replay.data.status).toBe('delivered');

    const after = await admin.listWebhookDeliveries();
    const originalStillThere = after.data.find((d) => d.id === original.id);
    expect(originalStillThere?.status).toBe('delivered');
  });

  it('rejects replays outside the 30-day window and for disabled endpoints', async () => {
    const deliveries = await admin.listWebhookDeliveries();
    const original = deliveries.data.find((d) => d.endpointId === endpointId && d.replayOf === null)!;
    await runAsSuperuser(
      `update webhook_deliveries set created_at = now() - interval '31 days' where id = '${original.id}'`
    );
    const expired = await admin.replayWebhookDelivery(original.id);
    expect(expired.status).toBe(409);
    expect(ApiClient.errorOf(expired).code).toBe('REPLAY_WINDOW_EXPIRED');

    const flaky = (await admin.listWebhookDeliveries()).data.find((d) => d.endpointId === endpoint2Id)!;
    const disabled = await admin.setWebhookEnabled(endpoint2Id, false);
    expect(disabled.data.enabled).toBe(false);
    const rejected = await admin.replayWebhookDelivery(flaky.id);
    expect(rejected.status).toBe(409);
    expect(ApiClient.errorOf(rejected).code).toBe('ENDPOINT_DISABLED');
  });

  it('rotates the signing secret so the previous signature no longer verifies', async () => {
    const rotated = await admin.rotateWebhookSecret(endpointId);
    expect(rotated.status).toBe(201);
    expect(rotated.data.secret).not.toBe(endpointSecret);

    const body = JSON.stringify({ ping: true });
    const oldHeader = `t=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}`;
    expect(verifyWebhookSignature(rotated.data.secret, oldHeader, body)).toBe(false);
    endpointSecret = rotated.data.secret;
  });

  it('revokes a key immediately', async () => {
    const revoked = await admin.revokeApiKey(readOnlyKeyId);
    expect(revoked.status).toBe(201);
    expect(revoked.data.revokedAt).toBeTruthy();

    const after = await admin.publicRooms(readOnlyKey);
    expect(after.status).toBe(401);
    expect(ApiClient.errorOf(after).code).toBe('API_KEY_INVALID');
  });
});
