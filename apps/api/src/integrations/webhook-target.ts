import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { HttpException } from '@nestjs/common';

/**
 * Webhook SSRF guard (X.2, OWASP A10 / NFR-04).
 *
 * The hotel chooses the receiver URL and the API receives no network restrictions
 * from the deployment, so a URL pointing at loopback, the cloud metadata service
 * or an internal RFC1918 host would let anyone with an endpoint permission make
 * the server probe its own network. The default blocks private targets and
 * requires a DNS resolution check (not just a hostname check). On-premise
 * installs that legitimately deliver to an internal collector opt in explicitly
 * with WEBHOOK_ALLOW_PRIVATE_TARGETS=true.
 */
const ALLOW_PRIVATE_ENV = 'WEBHOOK_ALLOW_PRIVATE_TARGETS';

function allowsPrivateTargets(): boolean {
  return process.env[ALLOW_PRIVATE_ENV] === 'true';
}

function reject(code: string, message: string): HttpException {
  return new HttpException({ code, message }, 422);
}

function blocked(): HttpException {
  return reject(
    'WEBHOOK_TARGET_BLOCKED',
    'webhook URL resolves to a private, loopback or link-local address; set WEBHOOK_ALLOW_PRIVATE_TARGETS=true only for an on-premise receiver'
  );
}

function ipv4IsPrivate(ip: string): boolean {
  const parts = ip.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const a = parts[0]!;
  const b = parts[1]!;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && (b === 0 || b === 2)) return true;
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return true;
  if (a === 203 && b === 0) return true;
  if (a >= 224) return true;
  return false;
}

function ipv6Words(ip: string): number[] | null {
  const [head, tail] = ip.toLowerCase().split('::');
  const headGroups = head ? head.split(':') : [];
  const tailGroups = tail !== undefined && tail !== '' ? tail.split(':') : [];
  if (tailGroups.some((group) => group.includes('.'))) return null; // embedded IPv4 form
  const missing = 8 - headGroups.length - tailGroups.length;
  if (missing < 0) return null;
  const words = [
    ...headGroups,
    ...Array.from({ length: missing }, () => '0'),
    ...tailGroups
  ].map((group) => Number.parseInt(group || '0', 16));
  return words.some((word) => !Number.isInteger(word) || word < 0 || word > 0xffff) ? null : words;
}

function embeddedIpv4(words: number[]): string | null {
  const firstFiveZero = words.slice(0, 5).every((word) => word === 0);
  if (!firstFiveZero || (words[5] !== 0 && words[5] !== 0xffff)) return null;
  return `${words[6]! >> 8}.${words[6]! & 0xff}.${words[7]! >> 8}.${words[7]! & 0xff}`;
}

export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return ipv4IsPrivate(address);
  if (family !== 6) return true; // unresolvable/unknown: fail closed
  const words = ipv6Words(address);
  if (!words) return true;
  const mapped = embeddedIpv4(words);
  if (mapped) return ipv4IsPrivate(mapped);
  if (words.every((word) => word === 0)) return true; // :: unspecified
  if (words.slice(0, 7).every((word) => word === 0) && words[7] === 1) return true; // ::1
  if ((words[0]! & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((words[0]! & 0xffc0) === 0xfe80) return true; // fe80::/10 link local
  if ((words[0]! & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return false;
}

/** Throws a 422 error when the URL protocol or target address is unsafe. */
export async function assertSafeWebhookTarget(rawUrl: string): Promise<void> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw reject('WEBHOOK_TARGET_INVALID', 'webhook URL is not a valid absolute URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw reject('WEBHOOK_TARGET_INVALID', 'webhook URL must use http or https');
  }
  if (allowsPrivateTargets()) return;

  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isBlockedAddress(host)) throw blocked();

  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    throw reject('WEBHOOK_TARGET_UNRESOLVED', 'webhook host cannot be resolved');
  }
  if (addresses.length === 0) throw reject('WEBHOOK_TARGET_UNRESOLVED', 'webhook host cannot be resolved');
  for (const entry of addresses) {
    if (isBlockedAddress(entry.address)) throw blocked();
  }
}
