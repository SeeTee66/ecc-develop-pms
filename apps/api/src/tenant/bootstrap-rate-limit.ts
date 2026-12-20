import { Injectable } from '@nestjs/common';

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Per-process fixed-window limiter for the public tenant bootstrap endpoint
 * (POST /tenants, X.2 follow-up, NFR-02).
 *
 * Bootstrap is unauthenticated and only gated by ALLOW_TENANT_BOOTSTRAP, so
 * before it is exposed publicly it must not let one caller mint tenants without
 * bound. Every attempt counts (success, duplicate or validation failure): 10 per
 * IP in a 15 minute window by default, overridable with
 * TENANT_BOOTSTRAP_RATE_LIMIT (positive integer, or 'off' for the synthetic E2E
 * stack where one process provisions a tenant per test from loopback).
 * In-memory and per instance like LoginRateLimiter: a multi-instance deployment
 * must move the counters to a shared store (see docs/security-review.md §5).
 */
@Injectable()
export class TenantBootstrapRateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly max = TenantBootstrapRateLimiter.configuredMax();
  private readonly windowMs = 15 * 60 * 1000;

  private static configuredMax(): number {
    const raw = (process.env.TENANT_BOOTSTRAP_RATE_LIMIT ?? '').trim().toLowerCase();
    if (raw === 'off') return Number.POSITIVE_INFINITY;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 10;
  }

  private bucket(key: string, now: number): Bucket {
    const current = this.buckets.get(key);
    if (current && current.resetAt > now) return current;
    const fresh: Bucket = { count: 0, resetAt: now + this.windowMs };
    this.buckets.set(key, fresh);
    return fresh;
  }

  /** Seconds to wait when blocked, 0 when the attempt may proceed. */
  blockedFor(ip: string): number {
    const now = Date.now();
    const entry = this.bucket(ip, now);
    if (entry.count >= this.max) return Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    return 0;
  }

  recordAttempt(ip: string): void {
    const entry = this.bucket(ip, Date.now());
    entry.count += 1;
  }

  /** Test hook: clear all counters. */
  clear(): void {
    this.buckets.clear();
  }
}
