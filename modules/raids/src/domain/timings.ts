// When a raid's roster is due. Pure: the raid's schedule (or the one-off defaults) decides.
import { DEFAULT_TIMINGS, type RaidEvent, type Schedule, type ScheduleTimings } from '../contract';

const HOUR_MS = 60 * 60 * 1000;

/** The timings that apply to a raid: its schedule's, or the defaults for a one-off. */
export function timingsFor(schedule: Schedule | null): ScheduleTimings {
  return schedule?.timings ?? DEFAULT_TIMINGS;
}

/**
 * When the roster is due: `lockHours` before the start (the name is from when signups locked
 * then). Reminders stop and the leads are nudged to approve; approving is what locks a raid.
 */
export function locksAt(event: Pick<RaidEvent, 'startsAt'>, timings: ScheduleTimings): number {
  return event.startsAt - timings.lockHours * HOUR_MS;
}

/**
 * When the coordinator posts a raid's signup on Discord: a recurring event's raid `leadDays`
 * before it starts, the same rule as `onDiscord`. Null for a one-off, which is posted at once.
 */
export function postsAt(
  event: Pick<RaidEvent, 'scheduleId' | 'startsAt'>,
  timings: ScheduleTimings,
): number | null {
  return event.scheduleId ? event.startsAt - timings.leadDays * 24 * HOUR_MS : null;
}
