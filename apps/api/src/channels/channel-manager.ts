import { createHash } from 'node:crypto';

/**
 * Channel manager port (DEC-03b): outbound ARI only — availability and price per
 * room per night. Inbound reservations are a separate, later increment.
 */
export const CHANNEL_MANAGER = Symbol('CHANNEL_MANAGER');

export interface AriEntry {
  roomId: string;
  date: string;
  available: boolean;
  rateMinor: number | null;
  currency: string | null;
}

export interface AriResult {
  roomId: string;
  date: string;
  status: 'accepted' | 'rejected';
  providerRef?: string;
  error?: string;
}

export interface ChannelManager {
  readonly name: 'siteminder_sandbox' | 'siteminder';
  push(entries: AriEntry[]): Promise<AriResult[]>;
}

export class ChannelUnconfiguredError extends Error {
  readonly code = 'CHANNEL_UNCONFIGURED';
}

/** Offline SiteMinder-shaped adapter: deterministic refs, no network, validates the payload. */
export class SiteMinderSandboxChannel implements ChannelManager {
  readonly name = 'siteminder_sandbox' as const;

  async push(entries: AriEntry[]): Promise<AriResult[]> {
    return entries.map((entry) => {
      if (entry.available && entry.rateMinor === null) {
        return { roomId: entry.roomId, date: entry.date, status: 'rejected' as const, error: 'MISSING_RATE' };
      }
      const ref = `sm_sbx_${createHash('sha1').update(`${entry.roomId}:${entry.date}`).digest('hex').slice(0, 12)}`;
      return { roomId: entry.roomId, date: entry.date, status: 'accepted' as const, providerRef: ref };
    });
  }
}

/**
 * Real SiteMinder adapter: needs a contract and credentials. Written but NOT RUN
 * in CI — no URL, no key, no invented response.
 */
export class SiteMinderChannel implements ChannelManager {
  readonly name = 'siteminder' as const;

  private readonly endpoint: string;

  private readonly apiKey: string;

  constructor(endpoint = process.env.SITEMINDER_API_URL, apiKey = process.env.SITEMINDER_API_KEY) {
    if (!endpoint || !apiKey) throw new ChannelUnconfiguredError('SITEMINDER_API_URL and SITEMINDER_API_KEY are required');
    this.endpoint = endpoint;
    this.apiKey = apiKey;
  }

  async push(entries: AriEntry[]): Promise<AriResult[]> {
    const res = await fetch(this.endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({ messages: entries })
    });
    if (!res.ok) throw new Error(`siteminder ARI push failed: ${res.status}`);
    const json = (await res.json()) as { results?: AriResult[] };
    if (!json.results) throw new Error('siteminder response without results');
    return json.results;
  }
}

export function createChannelManager(): ChannelManager {
  const name = (process.env.CHANNEL_PROVIDER ?? 'siteminder_sandbox').toLowerCase();
  if (name === 'siteminder') return new SiteMinderChannel();
  return new SiteMinderSandboxChannel();
}

/** Which adapter the environment selects — the integration console reports it (FR-25-06). */
export function channelMode(): 'sandbox' | 'live' {
  return (process.env.CHANNEL_PROVIDER ?? 'siteminder_sandbox').toLowerCase() === 'siteminder' ? 'live' : 'sandbox';
}
