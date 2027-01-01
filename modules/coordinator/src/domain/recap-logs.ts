// Which Warcraft Logs report goes with which raid in the recap. Reports are the guild's own uploads:
// two people may log one raid, one report may hold two raids, and two groups may be in the same
// place at once, so a night is told apart by who was in it.
import type { LogFight, LogPlayer, LogReport } from '@vintage/logs/contract';
import type { RecordBosses } from '@vintage/raids/contract';

/** A raid, or half of one, to find in the logs. */
export interface LogRun {
  eventId: string;
  subRaid: number | null;
  /** For a raid that wasn't on the event ("Onyxia's Lair", on the way to Barrow Deeps): its name. */
  extra: string | null;
  /** The raids it went to (`hyjal-summit`). */
  raidIds: readonly string[];
  from: number;
  to: number;
  /** Members its export or its signups say were there; empty when nobody signed up. */
  memberIds: ReadonlySet<string>;
}

/** What the logs say about a raid. */
export interface LoggedRun {
  night: Night;
  /** The report with the most of it. */
  code: string;
  team: LogPlayer[];
  bosses: RecordBosses;
  kills: { raidId: string; bossId: string; killedAt: number }[];
}

/** One group's night, from every report of it. */
export interface Night {
  key: string;
  parts: { report: LogReport; fights: LogFight[] }[];
  team: Map<string, LogPlayer>;
}

export const nameKey = (name: string) => name.trim().toLowerCase().replaceAll('-', ' ');

export const shared = <T>(a: ReadonlySet<T>, b: ReadonlySet<T>) =>
  [...a].filter((x) => b.has(x)).length;

function teamOf(report: LogReport, fights: readonly LogFight[]): Map<string, LogPlayer> {
  const there = new Set(fights.flatMap((f) => f.players));
  return new Map(
    report.players.filter((_, i) => there.has(i)).map((p) => [nameKey(p.name), p] as const),
  );
}

/** Two people's reports of one night start within this of each other. */
const SAME_NIGHT_MS = 8 * 60 * 60 * 1000;

const startOf = (fights: readonly LogFight[]) => Math.min(...fights.map((f) => f.startAt));

/** The nights in a run's place and time. Reports of one evening sharing half their people are one night. */
export function nightsFor(run: LogRun, reports: readonly LogReport[]): Night[] {
  const nights: Night[] = [];
  for (const report of reports) {
    const fights = report.fights.filter(
      (f) => run.raidIds.includes(f.raidId ?? '') && f.startAt >= run.from && f.startAt <= run.to,
    );
    if (!fights.length) continue;
    const team = teamOf(report, fights);
    const names = new Set(team.keys());
    const same = nights.find(
      (n) =>
        n.parts.some((p) => Math.abs(startOf(p.fights) - startOf(fights)) < SAME_NIGHT_MS) &&
        shared(names, new Set(n.team.keys())) * 2 >= Math.min(names.size, n.team.size),
    );
    if (same) {
      same.parts.push({ report, fights });
      for (const [name, player] of team) if (!same.team.has(name)) same.team.set(name, player);
    } else nights.push({ key: '', parts: [{ report, fights }], team });
  }
  // Two raids on at once may both see this night; the key says it's the same one.
  for (const night of nights) {
    night.key = [...night.parts.map((p) => p.report.code).sort(), ...run.raidIds].join('/');
  }
  return nights;
}

/** Every try once, however many people logged it: the same boss twice at one time is one try. */
export function triesIn(night: Night): LogFight[] {
  const tries: LogFight[] = [];
  const all = night.parts.flatMap((p) => p.fights).sort((a, b) => a.startAt - b.startAt);
  for (const fight of all) {
    const again = tries.find((t) => t.encounterId === fight.encounterId && fight.startAt < t.endAt);
    if (!again) tries.push({ ...fight });
    // A logger who left early may have missed the kill.
    else if (fight.kill) again.kill = true;
  }
  return tries;
}

function loggedRun(night: Night, run: LogRun, sizes: Readonly<Record<string, number>>): LoggedRun {
  const tries = triesIn(night);
  const kills = new Map<string, LoggedRun['kills'][number]>();
  for (const { kill, raidId, bossId, endAt } of tries) {
    const key = `${raidId}/${bossId}`;
    if (kill && raidId && bossId && !kills.has(key)) {
      kills.set(key, { raidId, bossId, killedAt: endAt });
    }
  }
  const total = run.raidIds.reduce((n, id) => n + (sizes[id] ?? 0), 0);
  const fullest = night.parts.reduce((a, b) => (b.fights.length > a.fights.length ? b : a));
  return {
    night,
    code: fullest.report.code,
    team: [...night.team.values()],
    kills: [...kills.values()],
    bosses: {
      killed: kills.size,
      total: total || null,
      wipes: tries.filter((t) => !t.kill).length,
      firstPullAt: tries[0]!.startAt,
      lastEndAt: Math.max(...tries.map((t) => t.endAt)),
    },
  };
}

/**
 * Pairs each run with its night, best match first, and no night goes to two runs. When it's known
 * who was coming, a night needs a quarter of its people among them, so another group's log is
 * never taken for a raid nobody logged. A raid that wasn't planned always needs that, and only gets
 * a night no planned raid took.
 */
export function matchLogs(
  runs: readonly LogRun[],
  reports: readonly LogReport[],
  memberOf: (name: string) => string | null,
  sizes: Readonly<Record<string, number>>,
): Map<LogRun, LoggedRun> {
  const pairs = runs
    .flatMap((run) =>
      nightsFor(run, reports).map((night) => {
        const members = new Set([...night.team.values()].flatMap((p) => memberOf(p.name) ?? []));
        const score = shared(members, run.memberIds);
        const theirs = score > 0 && score * 4 >= members.size;
        const fits = theirs || (!run.memberIds.size && run.extra === null);
        return { run, night, score, fits };
      }),
    )
    .filter((pair) => pair.fits)
    .sort((a, b) => Number(!!a.run.extra) - Number(!!b.run.extra) || b.score - a.score);
  const found = new Map<LogRun, LoggedRun>();
  const taken = new Set<string>();
  for (const { run, night } of pairs) {
    if (found.has(run) || taken.has(night.key)) continue;
    taken.add(night.key);
    found.set(run, loggedRun(night, run, sizes));
  }
  return found;
}
