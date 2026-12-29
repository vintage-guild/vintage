// Pure: what raid-export-record stores from a checked export (#29). Being in any snapshot counts
// as attending (decided with #29, 2026-10-29), and so does standing by on the bench (full credit,
// decided 2026-10-30, #222); how much of the night someone was there for is kept alongside, so a
// loot method can weigh it.
import type { RaidExport } from '@vintage/bridge-format';
import type { LootDropInput, LootImportedAwardInput } from '@vintage/loot/contract';
import { findBoss, LAUNCH_RAIDS, type Raid } from '@vintage/progress/contract';
import type {
  ExportCheck,
  ExportKill,
  RaidAttendanceInput,
  RaidEvent,
  RecordBosses,
  Signup,
} from '../contract';

const key = (name: string) => name.toLocaleLowerCase('en-US');

/** The realm in a `Name-Realm` the game showed, or null for a plain name. */
export const realmOf = (name: string): string | null => {
  const dash = name.indexOf('-');
  return dash > 0 && dash < name.length - 1 ? name.slice(dash + 1) : null;
};

/** Only a known realm is stored, so rows without one keep their shape. */
const realmField = (realm: string | null | undefined) => (realm ? { characterRealm: realm } : {});

/** Identifies one export: the same export pasted twice has the same key. */
export const exportKey = (exported: RaidExport) => `${exported.exporter}@${exported.exportedAt}`;

type Snapshot = RaidExport['attendance'][number];

/** Counts one more snapshot for someone already seen in an earlier one. */
function seenAgain(person: RaidAttendanceInput, snapshot: Snapshot, cls: string | undefined) {
  person.snapshots += 1;
  person.lastSeenAt = snapshot.at * 1000;
  if (snapshot.label && !person.labels.includes(snapshot.label)) person.labels.push(snapshot.label);
  person.class ??= cls ?? null;
}

type Member = Snapshot['members'][number];
type Attendee = ExportCheck['attendees'][number];

/** Someone's first snapshot: matched as the check matched them, with their realm when known. */
function firstSeen(
  m: Member,
  snapshot: Snapshot,
  match: Attendee | undefined,
  realmOfSignup: Map<string, string | null>,
): RaidAttendanceInput {
  // The game's realm first; the game leaves out one's own, so the signup's stands in.
  const realm =
    realmOf(m.name) ?? (match?.characterId ? realmOfSignup.get(match.characterId) : null);
  return {
    name: m.name,
    class: m.class ?? null,
    characterId: match?.characterId ?? null,
    memberId: match?.memberId ?? null,
    snapshots: 1,
    labels: snapshot.label ? [snapshot.label] : [],
    firstSeenAt: snapshot.at * 1000,
    lastSeenAt: snapshot.at * 1000,
    ...realmField(realm),
  };
}

/**
 * Everyone in any snapshot, matched as the check matched them, and everyone the leader confirmed
 * stood by (matched to their signup by character), sorted by name.
 */
export function attendanceFrom(
  exported: RaidExport,
  check: ExportCheck,
  signups: Signup[],
): RaidAttendanceInput[] {
  const matched = new Map(check.attendees.map((a) => [key(a.name), a]));
  const realmOfSignup = new Map(signups.map((s) => [s.characterId, s.characterRealm ?? null]));
  const people = new Map<string, RaidAttendanceInput>();
  for (const snapshot of [...exported.attendance].sort((a, b) => a.at - b.at)) {
    for (const m of snapshot.members) {
      const seen = people.get(key(m.name));
      if (seen) seenAgain(seen, snapshot, m.class);
      else people.set(key(m.name), firstSeen(m, snapshot, matched.get(key(m.name)), realmOfSignup));
    }
  }
  creditStandby(people, exported, check, signups);
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Adds everyone the leader confirmed stood by, unless a snapshot has them already. */
function creditStandby(
  people: Map<string, RaidAttendanceInput>,
  exported: RaidExport,
  check: ExportCheck,
  signups: Signup[],
): void {
  const signupOf = new Map(signups.map((s) => [s.characterId, s]));
  const attended = new Set([...people.values()].map((p) => p.characterId));
  for (const standby of check.standby) {
    // Someone who came in after all is in a snapshot already: they attended.
    if (attended.has(standby.characterId) || people.has(key(standby.name))) continue;
    const signup = signupOf.get(standby.characterId);
    people.set(key(standby.name), {
      name: standby.name,
      class: null,
      characterId: signup ? signup.characterId : null,
      memberId: signup ? signup.memberId : null,
      snapshots: 0,
      labels: [],
      firstSeenAt: exported.exportedAt * 1000,
      lastSeenAt: exported.exportedAt * 1000,
      stoodBy: true,
      ...realmField(signup?.characterRealm),
    });
  }
}

/** The export's loot, under the raid's loot method, with the looter's member when matched. */
export function dropsFrom(
  check: ExportCheck,
  event: RaidEvent,
  signups: Signup[],
  recordedAt: number,
): LootDropInput[] {
  const memberOf = new Map(signups.map((s) => [s.characterId, s.memberId]));
  return check.loot.map((drop) => ({
    itemId: drop.itemId,
    itemName: drop.itemName,
    count: drop.count,
    looter: drop.looter,
    characterId: drop.characterId,
    memberId: drop.characterId ? (memberOf.get(drop.characterId) ?? null) : null,
    at: drop.at * 1000,
    source: drop.source,
    lootMethodId: event.lootMethodId,
    recordedAt,
  }));
}

/** The loot council's awards, with the winner's member when their character matched a signup. */
export function awardsFrom(
  check: ExportCheck,
  signups: Signup[],
  recordedAt: number,
): LootImportedAwardInput[] {
  const memberOf = new Map(signups.map((s) => [s.characterId, s.memberId]));
  return check.awards.map((award) => ({
    source: award.source,
    ref: award.ref,
    itemId: award.itemId,
    itemName: award.itemName,
    winner: award.winner,
    characterId: award.characterId,
    memberId: award.characterId ? (memberOf.get(award.characterId) ?? null) : null,
    awardedAt: award.at * 1000,
    verified: award.verified,
    response: award.response,
    responseId: award.responseId,
    awardReason: award.awardReason,
    votes: award.votes,
    note: award.note,
    boss: award.boss,
    recordedAt,
  }));
}

/** Signed-up people seen, once each, for the raid's events. */
export function attendeesOf(
  attendance: RaidAttendanceInput[],
): { memberId: string; characterId: string }[] {
  const seen = new Map<string, { memberId: string; characterId: string }>();
  for (const a of attendance) {
    if (a.memberId && a.characterId && !seen.has(a.characterId)) {
      seen.set(a.characterId, { memberId: a.memberId, characterId: a.characterId });
    }
  }
  return [...seen.values()];
}

/**
 * Each boss the export killed, with the guild's raid boss it matched (by id once known, else
 * name). `raids` is the guild's game's catalog (progress `raidsFor`); Forever's by default.
 */
export function killsFrom(check: ExportCheck, raids: readonly Raid[] = LAUNCH_RAIDS): ExportKill[] {
  return check.bosses.flatMap((b) => {
    if (b.firstKilledAt === null) return [];
    const match = findBoss(b, raids);
    return [
      {
        name: b.name,
        encounterId: b.encounterId,
        killedAt: b.firstKilledAt * 1000,
        raidId: match?.raid.id ?? null,
        bossId: match?.boss.id ?? null,
      },
    ];
  });
}

/** The night's boss attempts in sum, or null for an export without any. */
export function tallyBosses(
  exported: RaidExport,
  check: ExportCheck,
  raids: readonly Raid[] = LAUNCH_RAIDS,
  event?: Pick<RaidEvent, 'parts' | 'raidTypeId'>,
): RecordBosses | null {
  const attempts = exported.encounters ?? [];
  if (!attempts.length) return null;
  // Use the night's declared raids when known. For untyped events infer them from all
  // attempts, including wipes. An unrelated kill must not inflate a known total.
  const ids = new Set(event?.parts?.map((part) => part.raidTypeId));
  if (!ids.size && event?.raidTypeId) ids.add(event.raidTypeId);
  const scheduled = raids.filter((raid) => ids.has(raid.id));
  const catalog = scheduled.length ? scheduled : raids;
  const matched = new Set<Raid>();
  const killed = new Set<Raid['bosses'][number]>();
  for (const boss of check.bosses) {
    const match = findBoss(boss, catalog);
    if (!match) continue;
    matched.add(match.raid);
    if (boss.kills > 0) killed.add(match.boss);
  }
  const night = matched.size && scheduled.length ? scheduled : [...matched];
  return {
    killed: night.length ? killed.size : check.bosses.filter((b) => b.kills > 0).length,
    total: night.length ? night.reduce((n, raid) => n + raid.bosses.length, 0) : null,
    wipes: check.bosses.reduce((n, b) => n + b.wipes, 0),
    firstPullAt: Math.min(...attempts.map((a) => a.startedAt)) * 1000,
    lastEndAt: Math.max(...attempts.map((a) => a.endedAt)) * 1000,
  };
}
