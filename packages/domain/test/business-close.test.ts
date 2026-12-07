import { describe, expect, it } from 'vitest';
import {
  addDays,
  assertCanAdvance,
  assertCanRun,
  assertReconciled,
  DomainError,
  hasNightOn,
  nextStepAfter,
  startStep,
  type BusinessDate,
  type CloseRun
} from '../src/index';

function bd(date: string): BusinessDate {
  return { date, timezone: 'Europe/Rome' };
}

describe('business-close', () => {
  describe('hasNightOn', () => {
    it('posts a night for an in-house stay spanning the date', () => {
      expect(hasNightOn('in_house', '2026-12-01', '2026-12-05', '2026-12-03')).toBe(true);
    });

    it('counts the check-in day as a night (the guest slept there)', () => {
      expect(hasNightOn('in_house', '2026-12-01', '2026-12-03', '2026-12-01')).toBe(true);
    });

    it('never counts the check-out day (exclusive boundary, spec §5)', () => {
      expect(hasNightOn('in_house', '2026-12-01', '2026-12-03', '2026-12-03')).toBe(false);
      expect(hasNightOn('finished', '2026-12-01', '2026-12-03', '2026-12-03')).toBe(false);
    });

    it('a finished stay still posts its (already real) nights on resume', () => {
      expect(hasNightOn('finished', '2026-12-01', '2026-12-05', '2026-12-04')).toBe(true);
    });

    it('an awaiting stay never posts nights (the guest never arrived)', () => {
      expect(hasNightOn('awaiting', '2026-12-01', '2026-12-05', '2026-12-03')).toBe(false);
    });
  });

  describe('step machine', () => {
    it('starts at prerequisites and walks the chain to done', () => {
      expect(startStep()).toBe('prerequisites');
      expect(nextStepAfter('prerequisites')).toBe('room_nights');
      expect(nextStepAfter('room_nights')).toBe('reconciliation');
      expect(nextStepAfter('reconciliation')).toBe('advance');
      expect(nextStepAfter('advance')).toBe('done');
    });
  });

  describe('assertCanRun', () => {
    const current = bd('2026-12-05');

    it('allows closing the current date when nothing is in flight', () => {
      expect(() => assertCanRun(null, bd('2026-12-05'), current)).not.toThrow();
    });

    it('allows re-invoking a running close for the SAME date (resume)', () => {
      const run: Pick<CloseRun, 'businessDate' | 'state'> = {
        businessDate: bd('2026-12-05'),
        state: 'running'
      };
      expect(() => assertCanRun(run, bd('2026-12-05'), current)).not.toThrow();
    });

    it('rejects a second date while a close is running (CLOSE_IN_PROGRESS)', () => {
      const run: Pick<CloseRun, 'businessDate' | 'state'> = {
        businessDate: bd('2026-12-05'),
        state: 'running'
      };
      expect(() => assertCanRun(run, bd('2026-12-06'), current)).toThrowError(DomainError);
      try {
        assertCanRun(run, bd('2026-12-06'), current);
      } catch (e) {
        expect((e as DomainError).code).toBe('CLOSE_IN_PROGRESS');
      }
    });

    it('rejects re-closing an already closed date idempotently (CLOSE_ALREADY_CLOSED)', () => {
      const run: Pick<CloseRun, 'businessDate' | 'state'> = {
        businessDate: bd('2026-12-05'),
        state: 'closed'
      };
      try {
        assertCanRun(run, bd('2026-12-05'), bd('2026-12-06'));
        expect.unreachable('must throw');
      } catch (e) {
        expect((e as DomainError).code).toBe('CLOSE_ALREADY_CLOSED');
      }
    });

    it('rejects a stale date once the calendar already advanced (CLOSE_DATE_MISMATCH)', () => {
      // current already moved to 12-05; someone asks to (re)close 12-04 with no run row
      expect(() => assertCanRun(null, bd('2026-12-04'), current)).toThrow(
        new DomainError(`cannot close 2026-12-04: the current business date is 2026-12-05`, 'CLOSE_DATE_MISMATCH')
      );
    });
  });

  describe('assertCanAdvance', () => {
    it('returns the next date when the pointer still holds the date being closed', () => {
      const next = assertCanAdvance(bd('2026-12-05'), bd('2026-12-05'));
      expect(next.date).toBe(addDays(bd('2026-12-05'), 1).date); // 2026-12-06
      expect(next.timezone).toBe('Europe/Rome');
    });

    it('refuses to advance twice (FR-04-06: the date advances once)', () => {
      try {
        assertCanAdvance(bd('2026-12-06'), bd('2026-12-05'));
        expect.unreachable('must throw');
      } catch (e) {
        expect((e as DomainError).code).toBe('CLOSE_DATE_MISMATCH');
      }
    });
  });

  describe('assertReconciled', () => {
    it('passes when posted equals expected', () => {
      expect(() => assertReconciled(12, 12, '2026-12-05')).not.toThrow();
    });

    it('fails the close when the counts differ — no fake success (E2E-08)', () => {
      try {
        assertReconciled(11, 12, '2026-12-05');
        expect.unreachable('must throw');
      } catch (e) {
        expect((e as DomainError).code).toBe('CLOSE_RECONCILIATION_FAILED');
        expect((e as DomainError).message).toContain('11');
        expect((e as DomainError).message).toContain('12');
      }
    });
  });
});
