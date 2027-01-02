// The coordinator's read path over the module stores. Pure over ports, so Convex (stores.ts) and
// the in-memory JTBD host read the same way.
import {
  type CoordinatorStore,
  loadRecap,
  type RecapLogs,
  type RecapReads,
  type TickAway,
  type TickMember,
  type TickRecorded,
  type TickSource,
  type TickState,
  type TickUsuallyLate,
} from '@vintage/coordinator/commands';
import {
  PLAN_POST_EVENT_ID,
  planLookback,
  RECAP_EVENT_ID,
  SUMMARY_WINDOW_MS,
  WEEK_POST_EVENT_ID,
} from '@vintage/coordinator/contract';
import type { IdentityStore } from '@vintage/identity/commands';
import type { LogsStore } from '@vintage/logs/commands';
import { logReportUrl } from '@vintage/logs/contract';
import { bisWinsAt, itemFacts, type LootPeople, type LootStore } from '@vintage/loot/commands';
import { firstKillsNamed, type ProgressStore } from '@vintage/progress/commands';
import { raidsFor } from '@vintage/progress/contract';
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
import type { GameFlavor } from '@vintage/wow-data';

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

type RecapLogsStore = Pick<LogsStore, 'listReports' | 'listFirstKills' | 'listBestParses'>;

/** The guild's Warcraft Logs reports in a range, with what the recap needs to read them. */
export async function recapLogs(
  logs: RecapLogsStore,
  guildId: string,
  range: { from: number; to: number },
  flavor?: GameFlavor,
): Promise<RecapLogs> {
  const [reports, kills] = await Promise.all([
    logs.listReports(guildId, range),
    logs.listFirstKills(guildId),
  ]);
  const raids = raidsFor(flavor);
  return {
    reports,
    firstKills: kills.flatMap((kill) => {
      const raid = raids.find((r) => r.id === kill.raidId);
      const boss = raid?.bosses.find((b) => b.id === kill.bossId);
      return raid && boss ? [{ ...kill, raid: raid.name, boss: boss.name }] : [];
    }),
    raids: raids.map((r) => ({
      id: r.id,
      name: r.name,
      bosses: r.bosses.map(({ id, name }) => ({ id, name })),
    })),
    url: (code, fight) => logReportUrl(code, flavor, fight),
    bestParses: (names, before) => logs.listBestParses(guildId, names, before),
  };
}

export function createTickSource(stores: {
  raids: RaidsStore;
  identity: IdentityStore;
  coordinator: CoordinatorStore;
  loot: Pick<LootStore, 'listDrops' | 'listTiers' | 'listGargulAwards' | 'listItems'>;
  /** For the weekly recap: whose character won, and the guild's first kills. Absent: no recap. */
  recap?: {
    people: LootPeople;
    progress: Pick<ProgressStore, 'listKills'>;
    logs?: RecapLogsStore;
    gameFlavor?: GameFlavor;
    leftOut?: RecapReads['leftOut'];
  };
}) {
  const { raids, identity, coordinator, loot } = stores;
  const extra = stores.recap;
  const logs = extra?.logs;
  const recapReads: RecapReads | null = extra
    ? {
        ...(logs
          ? { logs: (guildId, range) => recapLogs(logs, guildId, range, extra.gameFlavor) }
          : {}),
        leftOut: extra.leftOut,
        raids,
        members: (guildId) => identity.listMembers(guildId),
        characters: (guildId) => extra.people.listCharacters(guildId),
        awards: (guildId, range) => loot.listGargulAwards(guildId, range),
        firstKills: async (guildId) =>
          firstKillsNamed(await extra.progress.listKills(guildId), extra.gameFlavor),
        items: (guildId, itemIds) => itemFacts({ loot }, guildId, itemIds),
      }
    : null;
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
    // The week, plan, and recap posts' rows too: a tick can't list actions itself, so it reads them here.
    const eventIds = [
      ...[...events, ...cancelled, ...completed].map((e) => e.id),
      WEEK_POST_EVENT_ID,
      PLAN_POST_EVENT_ID,
      RECAP_EVENT_ID,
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
    ...(recapReads
      ? {
          recap: (guildId: string, range: { from: number; to: number }, now: number) =>
            loadRecap(recapReads, guildId, range, now),
        }
      : {}),
  };
}
