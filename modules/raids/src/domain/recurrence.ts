// Turns a weekly schedule into concrete start times. Pure; `guild-kit/zoned` keeps a
// "Tuesday 20:00 America/New_York" raid at 20:00 local across daylight-saving changes.
import { wallClock, zonedTime } from '@vintage/guild-kit/zoned';
import type { Recurrence } from '../contract';

export {
  isTimeZone as isValidTimeZone,
  type WallClock,
  wallClock,
  zonedTime,
} from '@vintage/guild-kit/zoned';

export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

const DAY_MS = 24 * 60 * 60 * 1000;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTime(time: string): boolean {
  return TIME.test(time);
}

function calendarBounds(recurrence: Recurrence, from: number, to: number) {
  const start = wallClock(from, recurrence.timeZone);
  // Compare local calendar days as UTC midnights, then convert each matching time in its zone.
  const today = Date.UTC(start.year, start.month - 1, start.day);
  const first = recurrence.startDate ? Math.max(today, Date.parse(recurrence.startDate)) : today;
  const last = recurrence.endDate ? Date.parse(recurrence.endDate) : Infinity;
  // Even a once-weekly schedule has a candidate within seven days. Each skip can cost a week.
  const weeks = 1 + (recurrence.skipDates?.length ?? 0);
  const limit = Number.isFinite(to) ? to + DAY_MS : first + weeks * 7 * DAY_MS;
  return { first, last: Math.min(last, limit) };
}

/** Start times for a recurrence in [from, to), ascending. */
export function occurrences(recurrence: Recurrence, from: number, to: number): number[] {
  return [...starts(recurrence, from, to)];
}

function* starts(recurrence: Recurrence, from: number, to: number): Generator<number, void> {
  const match = TIME.exec(recurrence.time);
  if (!match || !recurrence.weekdays.length || from >= to) return;
  const [hour, minute] = [Number(match[1]), Number(match[2])];
  const days = new Set(recurrence.weekdays);
  const skipped = new Set(recurrence.skipDates);
  const { first, last } = calendarBounds(recurrence, from, to);
  for (let day = first; day <= last; day += DAY_MS) {
    const date = new Date(day);
    const weekday = WEEKDAYS[date.getUTCDay()];
    if (!weekday || !days.has(weekday)) continue;
    if (skipped.has(date.toISOString().slice(0, 10))) continue;
    const at = zonedTime(
      {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        day: date.getUTCDate(),
        hour,
        minute,
      },
      recurrence.timeZone,
    );
    if (at >= from && at < to) yield at;
  }
}

/** Soonest occurrence of a weekly recurrence at or after `from` (epoch ms), or null if invalid. */
export function nextOccurrence(recurrence: Recurrence, from: number): number | null {
  return starts(recurrence, from, Infinity).next().value ?? null;
}
