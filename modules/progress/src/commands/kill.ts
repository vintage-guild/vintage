import { error, success } from '@vintage/guild-kit';
import { DEFAULT_GAME_FLAVOR, DIFFICULTY_LABELS } from '@vintage/wow-data';
import { raidDifficultySchema } from '@vintage/wow-data/schemas';
import { z } from 'zod';
import { ITEM_QUALITIES, RAID_ID_MAX, type Raid, raidsFor, raidsOpenFor } from '../contract';
import { firstKills, ledgerKey } from '../domain/ledger';
import { command } from '../store';

/** A raid id from progress-get; which ids exist depends on the guild's game. */
export const raidIdSchema = z.string().trim().min(1).max(RAID_ID_MAX);

export const raidNotFound = (raidId: string) =>
  error('RAID_NOT_FOUND', `No raid "${raidId}" in this guild's game`, {
    suggestion: 'Use the raid ids from progress-get',
    retryable: false,
  });

/** A difficulty the raid doesn't run at (any difficulty on a Forever raid), or null when it fits. */
export function difficultyProblem(raid: Raid, difficulty: string | null | undefined) {
  if (!difficulty) return null;
  const allowed = raid.difficulties ?? [];
  if (allowed.some((d) => d === difficulty)) return null;
  return error(
    'DIFFICULTY_NOT_ALLOWED',
    allowed.length
      ? `${raid.name} has no ${difficulty} difficulty`
      : `${raid.name} has no difficulties`,
    {
      suggestion: allowed.length
        ? `Use one of ${allowed.map((d) => `${d} (${DIFFICULTY_LABELS[d]})`).join(', ')}`
        : 'Leave out difficulty',
      retryable: false,
    },
  );
}

/** Epoch ms, or an ISO 8601 date-time with an offset (`2026-12-10T22:40:00-05:00`). */
const instantSchema = z
  .union([z.number().int().positive(), z.iso.datetime({ offset: true })])
  .transform((value) => (typeof value === 'number' ? value : Date.parse(value)));

const lootSchema = z
  .array(
    z.object({
      name: z.string().trim().min(1).max(80),
      quality: z.enum(ITEM_QUALITIES),
    }),
  )
  .max(12)
  .default([]);

const bossNotFound = (raidName: string) =>
  error('BOSS_NOT_FOUND', `No such boss in ${raidName}`, {
    suggestion: 'Use the boss ids from progress-get',
    retryable: false,
  });

const invalidTime = (message: string, suggestion: string) =>
  error('INVALID_TIME', message, { suggestion, retryable: false });

export const killRecord = command({
  name: 'kill-record',
  description:
    'Record a boss kill: the raid, the boss (ids from progress-get), when (defaults to now), ' +
    'and what dropped with its quality. On retail, difficulty (lfr, normal, heroic, mythic) ' +
    'says which ledger it counts on; Forever raids have none. The guild’s first kill of a boss ' +
    '(per difficulty) is what the ledger shows; later kills are kept as the kill log. The same ' +
    'kill again (same raid, boss, difficulty and time) changes nothing and answers duplicate: ' +
    'true.',
  tier: 'leader',
  mutation: true,
  input: z.object({
    raidId: raidIdSchema,
    bossId: z.string().min(1),
    difficulty: raidDifficultySchema.nullable().optional(),
    killedAt: instantSchema.optional(),
    loot: lootSchema,
    note: z.string().trim().min(1).max(200).nullable().default(null),
  }),
  handler: async (
    { raidId, bossId, difficulty, killedAt, loot, note },
    { caller, guildId, deps, now },
  ) => {
    const flavor = deps.gameFlavor ?? DEFAULT_GAME_FLAVOR;
    const raid = raidsFor(flavor).find((r) => r.id === raidId);
    if (!raid) return raidNotFound(raidId);
    const boss = raid.bosses.find((b) => b.id === bossId);
    if (!boss) return bossNotFound(raid.name);
    const badDifficulty = difficultyProblem(raid, difficulty);
    if (badDifficulty) return badDifficulty;
    const at = now();
    const when = killedAt ?? at;
    if (when > at) {
      return invalidTime('That kill is in the future', 'Record kills after they happen');
    }
    if (when < raidsOpenFor(flavor).opensAt) {
      return invalidTime(
        'Forever’s raids opened December 9, 2026',
        'Check the kill time; nothing could die before the raids opened',
      );
    }
    const kills = await deps.progress.listKills(guildId, { raidId });
    const key = ledgerKey({ raidId, bossId, difficulty: difficulty ?? null });
    const previous = firstKills(kills).get(key);
    // A re-recorded export (or a retry) carries the same kill; keep the log to one entry for it.
    const same = kills.find((k) => ledgerKey(k) === key && k.killedAt === when);
    if (same) {
      return success(
        { kill: same, first: previous?.id === same.id, duplicate: true },
        { reasoning: `${boss.name} at that time is already recorded; nothing changed` },
      );
    }
    const kill = await deps.progress.insertKill({
      guildId,
      raidId,
      bossId,
      // Only a kill with a difficulty stores one, so Forever's rows keep their shape.
      ...(difficulty ? { difficulty } : {}),
      killedAt: when,
      loot,
      note,
      recordedBy: caller.memberId ?? caller.surface,
      recordedAt: at,
    });
    const first = !previous || when < previous.killedAt;
    const on = difficulty ? ` on ${DIFFICULTY_LABELS[difficulty]}` : '';
    return success(
      { kill, first, duplicate: false },
      {
        reasoning: first
          ? `First kill of ${boss.name}${on} in ${raid.name}`
          : `${boss.name} again${on}; the first kill stays the ledger entry`,
      },
    );
  },
});
