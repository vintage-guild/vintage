import { nextOccurrence, type Schedule, WEEKDAYS } from '@vintage/raids/contract';
import { describe, expect, it } from 'vitest';
import { describeNights, describeTimings, lockLabel, nextNight } from './schedules';

/** Mon 2 Nov 2026, noon UTC: after US and UK clocks both went back, so EST and GMT. */
const NOW = Date.UTC(2026, 10, 2, 12);

const schedule = (over: Partial<Schedule> = {}): Schedule => ({
  id: 's1',
  guildId: 'g',
  name: 'Raid night',
  instance: "Onyxia's Lair",
  kind: 'raid',
  access: 'guild',
  size: 40,
  recurrence: { weekdays: ['wed', 'thu'], time: '20:00', timeZone: 'America/New_York' },
  durationMinutes: 180,
  timings: { leadDays: 7, reminderHours: [72, 24], digestHours: 24, lockHours: 2 },
  roleTargets: null,
  lootMethodId: null,
  notes: null,
  configVersion: 1,
  ...over,
});

describe('describeNights', () => {
  it('names the nights and time in the viewer’s zone', () => {
    expect(describeNights([schedule()], NOW, 'America/New_York')).toBe(
      'Raid nights are Wednesday and Thursday at 8:00 PM EST.',
    );
    expect(describeNights([schedule()], NOW, 'America/Los_Angeles')).toBe(
      'Raid nights are Wednesday and Thursday at 5:00 PM PST.',
    );
  });

  it('moves the weekday with the zone: 8 pm New York is early next morning in London', () => {
    expect(describeNights([schedule()], NOW, 'Europe/London')).toBe(
      'Raid nights are Thursday and Friday at 1:00 AM GMT.',
    );
  });

  it('keeps different start times apart, and skips schedules that have ended', () => {
    const late = schedule({
      id: 's2',
      name: 'Sunday Onyxia',
      recurrence: { weekdays: ['sun'], time: '21:30', timeZone: 'America/New_York' },
    });
    const off = schedule({
      id: 's3',
      recurrence: { ...schedule().recurrence, weekdays: ['mon'], endDate: '2026-01-01' },
    });
    expect(describeNights([schedule(), late, off], NOW, 'America/New_York')).toBe(
      'Raid nights are Wednesday and Thursday at 8:00 PM EST and Sunday at 9:30 PM EST.',
    );
    expect(describeNights([off], NOW, 'America/New_York')).toBeNull();
  });

  it('keeps raid nights in chronological order just before the spring clock change in New York', () => {
    // Sat 7 Mar 2026 23:30 EST; New York springs forward Sun 8 Mar 02:00 -> 03:00.
    const beforeNySpring = Date.UTC(2026, 2, 8, 4, 30);
    const ny = schedule({
      recurrence: { weekdays: ['sun', 'wed'], time: '20:00', timeZone: 'America/New_York' },
    });
    expect(describeNights([ny], beforeNySpring, 'America/New_York')).toBe(
      'Raid nights are Sunday and Wednesday at 8:00 PM EDT.',
    );
  });

  it('keeps raid nights in chronological order just before the spring clock change in Berlin', () => {
    // Sat 28 Mar 2026 23:30 CET; Berlin springs forward Sun 29 Mar 02:00 -> 03:00.
    const beforeBerlinSpring = Date.UTC(2026, 2, 28, 22, 30);
    const berlin = schedule({
      recurrence: { weekdays: ['sun', 'wed'], time: '20:00', timeZone: 'Europe/Berlin' },
    });
    expect(describeNights([berlin], beforeBerlinSpring, 'Europe/Berlin')).toMatch(
      /^Raid nights are Sunday and Wednesday at 8:00 PM /,
    );
  });
});

describe('nextNight', () => {
  it('does not skip the spring clock-change day in New York', () => {
    // Sat 7 Mar 2026 23:30 EST (24h later is Mon 9 Mar 00:30 EDT, skipping Sun 8 Mar).
    const beforeNySpring = Date.UTC(2026, 2, 8, 4, 30);
    const nyEvening = schedule({
      recurrence: { weekdays: ['sun'], time: '20:00', timeZone: 'America/New_York' },
    });
    expect(nextNight('sun', nyEvening, beforeNySpring)).toBe(Date.UTC(2026, 2, 9, 0));

    // A Sunday night before the 2 AM jump is still in EST on Sun 8 Mar, not EDT a week later.
    const nyEarly = schedule({
      recurrence: { weekdays: ['sun'], time: '01:00', timeZone: 'America/New_York' },
    });
    expect(nextNight('sun', nyEarly, beforeNySpring)).toBe(Date.UTC(2026, 2, 8, 6));
  });

  it('does not skip the spring clock-change day in Berlin', () => {
    // Sat 28 Mar 2026 23:30 CET (24h later is Mon 30 Mar 00:30 CEST, skipping Sun 29 Mar).
    const beforeBerlinSpring = Date.UTC(2026, 2, 28, 22, 30);
    const berlinEvening = schedule({
      recurrence: { weekdays: ['sun'], time: '20:00', timeZone: 'Europe/Berlin' },
    });
    expect(nextNight('sun', berlinEvening, beforeBerlinSpring)).toBe(Date.UTC(2026, 2, 29, 18));

    const berlinEarly = schedule({
      recurrence: { weekdays: ['sun'], time: '01:00', timeZone: 'Europe/Berlin' },
    });
    expect(nextNight('sun', berlinEarly, beforeBerlinSpring)).toBe(Date.UTC(2026, 2, 29, 0));
  });

  it('handles the autumn clock-change day in New York', () => {
    // New York falls back Sun 1 Nov 2026 02:00 EDT -> 01:00 EST (25-hour day).
    const beforeNyAutumn = Date.UTC(2026, 10, 1, 3, 30); // Sat 31 Oct 23:30 EDT
    const nyEvening = schedule({
      recurrence: { weekdays: ['sun'], time: '20:00', timeZone: 'America/New_York' },
    });
    expect(nextNight('sun', nyEvening, beforeNyAutumn)).toBe(Date.UTC(2026, 10, 2, 1));

    // Early on the 25-hour day after today's raid passed: 24h stepping visits Sun 1 Nov twice
    // and would miss Sun 8 Nov.
    const nyEarly = schedule({
      recurrence: { weekdays: ['sun'], time: '00:15', timeZone: 'America/New_York' },
    });
    const nyAfterEarly = Date.UTC(2026, 10, 1, 4, 30); // Sun 1 Nov 00:30 EDT
    expect(nextNight('sun', nyEarly, nyAfterEarly)).toBe(Date.UTC(2026, 10, 8, 5, 15));

    // Repeated 01:30 picks the first occurrence, then rolls to next week once it passes.
    const nyOverlap = schedule({
      recurrence: { weekdays: ['sun'], time: '01:30', timeZone: 'America/New_York' },
    });
    expect(nextNight('sun', nyOverlap, Date.UTC(2026, 10, 1, 5, 15))).toBe(
      Date.UTC(2026, 10, 1, 5, 30),
    );
    expect(nextNight('sun', nyOverlap, Date.UTC(2026, 10, 1, 5, 45))).toBe(
      Date.UTC(2026, 10, 8, 6, 30),
    );
  });

  it('handles the autumn clock-change day in Berlin', () => {
    // Berlin falls back Sun 25 Oct 2026 03:00 CEST -> 02:00 CET (25-hour day).
    const beforeBerlinAutumn = Date.UTC(2026, 9, 24, 21, 30); // Sat 24 Oct 23:30 CEST
    const berlinEvening = schedule({
      recurrence: { weekdays: ['sun'], time: '20:00', timeZone: 'Europe/Berlin' },
    });
    expect(nextNight('sun', berlinEvening, beforeBerlinAutumn)).toBe(Date.UTC(2026, 9, 25, 19));

    const berlinEarly = schedule({
      recurrence: { weekdays: ['sun'], time: '00:15', timeZone: 'Europe/Berlin' },
    });
    const berlinAfterEarly = Date.UTC(2026, 9, 24, 22, 30); // Sun 25 Oct 00:30 CEST
    // Sun 1 Nov 00:15 CET (UTC+1) = Sat 31 Oct 23:15 UTC.
    expect(nextNight('sun', berlinEarly, berlinAfterEarly)).toBe(Date.UTC(2026, 9, 31, 23, 15));

    const berlinOverlap = schedule({
      recurrence: { weekdays: ['sun'], time: '02:30', timeZone: 'Europe/Berlin' },
    });
    expect(nextNight('sun', berlinOverlap, Date.UTC(2026, 9, 25, 0, 15))).toBe(
      Date.UTC(2026, 9, 25, 0, 30),
    );
    expect(nextNight('sun', berlinOverlap, Date.UTC(2026, 9, 25, 0, 45))).toBe(
      Date.UTC(2026, 10, 1, 1, 30),
    );
  });

  it('matches server recurrence on ordinary days, exact boundaries, and year-end rollovers', () => {
    const cases = [
      // Ordinary winter day, exact raid start (must roll to next week), and 1 ms before.
      { timeZone: 'America/New_York', time: '20:00', now: Date.UTC(2026, 10, 4, 23, 59, 59, 999) },
      { timeZone: 'America/New_York', time: '20:00', now: Date.UTC(2026, 10, 5, 1, 0, 0) },
      { timeZone: 'America/New_York', time: '20:00', now: Date.UTC(2026, 10, 5, 0, 59, 59, 999) },
      // Year-end rollover in both zones (Wed 30 Dec 2026 -> Thu 31 Dec / Fri 1 Jan 2027).
      { timeZone: 'America/New_York', time: '20:00', now: Date.UTC(2026, 11, 31, 4, 30) },
      { timeZone: 'Europe/Berlin', time: '20:00', now: Date.UTC(2026, 11, 30, 22, 30) },
      // Leap-year February rollover (2028-02-28 -> 2028-02-29 -> 2028-03-01).
      { timeZone: 'America/New_York', time: '20:00', now: Date.UTC(2028, 1, 29, 4, 30) },
    ];
    for (const { timeZone, time, now } of cases) {
      for (const weekday of WEEKDAYS) {
        const s = schedule({ recurrence: { weekdays: [weekday], time, timeZone } });
        expect(nextNight(weekday, s, now)).toBe(
          nextOccurrence({ weekdays: [weekday], time, timeZone }, now + 1),
        );
      }
    }
  });
});

describe('describeTimings', () => {
  it('says the shared timings once', () => {
    expect(describeTimings([schedule(), schedule({ id: 's2', name: 'Sunday' })], NOW)).toBe(
      'Signups post 7 days ahead and stay open until leaders set the roster; anyone who hasn’t answered is reminded at 72h and 24h.',
    );
  });

  it('names the schedules when their timings differ', () => {
    const quick = schedule({
      id: 's2',
      name: 'Sunday Onyxia',
      timings: { leadDays: 3, reminderHours: [24], digestHours: 24, lockHours: 1 },
    });
    expect(describeTimings([schedule(), quick], NOW)).toBe(
      'For Raid night, signups post 7 days ahead and stay open until leaders set the roster; anyone who hasn’t answered is reminded at 72h and 24h. ' +
        'For Sunday Onyxia, signups post 3 days ahead and stay open until leaders set the roster; anyone who hasn’t answered is reminded at 24h.',
    );
  });

  it('falls back to the one-off raid timings with no schedule', () => {
    expect(describeTimings([], NOW)).toContain('Signups post 7 days ahead');
  });
});

describe('lockLabel', () => {
  const locks = Date.UTC(2026, 10, 7, 23); // Sat 7 Nov, 6:00 PM EST
  it('says when to sign up by, in the viewer’s zone', () => {
    expect(lockLabel('open', locks, NOW, 'America/New_York')).toBe('sign up by Sat 6:00 PM EST');
  });
  it('says nothing once the roster is due, and locked once approved', () => {
    expect(lockLabel('open', locks, locks + 1, 'UTC')).toBe('');
    expect(lockLabel('locked', locks, locks + 1, 'UTC')).toBe('locked · roster posted');
  });
  it('says nothing without a lock time', () => {
    expect(lockLabel('open', undefined, NOW)).toBe('');
  });
});
