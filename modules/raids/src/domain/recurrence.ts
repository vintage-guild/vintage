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

/** A local date (`YYYY-MM-DD`) inside the start and end dates, and not deleted (`skipDates`). */
function onDate(recurrence: Recurrence, date: string): boolean {
  if (recurrence.startDate && date < recurrence.startDate) return false;
  if (recurrence.endDate && date > recurrence.endDate) return false;
  return !recurrence.skipDates?.includes(date);
}

/** Start times for a recurrence in [from, to), ascending. */
export function occurrences(recurrence: Recurrence, from: number, to: number): number[] {
  const match = TIME.exec(recurrence.time);
  if (!match || from >= to) return [];
  const [hour, minute] = [Number(match[1]), Number(match[2])];
  const days = new Set(recurrence.weekdays);
  const start = wallClock(from, recurrence.timeZone);
  const out: number[] = [];
  // Walk local calendar days, one before `from` to one after `to`, so zone offsets can't skip any.
  const span = Math.ceil((to - from) / DAY_MS) + 2;
  for (let i = -1; i <= span; i++) {
    const date = new Date(Date.UTC(start.year, start.month - 1, start.day + i));
    const weekday = WEEKDAYS[date.getUTCDay()];
    if (!weekday || !days.has(weekday)) continue;
    const dateStr = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
    if (!onDate(recurrence, dateStr)) continue;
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
    if (at >= from && at < to) out.push(at);
  }
  return out;
}

/** Soonest occurrence of a weekly recurrence at or after `from` (epoch ms), or null if invalid. */
export function nextOccurrence(recurrence: Recurrence, from: number): number | null {
  return occurrences(recurrence, from, from + 9 * DAY_MS)[0] ?? null;
}
