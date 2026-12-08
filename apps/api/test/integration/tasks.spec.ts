/**
 * Operational tasks (T1.5 — FR-19 + FR-17): a check-out enqueues the cleaning
 * task in the same transaction as the departure, and the task lifecycle
 * (assign → complete) is explicit and audited.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';
import type { AuditEntryDto } from '@resmart/contracts';

describe('operational tasks (FR-19)', () => {
  let testApp: TestApp;
  let client: ApiClient;
  let other: ApiClient;
  let roomId: string;
  let stayId: string;
  let userId: string;

  beforeAll(async () => {
    testApp = await bootApp();

    client = new ApiClient(testApp.baseUrl);
    const tenant = await client.createTenant({
      name: 'Hotel Tasks',
      timezone: 'Europe/Rome',
      adminEmail: 'tasks@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Tasks Admin'
    });
    expect(tenant.status).toBe(201);
    client.setToken(tenant.data.token);
    userId = (await client.raw<{ user: { id: string } }>('GET', '/me')).data.user.id;

    const room = await client.createRoom({ name: 'Camera Task', baseRate: { amount: 9000, currency: 'EUR' } });
    roomId = room.data.id;

    const reservation = await client.createReservation({ roomId, guestName: 'Ospite Task', checkIn: '2026-05-10', checkOut: '2026-05-11' });
    await client.updateReservationState(reservation.data.id, { to: 'confirmed', reason: 'confermata' });
    const stay = await client.raw<{ id: string }>('POST', '/stays', { reservationId: reservation.data.id });
    stayId = stay.data.id;

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: 'Hotel Tasks B',
      timezone: 'Europe/Rome',
      adminEmail: 'tasks-b@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'B Admin'
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('creates the cleaning task in the same transaction as the check-out', async () => {
    const checkIn = await client.raw('PATCH', `/stays/${stayId}/state`, { to: 'in_house', reason: 'arrivo' });
    expect(checkIn.status).toBe(200);

    const checkout = await client.raw('PATCH', `/stays/${stayId}/state`, { to: 'finished', reason: 'partenza' });
    expect(checkout.status).toBe(200);

    const tasks = await client.listTasks();
    expect(tasks.status).toBe(200);
    const cleaning = tasks.data.find((t) => t.stayId === stayId);
    expect(cleaning).toBeDefined();
    expect(cleaning?.type).toBe('cleaning');
    expect(cleaning?.origin).toBe('checkout');
    expect(cleaning?.state).toBe('pending');

    const audit = await client.raw<AuditEntryDto[]>('GET', '/audit?entityType=task&limit=50');
    expect(audit.data.map((e) => e.action)).toContain('task.created');
  });

  it('creates manual tasks and filters by state', async () => {
    const manual = await client.createTask({ roomId, type: 'maintenance', title: 'Rubinetto che gocciola', notes: 'bagno' });
    expect(manual.status).toBe(201);
    expect(manual.data.origin).toBe('manual');
    expect(manual.data.state).toBe('pending');

    const pending = await client.listTasks('pending');
    expect(pending.data.map((t) => t.id)).toContain(manual.data.id);
    const done = await client.listTasks('done');
    expect(done.data.map((t) => t.id)).not.toContain(manual.data.id);
  });

  it('assigns to a user, completing the task is final and audited', async () => {
    const manual = await client.createTask({ roomId, type: 'inspection', title: 'Ispezione camera' });
    expect(manual.status).toBe(201);

    const assigned = await client.assignTask(manual.data.id, userId);
    expect(assigned.status).toBe(200);
    expect(assigned.data.assignedTo).toBe(userId);
    expect(assigned.data.state).toBe('in_progress');

    const completed = await client.completeTask(manual.data.id, 'camera ispezionata');
    expect(completed.status).toBe(200);
    expect(completed.data.state).toBe('done');
    expect(completed.data.completedAt).not.toBeNull();

    const again = await client.completeTask(manual.data.id);
    expect(again.status).toBe(409);
    expect(ApiClient.errorOf(again).code).toBe('TASK_CLOSED');

    const reassign = await client.assignTask(manual.data.id, userId);
    expect(reassign.status).toBe(409);

    const audit = await client.raw<AuditEntryDto[]>('GET', '/audit?entityType=task&limit=50');
    const actions = audit.data.map((e) => e.action);
    expect(actions).toContain('task.assigned');
    expect(actions).toContain('task.completed');
  });

  it('isolates the queue between tenants (QA-14)', async () => {
    const list = await other.listTasks();
    expect(list.data).toEqual([]);

    const foreignCreate = await other.createTask({ roomId, type: 'cleaning', title: 'cross tenant' });
    expect(foreignCreate.status).toBe(404);
  });
});
