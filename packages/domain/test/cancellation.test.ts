import { describe, expect, it } from 'vitest';

import { cancellationPenalty, cancellationTerms } from '../src/cancellation';

describe('cancellation terms (flex7)', () => {
  it('sets the free-cancel deadline 7 days before arrival', () => {
    const terms = cancellationTerms('2026-05-10', 12000);
    expect(terms.deadline).toBe('2026-05-03');
    expect(terms.penaltyMinor).toBe(12000);
    expect(terms.code).toBe('flex7');
  });

  it('is free until the deadline and charges the first night after it', () => {
    const terms = cancellationTerms('2026-05-10', 12000);
    expect(cancellationPenalty(terms, '2026-05-03')).toBe(0);
    expect(cancellationPenalty(terms, '2026-05-04')).toBe(12000);
    expect(cancellationPenalty(terms, '2026-05-09')).toBe(12000);
  });

  it('crosses month boundaries correctly', () => {
    expect(cancellationTerms('2026-03-03', 9000).deadline).toBe('2026-02-24');
  });

  it('rejects nonsense', () => {
    expect(() => cancellationTerms('10/05/2026', 1000)).toThrow();
    expect(() => cancellationTerms('2026-05-10', -1)).toThrow();
  });
});
