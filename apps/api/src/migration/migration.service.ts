import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { analyzeLegacyExport } from '@resmart/domain';
import type { MigrationIssueDto, MigrationRunDto } from '@resmart/contracts';
import { AuditService } from '../audit/audit.service';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import * as schema from '../db/schema';

type Envelope = Parameters<typeof analyzeLegacyExport>[0];

function toDto(row: schema.MigrationRunRow): MigrationRunDto {
  return {
    id: row.id,
    sourceLabel: row.sourceLabel,
    format: row.format,
    payloadSha256: row.payloadSha256,
    status: row.status,
    blockingCount: row.blockingCount,
    warningCount: row.warningCount,
    summary: row.summary as MigrationRunDto['summary'],
    issues: row.issues as MigrationIssueDto[],
    reconciliation: row.reconciliation as MigrationRunDto['reconciliation'],
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
    approvalNote: row.approvalNote
  };
}

/**
 * Legacy migration (X.4, E2E-15) — the analysis half of the onboarding chain:
 * import dry run -> mapping -> reconciliation -> cutover approval.
 *
 * The dry run is the only entry point and it never writes inventory, guests or
 * reservations. It answers, with evidence, whether an export can be loaded at all:
 * unresolved references, missing nightly detail, nights already sold in this
 * property, and money that does not reconcile with the totals the old system
 * declares. Only a run with zero blocking issues can be approved for the cutover
 * window (DEC-23).
 *
 * Deliberately absent: the APPLY step. It needs the real export sample (format,
 * volumes, code map) to be written and exercised against real data — the residual
 * block recorded on backlog item X.4.
 */
@Injectable()
export class MigrationService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService
  ) {}

  async dryRun(tenantId: string, userId: string, sourceLabel: string, envelope: Envelope): Promise<MigrationRunDto> {
    // Name/currency live in tenants, which the tenant connection cannot read
    // table-wide: read that row through the admin pool first.
    const tenant = await this.tenantDb.withAdmin(async (db) => {
      const [row] = await db
        .select({ currency: schema.tenants.currency, timezone: schema.tenants.timezone })
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId));
      return row;
    });
    if (!tenant) throw new NotFoundException({ code: 'NOT_FOUND', message: 'property not found' });

    const saved = await this.tenantDb.withTenantTx(tenantId, async (db) => {
      const rooms = await db.select({ name: schema.rooms.name }).from(schema.rooms);
      const existing = await db
        .select({ roomName: schema.rooms.name, checkIn: schema.reservations.checkIn, checkOut: schema.reservations.checkOut })
        .from(schema.reservations)
        .innerJoin(schema.rooms, eq(schema.rooms.id, schema.reservations.roomId))
        .where(inArray(schema.reservations.state, ['provisional', 'confirmed']));

      const result = analyzeLegacyExport(envelope, {
        currency: tenant.currency,
        timezone: tenant.timezone,
        rooms,
        reservations: existing
      });

      const [run] = await db
        .insert(schema.migrationRuns)
        .values({
          tenantId,
          sourceLabel,
          format: envelope.format as 'resmart.legacy-export/1',
          payloadSha256: createHash('sha256').update(JSON.stringify(envelope)).digest('hex'),
          status: 'dry_run',
          blockingCount: result.blockingCount,
          warningCount: result.warningCount,
          summary: result.summary,
          issues: result.issues,
          reconciliation: result.reconciliation,
          createdBy: userId
        })
        .returning();

      await this.audit.log(db, tenantId, {
        entityType: 'tenant',
        entityId: tenantId,
        action: 'migration.dry_run',
        reason: sourceLabel + ': ' + result.blockingCount + ' blocking, ' + result.warningCount + ' warnings',
        actorId: userId
      });

      return run!;
    });

    return toDto(saved);
  }

  async list(tenantId: string): Promise<MigrationRunDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db
        .select()
        .from(schema.migrationRuns)
        .where(eq(schema.migrationRuns.tenantId, tenantId))
        .orderBy(desc(schema.migrationRuns.createdAt))
        .limit(50);
      return rows.map(toDto);
    });
  }

  async get(tenantId: string, id: string): Promise<MigrationRunDto> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db
        .select()
        .from(schema.migrationRuns)
        .where(and(eq(schema.migrationRuns.tenantId, tenantId), eq(schema.migrationRuns.id, id)));
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'migration run ' + id + ' not found' });
      return toDto(row);
    });
  }

  /** Cutover approval is a gate on evidence, never a way past a blocking difference. */
  async approve(tenantId: string, userId: string, id: string, note: string): Promise<MigrationRunDto> {
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [row] = await db
        .select()
        .from(schema.migrationRuns)
        .where(and(eq(schema.migrationRuns.tenantId, tenantId), eq(schema.migrationRuns.id, id)))
        .for('update');
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'migration run ' + id + ' not found' });
      if (row.status === 'approved') throw new ConflictException({ code: 'MIGRATION_ALREADY_APPROVED', message: 'run ' + id + ' is already approved' });
      if (row.blockingCount > 0) {
        throw new ConflictException({
          code: 'MIGRATION_BLOCKED',
          message: 'run ' + id + ' has ' + row.blockingCount + ' blocking issue(s): fix the export and run a new dry run'
        });
      }

      const [updated] = await db
        .update(schema.migrationRuns)
        .set({ status: 'approved', approvedBy: userId, approvedAt: new Date(), approvalNote: note })
        .where(eq(schema.migrationRuns.id, id))
        .returning();

      await this.audit.log(db, tenantId, {
        entityType: 'tenant',
        entityId: tenantId,
        action: 'migration.cutover_approved',
        reason: note,
        actorId: userId
      });

      return toDto(updated!);
    });
  }
}
