import { Injectable } from '@nestjs/common';

interface Bucket {
  count: number;
  resetAt: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
}

const DEFAULT_LIMIT_PER_MINUTE = 600;
const WINDOW_MS = 60_000;
const MAX_TRACKED_KEYS = 1_000;

/**
 * Per-API-key fixed-window quota for the public API (FR-25-04, NFR-02, T4.2).
 *
 * The login limiter (X.2) protects people typing passwords; this one protects
 * the machine surface: an integration that loops must not be able to exhaust a
 * hotel's database or push the platform into an incident. Keyed by the API key
 * row id (never the raw secret, which is only stored hashed).
 *
 * In-memory and therefore per instance, exactly like the login limiter — a
 * multi-instance deployment must move the counters to a shared store. Declared
 * as a residual risk in docs/security-review.md, not hidden.
 */
@Injectable()
export class ApiKeyRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  /** Read on every check so a test (or a restart with a new env) can set the cap. */
  private limit(): number {
    const configured = Number(process.env.API_KEY_RATE_LIMIT_PER_MINUTE);
    return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : DEFAULT_LIMIT_PER_MINUTE;
  }

  consume(keyId: string, now = Date.now()): RateLimitDecision {
    const limit = this.limit();
    let bucket = this.buckets.get(keyId);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + WINDOW_MS };
      this.buckets.set(keyId, bucket);
    }

    if (bucket.count >= limit) {
      return {
        allowed: false,
        limit,
        remaining: 0,
        resetAt: bucket.resetAt,
        retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))
      };
    }

    bucket.count += 1;
    if (this.buckets.size > MAX_TRACKED_KEYS) this.prune(now);
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - bucket.count),
      resetAt: bucket.resetAt,
      retryAfterSeconds: 0
    };
  }

  /** Test hook: clear all counters. */
  clear(): void {
    this.buckets.clear();
  }

  private prune(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }
}
