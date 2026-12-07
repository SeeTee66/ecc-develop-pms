import { DomainError as DomainRuleError } from '@resmart/domain';

/** Business-rule conflict → HTTP 409 with a machine code + comprehensible reason (spec §3.2). */
export class DomainError extends DomainRuleError {
  constructor(code: string, message: string) {
    super(message, code);
  }
}

/** Invalid input that fails a domain check → HTTP 422. */
export class ValidationError extends Error {
  readonly code = 'VALIDATION';
}
