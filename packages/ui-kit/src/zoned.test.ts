import { describe, expect, it } from 'vitest';
import {
  dayKey,
  instantFromInputs,
  offsetMinutes,
  timeOfDay,
  wallClock,
  zonedInstant,
} from './zoned';

describe('zonedInstant', () => {
  it('turns a zone’s wall clock into the right instant on both sides of DST', () => {
    // 20:00 New York on Wed 28 Oct 2026 is EDT (UTC-4); on Wed 4 Nov it is EST (UTC-5).
    expect(zonedInstant(2026, 9, 28, 20, 0, 'America/New_York')).toBe(Date.UTC(2026, 9, 29, 0));
    expect(zonedInstant(2026, 10, 4, 20, 0, 'America/New_York')).toBe(Date.UTC(2026, 10, 5, 1));
    expect(zonedInstant(2026, 6, 14, 20, 0, 'Europe/Berlin')).toBe(Date.UTC(2026, 6, 14, 18));
    expect(zonedInstant(2026, 11, 8, 20, 0, 'Europe/Berlin')).toBe(Date.UTC(2026, 11, 8, 19));
  });

  // The server's rule (`modules/raids/tests/recurrence.test.ts` has the same instants).
  it('moves a time the clock skips to after the jump', () => {
    // 02:30 on 8 March 2026 doesn't exist in New York: 03:30 EDT.
    expect(zonedInstant(2026, 2, 8, 2, 30, 'America/New_York')).toBe(Date.UTC(2026, 2, 8, 7, 30));
  });

  it('picks the first of a time that happens twice', () => {
    // 02:30 on 25 October 2026 happens in CEST and again in CET in Berlin.
    expect(zonedInstant(2026, 9, 25, 2, 30, 'Europe/Berlin')).toBe(Date.UTC(2026, 9, 25, 0, 30));
  });
});

describe('wallClock', () => {
  it('counts months from 0 and names the weekday in the zone', () => {
    expect(wallClock(Date.UTC(2026, 0, 14, 1), 'America/New_York')).toEqual({
      year: 2026,
      month: 0,
      day: 13,
      hour: 20,
      minute: 0,
      weekday: 'tue',
    });
    expect(wallClock(Date.UTC(2026, 11, 31, 23), 'Europe/Berlin')).toMatchObject({
      year: 2027,
      month: 0,
      day: 1,
      weekday: 'fri',
    });
  });

  it('reads back what zonedInstant was given, in the first and last month', () => {
    for (const month of [0, 11]) {
      const at = zonedInstant(2026, month, 15, 20, 0, 'America/New_York');
      expect(wallClock(at, 'America/New_York')).toMatchObject({ year: 2026, month, day: 15 });
    }
  });
});

describe('dayKey and timeOfDay', () => {
  it('read the day and time a viewer sees, which can be the next day', () => {
    const raid = Date.UTC(2026, 10, 5, 1); // Wed 20:00 New York
    expect(dayKey(raid, 'America/New_York')).toBe('2026-11-04');
    expect(timeOfDay(raid, 'America/New_York')).toBe('20:00');
    expect(dayKey(raid, 'Europe/London')).toBe('2026-11-05');
    expect(timeOfDay(raid, 'Europe/London')).toBe('01:00');
  });
});

describe('offsetMinutes', () => {
  it('follows DST', () => {
    expect(offsetMinutes(Date.UTC(2026, 9, 29), 'America/New_York')).toBe(-240);
    expect(offsetMinutes(Date.UTC(2026, 10, 5), 'America/New_York')).toBe(-300);
  });

  it('is the same in the last half of a minute', () => {
    expect(offsetMinutes(Date.UTC(2026, 10, 5, 1, 0, 45), 'America/New_York')).toBe(-300);
    expect(offsetMinutes(Date.UTC(2026, 6, 5, 1, 0, 45), 'Europe/Berlin')).toBe(120);
  });
});

describe('instantFromInputs', () => {
  it('reads date and time inputs in a zone', () => {
    expect(instantFromInputs('2026-11-04', '20:00', 'America/New_York')).toBe(
      Date.UTC(2026, 10, 5, 1),
    );
  });

  it('answers null for half-filled inputs', () => {
    expect(instantFromInputs('', '20:00', 'America/New_York')).toBeNull();
    expect(instantFromInputs('2026-11-04', '8pm', 'America/New_York')).toBeNull();
  });

  it('follows the server around clock changes', () => {
    expect(instantFromInputs('2026-03-08', '02:30', 'America/New_York')).toBe(
      Date.UTC(2026, 2, 8, 7, 30),
    );
    expect(instantFromInputs('2026-10-25', '02:30', 'Europe/Berlin')).toBe(
      Date.UTC(2026, 9, 25, 0, 30),
    );
  });

  it('answers null for a date or time that cannot exist', () => {
    for (const date of [
      '2026-02-30',
      '2026-02-29',
      '2026-04-31',
      '2026-13-01',
      '2026-00-10',
      '0099-01-01',
    ]) {
      expect(instantFromInputs(date, '20:00', 'America/New_York')).toBeNull();
    }
    for (const time of ['24:00', '12:60']) {
      expect(instantFromInputs('2026-11-04', time, 'America/New_York')).toBeNull();
    }
    expect(instantFromInputs('2028-02-29', '20:00', 'America/New_York')).toBe(
      Date.UTC(2028, 2, 1, 1),
    );
  });
});
