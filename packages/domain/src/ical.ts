/**
 * Minimal iCalendar (RFC 5545) reader/writer for the boundary case hotels actually
 * hit: date-only availability feeds from OTAs and portals.
 *
 * Deliberately narrow: VEVENT with DTSTART/DTEND as VALUE=DATE. Times, RRULE,
 * timezones and attendee data are ignored — an availability feed that needs them
 * is a different product, and silently guessing would block the wrong nights.
 */

export interface IcalEvent {
  uid: string;
  /** First blocked night, inclusive (YYYY-MM-DD). */
  dateFrom: string;
  /** End date, exclusive (YYYY-MM-DD) — same convention as reservations. */
  dateTo: string;
  summary: string;
}

export interface IcalParseResult {
  events: IcalEvent[];
  /** Lines the parser skipped because they are not date-only events we can trust. */
  skipped: number;
}

function unfold(text: string): string[] {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}

function isoFromIcsDate(value: string): string | null {
  const match = /^(\d{4})(\d{2})(\d{2})/.exec(value.trim());
  if (!match) return null;
  const [, y, m, d] = match;
  const month = Number(m);
  const day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${y}-${m}-${d}`;
}

export function parseIcs(text: string): IcalParseResult {
  const lines = unfold(text);
  const events: IcalEvent[] = [];
  let skipped = 0;
  let inEvent = false;
  let current: Partial<IcalEvent> & { hasTime?: boolean } = {};

  for (const line of lines) {
    const upper = line.toUpperCase();
    if (upper === 'BEGIN:VEVENT') {
      inEvent = true;
      current = {};
      continue;
    }
    if (upper === 'END:VEVENT') {
      inEvent = false;
      const { uid, dateFrom, dateTo } = current;
      if (!dateFrom || !dateTo || dateTo <= dateFrom) {
        skipped += 1;
        continue;
      }
      events.push({
        uid: uid ?? `${dateFrom}:${dateTo}`,
        dateFrom,
        dateTo,
        summary: current.summary ?? 'Blocco importato'
      });
      continue;
    }
    if (!inEvent) continue;

    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const rawName = line.slice(0, colon);
    const value = line.slice(colon + 1);
    const name = rawName.split(';')[0]!.toUpperCase();
    const hasTime = /T\d{4,6}/.test(value);

    if (name === 'UID') current.uid = value.trim();
    else if (name === 'SUMMARY') current.summary = value.trim().slice(0, 200);
    else if (name === 'DTSTART') {
      if (hasTime) {
        current.hasTime = true;
        continue;
      }
      const iso = isoFromIcsDate(value);
      if (iso) current.dateFrom = iso;
    } else if (name === 'DTEND') {
      if (hasTime) {
        current.hasTime = true;
        continue;
      }
      const iso = isoFromIcsDate(value);
      if (iso) current.dateTo = iso;
    }
  }

  // A VEVENT with a time component is a meeting, not a night block: dropping it is
  // safer than converting it to a whole-day block.
  return { events: events.filter((event) => !Number.isNaN(Date.parse(`${event.dateFrom}T00:00:00Z`))), skipped };
}

function icsDate(iso: string): string {
  return iso.replace(/-/g, '');
}

function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

/** Wraps long content lines at 75 octets, as RFC 5545 requires. */
function fold(line: string): string {
  if (line.length <= 75) return line;
  const parts: string[] = [];
  let rest = line;
  parts.push(rest.slice(0, 75));
  rest = rest.slice(75);
  while (rest.length > 74) {
    parts.push(` ${rest.slice(0, 74)}`);
    rest = rest.slice(74);
  }
  if (rest.length > 0) parts.push(` ${rest}`);
  return parts.join('\r\n');
}

export function buildIcs(input: { calendarName: string; events: Array<{ uid: string; dateFrom: string; dateTo: string; summary: string }>; now?: Date }): string {
  const stamp = (input.now ?? new Date()).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//RESMART PMS//Availability//IT',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(input.calendarName)}`
  ];
  for (const event of input.events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${event.uid}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDate(event.dateFrom)}`,
      `DTEND;VALUE=DATE:${icsDate(event.dateTo)}`,
      `SUMMARY:${escapeText(event.summary)}`,
      'TRANSP:OPAQUE',
      'END:VEVENT'
    );
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
