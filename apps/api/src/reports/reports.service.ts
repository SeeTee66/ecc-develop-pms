import { Inject, Injectable } from '@nestjs/common';
import { and, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { TENANT_DB, TenantDb } from '../db/tenant-db';
import { renderSimplePdf } from './pdf';

export interface LedgerRow {
  date: string;
  kind: 'charge' | 'payment';
  source: string;
  description: string;
  folioId: string;
  amountMinor: number;
  currency: string;
}

function neutraliseFormula(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

function csvCell(value: string): string {
  const safe = neutraliseFormula(value);
  return /[",\n;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function euro(minor: number): string {
  return (minor / 100).toFixed(2);
}

/**
 * Accountant export (T2.5, DEC-06). Deliberately non-fiscal: a movement ledger
 * (CSV) and a cash summary (PDF) that a bookkeeper can reconcile. No invoice
 * numbering, no VAT treatment — that needs the fiscal provider decision.
 */
@Injectable()
export class ReportsService {
  constructor(@Inject(TENANT_DB) private readonly tenantDb: TenantDb) {}

  async ledger(tenantId: string, from: string, to: string): Promise<{ rows: LedgerRow[]; currency: string }> {
    return this.tenantDb.withTenant(tenantId, async (db) => {
      const movements = await db
        .select({
          date: sql<string>`coalesce(${schema.folioMovements.businessDate}::text, ${schema.folioMovements.stayDate}::text, to_char(${schema.folioMovements.createdAt}, 'YYYY-MM-DD'))`,
          kind: schema.folioMovements.movementType,
          source: schema.folioMovements.source,
          description: schema.folioMovements.description,
          folioId: schema.folioMovements.folioId,
          amountMinor: schema.folioMovements.amountMinor,
          currency: schema.folioMovements.currency
        })
        .from(schema.folioMovements)
        .where(
          and(
            sql`coalesce(${schema.folioMovements.businessDate}::text, ${schema.folioMovements.stayDate}::text, to_char(${schema.folioMovements.createdAt}, 'YYYY-MM-DD')) >= ${from}`,
            sql`coalesce(${schema.folioMovements.businessDate}::text, ${schema.folioMovements.stayDate}::text, to_char(${schema.folioMovements.createdAt}, 'YYYY-MM-DD')) < ${to}`
          )
        )
        .orderBy(schema.folioMovements.createdAt);

      return {
        rows: movements.map((m) => ({ ...m, kind: m.kind as 'charge' | 'payment' })),
        currency: movements[0]?.currency ?? 'EUR'
      };
    });
  }

  async ledgerCsv(tenantId: string, from: string, to: string): Promise<{ csv: string; count: number }> {
    const { rows, currency } = await this.ledger(tenantId, from, to);
    const header = ['data', 'tipo', 'sorgente', 'descrizione', 'folio', 'importo', 'valuta'].join(',');
    const lines = rows.map((row) =>
      [
        row.date,
        row.kind,
        row.source,
        csvCell(row.description),
        row.folioId,
        euro(row.amountMinor),
        row.currency
      ].join(',')
    );
    const charges = rows.filter((r) => r.kind === 'charge').reduce((s, r) => s + r.amountMinor, 0);
    const payments = rows.filter((r) => r.kind === 'payment').reduce((s, r) => s + r.amountMinor, 0);
    const totals = ['', 'TOTALE', '', 'addebiti', '', euro(charges), currency].join(',') + '\n' + ['', 'TOTALE', '', 'incassi', '', euro(payments), currency].join(',');

    return { csv: [header, ...lines, totals, ''].join('\n'), count: rows.length };
  }

  async summaryPdf(tenantId: string, from: string, to: string): Promise<Buffer> {
    const { rows, currency } = await this.ledger(tenantId, from, to);

    const charges = rows.filter((r) => r.kind === 'charge').reduce((s, r) => s + r.amountMinor, 0);
    const payments = rows.filter((r) => r.kind === 'payment').reduce((s, r) => s + r.amountMinor, 0);

    const byDay = new Map<string, { charges: number; payments: number }>();
    for (const row of rows) {
      const entry = byDay.get(row.date) ?? { charges: 0, payments: 0 };
      if (row.kind === 'charge') entry.charges += row.amountMinor;
      else entry.payments += row.amountMinor;
      byDay.set(row.date, entry);
    }

    const body: string[] = [
      `Periodo: ${from} -> ${to} (fine esclusa)`,
      `Movimenti: ${rows.length}`,
      '',
      `Addebiti: ${euro(charges)} ${currency}`,
      `Incassi:  ${euro(payments)} ${currency}`,
      `Saldo:    ${euro(charges - payments)} ${currency}`,
      '',
      'Dettaglio per giorno',
      ...Array.from(byDay.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([day, totals]) => `${day}   addebiti ${euro(totals.charges)}   incassi ${euro(totals.payments)}   saldo ${euro(totals.charges - totals.payments)}`),
      '',
      'Documento non fiscale: riepilogo di cassa per il commercialista.',
      'Nessun adempimento fiscale è assolto da questo file (DEC-06).'
    ];

    return renderSimplePdf('Riepilogo di cassa', body);
  }
}
