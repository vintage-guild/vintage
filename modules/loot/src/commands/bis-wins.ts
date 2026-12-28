import { bisLedger, tierAt, withFirstTier } from '../domain/bis-ledger';
import type { LootStore } from '../store';
import { isCorrected } from './gargul';
import { loadItems } from './items';

/**
 * The BIS wins of the tier running at `at`, and the awards officers corrected as Gargul has them,
 * for the addon import: the game's own record can't know about either.
 */
export async function bisWinsAt(
  deps: { loot: Pick<LootStore, 'listTiers' | 'listGargulAwards' | 'listItems'> },
  guildId: string,
  at: number,
) {
  const tiers = withFirstTier(await deps.loot.listTiers(guildId));
  const tier = tierAt(tiers, at);
  const to = tiers[tiers.indexOf(tier) + 1]?.startsAt;
  const awards = await deps.loot.listGargulAwards(guildId, {
    from: tier.startsAt,
    ...(to === undefined ? {} : { to }),
  });
  const items = await loadItems(deps, guildId);
  return {
    tierStartsAt: tier.startsAt,
    wins: [...bisLedger(awards, items).uses.values()].flat().map(({ slot, award }) => ({
      name: award.winner ?? '',
      slot,
      itemId: award.itemId,
      at: award.awardedAt,
    })),
    corrected: awards.flatMap((award) =>
      award.exported && isCorrected(award)
        ? [{ itemId: award.exported.itemId, at: award.awardedAt }]
        : [],
    ),
  };
}
