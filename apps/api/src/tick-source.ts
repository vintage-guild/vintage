// The coordinator's read path over the module stores. Pure over ports, so Convex (stores.ts) and
// the in-memory JTBD host read the same way.
import type {
  CoordinatorStore,
  TickAway,
  TickMember,
  TickRecorded,
  TickSource,
  TickState,
  TickUsuallyLate,
} from '@vintage/coordinator/commands';
import {
  PLAN_POST_EVENT_ID,
  planLookback,
  SUMMARY_WINDOW_MS,
  WEEK_POST_EVENT_ID,
} from '@vintage/coordinator/contract';
import type { IdentityStore } from '@vintage/identity/commands';
import { bisWinsAt, type LootStore } from '@vintage/loot/commands';
import type { RaidsStore } from '@vintage/raids/commands';
import {
  type Absence,
  accessOf,
  DEFAULT_TIMINGS,
  onDiscord,
  type RaidAttendance,
  type RaidEvent,
  resolveAbsenceCoverage,
  type Signup,
  type Weekday,
} from '@vintage/raids/contract';

/** How far ahead the coordinator looks; longer than any schedule's lead window (28 days max). */
export const LOOKAHEAD_MS = 29 * 24 * 60 * 60 * 1000;

// Export timestamps can precede commit. Keep checking records near the posting tick
// in case the export was still in flight when that tick read the previous record.
const SUMMARY_OVERLAP_MS = 30_000;

/**
 * A recorded raid's attendance for its summary post: who came, and who stood by and was credited
 * for it (#222), apart.
 */
export function cameAndStoodBy(attendance: Pick<RaidAttendance, 'name' | 'stoodBy'>[]): {
  attended: string[];
  stoodBy: string[];
} {
  const attended: string[] = [];
  const seenAttended = new Set<string>();
  for (const a of attendance) {
    if (!a.stoodBy && !seenAttended.has(a.name)) {
      seenAttended.add(a.name);
      attended.push(a.name);
    }
  }
  const stoodBy: string[] = [];
  const seenStoodBy = new Set<string>();
  for (const a of attendance) {
    if (a.stoodBy && !seenAttended.has(a.name) && !seenStoodBy.has(a.name)) {
      seenStoodBy.add(a.name);
      stoodBy.push(a.name);
    }
  }
  return { attended, stoodBy };
}

const WEEKDAY_PLURAL: Record<Weekday, string> = {
  sun: 'Sundays',
  mon: 'Mondays',
  tue: 'Tuesdays',
  wed: 'Wednesdays',
  thu: 'Thursdays',
  fri: 'Fridays',
  sat: 'Saturdays',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function shortDate(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${MONTHS[Number(m) - 1] ?? m} ${Number(d)}`;
}

function absenceSummary(absence: Absence): string {
  if (absence.kind === 'dates' && absence.from && absence.to) {
    return absence.from === absence.to
      ? shortDate(absence.from)
      : `${shortDate(absence.from)} to ${shortDate(absence.to)}`;
  }
  const days = (absence.nights ?? [])
    .filter((n) => n.type === 'away')
    .map((n) => WEEKDAY_PLURAL[n.day]);
  return days.length ? days.join(', ') : 'weekly';
}

function eventAbsences(
  event: RaidEvent,
  signups: readonly Signup[],
  members: readonly TickMember[],
  absencesByMember: ReadonlyMap<string, Absence[]>,
): { away: TickAway[]; usuallyLate: TickUsuallyLate[] } {
  // Absences apply to guild raids only (absences.plan.md Â§4).
  if (accessOf(event) !== 'guild') return { away: [], usuallyLate: [] };
  const answered = new Set(signups.map((s) => s.memberId));
  const away: TickAway[] = [];
  const usuallyLate: TickUsuallyLate[] = [];
  for (const m of members) {
    if (answered.has(m.memberId)) continue;
    const list = absencesByMember.get(m.memberId);
    if (!list?.length) continue;
    const { coverage, absence } = resolveAbsenceCoverage(list, event.startsAt);
    if (coverage === 'away' && absence) {
      away.push({
        memberId: m.memberId,
        displayName: m.displayName,
        reason: absence.reason,
        summary: absenceSummary(absence),
      });
    } else if (coverage && coverage !== 'away') {
      usuallyLate.push({
        memberId: m.memberId,
        displayName: m.displayName,
        lateMinutes: coverage.lateMinutes,
      });
    }
  }
  away.sort((a, b) => a.displayName.localeCompare(b.displayName));
  usuallyLate.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return { away, usuallyLate };
}

export function createTickSource(stores: {
  raids: RaidsStore;
  identity: IdentityStore;
  coordinator: CoordinatorStore;
  loot: Pick<LootStore, 'listDrops' | 'listTiers' | 'listGargulAwards' | 'listItems'>;
}) {
  const { raids, identity, coordinator, loot } = stores;
  async function recordings(guildId: string, done: RaidEvent[], actions: TickState['actions']) {
    const out: TickRecorded[] = [];
    for (const event of done) {
      const records = await raids.listRecords(guildId, event.id);
      if (records.length === 0) continue;
      const latestRecordedAt = Math.max(...records.map((r) => r.recordedAt));
      const summary = actions.find(
        (a) => a.eventId === event.id && a.rule === 'raid-summary' && a.status === 'sent',
      );
      if (
        summary?.renderHash &&
        summary.discordMessageId &&
        Math.max(latestRecordedAt, event.updatedAt ?? 0) < summary.claimedAt - SUMMARY_OVERLAP_MS
      )
        continue;
      const [attendance, drops] = await Promise.all([
        raids.listAttendance(guildId, event.id),
        loot.listDrops(guildId, event.id),
      ]);
      out.push({
        tick: { event, timings: DEFAULT_TIMINGS, signups: [] },
        record: records[0]!,
        records,
        ...cameAndStoodBy(attendance),
        drops: drops.map(({ itemId, itemName, count, looter }) => ({
          itemId,
          itemName,
          count,
          looter,
        })),
      });
    }
    return out;
  }
  async function visibleRaids(guildId: string, now: number, eventId?: string) {
    const listed = await raids.listEvents(guildId, {
      from: now,
      to: now + LOOKAHEAD_MS,
      statuses: ['open', 'locked', 'cancelled'],
    });
    const upcoming = eventId ? listed.filter((e) => e.id === eventId) : listed;
    const schedules = upcoming.some((e) => e.scheduleId) ? await raids.listSchedules(guildId) : [];
    const timings = new Map(schedules.map((s) => [s.id, s.timings]));
    const timingsOf = (event: RaidEvent) =>
      (event.scheduleId && timings.get(event.scheduleId)) || DEFAULT_TIMINGS;
    const visible = upcoming.filter((e) => onDiscord(e, timingsOf(e), now));
    const events = visible.filter((e) => e.status !== 'cancelled');
    const cancelled = visible.filter((e) => e.status === 'cancelled');
    return { events, cancelled, timingsOf };
  }

  async function loadData(
    guildId: string,
    now: number,
    status?: { eventId?: string },
  ): Promise<Omit<TickState, 'config'>> {
    const { events, cancelled, timingsOf } = await visibleRaids(guildId, now, status?.eventId);
    if (status && !events.length) return { guildId, events: [], members: [], actions: [] };
    const [membersRaw, activeAbsences] = await Promise.all([
      identity.listMembers(guildId),
      raids.listAbsences(guildId, { activeOnly: true }),
    ]);
    const members: TickMember[] = membersRaw.map((m) => ({
      memberId: m.id,
      discordId: m.discordId,
      displayName: m.displayName,
      rank: m.rank,
      tier: m.tier,
      dmOptOut: m.prefs.dmOptOut,
    }));
    const absencesByMember = new Map<string, Absence[]>();
    for (const a of activeAbsences) {
      const list = absencesByMember.get(a.memberId) ?? [];
      list.push(a);
      absencesByMember.set(a.memberId, list);
    }
    const toTick = async (event: RaidEvent) => {
      const signups = await raids.listSignups(guildId, event.id);
      return {
        event,
        timings: timingsOf(event),
        signups,
        ...eventAbsences(event, signups, members, absencesByMember),
      };
    };
    const ticks = await Promise.all(events.map(toTick));
    const liveEventIds = events.map((e) => e.id);
    // Status plans upcoming raids only. It never renders summaries or weekly posts.
    if (status) {
      const [actions, announced] = await Promise.all([
        coordinator.listActions(guildId, { eventIds: liveEventIds }),
        coordinator.listAnnouncedState?.(guildId, liveEventIds) ?? [],
      ]);
      return { guildId, events: ticks, members, actions, announced };
    }
    const completed = await raids.listEvents(guildId, {
      from: now - SUMMARY_WINDOW_MS,
      to: now,
      statuses: ['completed'],
    });
    // The week and plan posts' rows too: a tick can't list actions itself, so it reads them here.
    const eventIds = [
      ...[...events, ...cancelled, ...completed].map((e) => e.id),
      WEEK_POST_EVENT_ID,
      PLAN_POST_EVENT_ID,
    ];
    const [actions, announced, plans] = await Promise.all([
      coordinator.listActions(guildId, { eventIds }),
      liveEventIds.length && coordinator.listAnnouncedState
        ? coordinator.listAnnouncedState(guildId, liveEventIds)
        : Promise.resolve([]),
      coordinator.listWeeklyPlans(guildId, { from: planLookback(now) }),
    ]);
    return {
      guildId,
      events: ticks,
      // A cancelled raid needs no signups or timings, only its id for the action log.
      cancelled: cancelled.map((event) => ({ event, timings: DEFAULT_TIMINGS, signups: [] })),
      recorded: await recordings(guildId, completed, actions),
      completed,
      members,
      actions,
      announced,
      plans,
    };
  }
  const load: TickSource['load'] = async (guildId, now, config, status) => ({
    config: config ?? (await coordinator.getConfig(guildId)),
    ...(await loadData(guildId, now, status)),
  });
  return {
    loadData,
    load,
    bisSlots: (guildId: string, at: number) => bisWinsAt({ loot }, guildId, at),
  };
}
