/** Base class for all domain rule violations. Carries a stable machine code plus a comprehensible reason (spec §3.2: ogni transizione non consentita deve essere rifiutata con motivo comprensibile). */
export class DomainError extends Error {
  constructor(message: string, public readonly code: string) {
    super(message);
    this.name = 'DomainError';
  }
}
