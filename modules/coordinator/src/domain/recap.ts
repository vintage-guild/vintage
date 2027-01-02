// The weekly raid recap: its week, and what happened in it, read from the other modules through
// `RecapReads`. How it looks in Discord is `recap-post.ts`; the site has a page for it.
import {
  FALLBACK_TIME_ZONE,
  groupRuns,
  instanceLabel,
  kindOf,
  type RaidAttendance,
  type RaidEvent,
  type RaidGroup,
  type RaidRecord,
  type RecordBosses,
  type Signup,
  subRaidOfGroup,
} from '@vintage/raids/contract';
import type { CoordinatorConfig } from '../contract';
import type {
  RecapData,
  RecapFirstKill,
  RecapHighlights,
  RecapKill,
  RecapLesson,
  RecapLogs,
  RecapMissing,
  RecapPerson,
  RecapRaid,
  RecapReads,
  RecapRun,
  RecapStandout,
  RecapWin,
} from '../store';
import { runsWhole, subRaidTitle } from './kind-words';
import {
  addDays,
  livePlanWeek,
  type PlanClock,
  type PlanWeek,
  planWeek,
  weekLabel,
} from './plan-post';
import { type LoggedRun, type LogRun, matchLogs, nameKey } from './recap-logs';
import { LAST_WEEK_MS, parsesOf, takeawaysFrom } from './recap-takeaways';

const HOUR = 60 * 60 * 1000;
/** How long before the recap its draft goes to the leads channel. */
export const RECAP_DRAFT_LEAD_MS = 24 * HOUR;
/** How long after its post time a recap still picks up late exports and corrections. */
export const RECAP_EDIT_MS = 48 * HOUR;
/** A raid can pull this long before its planned start. */
const EARLY_MS = HOUR;
/** Loot handed out this long after a raid's planned end is still that raid's. */
const LOOT_GRACE_MS = 3 * HOUR;
/** The last boss's loot is shared out within this long. */
const SHARE_OUT_MS = 15 * 60_000;
/** Raids with a scene on the site (`apps/web/public/art`), and a portrait of each boss. */
export const RECAP_ART: ReadonlySet<string> = new Set([
  'barrow-deeps',
  'hyjal-summit',
  'onyxias-lair',
]);

/** The main raid leads the recap, whatever day the others were on. */
const LEAD_RAID = 'hyjal-summit';

/** One week's recap: named by its post day, covering the seven days before its post time. */
export interface RecapWeek {
  /** The post day, `YYYY-MM-DD`. */
  week: string;
  from: number;
  postsAt: number;
  /** When the next one is due; this one can still go out until then. */
  endsAt: number;
}

export const recapClock = (
  config: Pick<CoordinatorConfig, 'recapPostDay' | 'recapPostTime' | 'recapPostTimeZone'>,
  fallbackZone: string = FALLBACK_TIME_ZONE,
): PlanClock => ({
  day: config.recapPostDay,
  time: config.recapPostTime,
  zone: config.recapPostTimeZone ?? fallbackZone,
});

const recapWeek = (week: PlanWeek, clock: PlanClock): RecapWeek => ({
  week: week.week,
  from: planWeek(addDays(week.week, -7), clock).startsAt,
  postsAt: week.startsAt,
  endsAt: week.endsAt,
});

/** The recap whose post time came last, and the one after it. */
export function recapWeeks(now: number, clock: PlanClock): { last: RecapWeek; next: RecapWeek } {
  const live = livePlanWeek(now, clock);
  return {
    last: recapWeek(live, clock),
    next: recapWeek(planWeek(addDays(live.week, 7), clock), clock),
  };
}

const WEEK_MS = 7 * 24 * HOUR;
/** The post day of the next recap, or of any before it. */
export const isWeekBy = (week: string, next: string) => {
  const apart = Date.parse(next) - Date.parse(week);
  return apart >= 0 && apart % WEEK_MS === 0;
};

/** The recap posted on `week`, once its draft is out; null for any other day. */
export function openRecapWeek(week: string, now: number, clock: PlanClock): RecapWeek | null {
  if (!isWeekBy(week, recapWeeks(now, clock).next.week)) return null;
  const open = recapWeekOn(week, clock);
  return now >= open.postsAt - RECAP_DRAFT_LEAD_MS ? open : null;
}

/** The recap posted on `week` (`YYYY-MM-DD`). */
export const recapWeekOn = (week: string, clock: PlanClock): RecapWeek =>
  recapWeek(planWeek(week, clock), clock);

/** "Dec 24 to 31", or "Dec 31 to Jan 7". */
export function recapDates({ week }: Pick<RecapWeek, 'week'>): string {
  const from = weekLabel(addDays(week, -7));
  const to = weekLabel(week);
  const [fromMonth] = from.split(' ');
  const [toMonth, toDay] = to.split(' ');
  return `${from} to ${fromMonth === toMonth ? toDay : to}`;
}

/** The parts a raid was meant to run in: null is everyone together. */
function runsOf(event: RaidEvent): (number | null)[] {
  if (!event.subRaidCount) return [null];
  const halves = Array.from({ length: event.subRaidCount }, (_, i) => i + 1);
  return runsWhole(event) ? [null, ...halves] : halves;
}

function placeOf(event: RaidEvent, subRaid: number | null): string {
  const here = event.parts?.filter((p) => (subRaid === null ? p.groups === 1 : p.groups > 1));
  if (here?.length) return here.map((p) => p.name).join(', ');
  return instanceLabel(event) || event.name;
}

/** "Onyxia's Lair" → `onyxias-lair`, as progress and the site's art name raids. */
const slugOf = (place: string) =>
  place
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const slugsOf = (place: string) => place.split(', ').map(slugOf);

interface RaidRows {
  event: RaidEvent;
  records: RaidRecord[];
  attendance: RaidAttendance[];
  signups: Signup[];
}

/** One raid or half that has results: an officer's export, else what the logs say. */
interface ResultRun {
  subRaid: number | null;
  /** The raid's name, when it wasn't on the event. */
  extra: string | null;
  bosses: RecordBosses | null;
  team: { name: string; class: string | null; memberId: string | null }[];
  logUrl: string | null;
  unlogged: boolean;
  highlights: RecapHighlights;
  lessons: RecapLesson[];
  standouts: RecapStandout[];
}

/** The raid, or the halves, no export covers. One export of everyone covers a split raid. */
function unrecorded(event: RaidEvent, records: readonly RaidRecord[]): (number | null)[] {
  const recorded = new Set(records.map((r) => r.subRaid ?? null));
  const expected = runsOf(event);
  if (recorded.has(null) && !expected.includes(null)) return [];
  return expected.filter((run) => !recorded.has(run));
}

const isComing = (s: Signup) => s.status === 'accepted' || s.status === 'late';

/** Who the groups put in one half. */
const drawnFor = (event: RaidEvent, signups: readonly Signup[], half: number): Signup[] =>
  signups.filter(
    (s) =>
      isComing(s) &&
      s.group !== null &&
      subRaidOfGroup(s.group, event.size ?? 0, event.subRaidCount) === half,
  );

/** Who was meant to be in a raid or half: those in a group, or everyone coming before there are any. */
function expectedIn(event: RaidEvent, signups: readonly Signup[], half: number | null): Signup[] {
  if (half !== null) return drawnFor(event, signups, half);
  const coming = signups.filter(isComing);
  const grouped = coming.filter((s) => s.group !== null);
  return grouped.length ? grouped : coming;
}

const NO_HIGHLIGHTS: RecapHighlights = { lines: [], times: [], parses: [] };

/**
 * The raid, or the halves of a split one, that nobody exported or logged, once the night is known
 * to have happened: another part of it has results, or loot was handed out.
 */
function unloggedRuns(
  { event, records, signups }: RaidRows,
  results: readonly ResultRun[],
  lootTimes: readonly number[],
  now: number,
): ResultRun[] {
  const endsAt = event.startsAt + event.durationMinutes * 60_000;
  const looted = lootTimes.some((at) => at >= event.startsAt && at <= endsAt + LOOT_GRACE_MS);
  if (endsAt > now || !(results.length || looted)) return [];
  const found = new Set(results.filter((r) => r.extra === null).map((r) => r.subRaid));
  // Someone who switched halves is in the one that has them.
  const elsewhere = new Set(
    results.filter((r) => r.subRaid !== null).flatMap((r) => r.team.map((p) => nameKey(p.name))),
  );
  return (
    unrecorded(event, records)
      // A stop everyone makes before splitting up may have been skipped.
      .filter((half) => half !== null || !event.subRaidCount)
      .filter((half) => !found.has(half))
      .map((half) => ({
        subRaid: half,
        extra: null,
        bosses: null,
        team: expectedIn(event, signups, half)
          .filter((s) => !elsewhere.has(nameKey(s.characterName)))
          .map((s) => ({ name: s.characterName, class: s.class, memberId: s.memberId })),
        logUrl: null,
        unlogged: true,
        highlights: NO_HIGHLIGHTS,
        lessons: [],
        standouts: [],
      }))
  );
}

/**
 * What to look for in the logs: every run of a raid, with who its export or signups had in it, and
 * every other raid, in case the same people stopped there that night.
 */
function logRunsOf(
  { event, records, attendance, signups }: RaidRows,
  all: RecapLogs['raids'],
): LogRun[] {
  const recorded = records.map((r) => r.subRaid ?? null);
  const membersOf = (subRaid: number | null) => {
    if (recorded.includes(subRaid)) {
      return attendance.filter((a) => (a.subRaid ?? null) === subRaid).map((a) => a.memberId);
    }
    const coming = signups.filter(isComing);
    const theirs = subRaid === null ? coming : drawnFor(event, coming, subRaid);
    // Before the halves are drawn up, either could be anyone who signed up.
    return (theirs.length ? theirs : coming).map((s) => s.memberId);
  };
  const night = {
    eventId: event.id,
    from: event.startsAt - EARLY_MS,
    to: event.startsAt + event.durationMinutes * 60_000 + LOOT_GRACE_MS,
  };
  const planned = [...recorded, ...unrecorded(event, records)].map((subRaid) => ({
    ...night,
    subRaid,
    extra: null,
    raidIds: slugsOf(placeOf(event, subRaid)),
    memberIds: new Set(membersOf(subRaid).filter((id) => id !== null)),
  }));
  const everyone = new Set(planned.flatMap((run) => [...run.memberIds]));
  const visited = new Set(planned.flatMap((run) => run.raidIds));
  const others = all
    .filter((raid) => !visited.has(raid.id))
    .map((raid) => ({
      ...night,
      subRaid: null,
      extra: raid.name,
      raidIds: [raid.id],
      memberIds: everyone,
    }));
  return [...planned, ...others];
}

/** A raid's log, and what it shows. */
interface FoundLog {
  run: LogRun;
  found: LoggedRun;
  url: string;
  highlights: RecapHighlights;
  lessons: RecapLesson[];
  standouts: RecapStandout[];
}

/** An export wins over a log; a log fills in a raid without one, or an export without bosses. */
function resultsOf(
  { event, records, attendance }: RaidRows,
  logs: readonly FoundLog[],
): ResultRun[] {
  const mine = logs.filter((l) => l.run.eventId === event.id);
  const logged = (subRaid: number | null) =>
    mine.find((l) => l.run.extra === null && l.run.subRaid === subRaid);
  const fromLog = ({ run, found, url, highlights, lessons, standouts }: FoundLog): ResultRun => ({
    subRaid: run.subRaid,
    extra: run.extra,
    bosses: found.bosses,
    team: found.team.map((p) => ({ ...p, memberId: null })),
    logUrl: url,
    unlogged: false,
    highlights,
    lessons,
    standouts,
  });
  const exported = records.map((record): ResultRun => {
    const subRaid = record.subRaid ?? null;
    const log = logged(subRaid);
    return {
      subRaid,
      extra: null,
      bosses: record.bosses ?? log?.found.bosses ?? null,
      team: attendance.filter((a) => (a.subRaid ?? null) === subRaid && !a.stoodBy),
      logUrl: log?.url ?? null,
      unlogged: false,
      highlights: log?.highlights ?? NO_HIGHLIGHTS,
      lessons: log?.lessons ?? [],
      standouts: log?.standouts ?? [],
    };
  });
  const filled = [
    ...unrecorded(event, records).flatMap((subRaid) => logged(subRaid) ?? []),
    ...mine.filter((l) => l.run.extra !== null),
  ].map(fromLog);
  return [...exported, ...filled];
}

/** Finds who a character is: their class, and the member to tag. */
type WhoIs = (
  name: string,
  known?: { class?: string | null; memberId?: string | null },
) => RecapPerson;

function recapRaids(
  event: RaidEvent,
  results: readonly ResultRun[],
  groups: RaidGroup[],
  whoIs: WhoIs,
): RecapRaid[] {
  const runs = results
    .map((r) => ({ ...r, team: r.team.map((p) => whoIs(p.name, p)) }))
    .sort((a, b) => (a.subRaid ?? 0) - (b.subRaid ?? 0));
  const matched = groupRuns(
    event,
    runs.map(({ subRaid, team }) => ({
      subRaid,
      memberIds: team.flatMap((p) => (p.memberId ? [p.memberId] : [])),
    })),
    groups,
  );
  return runs.map(({ subRaid, extra, bosses, team, logUrl, unlogged, ...log }, i) => {
    const group = matched[i]?.group ?? null;
    const place = extra ?? placeOf(event, subRaid);
    return {
      eventId: event.id,
      name: extra ?? event.name,
      place,
      unplanned: extra !== null,
      half: subRaid !== null && event.subRaidCount ? `Team ${subRaid}` : null,
      subRaid,
      startsAt: event.startsAt,
      group: group && { id: group.id, name: group.name },
      ono: matched[i]?.ono ?? false,
      bosses,
      art: slugsOf(place).find((slug) => RECAP_ART.has(slug)) ?? null,
      team: team.sort((a, b) => a.name.localeCompare(b.name)),
      logUrl,
      unlogged,
      highlights: log.highlights,
      lessons: log.lessons,
      standouts: log.standouts,
    };
  });
}

/** The raids something at `at` could have happened in. */
function raidsAt(raids: readonly RecapRaid[], rows: readonly RaidRows[], at: number): RecapRaid[] {
  const on = new Set(
    rows
      .filter(
        ({ event: e }) =>
          at >= e.startsAt - EARLY_MS &&
          at <= e.startsAt + e.durationMinutes * 60_000 + LOOT_GRACE_MS,
      )
      .map(({ event }) => event.id),
  );
  return raids.filter((r) => on.has(r.eventId));
}

const runOf = ([raid, ...others]: readonly RecapRaid[]) =>
  raid && !others.length
    ? { eventId: raid.eventId, subRaid: raid.subRaid, place: raid.place }
    : null;

const isRun = (raid: RecapRaid, run: RecapRun) =>
  raid.eventId === run.eventId && raid.subRaid === run.subRaid && raid.place === run.place;

/** The raid an item was won in: one its boss is in, with the winner there. */
function wonIn(
  candidates: readonly RecapRaid[],
  win: { winner: string; memberId: string | null; at: number; raidId: string | undefined },
): RecapRun | null {
  const { winner, memberId, at, raidId } = win;
  const there = raidId ? candidates.filter((r) => slugsOf(r.place).includes(raidId)) : candidates;
  const named = there.filter((r) => r.team.some((p) => nameKey(p.name) === nameKey(winner)));
  // A signup can have a shorter name than the loot does.
  const theirs = named.length
    ? named
    : there.filter((r) => memberId !== null && r.team.some((p) => p.memberId === memberId));
  if (theirs.length) return runOf(underway(theirs, at));
  // Not with the half that was logged, so it was the other one.
  const halves = there.filter((r) => r.half !== null);
  return runOf(halves.length ? halves.filter((r) => r.unlogged) : there);
}

/** Someone in two raids that night was in the one that had last begun. */
function underway(raids: readonly RecapRaid[], at: number): readonly RecapRaid[] {
  if (raids.length < 2) return raids;
  const begun = raids.flatMap((raid) =>
    raid.bosses && raid.bosses.firstPullAt <= at ? [{ raid, since: raid.bosses.firstPullAt }] : [],
  );
  if (!begun.length) return raids;
  const { raid } = begun.reduce((a, b) => (b.since > a.since ? b : a));
  // That one was long over, so they had moved on to the half nobody logged.
  const unlogged = raids.filter((r) => r.unlogged);
  return unlogged.length && raid.bosses && at > raid.bosses.lastEndAt + SHARE_OUT_MS
    ? unlogged
    : [raid];
}

const sameRaid = (run: LogRun, raid: RecapRaid) =>
  run.eventId === raid.eventId &&
  run.subRaid === raid.subRaid &&
  run.extra === (raid.unplanned ? raid.place : null);

/** A first kill with the raid it was in, and whose it is. */
function killIn(
  kill: RecapFirstKill,
  candidates: readonly RecapRaid[],
  logs: readonly FoundLog[],
): RecapKill {
  const here = candidates.filter((r) => slugsOf(r.place).includes(kill.raidId));
  // With two teams in there, the first one whose log has the kill.
  const [first] = here
    .flatMap((raid) => {
      const log = logs.find(({ run }) => sameRaid(run, raid));
      const logged = log?.found.kills.find(
        (k) => k.raidId === kill.raidId && k.bossId === kill.bossId,
      );
      return logged ? [{ raid, at: logged.killedAt }] : [];
    })
    .sort((a, b) => a.at - b.at);
  return {
    ...kill,
    run: runOf(first ? [first.raid] : here),
    ono: here.length > 0 && here.every((r) => r.ono),
  };
}

/** An ended raid's missing exports, and whether Gargul has nothing from its night. */
function missingFrom(
  { event, records }: RaidRows,
  results: readonly ResultRun[],
  lootTimes: readonly number[],
  now: number,
): RecapMissing | null {
  const endsAt = event.startsAt + event.durationMinutes * 60_000;
  if (endsAt > now) return null;
  const found = new Set(results.filter((r) => r.extra === null).map((r) => r.subRaid));
  const exports = unrecorded(event, records)
    .filter((run) => !found.has(run))
    .map((run) => (run === null ? '' : subRaidTitle(event, run)));
  const loot = !lootTimes.some((at) => at >= event.startsAt && at <= endsAt + LOOT_GRACE_MS);
  // Nothing died, so nothing dropped.
  const wiped = !exports.length && results.every((r) => r.bosses?.killed === 0);
  if (!exports.length && (!loot || wiped)) return null;
  return {
    eventId: event.id,
    name: event.name,
    startsAt: event.startsAt,
    exports,
    loot: loot && !wiped,
  };
}

/** Two people's logs of one kill end this close together. */
const SAME_KILL_MS = 60_000;

/** First kills only the logs have. The ledger's date stands for a boss it lists. */
function unledgered(
  ledger: readonly RecapFirstKill[],
  logged: readonly RecapFirstKill[],
  runs: readonly LoggedRun[],
): RecapFirstKill[] {
  const same = (a: { raidId: string; bossId: string }, b: { raidId: string; bossId: string }) =>
    a.raidId === b.raidId && a.bossId === b.bossId;
  const kills = runs.flatMap((r) => r.kills);
  return logged.filter(
    (first) =>
      !ledger.some((k) => same(k, first)) &&
      // One of the week's raids did it, not a pick-up group on the guild's page.
      kills.some((k) => same(k, first) && Math.abs(k.killedAt - first.killedAt) < SAME_KILL_MS),
  );
}

const WEAPONS: ReadonlySet<string> = new Set([
  'one-hand',
  'main-hand',
  'off-hand',
  'two-hand',
  'ranged',
]);

/** Everything a week's recap shows, read from the other modules. */
export async function loadRecap(
  reads: RecapReads,
  guildId: string,
  { from, to }: { from: number; to: number },
  now: number,
): Promise<RecapData> {
  const [listed, groups, members, characters, awards, ledger, logs] = await Promise.all([
    reads.raids.listEvents(guildId, { from, to }),
    reads.raids.listRaidGroups(guildId),
    reads.members(guildId),
    reads.characters(guildId),
    reads.awards(guildId, { from, to }),
    reads.firstKills(guildId),
    reads.logs?.(guildId, { from: from - LAST_WEEK_MS, to: Math.min(to, now) }),
  ]);
  const events = listed
    .filter(
      (e) =>
        kindOf(e) === 'raid' && e.status !== 'cancelled' && e.startsAt >= from && e.startsAt < to,
    )
    .sort((a, b) => a.startsAt - b.startsAt || a.name.localeCompare(b.name));
  const rows: RaidRows[] = await Promise.all(
    events.map(async (event) => {
      const records = await reads.raids.listRecords(guildId, event.id);
      const [attendance, signups] = await Promise.all([
        records.length ? reads.raids.listAttendance(guildId, event.id) : [],
        unrecorded(event, records).length ? reads.raids.listSignups(guildId, event.id) : [],
      ]);
      return { event, records, attendance, signups };
    }),
  );

  const kept = awards
    .filter((a) => !a.removed && a.awardedAt >= from && a.awardedAt < to)
    .sort((a, b) => a.awardedAt - b.awardedAt);
  const rankOf = new Map(members.map((m) => [m.id, m.rank]));
  const memberOf = new Map(members.map((m) => [m.id, m]));
  const known = new Map<string, { class: string | null; memberId: string | null }>();
  for (const c of [...rows.flatMap((r) => r.attendance), ...characters]) {
    const before = known.get(nameKey(c.name));
    known.set(nameKey(c.name), {
      class: c.class ?? before?.class ?? null,
      memberId: c.memberId ?? before?.memberId ?? null,
    });
  }
  // The site may know "Oswyn Vale" as just "Oswyn". A character of another class isn't them.
  const byFirstName = (name: string, cls?: string | null) => {
    const found = known.get(nameKey(name).split(' ')[0]!);
    return found && (!cls || !found.class || cls === found.class) ? found : undefined;
  };
  const whoIs: WhoIs = (name, first) => {
    const full = known.get(nameKey(name));
    const found = full?.memberId ? full : (byFirstName(name, first?.class ?? full?.class) ?? full);
    const memberId = first?.memberId ?? found?.memberId ?? null;
    const member = memberId ? memberOf.get(memberId) : undefined;
    return {
      name,
      class: first?.class ?? found?.class ?? null,
      memberId,
      discordId: member?.discordId ?? null,
      displayName: member?.displayName ?? null,
    };
  };
  const logged = matchLogs(
    logs ? rows.flatMap((row) => logRunsOf(row, logs.raids)) : [],
    logs?.reports ?? [],
    (name) => whoIs(name).memberId,
    Object.fromEntries((logs?.raids ?? []).map((raid) => [raid.id, raid.bosses.length])),
  );
  const bossName = (raidId: string, bossId: string) =>
    logs?.raids.find((r) => r.id === raidId)?.bosses.find((b) => b.id === bossId)?.name;
  const parsed = [...logged.values()].flatMap(({ night }) => parsesOf(night).map((p) => p.name));
  const earlier = parsed.length ? ((await logs?.bestParses([...new Set(parsed)], from)) ?? []) : [];
  const found = [...logged].flatMap(([run, night]) =>
    logs
      ? [
          {
            run,
            found: night,
            url: logs.url(night.code),
            ...takeawaysFrom(run, night.night, {
              reports: logs.reports,
              earlier,
              bossName,
              whoIs,
              url: logs.url,
            }),
          },
        ]
      : [],
  );
  const results = new Map(rows.map((row) => [row, resultsOf(row, found)]));
  const lootTimes = kept.map((a) => a.awardedAt);
  const inOrder = rows.flatMap((row) => {
    const found = results.get(row) ?? [];
    const runs = [...found, ...unloggedRuns(row, found, lootTimes, now)];
    return recapRaids(row.event, runs, groups, whoIs);
  });
  const leads = (raid: RecapRaid) => slugsOf(raid.place).includes(LEAD_RAID);
  const raids = [...inOrder.filter(leads), ...inOrder.filter((raid) => !leads(raid))];
  const won = kept.filter((a) => a.rollType === 'bis' && a.winner);
  const items = new Map(
    (won.length ? await reads.items(guildId, [...new Set(won.map((a) => a.itemId))]) : []).map(
      (item) => [item.itemId, item],
    ),
  );
  // Weapons lead: the first win is the one the post has a picture of.
  const isWeapon = (a: { itemId: number }) => WEAPONS.has(items.get(a.itemId)?.slot ?? '');
  const ordered = [...won.filter(isWeapon), ...won.filter((a) => !isWeapon(a))];
  const bis = ordered.map((award): RecapWin => {
    const { name: winner, memberId, ...who } = whoIs(award.winner!);
    const item = items.get(award.itemId);
    const run = wonIn(raidsAt(raids, rows, award.awardedAt), {
      winner,
      memberId,
      at: award.awardedAt,
      raidId: logs?.raids.find((raid) => raid.bosses.some((b) => b.name === item?.boss))?.id,
    });
    const raid = raids.find((r) => run && isRun(r, run));
    return {
      ...who,
      winner,
      // An OnO Raider's loot is the main raid's when they won it there. Their rank only decides
      // between the two in a week that OnO raided.
      ono: raid
        ? raid.ono
        : raids.some((r) => r.ono) && rankOf.get(memberId ?? '') === 'ono-raider',
      itemId: award.itemId,
      itemName: item?.name ?? award.itemName ?? `Item ${award.itemId}`,
      quality: item?.quality ?? null,
      iconUrl: item?.iconUrl ?? null,
      boss: item?.boss ?? null,
      run,
    };
  });
  const disenchanted = kept
    .filter((a) => !a.winner)
    .map((award) => {
      const here = raidsAt(raids, rows, award.awardedAt);
      const [eventId, ...others] = new Set(here.map((r) => r.eventId));
      return {
        eventId: others.length ? null : (eventId ?? null),
        ono: here.length > 0 && here.every((r) => r.ono),
      };
    });
  const data: RecapData = {
    raids,
    bis,
    disenchanted,
    firstKills: [...ledger, ...unledgered(ledger, logs?.firstKills ?? [], [...logged.values()])]
      .filter((k) => k.killedAt >= from && k.killedAt < to)
      .sort((a, b) => a.killedAt - b.killedAt)
      .map((k) => killIn(k, raidsAt(raids, rows, k.killedAt), found)),
    missing: rows.flatMap((r) => missingFrom(r, results.get(r) ?? [], lootTimes, now) ?? []),
    hasGroups: groups.length > 0,
  };
  return reads.leftOut ? withoutNights(data, reads.leftOut) : data;
}

/** The recap without some raid nights. Dropped last, so their loot isn't put down to another night. */
function withoutNights(data: RecapData, leftOut: ReadonlySet<string>): RecapData {
  const stays = ({ eventId }: { eventId: string | null }) => !eventId || !leftOut.has(eventId);
  const wonElsewhere = ({ run }: { run: { eventId: string } | null }) => !run || stays(run);
  return {
    ...data,
    raids: data.raids.filter(stays),
    bis: data.bis.filter(wonElsewhere),
    disenchanted: data.disenchanted.filter(stays),
    firstKills: data.firstKills.filter(wonElsewhere),
    missing: data.missing.filter(stays),
  };
}

/** Nothing to announce: no recorded raid, first kill, or BIS win. */
export const recapEmpty = (data: RecapData): boolean =>
  !data.raids.length && !data.bis.length && !data.firstKills.length;

/** Raids an officer has to give a group: the core couldn't tell the halves apart. */
export const recapUngrouped = (data: RecapData): RecapRaid[] =>
  data.hasGroups ? data.raids.filter((r) => r.group === null && !r.unplanned) : [];
