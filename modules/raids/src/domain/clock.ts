// The guild's clock and usual raid time: the first schedule with no end date's zone and start
// time, else the first schedule's (when every one has ended), else the fallbacks. Pure, shared across
// raids commands, apps/api (Discord), and apps/web.
import type { Schedule } from '../contract';

/** The guild's clock when no schedule names one and the host gives no default (Vintage's). */
export const FALLBACK_TIME_ZONE = 'America/Chicago';
/** The usual start time when no schedule names one. */
export const FALLBACK_RAID_TIME = '20:00';

const TIME_24H = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface GuildClock {
  /** IANA zone, e.g. `America/New_York`. */
  zone: string;
  /** The guild's usual start time, `HH:MM` (24h). */
  time: string;
}

/**
 * Resolve the guild's clock from its schedules: the first with no end date, else the first,
 * else fallbacks (`fallbackZone`, the deployment's default zone, and `20:00`).
 */
export function resolveGuildClock(
  schedules: readonly Pick<Schedule, 'recurrence'>[],
  fallbackZone: string = FALLBACK_TIME_ZONE,
): GuildClock {
  const schedule = schedules.find((s) => !s.recurrence.endDate) ?? schedules[0];
  const time = schedule?.recurrence.time ?? '';
  return {
    zone: schedule?.recurrence.timeZone ?? fallbackZone,
    time: TIME_24H.test(time) ? time : FALLBACK_RAID_TIME,
  };
}
