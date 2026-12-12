import { success } from '@vintage/guild-kit';
import { DEFAULT_GAME_FLAVOR } from '@vintage/wow-data';
import { z } from 'zod';
import { raidsFor, raidsOpenFor } from '../contract';
import { buildProgress } from '../domain/ledger';
import { command } from '../store';

export const progressGet = command({
  name: 'progress-get',
  description:
    'The progression ledger: the guild’s raids (Forever’s three launch raids, or retail’s ' +
    'current expansion), every boss with the guild’s first-kill time (null until it dies) and, ' +
    'on retail, its first kill per difficulty, the next target per raid and difficulty, the ' +
    'totals, and the latest first kill with its loot. Before the raids unlock, `open` is false ' +
    'and every slot is empty. Boss names flagged `datamined` come from the beta client, not ' +
    'from Blizzard. Public: omits recorder ids and kill notes.',
  tier: 'public',
  input: z.object({}),
  handler: async (_input, { guildId, deps, now }) => {
    const flavor = deps.gameFlavor ?? DEFAULT_GAME_FLAVOR;
    const { opensAt, opensOn } = raidsOpenFor(flavor);
    const kills = await deps.progress.listKills(guildId);
    return success(buildProgress(kills, now(), raidsFor(flavor), opensAt, opensOn));
  },
});
