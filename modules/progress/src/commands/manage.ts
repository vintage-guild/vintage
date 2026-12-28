import { error, success } from '@vintage/guild-kit';
import { DEFAULT_GAME_FLAVOR, DIFFICULTY_LABELS, type GameFlavor } from '@vintage/wow-data';
import { raidDifficultySchema } from '@vintage/wow-data/schemas';
import { z } from 'zod';
import { type KillLogEntry, raidsFor } from '../contract';
import { firstKills, ledgerKey } from '../domain/ledger';
import { command } from '../store';
import { raidIdSchema } from './kill';

function namesFor(
  flavor: GameFlavor,
  raidId: string,
  bossId: string,
): { raidName: string; bossName: string } {
  const raid = raidsFor(flavor).find((r) => r.id === raidId);
  const boss = raid?.bosses.find((b) => b.id === bossId);
  return { raidName: raid?.name ?? raidId, bossName: boss?.name ?? bossId };
}

function formatUtcDay(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

export const killList = command({
  name: 'kill-list',
  description:
    'Every recorded kill for the guild (or one raid / boss / difficulty), newest first, with ' +
    'who recorded it, its difficulty (retail), what dropped, notes, and whether each entry is ' +
    'currently the ledger’s first kill.',
  tier: 'leader',
  input: z.object({
    raidId: raidIdSchema.optional(),
    bossId: z.string().min(1).optional(),
    difficulty: raidDifficultySchema.optional(),
  }),
  handler: async ({ raidId, bossId, difficulty }, { guildId, deps }) => {
    const flavor = deps.gameFlavor ?? DEFAULT_GAME_FLAVOR;
    const all = await deps.progress.listKills(guildId, raidId ? { raidId } : {});
    const firsts = firstKills(all);
    const filtered = all.filter(
      (k) =>
        (!bossId || k.bossId === bossId) && (!difficulty || (k.difficulty ?? null) === difficulty),
    );
    const kills: KillLogEntry[] = [...filtered]
      .sort((a, b) => b.killedAt - a.killedAt || b.recordedAt - a.recordedAt)
      .map((kill) => {
        const { raidName, bossName } = namesFor(flavor, kill.raidId, kill.bossId);
        const first = firsts.get(ledgerKey(kill))?.id === kill.id;
        return { ...kill, raidName, bossName, first };
      });
    return success(
      { kills },
      {
        reasoning: kills.length
          ? `${kills.length} kill${kills.length === 1 ? '' : 's'} recorded`
          : 'No kills recorded',
      },
    );
  },
});

export const killRemove = command({
  name: 'kill-remove',
  description:
    'Remove a recorded boss kill. Officer-only and destructive: previews the boss, raid, time, ' +
    'and whether the ledger’s first kill moves to the next-earliest kill (on retail, the first ' +
    'kill on that kill’s difficulty); confirm to delete.',
  tier: 'officer',
  destructive: true,
  input: z.object({ killId: z.string().min(1) }),
  handler: async ({ killId }, { guildId, deps, dryRun }) => {
    const flavor = deps.gameFlavor ?? DEFAULT_GAME_FLAVOR;
    const kill = await deps.progress.getKill(guildId, killId);
    if (!kill) {
      return error('KILL_NOT_FOUND', 'No recorded kill with that id', {
        suggestion: 'Check kill-list for the kill id',
        retryable: false,
      });
    }
    const raidKills = await deps.progress.listKills(guildId, { raidId: kill.raidId });
    const first = firstKills(raidKills).get(ledgerKey(kill));
    const wasFirstKill = first?.id === kill.id;
    const remaining = raidKills.filter((k) => ledgerKey(k) === ledgerKey(kill) && k.id !== kill.id);
    const replacement = wasFirstKill ? (remaining[0] ?? null) : null;
    const nextFirstKillAt = replacement?.killedAt ?? null;
    const { raidName, bossName } = namesFor(flavor, kill.raidId, kill.bossId);
    const when = formatUtcDay(kill.killedAt);

    // On retail the ledger counts each difficulty on its own, so say which one moves.
    const on = kill.difficulty ? ` ${DIFFICULTY_LABELS[kill.difficulty]}` : '';
    let ledgerEffect: string;
    if (!wasFirstKill) {
      ledgerEffect = `the${on} first kill stays on the ledger`;
    } else if (nextFirstKillAt !== null) {
      ledgerEffect = `the ledger’s${on} first kill moves to ${formatUtcDay(nextFirstKillAt)}`;
    } else if (on) {
      ledgerEffect = `${bossName} returns to unkilled on${on}`;
    } else {
      ledgerEffect = `${bossName} returns to unkilled on the ledger`;
    }

    if (dryRun) {
      return success(
        {
          willRemove: {
            id: kill.id,
            raidId: kill.raidId,
            raidName,
            bossId: kill.bossId,
            bossName,
            difficulty: kill.difficulty ?? null,
            killedAt: kill.killedAt,
            loot: kill.loot,
            note: kill.note,
            recordedBy: kill.recordedBy,
          },
          wasFirstKill,
          nextFirstKillAt,
        },
        { reasoning: `Removes ${bossName} (${raidName}, ${when}); ${ledgerEffect}` },
      );
    }

    await deps.progress.deleteKill(guildId, kill.id);
    return success(
      { removed: kill, wasFirstKill, nextFirstKillAt },
      { reasoning: `Removed ${bossName} (${raidName}, ${when}); ${ledgerEffect}` },
    );
  },
});
