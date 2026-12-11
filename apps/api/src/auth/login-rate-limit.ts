import { Injectable } from '@nestjs/common';

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Per-process fixed-window limiter for the public login endpoint (X.2, NFR-02).
 *
 * Two buckets: one per (IP, email) with a low threshold to stop credential
 * stuffing against a single account, one per IP with a higher threshold so a
 * shared hotel reception desk is not locked out by colleagues' typos. This is
 * in-memory and therefore per instance: a multi-instance deployment must move
 * the counters to a shared store (Redis) — declared as a residual risk in
 * docs/security-review.md, not hidden.
 */
@Injectable()
export class LoginRateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly perAccountMax = 10;
  private readonly perIpMax = 50;
  private readonly windowMs = 5 * 60 * 1000;

  private bucket(key: string, now: number): Bucket {
    const current = this.buckets.get(key);
    if (current && current.resetAt > now) return current;
    const fresh: Bucket = { count: 0, resetAt: now + this.windowMs };
    this.buckets.set(key, fresh);
    return fresh;
  }

  /** Seconds to wait when blocked, 0 when the attempt may proceed. */
  blockedFor(ip: string, email: string): number {
    const now = Date.now();
    const checks: Array<[string, number]> = [
      [`acct:${ip}|${email}`, this.perAccountMax],
      [`ip:${ip}`, this.perIpMax]
    ];
    for (const [key, max] of checks) {
      const entry = this.bucket(key, now);
      if (entry.count >= max) return Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    }
    return 0;
  }

  recordFailure(ip: string, email: string): void {
    const now = Date.now();
    for (const key of [`acct:${ip}|${email}`, `ip:${ip}`]) {
      const entry = this.bucket(key, now);
      entry.count += 1;
    }
  }

  resetAccount(ip: string, email: string): void {
    this.buckets.delete(`acct:${ip}|${email}`);
  }

  /** Test hook: clear all counters. */
  clear(): void {
    this.buckets.clear();
  }
}
