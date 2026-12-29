// Wall-clock arithmetic in IANA time zones, on Intl alone: the one rule the server and the
// website share for turning a local date and time into an instant. Imports nothing, so a page can
// load it (`@vintage/guild-kit/zoned`) without the command code or zod.

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60_000;

export interface WallClock {
  year: number;
  /** 1–12, unlike `Date`. */
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The local date and time of an instant in a zone. */
export function wallClock(instant: number, timeZone: string): WallClock {
  const parts = formatter(timeZone).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? Number.NaN);
  return {
    year: part('year'),
    month: part('month'),
    day: part('day'),
    hour: part('hour'),
    minute: part('minute'),
  };
}

const asUtc = (w: WallClock) => Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);

/** Minutes the zone is ahead of UTC at an instant (-240 for New York in summer). */
export function offsetMinutes(instant: number, timeZone: string): number {
  // The wall clock has no seconds, so drop the instant's too.
  return asUtc(wallClock(instant, timeZone)) / MINUTE_MS - Math.floor(instant / MINUTE_MS);
}

/**
 * The instant a local wall-clock time happens in a zone. In the spring-forward gap (a time that
 * doesn't exist) this lands just after the gap; in the fall-back overlap it picks the first one.
 */
export function zonedTime(w: WallClock, timeZone: string): number {
  const wanted = asUtc(w);
  // Zone offsets a day either side cover any transition near this time.
  const candidates = [
    wanted - offsetMinutes(wanted - DAY_MS, timeZone) * MINUTE_MS,
    wanted - offsetMinutes(wanted + DAY_MS, timeZone) * MINUTE_MS,
  ];
  const exact = candidates.filter((at) => sameClock(wallClock(at, timeZone), w));
  // Overlap: both match, take the first. Gap: neither does, take the later (after the jump).
  return exact.length ? Math.min(...exact) : Math.max(...candidates);
}

const sameClock = (a: WallClock, b: WallClock) =>
  a.year === b.year &&
  a.month === b.month &&
  a.day === b.day &&
  a.hour === b.hour &&
  a.minute === b.minute;

/** True when `timeZone` is an IANA zone `Intl` knows. */
export function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}
