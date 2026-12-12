import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Payment provider port (DEC-03a). Two adapters:
 * - `sandbox`: deterministic, offline, signed webhooks — used by tests and local runs.
 * - `stripe`: real Stripe REST calls behind env credentials; never exercised in CI.
 * The port deliberately exposes nothing about cards: only intent references.
 */
export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

export interface IntentInput {
  amountMinor: number;
  currency: string;
  reference: string; // our reservation id
  description: string;
}

export interface IntentResult {
  providerRef: string;
  clientSecret: string | null;
}

export interface WebhookEvent {
  eventId: string;
  type: string; // 'payment_intent.succeeded' | ...
  providerRef: string;
  amountMinor: number;
  currency: string;
}

export interface PaymentProvider {
  readonly name: 'sandbox' | 'stripe';
  createIntent(input: IntentInput): Promise<IntentResult>;
  /** Returns null when the signature does not verify: the caller must answer 400. */
  parseWebhook(rawBody: string, signature: string | undefined): WebhookEvent | null;
}

export class PaymentProviderUnconfiguredError extends Error {
  readonly code = 'PAYMENT_PROVIDER_UNCONFIGURED';
}

const SANDBOX_DEV_SECRET = 'dev-sandbox-secret';

function sign(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(payload).digest('hex');
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

export class SandboxPaymentProvider implements PaymentProvider {
  readonly name = 'sandbox' as const;

  private readonly secret: string;

  constructor(secret = process.env.PAYMENTS_WEBHOOK_SECRET ?? SANDBOX_DEV_SECRET) {
    if (!secret) throw new PaymentProviderUnconfiguredError('PAYMENTS_WEBHOOK_SECRET is required');
    this.secret = secret;
  }

  async createIntent(_input: IntentInput): Promise<IntentResult> {
    const ref = `sbx_${crypto.randomUUID()}`;
    return { providerRef: ref, clientSecret: `sbx_secret_${crypto.randomUUID()}` };
  }

  parseWebhook(rawBody: string, signature: string | undefined): WebhookEvent | null {
    if (!signature) return null;
    const parts = new Map(signature.split(',').map((p) => p.split('=', 2) as [string, string]));
    const timestamp = parts.get('t');
    const provided = parts.get('v1');
    if (!timestamp || !provided) return null;
    if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 600) return null; // 10 min tolerance
    if (!safeEqual(sign(this.secret, `${timestamp}.${rawBody}`), provided)) return null;

    try {
      const event = JSON.parse(rawBody) as {
        id?: string;
        type?: string;
        data?: { object?: { id?: string; amount?: number; currency?: string } };
      };
      const object = event.data?.object;
      if (!event.id || !event.type || !object?.id || typeof object.amount !== 'number' || !object.currency) return null;
      return {
        eventId: event.id,
        type: event.type,
        providerRef: object.id,
        amountMinor: object.amount,
        currency: object.currency.toUpperCase()
      };
    } catch {
      return null;
    }
  }
}

export class StripePaymentProvider implements PaymentProvider {
  readonly name = 'stripe' as const;

  private readonly secretKey: string;

  private readonly webhookSecret: string;

  constructor(secretKey = process.env.STRIPE_SECRET_KEY, webhookSecret = process.env.PAYMENTS_WEBHOOK_SECRET) {
    if (!secretKey || !webhookSecret) {
      throw new PaymentProviderUnconfiguredError('STRIPE_SECRET_KEY and PAYMENTS_WEBHOOK_SECRET are required for the stripe provider');
    }
    this.secretKey = secretKey;
    this.webhookSecret = webhookSecret;
  }

  async createIntent(input: IntentInput): Promise<IntentResult> {
    const body = new URLSearchParams({
      amount: String(input.amountMinor),
      currency: input.currency.toLowerCase(),
      description: input.description,
      'metadata[reference]': input.reference,
      'automatic_payment_methods[enabled]': 'true'
    });

    const res = await fetch('https://api.stripe.com/v1/payment_intents', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.secretKey}`,
        'content-type': 'application/x-www-form-urlencoded'
      },
      body
    });
    const json = (await res.json()) as { id?: string; client_secret?: string; error?: { message?: string } };
    if (!res.ok || !json.id) {
      throw new Error(`stripe intent failed: ${json.error?.message ?? res.status}`);
    }
    return { providerRef: json.id, clientSecret: json.client_secret ?? null };
  }

  parseWebhook(rawBody: string, signature: string | undefined): WebhookEvent | null {
    if (!signature) return null;
    const parts = new Map(signature.split(',').map((p) => p.split('=', 2) as [string, string]));
    const timestamp = parts.get('t');
    const provided = parts.get('v1');
    if (!timestamp || !provided) return null;
    if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return null; // Stripe tolerance
    if (!safeEqual(sign(this.webhookSecret, `${timestamp}.${rawBody}`), provided)) return null;

    try {
      const event = JSON.parse(rawBody) as {
        id?: string;
        type?: string;
        data?: { object?: { id?: string; amount?: number; currency?: string } };
      };
      const object = event.data?.object;
      if (!event.id || !event.type || !object?.id || typeof object.amount !== 'number' || !object.currency) return null;
      return {
        eventId: event.id,
        type: event.type,
        providerRef: object.id,
        amountMinor: object.amount,
        currency: object.currency.toUpperCase()
      };
    } catch {
      return null;
    }
  }
}

/** Provider from env; `sandbox` is the only one CI ever runs. */
export function createPaymentProvider(): PaymentProvider {
  const name = (process.env.PAYMENTS_PROVIDER ?? 'sandbox').toLowerCase();
  if (name === 'stripe') return new StripePaymentProvider();
  return new SandboxPaymentProvider();
}

/** Helper for tests and local sandbox runs: produce a valid signature header. */
export function signSandboxWebhook(rawBody: string, secret = process.env.PAYMENTS_WEBHOOK_SECRET ?? SANDBOX_DEV_SECRET): string {
  const t = Math.floor(Date.now() / 1000);
  return `t=${t},v1=${sign(secret, `${t}.${rawBody}`)}`;
}

/** Which adapter the environment selects — the integration console reports it (FR-25-06). */
export function paymentMode(): 'sandbox' | 'live' {
  return (process.env.PAYMENTS_PROVIDER ?? 'sandbox').toLowerCase() === 'stripe' ? 'live' : 'sandbox';
}
