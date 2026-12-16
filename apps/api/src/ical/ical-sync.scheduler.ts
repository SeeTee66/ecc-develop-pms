import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { and, eq, isNull, lt, or } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { IcalService } from './ical.service';

export interface IcalSchedulerRun {
  tenants: number;
  feeds: number;
  ok: number;
  errors: number;
  skipped: boolean;
}

const DEFAULT_INTERVAL_MS = 900_000; // 15 minutes: OTA calendars move slowly
const MIN_INTERVAL_MS = 5_000;
/** A feed is due when it has never synced or the last attempt is older than this. */
const STALE_AFTER_MS = 15 * 60 * 1000;
const MAX_FEEDS_PER_RUN = 500;

/**
 * Periodic iCal import worker (T2.2b).
 *
 * Without it, a channel calendar only refreshed when someone pressed
 * "Sincronizza": a booking taken on Airbnb would not block our room for hours,
 * which is exactly the double-booking the feed exists to prevent. The worker
 * reuses `IcalService.sync` — same diff, same audit, same failure recording — and
 * never touches export feeds.
 *
 * Configuration:
 *  - `ICAL_SCHEDULER=off` disables the timer (tests call the service directly);
 *  - `ICAL_SCHEDULER_INTERVAL_MS` sets the tick (min 5 s, default 15 min).
 */
@Injectable()
export class IcalSyncScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IcalSyncScheduler.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly ical: IcalService
  ) {}

  onModuleInit(): void {
    if ((process.env.ICAL_SCHEDULER ?? 'on').toLowerCase() === 'off') return;
    const configured = Number(process.env.ICAL_SCHEDULER_INTERVAL_MS);
    const intervalMs =
      Number.isFinite(configured) && configured > 0 ? Math.max(MIN_INTERVAL_MS, Math.floor(configured)) : DEFAULT_INTERVAL_MS;
    this.timer = setInterval(() => {
      void this.runOnce().catch((error: unknown) => {
        this.logger.error(`ical scheduler tick failed: ${error instanceof Error ? error.message : String(error)}`);
      });
    }, intervalMs);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Exposed for tests and for the console's "sync all" action. */
  async runOnce(now: Date = new Date()): Promise<IcalSchedulerRun> {
    if (this.running) return { tenants: 0, feeds: 0, ok: 0, errors: 0, skipped: true };
    this.running = true;
    try {
      const cutoff = new Date(now.getTime() - STALE_AFTER_MS);
      const due = await this.tenantDb.withAdmin(async (db) =>
        db
          .select({ id: schema.icalFeeds.id, tenantId: schema.icalFeeds.tenantId })
          .from(schema.icalFeeds)
          .where(
            and(
              eq(schema.icalFeeds.kind, 'import'),
              or(isNull(schema.icalFeeds.lastSyncedAt), lt(schema.icalFeeds.lastSyncedAt, cutoff))
            )
          )
          .limit(MAX_FEEDS_PER_RUN)
      );

      let ok = 0;
      let errors = 0;
      for (const feed of due) {
        try {
          const result = await this.ical.sync(feed.tenantId, undefined, feed.id);
          if (result.status === 'ok') ok += 1;
          else errors += 1;
        } catch (error) {
          errors += 1;
          this.logger.warn(`ical sync failed for feed ${feed.id}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      return { tenants: new Set(due.map((feed) => feed.tenantId)).size, feeds: due.length, ok, errors, skipped: false };
    } finally {
      this.running = false;
    }
  }
}
