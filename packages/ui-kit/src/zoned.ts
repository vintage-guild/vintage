// Wall-clock times for pages, by the server's rule (`@vintage/guild-kit/zoned`). Raids are stored
// as instants and schedules as a local time in the guild's zone; these turn one into the other and
// group instants by the day a viewer sees them on. Months count from 0 here and from 1 in
// guild-kit: `wallClock` and `zonedInstant` are the only places that convert.
import * as zoned from '@vintage/guild-kit/zoned';

export { isTimeZone, offsetMinutes } from '@vintage/guild-kit/zoned';

/** Format display fields in the viewer's zone, falling back to browser time if unsupported. */
export function formatZoned(
  ms: number,
  timeZone: string | undefined,
  options: Intl.DateTimeFormatOptions,
): string {
  const date = new Date(ms);
  if (timeZone) {
    try {
      return date.toLocaleString(undefined, { ...options, timeZone });
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  return date.toLocaleString(undefined, options);
}

export type WallWeekday = 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat';

export interface WallClock {
  year: number;
  /** 0–11, like `Date`. */
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: WallWeekday;
}

const WEEKDAYS: readonly WallWeekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** Year, month, day, hour, minute, and weekday of an instant as a zone's wall clock shows it. */
export function wallClock(ms: number, timeZone: string): WallClock {
  const w = zoned.wallClock(ms, timeZone);
  const month = w.month - 1;
  const weekday = WEEKDAYS[new Date(Date.UTC(w.year, month, w.day)).getUTCDay()] as WallWeekday;
  return { ...w, month, weekday };
}

/**
 * The instant a zone's wall clock reads the given date and time. `month` is 0–11. A time the clock
 * skips lands just after the jump; one that happens twice is the first.
 */
export function zonedInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): number {
  return zoned.zonedTime({ year, month: month + 1, day, hour, minute }, timeZone);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** `2026-11-04`: the day an instant falls on in a zone, for grouping and `<time datetime>`. */
export function dayKey(ms: number, timeZone: string): string {
  const w = wallClock(ms, timeZone);
  return `${w.year}-${pad(w.month + 1)}-${pad(w.day)}`;
}

/** `20:00`: an instant's wall-clock time in a zone, as `<input type="time">` reads it. */
export function timeOfDay(ms: number, timeZone: string): string {
  const w = wallClock(ms, timeZone);
  return `${pad(w.hour)}:${pad(w.minute)}`;
}

/**
 * The instant for a `YYYY-MM-DD` date and `HH:MM` time in a zone, or null if either is malformed
 * or impossible (30 February, 24:00).
 */
export function instantFromInputs(date: string, time: string, timeZone: string): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!d || !t) return null;
  const [year, month, day] = [Number(d[1]), Number(d[2]) - 1, Number(d[3])];
  // `Date` rolls an impossible day over into the next month, and reads years 0–99 as 1900–1999.
  const real = new Date(Date.UTC(year, month, day));
  if (real.getUTCFullYear() !== year || real.getUTCMonth() !== month || real.getUTCDate() !== day) {
    return null;
  }
  return zonedInstant(year, month, day, Number(t[1]), Number(t[2]), timeZone);
}

/** The zone the browser runs in. */
export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** Day grouping needs a supported zone even before any date labels are drawn. */
export function viewerTimeZone(timeZone: string): string {
  return timeZone && zoned.isTimeZone(timeZone) ? timeZone : browserTimeZone();
}
