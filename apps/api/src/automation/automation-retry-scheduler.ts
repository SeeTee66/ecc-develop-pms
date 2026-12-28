import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { AutomationService, AUTOMATION_MAX_ATTEMPTS } from './automation.service';

export interface AutomationSchedulerRun {
  /** Tenants with at least one failed run whose backoff expired. */
  tenants: number;
  attempted: number;
  executed: number;
  failed: number;
  dead: number;
  /** Tenants with at least one enabled relative-date rule (FR-23-03). */
  dateTenants: number;
  /** Synthetic causes materialized on the property business date. */
  dateEvents: number;
  /** Relative-date runs executed / cancelled as stale on this tick. */
  dateExecuted: number;
  dateSkipped: number;
  /** True when a previous tick was still running and this tick did nothing. */
  skipped: boolean;
  errors: number;
}

const DEFAULT_INTERVAL_MS = 60_000;
const MIN_INTERVAL_MS = 5_000;
const MAX_TENANTS_PER_RUN = 200;

/**
 * Periodic retry worker for failed automation runs (FR-23-08).
 *
 * Without it a failed run only moved on when a human pressed "retry" in the
 * console. The worker finds tenants with a failed run whose backoff expired
 * and calls the same `retryDue` path, so attempts, backoff, checkpoint and
 * audit stay in one place. It never invents a success and never touches
 * tenants without due runs.
 *
 * Configuration:
 *  - `AUTOMATION_SCHEDULER=off` disables the timer (integration tests call
 *    `runOnce()` directly so the suite stays deterministic);
 *  - `AUTOMATION_SCHEDULER_INTERVAL_MS` sets the tick (min 5 s, default 60 s).
 */
@Injectable()
export class AutomationRetryScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AutomationRetryScheduler.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly automation: AutomationService
  ) {}

  onModuleInit(): void {
    if ((process.env.AUTOMATION_SCHEDULER ?? 'on').toLowerCase() === 'off') return;
    const configured = Number(process.env.AUTOMATION_SCHEDULER_INTERVAL_MS);
    const intervalMs = Number.isFinite(configured) && configured > 0
      ? Math.max(MIN_INTERVAL_MS, Math.floor(configured))
      : DEFAULT_INTERVAL_MS;
    this.timer = setInterval(() => {
      void this.runOnce().catch((error: unknown) => {
        this.logger.error(`automation scheduler tick failed: ${error instanceof Error ? error.message : String(error)}`);
      });
    }, intervalMs);
    // The HTTP server keeps the process alive; the timer must not.
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One deterministic pass. Safe to call from tests and from the timer. */
  async runOnce(): Promise<AutomationSchedulerRun> {
    const empty: AutomationSchedulerRun = {
      tenants: 0,
      attempted: 0,
      executed: 0,
      failed: 0,
      dead: 0,
      dateTenants: 0,
      dateEvents: 0,
      dateExecuted: 0,
      dateSkipped: 0,
      skipped: false,
      errors: 0
    };
    if (this.running) return { ...empty, skipped: true };
    this.running = true;
    try {
      const tenantIds = await this.tenantIdsWithWork();
      const run = { ...empty, tenants: tenantIds.length };
      for (const tenantId of tenantIds) {
        try {
          const result = await this.automation.retryDue(tenantId);
          run.attempted += result.attempted;
          run.executed += result.executed;
          run.failed += result.failed;
          run.dead += result.dead;
        } catch (error) {
          run.errors += 1;
          this.logger.warn(
            `automation retry failed for tenant ${tenantId}: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }
      // FR-23-03: relative-date triggers due on the property business date.
      const dateTenantIds = await this.tenantIdsWithDateRules();
      run.dateTenants = dateTenantIds.length;
      for (const tenantId of dateTenantIds) {
        try {
          const result = await this.automation.runDateTriggers(tenantId);
          run.dateEvents += result.eventsCreated;
          run.dateExecuted += result.executed;
          run.dateSkipped += result.skipped;
        } catch (error) {
          run.errors += 1;
          this.logger.warn(
            `automation date triggers failed for tenant ${tenantId}: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }
      return run;
    } finally {
      this.running = false;
    }
  }

  /** Tenants owning at least one enabled relative-date rule. */
  private async tenantIdsWithDateRules(): Promise<string[]> {
    const result = await this.tenantDb.withAdmin((db) =>
      db.execute(sql`
        select distinct tenant_id::text as tenant_id
          from automation_rules
         where trigger_kind = 'date_relative'
           and enabled = true
         limit ${MAX_TENANTS_PER_RUN}
      `)
    );
    const rows = (result as unknown as { rows?: Array<{ tenant_id: string }> }).rows ?? [];
    return rows.map((row) => row.tenant_id);
  }

  /**
   * Admin pool on purpose: the worker has no user session and must find work
   * across tenants. It reads only tenant ids — every actual read/write then
   * runs inside `retryDue`, under that tenant's RLS context.
   */
  private async tenantIdsWithWork(): Promise<string[]> {
    const result = await this.tenantDb.withAdmin((db) =>
      db.execute(sql`
        select distinct tenant_id::text as tenant_id
          from automation_runs
         where status = 'failed'
           and next_attempt_at <= now()
           and attempts < ${AUTOMATION_MAX_ATTEMPTS}
         limit ${MAX_TENANTS_PER_RUN}
      `)
    );
    const rows = (result as unknown as { rows?: Array<{ tenant_id: string }> }).rows ?? [];
    return rows.map((row) => row.tenant_id);
  }
}
