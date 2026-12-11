import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { IntegrationsService } from './integrations.service';

export interface WebhookSchedulerRun {
  /** Tenants that had an enabled endpoint or a due delivery in this run. */
  tenants: number;
  enqueued: number;
  attempted: number;
  delivered: number;
  retrying: number;
  failed: number;
  /** True when a previous tick was still running and this tick did nothing. */
  skipped: boolean;
  errors: number;
}

const DEFAULT_INTERVAL_MS = 60_000;
const MIN_INTERVAL_MS = 5_000;
const MAX_TENANTS_PER_RUN = 200;

/**
 * Periodic webhook worker (T4.2 operational limits, FR-25-05/06, BR-14).
 *
 * Without it, retries only happened when a human pressed "dispatch" in the
 * console: a transient receiver failure would sit pending indefinitely. The
 * worker finds tenants with an enabled endpoint or a due pending delivery,
 * then runs the exact same `dispatch` path the console uses — same enqueue,
 * same backoff, same delivery log, same audit. It never invents a success and
 * never touches tenants without integration traffic.
 *
 * Configuration:
 *  - `WEBHOOK_SCHEDULER=off` disables the timer (integration tests do this and
 *    call `runOnce()` directly, so the suite stays deterministic);
 *  - `WEBHOOK_SCHEDULER_INTERVAL_MS` sets the tick (min 5 s, default 60 s).
 */
@Injectable()
export class WebhookDeliveryScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhookDeliveryScheduler.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly integrations: IntegrationsService
  ) {}

  onModuleInit(): void {
    if ((process.env.WEBHOOK_SCHEDULER ?? 'on').toLowerCase() === 'off') return;
    const configured = Number(process.env.WEBHOOK_SCHEDULER_INTERVAL_MS);
    const intervalMs = Number.isFinite(configured) && configured > 0
      ? Math.max(MIN_INTERVAL_MS, Math.floor(configured))
      : DEFAULT_INTERVAL_MS;
    this.timer = setInterval(() => {
      void this.runOnce().catch((error: unknown) => {
        this.logger.error(`webhook scheduler tick failed: ${error instanceof Error ? error.message : String(error)}`);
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
  async runOnce(): Promise<WebhookSchedulerRun> {
    const empty: WebhookSchedulerRun = {
      tenants: 0,
      enqueued: 0,
      attempted: 0,
      delivered: 0,
      retrying: 0,
      failed: 0,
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
          const result = await this.integrations.dispatch(tenantId, undefined);
          run.enqueued += result.enqueued;
          run.attempted += result.attempted;
          run.delivered += result.delivered;
          run.retrying += result.retrying;
          run.failed += result.failed;
        } catch (error) {
          run.errors += 1;
          this.logger.warn(
            `webhook dispatch failed for tenant ${tenantId}: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }
      return run;
    } finally {
      this.running = false;
    }
  }

  /**
   * Admin pool on purpose: the worker has no user session and must find work
   * across tenants. It reads only tenant ids — every actual read/write then runs
   * inside `dispatch`, under that tenant's RLS context.
   */
  private async tenantIdsWithWork(): Promise<string[]> {
    const result = await this.tenantDb.withAdmin((db) =>
      db.execute(sql`
        select distinct tenant_id::text as tenant_id from webhook_endpoints where enabled = true
        union
        select distinct tenant_id::text as tenant_id from webhook_deliveries
         where status = 'pending'
           and next_attempt_at <= now()
           and attempts < max_attempts
        limit ${MAX_TENANTS_PER_RUN}
      `)
    );
    const rows = (result as unknown as { rows?: Array<{ tenant_id: string }> }).rows ?? [];
    return rows.map((row) => row.tenant_id);
  }
}
