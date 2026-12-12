import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { desc, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import type { AiSuggestionDto, AiDraftRequest } from '@resmart/contracts';
import { AuditService } from '../audit/audit.service';
import { AI_PROVIDER, type AiProvider, hashFacts } from './ai-provider';
import { ConnectorsService } from '../connectors/connectors.service';

function toDto(row: schema.AiSuggestionRow): AiSuggestionDto {
  return {
    id: row.id,
    reservationId: row.reservationId ?? null,
    kind: row.kind,
    provider: row.provider,
    status: row.status,
    content: row.content,
    createdAt: row.createdAt.toISOString()
  };
}

const SYSTEM =
  'Sei un assistente alberghiero. Scrivi in italiano, tono professionale, solo informazioni presenti nei dati. ' +
  'Non inventare prezzi, date o promesse. Non eseguire azioni: produci solo testo per un operatore umano.';

/**
 * Read-only AI (T3.5, DEC-07b/DEC-08): summaries and reply drafts, always stored with
 * provider/status and always audited. When the model is unavailable the deterministic
 * fallback is used and labelled 'fallback' — never a silent empty answer.
 */
@Injectable()
export class AiService {
  constructor(
    @Inject(TENANT_DB) private readonly tenantDb: TenantDb,
    @Inject(AI_PROVIDER) private readonly provider: AiProvider,
    private readonly audit: AuditService,
    private readonly connectors: ConnectorsService
  ) {}

  async summary(tenantId: string, actorId: string | undefined, reservationId: string): Promise<AiSuggestionDto> {
    const { facts, fallback } = await this.buildFacts(tenantId, reservationId);
    const prompt = {
      system: SYSTEM,
      user: `Riassumi per la reception questa prenotazione in 6 righe:\n${facts}`
    };
    return this.store(tenantId, actorId, reservationId, 'summary', prompt, fallback);
  }

  async draft(tenantId: string, actorId: string | undefined, reservationId: string, body: AiDraftRequest): Promise<AiSuggestionDto> {
    const { facts, fallback } = await this.buildFacts(tenantId, reservationId);
    const prompt = {
      system: SYSTEM,
      user: `Scrivi una risposta all'ospite (${body.intent}), massimo 6 righe, senza impegni economici.\nDati:\n${facts}`
    };
    return this.store(tenantId, actorId, reservationId, 'reply_draft', prompt, fallback);
  }

  async list(tenantId: string, reservationId: string): Promise<AiSuggestionDto[]> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const rows = await db
        .select()
        .from(schema.aiSuggestions)
        .where(eq(schema.aiSuggestions.reservationId, reservationId))
        .orderBy(desc(schema.aiSuggestions.createdAt))
        .limit(20);
      return rows.map(toDto);
    });
  }

  private async store(
    tenantId: string,
    actorId: string | undefined,
    reservationId: string,
    kind: 'summary' | 'reply_draft',
    prompt: { system: string; user: string },
    fallback: string
  ): Promise<AiSuggestionDto> {
    // Paused connector (FR-25-06): no model call, the deterministic fallback is used
    // and labelled as such — never a silent blank and never a hidden external call.
    const paused = !(await this.connectors.isEnabled(tenantId, 'openai_ai'));
    const result = paused
      ? { text: fallback, status: 'fallback' as const, provider: this.provider.name, latencyMs: 0 }
      : await this.provider.complete(prompt, fallback);
    return this.tenantDb.withTenantTx(tenantId, async (db) => {
      const [row] = await db
        .insert(schema.aiSuggestions)
        .values({
          tenantId,
          reservationId,
          kind,
          provider: result.provider,
          status: result.status,
          content: result.text,
          inputHash: hashFacts(prompt.user),
          latencyMs: result.latencyMs,
          createdBy: actorId ?? null
        })
        .returning();

      await this.audit.log(db, tenantId, {
        entityType: 'reservation',
        entityId: reservationId,
        action: `ai.${kind}_generated`,
        reason: paused ? `${result.provider}/${result.status} (connector paused)` : `${result.provider}/${result.status}`,
        actorId
      });
      return toDto(row!);
    });
  }

  /** Facts come from the PMS itself; the model never queries the database. */
  private async buildFacts(
    tenantId: string,
    reservationId: string
  ): Promise<{ facts: string; fallback: string }> {
    const reservations = await this.tenantDb.withTenant(tenantId, async (db) => {
      const [row] = await db
        .select({
          reservation: schema.reservations,
          roomName: schema.rooms.name,
          guestEmail: schema.guests.email
        })
        .from(schema.reservations)
        .innerJoin(schema.rooms, eq(schema.rooms.id, schema.reservations.roomId))
        .leftJoin(schema.guests, eq(schema.guests.id, schema.reservations.guestId))
        .where(eq(schema.reservations.id, reservationId));

      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: `reservation ${reservationId} not found` });

      const requests = await db
        .select({ kind: schema.guestRequests.kind, status: schema.guestRequests.status, note: schema.guestRequests.note })
        .from(schema.guestRequests)
        .where(eq(schema.guestRequests.reservationId, reservationId));

      const messages = await db
        .select({ subject: schema.emailLog.subject })
        .from(schema.emailLog)
        .where(eq(schema.emailLog.reservationId, reservationId));

      return { row, requests, messages };
    });

    const { row, requests, messages } = reservations;
    const total = row.reservation.totalMinor !== null ? (row.reservation.totalMinor / 100).toFixed(2) : null;

    const facts = [
      `Ospite: ${row.reservation.guestName}${row.guestEmail ? ` (${row.guestEmail})` : ''}`,
      `Camera: ${row.roomName}`,
      `Date: ${row.reservation.checkIn} -> ${row.reservation.checkOut}`,
      `Stato: ${row.reservation.state}`,
      total ? `Totale venduto: ${total} ${row.reservation.currency ?? 'EUR'}` : 'Totale venduto: non valorizzato',
      row.reservation.cancellationDeadline ? `Cancellazione gratuita fino al ${row.reservation.cancellationDeadline}` : 'Condizioni di cancellazione: non registrate',
      row.reservation.arrivalTime ? `Arrivo dichiarato: ${row.reservation.arrivalTime}` : 'Arrivo dichiarato: assente',
      requests.length > 0
        ? `Richieste: ${requests.map((r) => `${r.kind} (${r.status})${r.note ? `: ${r.note}` : ''}`).join('; ')}`
        : 'Richieste: nessuna',
      messages.length > 0 ? `Messaggi già inviati: ${messages.length}` : 'Messaggi già inviati: nessuno'
    ].join('\n');

    const fallback = [
      `Riepilogo prenotazione (fallback deterministico, nessun modello attivo)`,
      `Ospite: ${row.reservation.guestName}`,
      `Camera ${row.roomName}, ${row.reservation.checkIn} → ${row.reservation.checkOut} (${row.reservation.state})`,
      total ? `Totale ${total} ${row.reservation.currency ?? 'EUR'}` : 'Totale non valorizzato',
      requests.length > 0 ? `Richieste aperte da gestire: ${requests.filter((r) => r.status === 'open').length}` : 'Nessuna richiesta'
    ].join('\n');

    return { facts, fallback };
  }
}
