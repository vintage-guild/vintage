// Pure: a flavor's raids plus the guild's kills → the progress view. No store, no clock.
import type { GameFlavor } from '@vintage/wow-data';
import {
  type FirstKill,
  type Kill,
  LAUNCH_RAIDS,
  type Progress,
  RAIDS_OPEN_AT,
  RAIDS_OPEN_ON,
  type Raid,
  type RaidDifficulty,
  type RaidProgress,
  raidsFor,
} from '../contract';

/**
 * Where a kill sits on the ledger: its raid and boss, and its difficulty when it has one. A
 * Heroic kill and a Mythic kill of one boss are two firsts; Forever's kills have no difficulty.
 */
export function ledgerKey(kill: Pick<Kill, 'raidId' | 'bossId' | 'difficulty'>): string {
  const base = `${kill.raidId}/${kill.bossId}`;
  return kill.difficulty ? `${base}/${kill.difficulty}` : base;
}

/** The earliest kill per key. */
function earliest(kills: readonly Kill[], key: (kill: Kill) => string): Map<string, Kill> {
  const first = new Map<string, Kill>();
  for (const kill of kills) {
    const k = key(kill);
    const seen = first.get(k);
    if (!seen || kill.killedAt < seen.killedAt) first.set(k, kill);
  }
  return first;
}

/** The earliest kill per boss and difficulty, keyed by `ledgerKey`. */
export function firstKills(kills: readonly Kill[]): Map<string, Kill> {
  return earliest(kills, ledgerKey);
}

function raidProgress(raid: Raid, kills: readonly Kill[]): RaidProgress {
  const any = earliest(kills, (k) => `${k.raidId}/${k.bossId}`);
  const byDifficulty = firstKills(kills);
  const difficulties = raid.difficulties ?? [];
  const bosses = raid.bosses.map((boss) => {
    const kill = any.get(`${raid.id}/${boss.id}`);
    const firstKillsAt: Partial<Record<RaidDifficulty, number>> = {};
    for (const d of difficulties) {
      const at = byDifficulty.get(`${raid.id}/${boss.id}/${d}`)?.killedAt;
      if (at !== undefined) firstKillsAt[d] = at;
    }
    return {
      ...boss,
      firstKillAt: kill?.killedAt ?? null,
      loot: kill?.loot ?? [],
      firstKills: firstKillsAt,
    };
  });
  return {
    id: raid.id,
    name: raid.name,
    size: raid.size,
    bosses,
    killed: bosses.filter((b) => b.firstKillAt !== null).length,
    total: bosses.length,
    nextBossId: bosses.find((b) => b.firstKillAt === null)?.id ?? null,
    difficulties: difficulties.map((difficulty) => {
      const down = bosses.filter((b) => b.firstKills[difficulty] !== undefined);
      return {
        difficulty,
        killed: down.length,
        total: bosses.length,
        nextBossId: bosses.find((b) => b.firstKills[difficulty] === undefined)?.id ?? null,
      };
    }),
  };
}

/**
 * Build the ledger. `now` decides `open`; `raids` defaults to the launch raids. The latest first
 * kill counts each difficulty's first on its own, so a Mythic first after Heroic is news.
 */
export function buildProgress(
  kills: readonly Kill[],
  now: number,
  raids: readonly Raid[] = LAUNCH_RAIDS,
  opensAt = RAIDS_OPEN_AT,
  opensOn = RAIDS_OPEN_ON,
): Progress {
  const rows = raids.map((raid) => raidProgress(raid, kills));
  const known = new Map(raids.map((r) => [r.id, r]));
  let latest: FirstKill | null = null;
  for (const kill of firstKills(kills).values()) {
    const raid = known.get(kill.raidId);
    const boss = raid?.bosses.find((b) => b.id === kill.bossId);
    if (!raid || !boss) continue;
    if (!latest || kill.killedAt > latest.killedAt) {
      latest = {
        raidId: raid.id,
        raidName: raid.name,
        bossId: boss.id,
        bossName: boss.name,
        difficulty: kill.difficulty ?? null,
        killedAt: kill.killedAt,
        loot: kill.loot,
      };
    }
  }
  return {
    opensAt,
    opensOn,
    open: now >= opensAt,
    raids: rows,
    killed: rows.reduce((n, r) => n + r.killed, 0),
    total: rows.reduce((n, r) => n + r.total, 0),
    latest,
  };
}

/** The guild's first kill of each boss with the raid and boss named, for the weekly recap. */
export function firstKillsNamed(
  kills: readonly Kill[],
  flavor?: GameFlavor,
): { raidId: string; raid: string; bossId: string; boss: string; killedAt: number }[] {
  const raids = new Map(raidsFor(flavor).map((raid) => [raid.id as string, raid]));
  return [...firstKills(kills).values()].flatMap(({ raidId, bossId, killedAt }) => {
    const raid = raids.get(raidId);
    const boss = raid?.bosses.find((b) => b.id === bossId);
    return raid && boss ? [{ raidId, raid: raid.name, bossId, boss: boss.name, killedAt }] : [];
  });
}
