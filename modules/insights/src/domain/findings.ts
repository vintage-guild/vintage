// Per-raider findings from one Farsight run summary (#137). Deterministic: every finding is a
// claim about the log with its evidence (counts, times, who hit them), so a raider can check it.
// The model never invents a finding; it may only word one (the DM), and a Decisions question
// gates whether it is worth sending. Helpful, never a ranking: findings are about one raider's
// own play, and no message compares raiders by name.
import type { RunSummaryV1 } from '../farsight/run-summary';

export const FINDING_KINDS = ['deaths', 'killed-by', 'kicks', 'damage-taken'] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

export interface Finding {
  character: string;
  kind: FindingKind;
  /** One line a raider reads. */
  text: string;
  /** What backs it: counts and times from the log. */
  evidence: string;
  /** 0 (worth a mention) to 3 (worth fixing first): code's own ordering, before Decisions. */
  weight: number;
}

const mmss = (seconds: number) => {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * Upload text (names, spells, zones) is written by whoever imported the run and reaches other
 * members and the bot's DMs, so it keeps only what WoW names use: letters, digits, spaces, and
 * ' ’ : , . ( ) -. No markdown, links, or mentions survive, and it is capped.
 */
export const clean = (text: string, max = 64) =>
  text
    .replace(/[^\p{L}\p{N} '’:,.()-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max) || '?';

/** Short names: Farsight strips the realm; WoW: Forever matches characters by name. */
export const shortName = (name: string) => clean(name.split('-')[0] ?? name, 32);

const LOG_REGIONS = /^(?:us|eu|kr|tw)$/i;

/**
 * The realm text after the first `-` in a combat-log player name, with a trailing region suffix
 * (`-US`, `-EU`, `-KR`, `-TW`) dropped and cleaned to safe characters; null when absent.
 */
export function logRealmLabel(player: string): string | null {
  const parts = player.split('-');
  if (parts.length < 2) return null;
  const rest = parts.slice(1);
  if (rest.length >= 2 && LOG_REGIONS.test(rest[rest.length - 1] ?? '')) rest.pop();
  const joined = rest.join('-');
  const stripped = joined
    .replace(/[^\p{L}\p{N} '’:,.()-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return stripped ? stripped.slice(0, 32) : null;
}

/**
 * The character label findings and rosters store: `shortName` on WoW: Forever (and on retail
 * when the log omitted the realm), or `Name-Realm` on retail (`Thrall-Area52-US` → `Thrall-Area52`).
 */
export function characterLabel(player: string, withRealm = false): string {
  const name = shortName(player);
  if (!withRealm) return name;
  const realm = logRealmLabel(player);
  return realm ? `${name}-${realm}` : name;
}

/**
 * Canonical match key for a combat-log player name: `shortName` lowercased on WoW: Forever, or
 * `name|realmKey` on retail so `Thrall-Area52-US` and `Thrall-Area-52` match each other without
 * ever colliding with `Thrall-Terenas-US`.
 */
export function playerKey(player: string, withRealm = false): string {
  const name = shortName(player).toLowerCase();
  if (!withRealm) return name;
  const realm = logRealmLabel(player);
  const norm = realm ? realm.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') : '';
  return `${name}|${norm}`;
}

type Member = RunSummaryV1['roster'][number] & { key: string };

function deathFindings(
  run: RunSummaryV1,
  name: string,
  key: string,
  withRealm: boolean,
): Finding[] {
  const deaths = run.deaths.filter((d) => playerKey(d.player, withRealm) === key && !d.environment);
  if (!deaths.length) return [];
  const out: Finding[] = [
    {
      character: name,
      kind: 'deaths',
      text: `You died ${deaths.length} time${deaths.length === 1 ? '' : 's'} this run.`,
      evidence: `at ${deaths.map((d) => mmss(d.t)).join(', ')}`,
      weight: Math.min(3, deaths.length),
    },
  ];
  const killers = new Map<string, number>();
  for (const d of deaths) {
    if (!d.killing_blow) continue;
    const killerKey = `${clean(d.killing_blow.spell)} (${clean(d.killing_blow.source)})`;
    killers.set(killerKey, (killers.get(killerKey) ?? 0) + 1);
  }
  const [top] = [...killers.entries()].sort((a, b) => b[1] - a[1]);
  if (top && top[1] >= 2) {
    out.push({
      character: name,
      kind: 'killed-by',
      text: `${top[0]} killed you ${top[1]} times. Worth a defensive or stepping out when it comes.`,
      evidence: `${top[1]} of ${deaths.length} deaths`,
      weight: 3,
    });
  }
  return out;
}

function kickFinding(run: RunSummaryV1, name: string, key: string, withRealm: boolean): Finding[] {
  const kicks = run.kicks.find((k) => playerKey(k.player, withRealm) === key);
  if (!kicks || kicks.attempts < 3 || kicks.landed / kicks.attempts >= 0.6) return [];
  return [
    {
      character: name,
      kind: 'kicks',
      text: `${kicks.landed} of your ${kicks.attempts} interrupts landed. Early kicks hit nothing; wait for the cast bar.`,
      evidence: `${kicks.landed}/${kicks.attempts} landed`,
      weight: 1,
    },
  ];
}

/** Damage taken: only for non-tanks, and only when it stands well above an even share. */
function damageFinding(member: Member, roster: Member[], tankKey: string | null): Finding[] {
  const groupTaken = roster.reduce((sum, r) => sum + r.taken, 0);
  if (member.key === tankKey || groupTaken <= 0 || roster.length < 3) return [];
  const share = member.taken / groupTaken;
  if (share <= 2 / roster.length || share <= 0.2) return [];
  return [
    {
      character: member.name,
      kind: 'damage-taken',
      text: `You took ${Math.round(share * 100)}% of the group's damage without tanking. Check what hit you and whether you can avoid it.`,
      evidence: `${Math.round(member.taken).toLocaleString('en-US')} damage taken`,
      weight: 2,
    },
  ];
}

export function findingsFor(run: RunSummaryV1, options: { withRealm?: boolean } = {}): Finding[] {
  const withRealm = options.withRealm ?? false;
  // On WoW: Forever one entry per short name; on retail one entry per (name, realm).
  const byKey = new Map<string, Member>();
  for (const r of run.roster) {
    const key = playerKey(r.name, withRealm);
    if (!byKey.has(key)) byKey.set(key, { ...r, name: characterLabel(r.name, withRealm), key });
  }
  const roster = [...byKey.values()];
  const tankKey = run.tank ? playerKey(run.tank, withRealm) : null;
  return roster
    .flatMap((member) => [
      ...deathFindings(run, member.name, member.key, withRealm),
      ...kickFinding(run, member.name, member.key, withRealm),
      ...damageFinding(member, roster, tankKey),
    ])
    .sort((a, b) => b.weight - a.weight);
}
