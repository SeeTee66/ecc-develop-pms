/**
 * Interactive planning (T1.3 — FR-03): rooms × dates grid and inventory blocks.
 * A blocked night must disappear from sale everywhere: grid, availability and
 * the reservation guard. Blocking already-sold nights is refused.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, shutdownApp, type TestApp } from './app';
import { ApiClient } from './index';
import type { AuditEntryDto } from '@resmart/contracts';

describe('planning (FR-03)', () => {
  let testApp: TestApp;
  let client: ApiClient;
  let roomA: string;
  let roomB: string;
  let other: ApiClient;

  beforeAll(async () => {
    testApp = await bootApp();

    client = new ApiClient(testApp.baseUrl);
    const tenant = await client.createTenant({
      name: 'Hotel Planning',
      timezone: 'Europe/Rome',
      adminEmail: 'planning@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'Planning Admin'
    });
    expect(tenant.status).toBe(201);
    client.setToken(tenant.data.token);

    const a = await client.createRoom({ name: 'Camera 101', baseRate: { amount: 10000, currency: 'EUR' } });
    const b = await client.createRoom({ name: 'Camera 102', baseRate: { amount: 12000, currency: 'EUR' } });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    roomA = a.data.id;
    roomB = b.data.id;

    other = new ApiClient(testApp.baseUrl);
    const t2 = await other.createTenant({
      name: 'Hotel Planning B',
      timezone: 'Europe/Rome',
      adminEmail: 'planning-b@e2e.test',
      adminPassword: 'supersecret1',
      adminName: 'B Admin'
    });
    other.setToken(t2.data.token);
  }, 240_000);

  afterAll(async () => {
    await shutdownApp(testApp);
  }, 120_000);

  it('renders the grid with booked cells carrying the guest and reservation', async () => {
    const created = await client.createReservation({ roomId: roomA, guestName: 'Mario Grid', checkIn: '2026-05-04', checkOut: '2026-05-06' });
    expect(created.status).toBe(201);

    const grid = await client.getPlanning('2026-05-01', '2026-05-07');
    expect(grid.status).toBe(200);
    expect(grid.data.days).toEqual(['2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05', '2026-05-06']);

    const rowA = grid.data.rooms.find((r) => r.roomId === roomA)!;
    const byDate = new Map(rowA.cells.map((c) => [c.date, c]));
    expect(byDate.get('2026-05-01')?.status).toBe('free');
    expect(byDate.get('2026-05-04')?.status).toBe('booked');
    expect(byDate.get('2026-05-04')?.guestName).toBe('Mario Grid');
    expect(byDate.get('2026-05-04')?.reservationId).toBe(created.data.id);
    expect(byDate.get('2026-05-06')?.status).toBe('free'); // check-out day is free again

    const rowB = grid.data.rooms.find((r) => r.roomId === roomB)!;
    expect(rowB.cells.every((c) => c.status === 'free')).toBe(true);
  });

  it('blocks inventory and makes the night unsellable everywhere', async () => {
    const blocked = await client.createBlock({ roomId: roomB, from: '2026-05-10', to: '2026-05-12', reason: 'manutenzione impianto' });
    expect(blocked.status).toBe(201);
    expect(blocked.data.reason).toBe('manutenzione impianto');

    const grid = await client.getPlanning('2026-05-09', '2026-05-13');
    const cells = new Map(grid.data.rooms.find((r) => r.roomId === roomB)!.cells.map((c) => [c.date, c]));
    expect(cells.get('2026-05-10')?.status).toBe('blocked');
    expect(cells.get('2026-05-11')?.status).toBe('blocked');
    expect(cells.get('2026-05-10')?.blockId).toBe(blocked.data.id);

    const availability = await client.raw<{ rooms: { roomId: string; sellable: boolean; reason: string | null }[] }>(
      'GET',
      '/availability?from=2026-05-10&to=2026-05-12'
    );
    const bAvailability = availability.data.rooms.find((r) => r.roomId === roomB);
    expect(bAvailability?.sellable).toBe(false);
    expect(bAvailability?.reason).toBe('blocked');

    const attempt = await client.createReservation({ roomId: roomB, guestName: 'Non deve passare', checkIn: '2026-05-10', checkOut: '2026-05-11' });
    expect(attempt.status).toBe(409);
    expect(ApiClient.errorOf(attempt).code).toBe('ROOM_BLOCKED');

    const audit = await client.raw<AuditEntryDto[]>('GET', '/audit?entityType=room_block&limit=50');
    expect(audit.data.map((e) => e.action)).toContain('room_block.created');
    expect(audit.data.find((e) => e.action === 'room_block.created')?.reason).toBe('manutenzione impianto');
  });

  it('refuses to block nights already sold (never hides a sold night)', async () => {
    const conflict = await client.createBlock({ roomId: roomA, from: '2026-05-05', to: '2026-05-06', reason: 'tentativo' });
    expect(conflict.status).toBe(409);
    expect(ApiClient.errorOf(conflict).code).toBe('BLOCK_CONFLICT');
  });

  it('refuses overlapping active blocks and releases with a mandatory reason', async () => {
    const overlap = await client.createBlock({ roomId: roomB, from: '2026-05-11', to: '2026-05-13', reason: 'sovrapposto' });
    expect(overlap.status).toBe(409);
    expect(ApiClient.errorOf(overlap).code).toBe('BLOCK_OVERLAP');

    const active = await client.listBlocks();
    expect(active.data.map((b) => b.roomId)).toContain(roomB);

    const noReason = await client.raw('POST', `/planning/blocks/${active.data[0]!.id}/release`, {});
    expect(noReason.status).toBe(422);

    const released = await client.releaseBlock(active.data[0]!.id, 'lavori conclusi');
    expect(released.status).toBe(200);
    expect(released.data.releasedAt).not.toBeNull();

    const after = await client.getPlanning('2026-05-10', '2026-05-12');
    const cells = new Map(after.data.rooms.find((r) => r.roomId === roomB)!.cells.map((c) => [c.date, c]));
    expect(cells.get('2026-05-10')?.status).toBe('free');

    const sellable = await client.createReservation({ roomId: roomB, guestName: 'Ora si vende', checkIn: '2026-05-10', checkOut: '2026-05-11' });
    expect(sellable.status).toBe(201);

    const audit = await client.raw<AuditEntryDto[]>('GET', '/audit?entityType=room_block&limit=50');
    expect(audit.data.map((e) => e.action)).toContain('room_block.released');
  });

  it('bounds the planning window', async () => {
    const tooLong = await client.getPlanning('2026-01-01', '2026-12-31');
    expect(tooLong.status).toBe(409);
    expect(ApiClient.errorOf(tooLong).code).toBe('PLANNING_WINDOW_TOO_LONG');
  });

  it('isolates the grid and blocks between tenants (QA-14)', async () => {
    const otherGrid = await other.getPlanning('2026-05-01', '2026-05-07');
    expect(otherGrid.status).toBe(200);
    expect(otherGrid.data.rooms).toEqual([]);

    const otherBlocks = await other.listBlocks();
    expect(otherBlocks.data).toEqual([]);

    const foreignBlock = await other.createBlock({ roomId: roomA, from: '2026-06-01', to: '2026-06-02', reason: 'cross tenant' });
    expect(foreignBlock.status).toBe(404);

    const mine = await client.getPlanning('2026-06-01', '2026-06-02');
    expect(mine.data.rooms.find((r) => r.roomId === roomA)!.cells[0]!.status).toBe('free');
  });
});
