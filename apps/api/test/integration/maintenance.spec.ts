/**
 * Maintenance tickets (T1.6 — FR-18): a defect carries a priority, follows
 * open → in_progress → resolved, and cannot be closed without a resolution.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';
import type { AuditEntryDto } from '@resmart/contracts';

describe('maintenance tickets (FR-18)', () => {
  let testApp: TestApp;
  let client: ApiClient;
  let other: ApiClient;
  let roomId: string;

  beforeAll(async () => {
    testApp = await bootApp();

    client = new ApiClient(testApp.baseUrl);
    const tenant = await client.createTenant({
      name: 'Hotel Maintenance',
      timezone: 'Europe/Rome',
      adminEmail: 'maintenance@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Maintenance Admin'
    });
    expect(tenant.status).toBe(201);
    client.setToken(tenant.data.token);

    const room = await client.createRoom({ name: 'Camera 201', baseRate: { amount: 9000, currency: 'EUR' } });
    roomId = room.data.id;

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: 'Hotel Maintenance B',
      timezone: 'Europe/Rome',
      adminEmail: 'maintenance-b@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'B Admin'
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('records a ticket with priority and lists it by state', async () => {
    const created = await client.createTicket({
      roomId,
      title: 'Perdita dal condizionatore',
      description: 'Gocciola sul pavimento del bagno',
      priority: 1
    });
    expect(created.status).toBe(201);
    expect(created.data.state).toBe('open');
    expect(created.data.priority).toBe(1);
    expect(created.data.roomId).toBe(roomId);

    const open = await client.listTickets('open');
    expect(open.data.map((t) => t.id)).toContain(created.data.id);

    const shared = await client.createTicket({ title: 'Luce corridoio', description: 'Lampada fulminata', priority: 3 });
    expect(shared.status).toBe(201);
    expect(shared.data.roomId).toBeNull();

    const audit = await client.raw<AuditEntryDto[]>('GET', '/audit?entityType=maintenance&limit=50');
    expect(audit.data.map((e) => e.action)).toContain('maintenance.created');
  });

  it('follows open → in_progress → resolved and requires a resolution', async () => {
    const ticket = await client.createTicket({ roomId, title: 'Serratura dura', description: 'Chiave elettronica lenta', priority: 2 });
    expect(ticket.status).toBe(201);

    const inProgress = await client.updateTicket(ticket.data.id, { state: 'in_progress' });
    expect(inProgress.status).toBe(200);
    expect(inProgress.data.state).toBe('in_progress');

    const noNote = await client.updateTicket(ticket.data.id, { state: 'resolved' });
    expect(noNote.status).toBe(409);
    expect(ApiClient.errorOf(noNote).code).toBe('MAINTENANCE_RESOLUTION_REQUIRED');

    const resolved = await client.updateTicket(ticket.data.id, { state: 'resolved', resolution: 'serratura ingrassata' });
    expect(resolved.status).toBe(200);
    expect(resolved.data.state).toBe('resolved');
    expect(resolved.data.resolvedAt).not.toBeNull();
    expect(resolved.data.resolution).toBe('serratura ingrassata');

    const reopen = await client.updateTicket(ticket.data.id, { state: 'open' });
    expect(reopen.status).toBe(409);
    expect(ApiClient.errorOf(reopen).code).toBe('MAINTENANCE_TRANSITION_FORBIDDEN');

    const audit = await client.raw<AuditEntryDto[]>('GET', '/audit?entityType=maintenance&limit=50');
    const actions = audit.data.map((e) => e.action);
    expect(actions).toContain('maintenance.in_progress');
    expect(actions).toContain('maintenance.resolved');
  });

  it('rejects invalid priorities and unknown rooms', async () => {
    const badPriority = await client.raw('POST', '/maintenance', {
      title: 'Priorità fuori scala',
      description: 'test',
      priority: 9
    });
    expect(badPriority.status).toBe(422);

    const badRoom = await client.createTicket({
      roomId: '00000000-0000-4000-8000-000000000000',
      title: 'Camera inesistente',
      description: 'test'
    });
    expect(badRoom.status).toBe(404);
  });

  it('isolates tickets between tenants (QA-14)', async () => {
    const list = await other.listTickets();
    expect(list.data).toEqual([]);

    const foreign = await other.createTicket({ roomId, title: 'cross tenant', description: 'x' });
    expect(foreign.status).toBe(404);
  });
});
