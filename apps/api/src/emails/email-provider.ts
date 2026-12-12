import { createHash } from 'node:crypto';

export const EMAIL_PROVIDER = Symbol('EMAIL_PROVIDER');

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
}

export interface EmailResult {
  status: 'recorded' | 'sent' | 'failed';
  ref?: string;
  error?: string;
}

export interface EmailProvider {
  readonly name: 'sandbox' | 'resend';
  send(email: OutgoingEmail): Promise<EmailResult>;
}

export class EmailUnconfiguredError extends Error {
  readonly code = 'EMAIL_UNCONFIGURED';
}

/**
 * Offline provider (DEC-03c: Resend chosen, but no key in this environment).
 * Validates the address and records a deterministic reference — it never claims
 * a delivery: the log status is 'recorded', not 'sent'.
 */
export class SandboxEmailProvider implements EmailProvider {
  readonly name = 'sandbox' as const;

  async send(email: OutgoingEmail): Promise<EmailResult> {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.to)) return { status: 'failed', error: 'INVALID_RECIPIENT' };
    if (!email.subject.trim() || !email.text.trim()) return { status: 'failed', error: 'EMPTY_MESSAGE' };
    return { status: 'recorded', ref: `mail_sbx_${createHash('sha1').update(`${email.to}:${email.subject}`).digest('hex').slice(0, 12)}` };
  }
}

/** Real Resend adapter. Written, NOT RUN: no API key, no live call. */
export class ResendEmailProvider implements EmailProvider {
  readonly name = 'resend' as const;

  private readonly apiKey: string;

  private readonly from: string;

  constructor(apiKey = process.env.RESEND_API_KEY, from = process.env.RESEND_FROM) {
    if (!apiKey || !from) throw new EmailUnconfiguredError('RESEND_API_KEY and RESEND_FROM are required');
    this.apiKey = apiKey;
    this.from = from;
  }

  async send(email: OutgoingEmail): Promise<EmailResult> {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({ from: this.from, to: [email.to], subject: email.subject, text: email.text })
    });
    if (!res.ok) return { status: 'failed', error: `RESEND_${res.status}` };
    const json = (await res.json()) as { id?: string };
    return { status: 'sent', ref: json.id };
  }
}

export function createEmailProvider(): EmailProvider {
  return (process.env.EMAIL_PROVIDER ?? 'sandbox').toLowerCase() === 'resend'
    ? new ResendEmailProvider()
    : new SandboxEmailProvider();
}

/** Which adapter the environment selects — the integration console reports it (FR-25-06). */
export function emailMode(): 'sandbox' | 'live' {
  return (process.env.EMAIL_PROVIDER ?? 'sandbox').toLowerCase() === 'resend' ? 'live' : 'sandbox';
}
