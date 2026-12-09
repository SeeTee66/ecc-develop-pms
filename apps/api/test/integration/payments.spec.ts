/**
 * Payments (T2.3 — DEC-03a/04): 30% deposit online, balance at the property,
 * confirmation only on a verified provider event with a matching amount.
 * The sandbox provider is the only adapter exercised: Stripe live is NOT RUN here.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';
import { signSandboxWebhook } from '../../src/payments/payment-provider';

describe('payments: deposit and confirmation (T2.3)', () => {
  let testApp: TestApp;
  let admin: ApiClient;
  let slug: string;
  let roomId: string;

  async function publicPost<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; data: T }> {
    const res = await fetch(`${testApp.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body)
    });
    const text = await res.text();
    return { status: res.status, data: (text ? JSON.parse(text) : undefined) as T };
  }

  async function seedBooking(checkIn: string, checkOut: string): Promise<{ reservationId: string; paymentId: string; providerRef: string | null }> {
    const hold = await publicPost<{ token: string }>(`/public/hotels/${slug}/holds`, {
      roomId,
      checkIn,
      checkOut,
      guestName: 'Ospite Pagante',
      guestEmail: 'paga@example.com'
    });
    expect(hold.status).toBe(201);

    const booked = await publicPost<{ reservationId: string; deposit: { paymentId: string; amount: { amount: number } } }>(
      `/public/hotels/${slug}/bookings`,
      { holdToken: hold.data.token },
      { 'idempotency-key': `key-${checkIn}-${Math.random().toString(36).slice(2, 10)}` }
    );
    expect(booked.status).toBe(201);
    return { reservationId: booked.data.reservationId, paymentId: booked.data.deposit.paymentId, providerRef: null };
  }

  function succeededPayload(ref: string, amount: number): string {
    return JSON.stringify({
      id: `evt_${Math.random().toString(36).slice(2, 12)}`,
      type: 'payment_intent.succeeded',
      data: { object: { id: ref, amount, currency: 'eur' } }
    });
  }

  beforeAll(async () => {
    testApp = await bootApp();

    admin = new ApiClient(testApp.baseUrl);
    const tenant = await admin.createTenant({
      name: 'Hotel Pagamenti',
      timezone: 'Europe/Rome',
      adminEmail: 'pay@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Pay Admin'
    });
    admin.setToken(tenant.data.token);
    slug = tenant.data.slug;

    const room = await admin.createRoom({ name: 'Doppia Pagamenti', baseRate: { amount: 10000, currency: 'EUR' } });
    roomId = room.data.id;
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('books with a 30% deposit and shows the balance due', async () => {
    const hold = await publicPost<{ token: string }>(`/public/hotels/${slug}/holds`, {
      roomId,
      checkIn: '2026-05-10',
      checkOut: '2026-05-12',
      guestName: 'Giulia Pagante',
      guestEmail: 'giulia@example.com'
    });
    expect(hold.status).toBe(201);

    const booked = await publicPost<{
      reservationId: string;
      state: string;
      total: { amount: number };
      deposit: { paymentId: string; amount: { amount: number }; balance: { amount: number }; status: string; clientSecret: string | null };
    }>(`/public/hotels/${slug}/bookings`, { holdToken: hold.data.token }, { 'idempotency-key': 'deposit-flow-key-1' });

    expect(booked.status).toBe(201);
    expect(booked.data.state).toBe('provisional');
    expect(booked.data.total.amount).toBe(20000);
    expect(booked.data.deposit.amount.amount).toBe(6000); // 30%, rounded up
    expect(booked.data.deposit.balance.amount).toBe(14000);
    expect(booked.data.deposit.status).toBe('pending');
    expect(booked.data.deposit.clientSecret).toBeTruthy();

    const reservation = await admin.getReservation(booked.data.reservationId);
    expect(reservation.data.payment?.status).toBe('unpaid');
    expect(reservation.data.payment?.due.amount).toBe(20000);
  });

  it('confirms the reservation on a verified webhook, idempotently', async () => {
    const booking = await seedBooking('2026-06-10', '2026-06-12');

    // Staff side already shows the deposit as unpaid before the webhook lands.
    const detail = await admin.raw<{ payment: { status: string } }>('GET', `/reservations/${booking.reservationId}`);
    expect(detail.data.payment?.status).toBe('unpaid');

    const ref = await refOf(booking.paymentId);
    const body = succeededPayload(ref, 6000);
    const signature = signSandboxWebhook(body);

    const hook = await publicPost<{ received: boolean; applied: boolean }>('/payments/webhook', body, { 'stripe-signature': signature });
    expect(hook.status).toBe(200);
    expect(hook.data.applied).toBe(true);

    const confirmed = await admin.getReservation(booking.reservationId);
    expect(confirmed.data.state).toBe('confirmed');
    expect(confirmed.data.payment?.status).toBe('partially_paid');
    expect(confirmed.data.payment?.paid.amount).toBe(6000);
    expect(confirmed.data.payment?.due.amount).toBe(14000);

    // Same event id again: recorded once, no second confirmation.
    const replay = await publicPost<{ applied: boolean; reason?: string }>('/payments/webhook', body, { 'stripe-signature': signature });
    expect(replay.data.applied).toBe(false);
    expect(replay.data.reason).toContain('duplicate');

    const audit = await admin.raw<{ action: string }[]>('GET', '/audit?entityType=reservation&limit=100');
    expect(audit.data.filter((e) => e.action === 'reservation.confirmed')).toHaveLength(1);
  });

  it('rejects a bad signature and an amount mismatch without confirming', async () => {
    const badSignature = await publicPost('/payments/webhook', { hello: 'world' }, { 'stripe-signature': 't=1,v1=deadbeef' });
    expect(badSignature.status).toBe(400);

    const booking = await seedBooking('2026-07-10', '2026-07-12');
    const ref = await refOf(booking.paymentId);
    const body = succeededPayload(ref, 100); // should have been 6000
    const signature = signSandboxWebhook(body);

    const mismatch = await publicPost<{ code: string }>('/payments/webhook', body, { 'stripe-signature': signature });
    expect(mismatch.status).toBe(409);
    expect(mismatch.data.code).toBe('PAYMENT_AMOUNT_MISMATCH');

    const stillProvisional = await admin.getReservation(booking.reservationId);
    expect(stillProvisional.data.state).toBe('provisional');
    expect(stillProvisional.data.payment?.paid.amount).toBe(0);

    const unknownBody = succeededPayload('sbx_unknown_ref', 6000);
    const unknown = await publicPost('/payments/webhook', unknownBody, { 'stripe-signature': signSandboxWebhook(unknownBody) });
    expect(unknown.status).toBe(404);
  });

  it('marks a failed payment without touching the reservation state', async () => {
    const booking = await seedBooking('2026-08-10', '2026-08-12');
    const ref = await refOf(booking.paymentId);
    const body = JSON.stringify({
      id: `evt_fail_${Math.random().toString(36).slice(2, 10)}`,
      type: 'payment_intent.payment_failed',
      data: { object: { id: ref, amount: 6000, currency: 'eur' } }
    });

    const hook = await publicPost<{ applied: boolean }>('/payments/webhook', body, { 'stripe-signature': signSandboxWebhook(body) });
    expect(hook.data.applied).toBe(true);

    const after = await admin.getReservation(booking.reservationId);
    expect(after.data.state).toBe('provisional');
    expect(after.data.payment?.status).toBe('unpaid');

    const audit = await admin.raw<{ action: string }[]>('GET', '/audit?entityType=reservation&limit=100');
    expect(audit.data.map((e) => e.action)).toContain('payment.failed');
  });

  /** Reads the provider reference through the staff snapshot of the deposit. */
  async function refOf(paymentId: string): Promise<string> {
    const { runAsSuperuser } = await import('./setup');
    const res = await runAsSuperuser(`select provider_ref from payments where id = '${paymentId}'`);
    return (res.rows[0] as { provider_ref: string }).provider_ref;
  }
});
