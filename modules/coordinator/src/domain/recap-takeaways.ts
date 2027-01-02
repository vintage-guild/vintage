// What a raid's log shows. Highlights: each kill's time against the same group's a week before, bosses that
// no longer took a wipe, and personal best parses. Lessons: the bosses that wiped it, how close they
// got, and what killed people first, by ability and never by who died.
import type { LogFight, LogParse, LogReport } from '@vintage/logs/contract';
import type {
  RecapBest,
  RecapHighlights,
  RecapKillTime,
  RecapLesson,
  RecapParse,
  RecapPerson,
  RecapStandout,
} from '../store';
import { type LogRun, type Night, nightsFor, shared, triesIn } from './recap-logs';
import { pickStandouts, raidersOf } from './recap-standouts';

const DAY = 24 * 60 * 60 * 1000;
/** The group's last night in the same raid: a raid week ago, give or take a moved night. */
const LAST_FROM_MS = 9 * DAY;
const LAST_TO_MS = 4 * DAY;
/** How far before its own week a recap needs reports. */
export const LAST_WEEK_MS = LAST_FROM_MS + DAY;
/** Bosses worth a line: the ones that took the most tries. */
const BOSSES_MAX = 3;
/** An ability has to have killed this many people early to be named. */
const EARLY_DEATHS_MIN = 2;
/** More than this many equally deadly abilities say nothing. */
const KILLERS_MAX = 2;
/** A personal best under this isn't announced to the whole server. */
const PARSE_MIN = 75;

/** One boss in one night. */
interface BossNight {
  raidId: string | null;
  bossId: string | null;
  name: string;
  wipes: LogFight[];
  /** The kill, or null while it's still up. */
  killMs: number | null;
}

function bossNights(tries: readonly LogFight[]): Map<string, BossNight> {
  const bosses = new Map<string, BossNight>();
  for (const t of tries) {
    const key = t.bossId ? `${t.raidId}/${t.bossId}` : `${t.encounterId}`;
    const { raidId, bossId, name } = t;
    const boss = bosses.get(key) ?? { raidId, bossId, name, wipes: [], killMs: null };
    bosses.set(key, boss);
    if (!t.kill) boss.wipes.push(t);
    else boss.killMs ??= t.endAt - t.startAt;
  }
  return bosses;
}

/**
 * The same group in the same raid a week before: at least half of tonight's people were there. The
 * halves of a split raid mix from week to week, so one is held against the team it shares most with.
 */
function lastWeek(run: LogRun, night: Night, reports: readonly LogReport[]): Night | null {
  const before = { ...run, from: run.from - LAST_FROM_MS, to: run.from - LAST_TO_MS };
  const names = new Set(night.team.keys());
  const [best] = nightsFor(before, reports)
    .map((then) => ({ then, same: shared(names, new Set(then.team.keys())) }))
    .sort((a, b) => b.same - a.same);
  return best && best.same * 2 >= names.size ? best.then : null;
}

const listed = (names: readonly string[], word: 'and' | 'or') =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${word} ${names.at(-1)}`;

/** What killed the most people first, over a boss's wipes. */
function killersLine(wipes: readonly LogFight[]): string[] {
  const deaths = new Map<string, number>();
  for (const ability of wipes.flatMap((w) => w.killers)) {
    deaths.set(ability, (deaths.get(ability) ?? 0) + 1);
  }
  const most = Math.max(0, ...deaths.values());
  const worst = [...deaths]
    .filter(([, n]) => n === most)
    .map(([ability]) => (ability === 'Melee' ? 'Melee hits' : ability));
  if (most < EARLY_DEATHS_MIN || worst.length > KILLERS_MAX) return [];
  return [`${listed(worst, 'and')} caused the most early deaths.`];
}

function closestLine(wipes: readonly LogFight[]): string[] {
  const left = wipes.flatMap((w) => (w.left === null ? [] : [w.left]));
  if (!left.length) return [];
  // Rounded down, as Warcraft Logs shows it.
  const best = Math.floor(Math.min(...left));
  const what = best < 1 ? 'under 1%' : `${best}%`;
  return [wipes.length === 1 ? `It had ${what} left.` : `The closest had ${what} left.`];
}

function wipesLine(wipes: number, before: number | null): string {
  const now = `${wipes} ${wipes === 1 ? 'wipe' : 'wipes'}`;
  if (before === null) return `${now}.`;
  if (before === wipes) return `${now}, the same as last week.`;
  return `${now}, ${wipes < before ? 'down' : 'up'} from ${before || 'none'} last week.`;
}

type Bosses = ReadonlyMap<string, BossNight>;
type NameOf = (boss: BossNight) => string;

const seconds = (ms: number) => Math.round(ms / 1000);

/** Faster than last week, in the seconds people see. */
export const isFaster = (k: RecapKillTime): k is RecapKillTime & { lastMs: number } =>
  k.lastMs !== null && seconds(k.ms) < seconds(k.lastMs);

/** Every kill's time: the most saved first, and those with nothing to compare last. */
function killTimes(now: Bosses, before: Bosses | null, nameOf: NameOf): RecapKillTime[] {
  const saved = ({ ms, lastMs }: RecapKillTime) => (lastMs === null ? -Infinity : lastMs - ms);
  return [...now]
    .flatMap(([key, boss]) =>
      boss.killMs === null
        ? []
        : [{ boss: nameOf(boss), ms: boss.killMs, lastMs: before?.get(key)?.killMs ?? null }],
    )
    .sort((a, b) => (saved(a) === saved(b) ? 0 : saved(b) - saved(a)));
}

/** What went better than last week. */
function progress(
  now: Bosses,
  before: Bosses,
  times: readonly RecapKillTime[],
  nameOf: NameOf,
): string[] {
  const both = [...now].flatMap(([key, boss]) => {
    const then = before.get(key);
    return then && boss.killMs !== null ? [{ boss, then }] : [];
  });
  const timed = times.filter((k) => k.lastMs !== null).length;
  const faster = times.filter(isFaster).length;
  const clean = both.filter((b) => b.then.wipes.length && !b.boss.wipes.length);
  const down = both.filter((b) => b.then.killMs === null);
  const names = (bosses: typeof both, word: 'and' | 'or') =>
    listed(
      bosses.map((b) => nameOf(b.boss)),
      word,
    );
  return [
    ...(faster > 1 ? [`${faster} of ${timed} bosses died faster than last week.`] : []),
    ...(down.length ? [`${names(down, 'and')} went down after holding out last week.`] : []),
    ...(clean.length ? [`No wipes this time on ${names(clean, 'or')}.`] : []),
  ];
}

/** A parse, and the kill it was on. */
interface NightParse extends LogParse {
  code: string;
  fight: number;
}

export function parsesOf(night: Night): NightParse[] {
  return night.parts.flatMap(({ report, fights }) =>
    fights.flatMap(({ fight, raidId, bossId, parses }) =>
      raidId && bossId
        ? parses.flatMap(({ player, spec, percent }) => {
            const name = report.players[player]?.name;
            return name ? [{ name, spec, raidId, bossId, percent, code: report.code, fight }] : [];
          })
        : [],
    ),
  );
}

const sameParse = (a: LogParse, b: LogParse) =>
  a.name === b.name && a.spec === b.spec && a.raidId === b.raidId && a.bossId === b.bossId;

/** Each raider's new personal bests, highest first. A boss they never parsed on has none to beat. */
function personalBests(
  parses: readonly NightParse[],
  { earlier, bossName, whoIs, url }: TakeawayFacts,
): RecapParse[] {
  const beaten = parses
    .flatMap((parse) => {
      const before = earlier.find((e) => sameParse(e, parse))?.percent;
      const best = before !== undefined && parse.percent > before && parse.percent >= PARSE_MIN;
      return best ? [{ parse, before }] : [];
    })
    .sort((a, b) => b.parse.percent - a.parse.percent || a.before - b.before);
  // Highest first, so the first one of each raider is their best.
  const raiders = [...new Set(beaten.map((b) => b.parse.name))];
  return raiders.flatMap((name) => {
    // Two people may have logged one kill.
    const bests = new Map<string, RecapBest>();
    for (const { parse, before } of beaten.filter((b) => b.parse.name === name)) {
      const { raidId, bossId, percent, code, fight } = parse;
      if (bests.has(bossId)) continue;
      const boss = bossName(raidId, bossId) ?? bossId;
      bests.set(bossId, { boss, percent, before, url: url(code, fight) });
    }
    const [top, ...others] = bests.values();
    return top ? [{ ...whoIs(name), ...top, others }] : [];
  });
}

type BossName = (raidId: string, bossId: string) => string | undefined;

/** What a recap knows besides the night itself. */
export interface TakeawayFacts {
  /** The week's reports and the ones before it. */
  reports: readonly LogReport[];
  /** Best parses from before the recap's week. */
  earlier: readonly LogParse[];
  bossName: BossName;
  whoIs: (name: string) => RecapPerson;
  /** A report's parses on one fight. */
  url: (code: string, fight: number) => string;
}

export function takeawaysFrom(
  run: LogRun,
  night: Night,
  facts: TakeawayFacts,
): { highlights: RecapHighlights; lessons: RecapLesson[]; standouts: RecapStandout[] } {
  const { reports, bossName } = facts;
  const nameOf: NameOf = ({ raidId, bossId, name }) =>
    (raidId && bossId && bossName(raidId, bossId)) || name;
  const now = bossNights(triesIn(night));
  const then = lastWeek(run, night, reports);
  const before = then && bossNights(triesIn(then));
  const times = killTimes(now, before, nameOf);
  const lessons = [...now]
    .filter(([, boss]) => boss.wipes.length)
    // The later boss first when two took as many tries.
    .reverse()
    .sort(([, a], [, b]) => b.wipes.length - a.wipes.length)
    .slice(0, BOSSES_MAX)
    .map(([key, boss]) => ({
      boss: nameOf(boss),
      text: [
        wipesLine(boss.wipes.length, before?.get(key)?.wipes.length ?? null),
        ...closestLine(boss.wipes),
        ...killersLine(boss.wipes),
        ...(boss.killMs === null ? ['Still up.'] : []),
      ].join(' '),
      raidId: boss.raidId,
      bossId: boss.bossId,
    }));
  return {
    highlights: {
      lines: before ? progress(now, before, times, nameOf) : [],
      times,
      parses: personalBests(parsesOf(night), facts),
    },
    lessons,
    standouts: pickStandouts(
      raidersOf(night, run.raidIds),
      then ? raidersOf(then, run.raidIds) : [],
      facts.whoIs,
    ),
  };
}
