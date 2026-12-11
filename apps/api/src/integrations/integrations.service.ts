import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { AuditService } from '../audit/audit.service';
import { DomainError, ValidationError } from '../common/errors';
import { WEBHOOK_EVENT_TYPES } from '@resmart/contracts';
import type {
  ApiKeyDto,
  CreateApiKeyRequest,
  CreatedApiKeyDto,
  CreateWebhookEndpointRequest,
  WebhookDeliveryDto,
  WebhookDispatchResultDto,
  WebhookEndpointDto,
  WebhookSecretDto
} from '@resmart/contracts';
import {
  apiKeyDisplayPrefix,
  decryptSecret,
  encryptSecret,
  generateApiKey,
  generateWebhookSecret,
  hashApiKey,
  signWebhook,
  webhookSecretHint
} from './secrets';
import { assertSafeWebhookTarget } from './webhook-target';

const MAX_ATTEMPTS = 5;
/** Retry backoff after attempts 1..4 (seconds): 1m, 5m, 30m, 2h. */
const BACKOFF_SECONDS = [60, 300, 1800, 7200];
const REPLAY_WINDOW_DAYS = 30;
const ENQUEUE_WINDOW_DAYS = 7;
const MAX_EVENTS_PER_DISPATCH = 200;
const MAX_DELIVERIES_PER_DISPATCH = 50;
const DELIVERY_TIMEOUT_MS = 10_000;

function isUniqueViolation(error: unknown): boolean {
  // Drizzle wraps driver errors: the SQLSTATE may sit on `cause`.
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    const candidate = current as { code?: string; constraint?: string; cause?: unknown };
    if (candidate.code === '23505') return true;
    current = candidate.cause;
  }
  return false;
}

/**
 * Integration console backend (T4.2, FR-25-04/05/06).
 * - API keys: create (clear key returned once), list, revoke.
 * - Webhook endpoints: register, rotate secret, enable/disable.
 * - Deliveries: signed HMAC-SHA256, retry with backoff, manual retry, replay
 *   within policy, and an append-only delivery log. Failures are never turned
 *   into a fake success, and a rotated secret invalidates the previous one.
 */
@Injectable()
export class IntegrationsService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    private readonly audit: AuditService
  ) {}

  // ── API keys ────────────────────────────────────────────────

  async listApiKeys(tenantId: string): Promise<ApiKeyDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db.select().from(schema.apiKeys).orderBy(desc(schema.apiKeys.createdAt));
      return rows.map((row) => this.toApiKeyDto(row));
    });
  }

  async createApiKey(tenantId: string, actorId: string | undefined, body: CreateApiKeyRequest): Promise<CreatedApiKeyDto> {
    const key = generateApiKey(tenantId);
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db
        .insert(schema.apiKeys)
        .values({
          tenantId,
          name: body.name.trim(),
          prefix: apiKeyDisplayPrefix(key),
          keyHash: hashApiKey(key),
          scopes: [...new Set(body.scopes)],
          createdBy: actorId ?? null
        })
        .returning();
      if (!row) throw new DomainError('INTERNAL', 'API key insert returned no row');
      await this.audit.log(db, tenantId, {
        entityType: 'api_key',
        entityId: row.id,
        action: 'api_key.created',
        actorId: actorId ?? null,
        reason: `scopes: ${row.scopes.join(', ')}`
      });
      return { ...this.toApiKeyDto(row), key };
    });
  }

  async revokeApiKey(tenantId: string, actorId: string | undefined, id: string): Promise<ApiKeyDto> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [existing] = await db.select().from(schema.apiKeys).where(eq(schema.apiKeys.id, id));
      if (!existing) throw new NotFoundException({ code: 'NOT_FOUND', message: `api key ${id} not found` });
      if (existing.revokedAt) return this.toApiKeyDto(existing);
      const [row] = await db.update(schema.apiKeys).set({ revokedAt: new Date() }).where(eq(schema.apiKeys.id, id)).returning();
      await this.audit.log(db, tenantId, { entityType: 'api_key', entityId: id, action: 'api_key.revoked', actorId: actorId ?? null });
      return this.toApiKeyDto(row ?? existing);
    });
  }

  // ── Webhook endpoints ───────────────────────────────────────

  async listEndpoints(tenantId: string): Promise<WebhookEndpointDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const endpoints = await db.select().from(schema.webhookEndpoints).orderBy(desc(schema.webhookEndpoints.createdAt));
      const deliveries = await db
        .select({
          endpointId: schema.webhookDeliveries.endpointId,
          status: schema.webhookDeliveries.status,
          createdAt: schema.webhookDeliveries.createdAt
        })
        .from(schema.webhookDeliveries)
        .orderBy(desc(schema.webhookDeliveries.createdAt))
        .limit(500);
      const latest = new Map<string, { status: 'pending' | 'delivered' | 'failed'; createdAt: Date }>();
      for (const delivery of deliveries) {
        if (!latest.has(delivery.endpointId)) latest.set(delivery.endpointId, delivery);
      }
      return endpoints.map((row) => this.toEndpointDto(row, latest.get(row.id) ?? null));
    });
  }

  async createEndpoint(
    tenantId: string,
    actorId: string | undefined,
    body: CreateWebhookEndpointRequest
  ): Promise<WebhookEndpointDto> {
    const allowed = new Set<string>(WEBHOOK_EVENT_TYPES);
    const unknown = body.events.filter((event) => !allowed.has(event));
    if (unknown.length > 0) throw new ValidationError(`unsupported webhook event(s): ${unknown.join(', ')}`);
    const events = [...new Set(body.events)];
    await assertSafeWebhookTarget(body.url);
    const secret = generateWebhookSecret();

    try {
      return await this.tenantDb.withTenant(tenantId, async (db) => {
        const [row] = await db
          .insert(schema.webhookEndpoints)
          .values({
            tenantId,
            url: body.url,
            description: body.description?.trim() || null,
            secretEncrypted: encryptSecret(secret),
            secretHint: webhookSecretHint(secret),
            events,
            createdBy: actorId ?? null
          })
          .returning();
        if (!row) throw new DomainError('INTERNAL', 'webhook endpoint insert returned no row');
        await this.audit.log(db, tenantId, {
          entityType: 'webhook_endpoint',
          entityId: row.id,
          action: 'webhook.created',
          actorId: actorId ?? null,
          reason: `events: ${events.join(', ')}`
        });
        return this.toEndpointDto(row, null);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new DomainError('ENDPOINT_EXISTS', 'an endpoint with this URL is already registered');
      throw error;
    }
  }

  async setEndpointEnabled(
    tenantId: string,
    actorId: string | undefined,
    id: string,
    enabled: boolean
  ): Promise<WebhookEndpointDto> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db
        .update(schema.webhookEndpoints)
        .set({ enabled })
        .where(eq(schema.webhookEndpoints.id, id))
        .returning();
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: `webhook endpoint ${id} not found` });
      await this.audit.log(db, tenantId, {
        entityType: 'webhook_endpoint',
        entityId: id,
        action: enabled ? 'webhook.enabled' : 'webhook.disabled',
        actorId: actorId ?? null
      });
      return this.toEndpointDto(row, null);
    });
  }

  async rotateEndpointSecret(tenantId: string, actorId: string | undefined, id: string): Promise<WebhookSecretDto> {
    const secret = generateWebhookSecret();
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db
        .update(schema.webhookEndpoints)
        .set({ secretEncrypted: encryptSecret(secret), secretHint: webhookSecretHint(secret), rotatedAt: new Date() })
        .where(eq(schema.webhookEndpoints.id, id))
        .returning();
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: `webhook endpoint ${id} not found` });
      await this.audit.log(db, tenantId, {
        entityType: 'webhook_endpoint',
        entityId: id,
        action: 'webhook.secret_rotated',
        actorId: actorId ?? null
      });
      // The previous secret stops working immediately; this is the only time the new one is shown.
      return { endpointId: id, secret };
    });
  }

  async revealEndpointSecret(tenantId: string, actorId: string | undefined, id: string): Promise<WebhookSecretDto> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db.select().from(schema.webhookEndpoints).where(eq(schema.webhookEndpoints.id, id));
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: `webhook endpoint ${id} not found` });
      await this.audit.log(db, tenantId, {
        entityType: 'webhook_endpoint',
        entityId: id,
        action: 'webhook.secret_viewed',
        actorId: actorId ?? null
      });
      return { endpointId: id, secret: decryptSecret(row.secretEncrypted) };
    });
  }

  // ── Deliveries ──────────────────────────────────────────────

  async listDeliveries(tenantId: string, limit = 50): Promise<WebhookDeliveryDto[]> {
    const size = Math.min(Math.max(limit, 1), 200);
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db.select().from(schema.webhookDeliveries).orderBy(desc(schema.webhookDeliveries.createdAt)).limit(size);
      const endpoints = await db.select({ id: schema.webhookEndpoints.id, url: schema.webhookEndpoints.url }).from(schema.webhookEndpoints);
      const urls = new Map(endpoints.map((e) => [e.id, e.url]));
      return rows.map((row) => this.toDeliveryDto(row, urls.get(row.endpointId) ?? ''));
    });
  }

  async dispatch(tenantId: string, actorId: string | undefined): Promise<WebhookDispatchResultDto> {
    const enqueued = await this.tenantDb.withTenant(tenantId, async (db) => {
      const endpoints = await db.select().from(schema.webhookEndpoints).where(eq(schema.webhookEndpoints.enabled, true));
      if (endpoints.length === 0) return 0;
      const since = new Date(Date.now() - ENQUEUE_WINDOW_DAYS * 24 * 60 * 60 * 1000);
      const events = await db
        .select()
        .from(schema.outbox)
        .where(gte(schema.outbox.occurredAt, since))
        .orderBy(schema.outbox.id)
        .limit(MAX_EVENTS_PER_DISPATCH);

      let inserted = 0;
      for (const endpoint of endpoints) {
        for (const event of events) {
          if (!endpoint.events.includes(event.eventType)) continue;
          const created = await db
            .insert(schema.webhookDeliveries)
            .values({
              tenantId,
              endpointId: endpoint.id,
              eventId: event.id,
              eventType: event.eventType,
              aggregateId: event.aggregateId,
              payload: (event.payload ?? {}) as never,
              status: 'pending',
              maxAttempts: MAX_ATTEMPTS
            })
            .onConflictDoNothing()
            .returning({ id: schema.webhookDeliveries.id });
          inserted += created.length;
        }
      }
      return inserted;
    });

    const due = await this.tenantDb.withTenant(tenantId, (db) =>
      db
        .select({ id: schema.webhookDeliveries.id })
        .from(schema.webhookDeliveries)
        .where(
          and(
            eq(schema.webhookDeliveries.status, 'pending'),
            sql`${schema.webhookDeliveries.nextAttemptAt} <= now()`,
            sql`${schema.webhookDeliveries.attempts} < ${schema.webhookDeliveries.maxAttempts}`
          )
        )
        .orderBy(schema.webhookDeliveries.nextAttemptAt)
        .limit(MAX_DELIVERIES_PER_DISPATCH)
    );

    let attempted = 0;
    let delivered = 0;
    let retrying = 0;
    let failed = 0;
    for (const { id } of due) {
      const outcome = await this.deliverOne(tenantId, id);
      attempted += 1;
      if (outcome.status === 'delivered') delivered += 1;
      else if (outcome.status === 'pending') retrying += 1;
      else failed += 1;
    }
    // A no-op scheduler tick must not fill the audit log with noise: a real
    // dispatch always leaves exactly one trace line.
    if (enqueued === 0 && attempted === 0) return { enqueued, attempted, delivered, retrying, failed };

    await this.tenantDb.withTenant(tenantId, (db) =>
      this.audit.log(db, tenantId, {
        entityType: 'integration',
        entityId: tenantId,
        action: 'webhook.dispatch',
        actorId: actorId ?? null,
        reason: `enqueued=${enqueued} attempted=${attempted} delivered=${delivered} retrying=${retrying} failed=${failed}`
      })
    );

    return { enqueued, attempted, delivered, retrying, failed };
  }

  /** Manual retry, still bounded by MAX_ATTEMPTS and the endpoint's enabled state. */
  async retryDelivery(tenantId: string, actorId: string | undefined, id: string): Promise<WebhookDeliveryDto> {
    const delivery = await this.deliverOne(tenantId, id, actorId);
    return delivery;
  }

  async replayDelivery(tenantId: string, actorId: string | undefined, id: string): Promise<WebhookDeliveryDto> {
    const original = await this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db.select().from(schema.webhookDeliveries).where(eq(schema.webhookDeliveries.id, id));
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: `delivery ${id} not found` });
      const [endpoint] = await db.select().from(schema.webhookEndpoints).where(eq(schema.webhookEndpoints.id, row.endpointId));
      if (!endpoint) throw new NotFoundException({ code: 'NOT_FOUND', message: 'endpoint not found' });
      return { row, endpoint };
    });

    if (original.row.createdAt.getTime() < Date.now() - REPLAY_WINDOW_DAYS * 24 * 60 * 60 * 1000) {
      throw new DomainError('REPLAY_WINDOW_EXPIRED', `deliveries older than ${REPLAY_WINDOW_DAYS} days cannot be replayed`);
    }
    if (!original.endpoint.enabled) throw new DomainError('ENDPOINT_DISABLED', 'the endpoint is disabled');

    const [replay] = await this.tenantDb.withTenant(tenantId, (db) =>
      db
        .insert(schema.webhookDeliveries)
        .values({
          tenantId,
          endpointId: original.row.endpointId,
          eventId: original.row.eventId,
          eventType: original.row.eventType,
          aggregateId: original.row.aggregateId,
          payload: original.row.payload as never,
          status: 'pending',
          maxAttempts: original.row.maxAttempts,
          replayOf: original.row.id
        })
        .returning()
    );
    if (!replay) throw new DomainError('INTERNAL', 'replay insert returned no row');

    await this.tenantDb.withTenant(tenantId, (db) =>
      this.audit.log(db, tenantId, {
        entityType: 'webhook_endpoint',
        entityId: original.row.endpointId,
        action: 'webhook.delivery_replayed',
        actorId: actorId ?? null,
        reason: `delivery ${original.row.id}`
      })
    );
    return this.deliverOne(tenantId, replay.id, actorId);
  }

  /**
   * Attempt one delivery. Outcomes:
   *  - 2xx → delivered; 410 → endpoint disabled, permanent failure;
   *  - 5xx/408/429/network → retry with backoff until attempts are exhausted;
   *  - other 4xx → permanent failure (retrying cannot fix a bad request).
   * The response body is never stored; only a short error snippet.
   */
  private async deliverOne(tenantId: string, deliveryId: string, actorId?: string): Promise<WebhookDeliveryDto> {
    const ctx = await this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db.select().from(schema.webhookDeliveries).where(eq(schema.webhookDeliveries.id, deliveryId));
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: `delivery ${deliveryId} not found` });
      const [endpoint] = await db.select().from(schema.webhookEndpoints).where(eq(schema.webhookEndpoints.id, row.endpointId));
      if (!endpoint) throw new NotFoundException({ code: 'NOT_FOUND', message: 'endpoint not found' });
      return { row, endpoint };
    });

    if (ctx.row.status === 'delivered') throw new DomainError('DELIVERY_ALREADY_DELIVERED', 'this delivery already succeeded');
    if (ctx.row.attempts >= ctx.row.maxAttempts) throw new DomainError('DELIVERY_EXHAUSTED', 'no attempts left for this delivery');
    if (!ctx.endpoint.enabled) throw new DomainError('ENDPOINT_DISABLED', 'the endpoint is disabled');

    const secret = decryptSecret(ctx.endpoint.secretEncrypted);
    const timestamp = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({
      id: ctx.row.id,
      type: ctx.row.eventType,
      eventId: ctx.row.eventId,
      aggregateId: ctx.row.aggregateId,
      createdAt: ctx.row.createdAt.toISOString(),
      data: ctx.row.payload
    });

    let responseStatus: number | null = null;
    let failure: string | null = null;
    let retryable = false;

    try {
      await assertSafeWebhookTarget(ctx.endpoint.url);
      const response = await fetch(ctx.endpoint.url, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'content-type': 'application/json',
          'user-agent': 'Resmart-Webhooks/1.0',
          'x-resmart-signature': signWebhook(secret, timestamp, body),
          'x-resmart-event': ctx.row.eventType,
          'x-resmart-delivery': ctx.row.id
        },
        body,
        signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS)
      });
      responseStatus = response.status;
      if (!response.ok) {
        failure = `HTTP ${response.status}`;
        retryable = response.status === 408 || response.status === 429 || response.status >= 500;
        if (response.status === 410) {
          await this.tenantDb.withTenant(tenantId, (db) =>
            db.update(schema.webhookEndpoints).set({ enabled: false }).where(eq(schema.webhookEndpoints.id, ctx.endpoint.id))
          );
        }
      }
    } catch (error) {
      failure = error instanceof Error ? error.message.slice(0, 200) : 'network error';
      retryable = !(error instanceof DomainError); // a blocked/invalid target must not retry
    }

    const attempts = ctx.row.attempts + 1;
    const delivered = failure === null;
    const exhausted = !delivered && (!retryable || attempts >= ctx.row.maxAttempts);
    const status: 'pending' | 'delivered' | 'failed' = delivered ? 'delivered' : exhausted ? 'failed' : 'pending';
    const nextAttemptAt = new Date(
      Date.now() + (BACKOFF_SECONDS[Math.min(attempts - 1, BACKOFF_SECONDS.length - 1)] ?? 7200) * 1000
    );

    const [updated] = await this.tenantDb.withTenant(tenantId, (db) =>
      db
        .update(schema.webhookDeliveries)
        .set({
          status,
          attempts,
          nextAttemptAt,
          responseStatus,
          lastError: failure ? failure.slice(0, 200) : null,
          updatedAt: new Date(),
          deliveredAt: delivered ? new Date() : null
        })
        .where(eq(schema.webhookDeliveries.id, deliveryId))
        .returning()
    );
    if (!updated) throw new DomainError('INTERNAL', 'delivery update returned no row');

    if (actorId) {
      await this.tenantDb.withTenant(tenantId, (db) =>
        this.audit.log(db, tenantId, {
          entityType: 'webhook_endpoint',
          entityId: updated.endpointId,
          action: 'webhook.delivery_retried',
          actorId,
          reason: `delivery ${deliveryId}: ${status} (attempt ${attempts})`
        })
      );
    }
    return this.toDeliveryDto(updated, ctx.endpoint.url);
  }

  // ── Mappers ─────────────────────────────────────────────────

  private toApiKeyDto(row: schema.ApiKeyRow): ApiKeyDto {
    return {
      id: row.id,
      name: row.name,
      prefix: row.prefix,
      scopes: row.scopes as ApiKeyDto['scopes'],
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
      revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null
    };
  }

  private toEndpointDto(
    row: schema.WebhookEndpointRow,
    latest: { status: 'pending' | 'delivered' | 'failed'; createdAt: Date } | null
  ): WebhookEndpointDto {
    return {
      id: row.id,
      url: row.url,
      description: row.description,
      events: row.events,
      enabled: row.enabled,
      secretHint: row.secretHint,
      createdAt: row.createdAt.toISOString(),
      rotatedAt: row.rotatedAt ? row.rotatedAt.toISOString() : null,
      lastDeliveryAt: latest ? latest.createdAt.toISOString() : null,
      lastDeliveryStatus: latest ? latest.status : null
    };
  }

  private toDeliveryDto(row: schema.WebhookDeliveryRow, endpointUrl: string): WebhookDeliveryDto {
    return {
      id: row.id,
      endpointId: row.endpointId,
      endpointUrl,
      eventId: row.eventId,
      eventType: row.eventType,
      aggregateId: row.aggregateId,
      status: row.status,
      attempts: row.attempts,
      maxAttempts: row.maxAttempts,
      responseStatus: row.responseStatus,
      lastError: row.lastError,
      replayOf: row.replayOf,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      deliveredAt: row.deliveredAt ? row.deliveredAt.toISOString() : null
    };
  }
}

