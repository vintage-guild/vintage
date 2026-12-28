// Which gear slots each raider has used by winning with BIS, from the recorded Gargul awards.
import { bisConflict } from '@vintage/loot-core';
import { findGearItem, findTierToken, type WornSlot, wornSlot } from '@vintage/loot-table';
import type { GargulAward, LootItemDetails, LootTier } from '../contract';
import { nameKey } from './gargul-export';

/** The tier everything belongs to until an officer starts another. */
export const FIRST_TIER: LootTier = {
  id: 'first',
  name: 'Tier 1',
  startsOn: null,
  startsAt: 0,
};

/** Every tier, oldest first. The first always exists, saved or not, and starts at the beginning. */
export function withFirstTier(saved: readonly LootTier[]): LootTier[] {
  const tiers = [...saved].sort((a, b) => a.startsAt - b.startsAt);
  return tiers[0]?.startsAt === 0 ? tiers : [FIRST_TIER, ...tiers];
}

/** The tier an instant falls in. */
export function tierAt(tiers: readonly LootTier[], at: number): LootTier {
  return tiers.filter((tier) => tier.startsAt <= at).at(-1) ?? tiers[0] ?? FIRST_TIER;
}

/** Items looked up because the table doesn't have them, by id. */
export type LootItems = ReadonlyMap<number, Pick<LootItemDetails, 'slot'>>;

/** The slot an item uses: a tier token its set piece's, null when it has none or nobody knows. */
export function slotOfItem(itemId: number, items: LootItems): WornSlot | null {
  const slot = findTierToken(itemId)?.slot ?? findGearItem(itemId)?.slot ?? items.get(itemId)?.slot;
  return slot ? wornSlot(slot) : null;
}

/** The class Gargul recorded with one of the character's rolls. */
export const rolledClass = (awards: readonly GargulAward[], key: string) =>
  awards.flatMap((award) => award.rolls).find((roll) => roll.class && nameKey(roll.player) === key)
    ?.class ?? null;

/** An award that used a slot. */
export interface SlotUse {
  slot: WornSlot;
  award: GargulAward;
}

export interface BisLedger {
  /** Each raider's counted BIS wins, oldest first, by `nameKey`. */
  uses: ReadonlyMap<string, SlotUse[]>;
  /** Awards that didn't count because the raider's slot was already used, by ref. */
  repeats: ReadonlyMap<string, SlotUse[]>;
}

export const oldestFirst = (
  a: Pick<GargulAward, 'awardedAt' | 'ref'>,
  b: Pick<GargulAward, 'awardedAt' | 'ref'>,
) => a.awardedAt - b.awardedAt || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0);

/** Goes through one tier's awards in order. The first BIS win for a slot counts; a later one can't. */
export function bisLedger(awards: readonly GargulAward[], items: LootItems): BisLedger {
  const uses = new Map<string, SlotUse[]>();
  const repeats = new Map<string, SlotUse[]>();
  for (const award of [...awards].sort(oldestFirst)) {
    if (award.removed || award.rollType !== 'bis' || award.winner === null) continue;
    const slot = slotOfItem(award.itemId, items);
    if (!slot) continue;
    const key = nameKey(award.winner);
    const won = uses.get(key) ?? [];
    const used = bisConflict(won, slot);
    if (used) repeats.set(award.ref, used);
    else uses.set(key, [...won, { slot, award }]);
  }
  return { uses, repeats };
}
