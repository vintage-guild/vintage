import { accessOf, type RaidEvent } from '@vintage/raids/contract';
import type { CalendarRaid } from '@vintage/ui-kit/elements/calendar-shared';

/** One row of `raid-list`, as far as the calendars read it. */
export interface RaidListRow {
  event: RaidEvent;
  counts?: Record<'accepted' | 'late' | 'tentative' | 'bench' | 'declined', number>;
  /** Whether Vintage has posted its signup on Discord, and when it will (null: a one-off). */
  posted?: boolean;
  postsAt?: number | null;
}

/** A `raid-list` row as the calendar desk reads it. */
export function calendarRaid({ event, counts, posted, postsAt }: RaidListRow): CalendarRaid {
  return {
    id: event.id,
    scheduleId: event.scheduleId,
    name: event.name,
    instance: event.instance,
    kind: event.kind,
    access: accessOf(event),
    size: event.size,
    raidTypeId: event.raidTypeId ?? null,
    parts: event.parts ?? null,
    difficulty: event.difficulty ?? null,
    keystoneLevel: event.keystoneLevel ?? null,
    roleTargets: event.roleTargets,
    startsAt: event.startsAt,
    durationMinutes: event.durationMinutes,
    status: event.status,
    notes: event.notes ?? null,
    counts: counts
      ? {
          accepted: counts.accepted,
          late: counts.late,
          tentative: counts.tentative,
          bench: counts.bench,
        }
      : null,
    posted,
    postsAt,
  };
}

/** Half a day either side covers every zone's midnight (UTC−12 to UTC+14). */
const ZONE_SLACK_MS = 14 * 3_600_000;

/**
 * The `raid-list` window for a month (`YYYY-MM`): its first to its last day, wide enough for
 * any zone, so a raid on the 1st late at night in the viewer's zone is still read.
 */
export function monthWindow(month: string): { from: number; to: number } {
  const [year, mon] = month.split('-').map(Number) as [number, number];
  return {
    from: Date.UTC(year, mon - 1, 1) - ZONE_SLACK_MS,
    to: Date.UTC(year, mon, 1) + ZONE_SLACK_MS,
  };
}
