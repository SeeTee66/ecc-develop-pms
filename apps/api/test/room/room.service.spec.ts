import { describe, expect, it, vi } from 'vitest';
import type { TenantDb } from '../../src/db/tenant-db';
import type { AuditService } from '../../src/audit/audit.service';
import { RoomService } from '../../src/room/room.service';

describe('RoomService.create', () => {
  it('applies the contract defaults before inserting a room', async () => {
    let inserted: Record<string, unknown> | undefined;
    const row = {
      id: 'room-1',
      name: 'Deluxe 1',
      baseRateMinor: 12000,
      baseRateCurrency: 'EUR',
      cleaningState: 'dirty',
      technicalState: 'available',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z')
    };
    const db = {
      insert: () => ({
        values: (values: Record<string, unknown>) => {
          inserted = values;
          return { returning: async () => [row] };
        }
      })
    };
    const tenantDb = {
      withTenant: async (_tenantId: string, callback: (database: typeof db) => Promise<unknown>) => callback(db)
    } as unknown as TenantDb;
    const audit = { log: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;

    const service = new RoomService(tenantDb, audit);
    await service.create('tenant-1', undefined, {
      name: 'Deluxe 1',
      baseRate: { amount: 12000, currency: 'EUR' }
    });

    expect(inserted?.cleaningState).toBe('dirty');
    expect(inserted?.technicalState).toBe('available');
  });
});
