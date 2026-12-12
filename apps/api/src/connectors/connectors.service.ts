import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { AuditService } from '../audit/audit.service';
import { DomainError, ValidationError } from '../common/errors';
import { CONNECTOR_KEYS } from '@resmart/contracts';
import type { ConnectorDto, ConnectorKey, UpdateConnectorRequest } from '@resmart/contracts';
import { channelMode } from '../channels/channel-manager';
import { emailMode } from '../emails/email-provider';
import { aiMode } from '../ai/ai-provider';
import { paymentMode } from '../payments/payment-provider';

const WINDOW_HOURS = 24;

/** Connectors that only push data outward, and can therefore be paused safely. */
type PausableConnector = 'siteminder_ari' | 'resend_email' | 'openai_ai';

const PAUSABLE: readonly PausableConnector[] = ['siteminder_ari', 'resend_email', 'openai_ai'];

interface ConnectorDefinition {
  key: ConnectorKey;
  label: string;
  mode: () => 'sandbox' | 'live';
}

const CATALOG: readonly ConnectorDefinition[] = [
  { key: 'siteminder_ari', label: 'SiteMinder (ARI)', mode: channelMode },
  { key: 'resend_email', label: 'Resend (email transazionali)', mode: emailMode },
  { key: 'openai_ai', label: 'OpenAI (AI in sola lettura)', mode: aiMode },
  { key: 'stripe_payments', label: 'Stripe (pagamenti)', mode: paymentMode },
  { key: 'webhooks', label: 'Webhook in uscita', mode: () => 'live' }
];

interface Stats {
  attempts: number;
  failures: number;
  lastEventAt: Date | null;
  lastSuccessAt: Date | null;
  lastFailureAt: Date | null;
  lastError: string | null;
}

const EMPTY: Stats = { attempts: 0, failures: 0, lastEventAt: null, lastSuccessAt: null, lastFailureAt: null, lastError: null };

function toDate(value: unknown): Date | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function health(enabled: boolean, stats: Stats): ConnectorDto['state'] {
  if (!enabled) return 'paused';
  // A connector with failures in the window is degraded even if it also succeeded:
  // the console must not present a partially failing adapter as healthy (FR-25-06).
  return stats.failures > 0 ? 'degraded' : 'ok';
}

/**
 * Integration console (FR-25-06): every connector reports state, last activity and
 * errors from its own log, and the outward-only adapters can be paused per tenant.
 * Pausing is explicit: the ARI push refuses, email is logged as 'suppressed', the
 * AI falls back to the deterministic text. Nothing degrades in silence (DEC-15).
 */
@Injectable()
export class ConnectorsService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService
  ) {}

  /** True when the adapter may be used for this tenant (absent row = enabled). */
  async isEnabled(tenantId: string, key: PausableConnector): Promise<boolean> {
    const [row] = await this.tenantDb.withTenant(tenantId, async (db) =>
      db.select().from(schema.connectorStates).where(eq(schema.connectorStates.connector, key))
    );
    return row?.enabled ?? true;
  }

  async list(tenantId: string): Promise<ConnectorDto[]> {
    const since = new Date(Date.now() - WINDOW_HOURS * 3600_000);
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const states = await db.select().from(schema.connectorStates);
      const byKey = new Map<string, schema.ConnectorStateRow>(states.map((row) => [row.connector, row]));
      const out: ConnectorDto[] = [];
      for (const definition of CATALOG) {
        const stats = await this.stats(db, tenantId, definition.key, since);
        const stored = byKey.get(definition.key);
        const enabled = stored?.enabled ?? true;
        out.push({
          key: definition.key,
          label: definition.label,
          mode: definition.mode(),
          pausable: PAUSABLE.includes(definition.key as PausableConnector),
          enabled,
          state: health(enabled, stats),
          pausedReason: stored && !stored.enabled ? (stored.reason ?? null) : null,
          pausedAt: stored && !stored.enabled ? stored.updatedAt.toISOString() : null,
          lastEventAt: stats.lastEventAt?.toISOString() ?? null,
          lastSuccessAt: stats.lastSuccessAt?.toISOString() ?? null,
          lastFailureAt: stats.lastFailureAt?.toISOString() ?? null,
          lastError: stats.lastError,
          hoursSinceSuccess: stats.lastSuccessAt
            ? Math.round(((Date.now() - stats.lastSuccessAt.getTime()) / 3600_000) * 10) / 10
            : null,
          attempts24h: stats.attempts,
          failures24h: stats.failures
        });
      }
      return out;
    });
  }

  async setEnabled(
    tenantId: string,
    actorId: string | undefined,
    rawKey: string,
    input: UpdateConnectorRequest
  ): Promise<ConnectorDto> {
    const key = rawKey as ConnectorKey;
    if (!CONNECTOR_KEYS.includes(key)) throw new ValidationError(`unknown connector ${rawKey}`);
    if (!PAUSABLE.includes(key as PausableConnector)) throw new DomainError('CONNECTOR_NOT_PAUSABLE', `connector ${key} is configured by the environment and cannot be paused`);
    const pausable = key as PausableConnector;
    if (input.enabled === false && input.reason.trim().length < 3) {
      throw new ValidationError('reason is required to pause a connector');
    }

    await this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [stored] = await db
        .insert(schema.connectorStates)
        .values({ tenantId, connector: pausable, enabled: input.enabled, reason: input.reason.trim(), updatedBy: actorId ?? null })
        .onConflictDoUpdate({
          target: [schema.connectorStates.tenantId, schema.connectorStates.connector],
          set: { enabled: input.enabled, reason: input.reason.trim(), updatedBy: actorId ?? null, updatedAt: new Date() }
        })
        .returning({ id: schema.connectorStates.id });
      await this.audit.log(db, tenantId, {
        entityType: 'connector',
        entityId: stored!.id,
        action: input.enabled ? 'connector.resumed' : 'connector.paused',
        reason: input.reason.trim(),
        actorId: actorId ?? null
      });
    });

    const all = await this.list(tenantId);
    const updated = all.find((item) => item.key === key);
    if (!updated) throw new DomainError('CONNECTOR_NOT_FOUND', `connector ${key} disappeared`);
    return updated;
  }

  /** Reads the connector's own log; one statement per connector, RLS applies. */
  private async stats(
    db: Parameters<Parameters<TenantDb['withTenant']>[1]>[0],
    tenantId: string,
    key: ConnectorKey,
    since: Date
  ): Promise<Stats> {
    const rows = await db.execute(this.statsQuery(tenantId, key, since));
    const row = (rows as unknown as { rows: Record<string, unknown>[] }).rows?.[0];
    if (!row) return EMPTY;
    return {
      attempts: Number(row.attempts ?? 0),
      failures: Number(row.failures ?? 0),
      lastEventAt: toDate(row.last_event),
      lastSuccessAt: toDate(row.last_success),
      lastFailureAt: toDate(row.last_failure),
      lastError: row.last_error === null || row.last_error === undefined ? null : String(row.last_error)
    };
  }

  private statsQuery(tenantId: string, key: ConnectorKey, since: Date) {
    switch (key) {
      case 'siteminder_ari':
        return sql`select (count(*))::int as attempts,
          (count(*) filter (where status = 'rejected'))::int as failures,
          max(pushed_at) as last_event,
          max(pushed_at) filter (where status = 'accepted') as last_success,
          max(pushed_at) filter (where status = 'rejected') as last_failure,
          (array_agg(error order by pushed_at desc) filter (where status = 'rejected'))[1] as last_error
          from channel_pushes where tenant_id = ${tenantId} and pushed_at >= ${since}`;
      case 'resend_email':
        return sql`select (count(*))::int as attempts,
          (count(*) filter (where status in ('failed', 'suppressed')))::int as failures,
          max(created_at) as last_event,
          max(created_at) filter (where status in ('recorded', 'sent')) as last_success,
          max(created_at) filter (where status in ('failed', 'suppressed')) as last_failure,
          (array_agg(error order by created_at desc) filter (where status in ('failed', 'suppressed')))[1] as last_error
          from email_log where tenant_id = ${tenantId} and created_at >= ${since}`;
      case 'openai_ai':
        return sql`select (count(*))::int as attempts,
          (count(*) filter (where status = 'failed'))::int as failures,
          max(created_at) as last_event,
          max(created_at) filter (where status = 'generated') as last_success,
          max(created_at) filter (where status = 'failed') as last_failure,
          null::text as last_error
          from ai_suggestions where tenant_id = ${tenantId} and created_at >= ${since}`;
      case 'stripe_payments':
        return sql`select (count(*))::int as attempts,
          (count(*) filter (where status in ('failed', 'canceled')))::int as failures,
          max(created_at) as last_event,
          max(created_at) filter (where status = 'succeeded') as last_success,
          max(created_at) filter (where status in ('failed', 'canceled')) as last_failure,
          null::text as last_error
          from payments where tenant_id = ${tenantId} and created_at >= ${since}`;
      case 'webhooks':
        return sql`select (count(*))::int as attempts,
          (count(*) filter (where status = 'failed'))::int as failures,
          max(created_at) as last_event,
          max(created_at) filter (where status = 'delivered') as last_success,
          max(created_at) filter (where status = 'failed') as last_failure,
          (array_agg(last_error order by created_at desc) filter (where status = 'failed'))[1] as last_error
          from webhook_deliveries where tenant_id = ${tenantId} and created_at >= ${since}`;
      default:
        return sql`select 0 as attempts`;
    }
  }
}
