// What the home page says about raid nights and signup timings, from the guild's real schedules
// (`schedule-list`), not from copy: change a schedule and the sentence follows.
import { wallClock, zonedTime } from '@vintage/guild-kit/zoned';
import {
  DEFAULT_TIMINGS,
  localDateOf,
  type Schedule,
  type ScheduleTimings,
  WEEKDAYS,
  type Weekday,
} from '@vintage/raids/contract';

/** The next start of a schedule's night on `weekday`, after `now`. */
export function nextNight(weekday: Weekday, schedule: Schedule, now: number): number {
  const { time, timeZone } = schedule.recurrence;
  const [hour = 0, minute = 0] = time.split(':').map(Number);
  const today = wallClock(now, timeZone);
  for (let i = 0; i < 8; i++) {
    const date = new Date(Date.UTC(today.year, today.month - 1, today.day + i));
    if (WEEKDAYS[date.getUTCDay()] !== weekday) continue;
    const at = zonedTime(
      {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        day: date.getUTCDate(),
        hour,
        minute,
      },
      timeZone,
    );
    if (at > now) return at;
  }
  return now;
}

/** A schedule still making raids: no end date, or one that hasn't passed in its own zone. */
const running = (s: Schedule, now: number) =>
  !s.recurrence.endDate || s.recurrence.endDate >= localDateOf(now, s.recurrence.timeZone);

const list = (items: string[]) =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

/**
 * "Raid nights are Tuesday and Wednesday at 8:00 PM CST.", in the viewer's zone (the weekday
 * follows the zone too: 8 pm in New York is early Friday in London). Null without schedules.
 */
export function describeNights(
  schedules: readonly Schedule[],
  now: number,
  timeZone?: string,
): string | null {
  const nights = schedules
    .filter((s) => running(s, now))
    .flatMap((s) => s.recurrence.weekdays.map((w) => nextNight(w, s, now)))
    .sort((a, b) => a - b);
  if (nights.length === 0) return null;
  const zone = timeZone ? { timeZone } : {};
  const byTime = new Map<string, string[]>();
  for (const at of nights) {
    const time = new Date(at).toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
      ...zone,
    });
    const day = new Date(at).toLocaleDateString(undefined, { weekday: 'long', ...zone });
    const days = byTime.get(time) ?? [];
    if (!days.includes(day)) days.push(day);
    byTime.set(time, days);
  }
  const parts = [...byTime].map(([time, days]) => `${list(days)} at ${time}`);
  return `Raid nights are ${list(parts)}.`;
}

const timingsSentence = (t: ScheduleTimings) =>
  `signups post ${t.leadDays} day${t.leadDays === 1 ? '' : 's'} ahead and stay open until ` +
  'leaders set the roster' +
  (t.reminderHours.length > 0
    ? `; anyone who hasn’t answered is reminded at ${t.reminderHours.map((h) => `${h}h`).join(' and ')}`
    : '');

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * When signups post and remind, from the timings of the schedules still running. Schedules that share
 * timings share a sentence; with none, the timings one-off raids use.
 */
export function describeTimings(schedules: readonly Schedule[], now: number): string {
  const active = schedules.filter((s) => running(s, now));
  if (active.length === 0) return `${capitalize(timingsSentence(DEFAULT_TIMINGS))}.`;
  const groups = new Map<string, { timings: ScheduleTimings; names: string[] }>();
  for (const s of active) {
    const key = JSON.stringify(s.timings);
    const group = groups.get(key) ?? { timings: s.timings, names: [] };
    group.names.push(s.name);
    groups.set(key, group);
  }
  if (groups.size === 1) {
    const [only] = groups.values();
    return `${capitalize(timingsSentence(only!.timings))}.`;
  }
  return [...groups.values()]
    .map((g) => `For ${list(g.names)}, ${timingsSentence(g.timings)}.`)
    .join(' ');
}

/**
 * The note after the next raid's time: "sign up by Sat 6:00 PM EST" (`raid-list`'s `locksAt`,
 * when the roster is due), "locked · roster posted" once a leader approves it, and nothing once
 * the roster is due but not set yet, or without a due time (an older server).
 */
export function lockLabel(
  status: string,
  locksAt: number | undefined,
  now: number,
  timeZone?: string,
  /** Opt-out attendance: everyone's in, so the note asks only who's out. */
  optOut = false,
): string {
  if (status === 'locked') return 'locked · roster posted';
  if (locksAt === undefined || now >= locksAt) return '';
  const zone = timeZone ? { timeZone } : {};
  const at = new Date(locksAt);
  const day = at.toLocaleDateString(undefined, { weekday: 'short', ...zone });
  const time = at.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
    ...zone,
  });
  return optOut ? `out? say so by ${day} ${time}` : `sign up by ${day} ${time}`;
}

/** The guild's attendance mode from `coordinator-attendance-get`; `signup` when unreadable. */
export function attendanceOf(result: {
  success: boolean;
  data?: { attendance: string } | null;
}): string {
  return (result.success && result.data?.attendance) || 'signup';
}
