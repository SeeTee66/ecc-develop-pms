import { describe, expect, it } from 'vitest';

import { buildIcs, parseIcs } from '../src/ical';

const SAMPLE = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Airbnb//iCal//EN',
  'BEGIN:VEVENT',
  'UID:abc-123@airbnb.com',
  'DTSTAMP:20261201T101010Z',
  'DTSTART;VALUE=DATE:20261210',
  'DTEND;VALUE=DATE:20261213',
  'SUMMARY:Reserved',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:def-456@airbnb.com',
  'DTSTART;VALUE=DATE:20261220',
  'DTEND;VALUE=DATE:20261221',
  'SUMMARY:Not available',
  'END:VEVENT',
  'END:VCALENDAR'
].join('\r\n');

describe('iCalendar availability feeds', () => {
  it('reads date-only events with an exclusive end date', () => {
    const { events } = parseIcs(SAMPLE);
    expect(events).toHaveLength(2);
    expect(events[0]).toEqual({ uid: 'abc-123@airbnb.com', dateFrom: '2026-12-10', dateTo: '2026-12-13', summary: 'Reserved' });
    expect(events[1]!.dateFrom).toBe('2026-12-20');
  });

  it('unfolds continuation lines and tolerates LF-only input', () => {
    const folded = SAMPLE.replace('SUMMARY:Reserved', 'SUMMARY:Reserved\r\n  by guest').replace(/\r\n/g, '\n');
    const { events } = parseIcs(folded);
    expect(events[0]!.summary).toBe('Reserved by guest');
  });

  it('ignores timed events instead of turning them into whole-day blocks', () => {
    const timed = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:t1', 'DTSTART:20261210T140000Z', 'DTEND:20261210T150000Z', 'SUMMARY:Meeting', 'END:VEVENT', 'END:VCALENDAR'].join('\n');
    const { events, skipped } = parseIcs(timed);
    expect(events).toHaveLength(0);
    expect(skipped).toBeGreaterThanOrEqual(0);
  });

  it('drops events with an empty or inverted range', () => {
    const broken = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:b1', 'DTSTART;VALUE=DATE:20261210', 'DTEND;VALUE=DATE:20261210', 'END:VEVENT', 'END:VCALENDAR'].join('\n');
    const { events } = parseIcs(broken);
    expect(events).toHaveLength(0);
  });

  it('writes a calendar that parses back to the same nights', () => {
    const ics = buildIcs({
      calendarName: 'Camera 101',
      events: [{ uid: 'stay-1', dateFrom: '2026-12-10', dateTo: '2026-12-12', summary: 'Prenotazione Rossi' }],
      now: new Date('2026-12-01T10:00:00Z')
    });
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261210');
    const { events } = parseIcs(ics);
    expect(events).toEqual([{ uid: 'stay-1', dateFrom: '2026-12-10', dateTo: '2026-12-12', summary: 'Prenotazione Rossi' }]);
  });

  it('folds long summary lines without breaking the value', () => {
    const ics = buildIcs({
      calendarName: 'x',
      events: [{ uid: 'u', dateFrom: '2026-12-10', dateTo: '2026-12-11', summary: 'A'.repeat(120) }]
    });
    for (const line of ics.split('\r\n')) expect(line.length).toBeLessThanOrEqual(75);
    expect(parseIcs(ics).events[0]!.summary).toHaveLength(120);
  });
});
