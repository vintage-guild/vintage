// Gargul records an award again each time the master looter retries the trade. A retry copies the
// first award's rolls, down to the second, and has no item id: Gargul gives an item's id to one
// award only (its AwardedLoot.lua, and a real export of 2026-12-22). The addon's
// Core/BisSlots.lua follows the same rule.
import type { GargulAward } from '../contract';
import { oldestFirst } from './bis-ledger';
import { nameKey } from './gargul-export';

/** What a retry shares with the first award: the item, the winner, and every roll. */
function rollOffKey({ exported, rolls }: GargulAward): string | null {
  if (!exported?.winner || !rolls.length || rolls.some((roll) => roll.at === null)) return null;
  return JSON.stringify([
    exported.itemId,
    nameKey(exported.winner),
    rolls.map((roll) => [nameKey(roll.player), roll.amount, roll.type, roll.at]),
  ]);
}

/** Two copies of an item can both go to one raider from one roll-off; each then has its own id. */
const isRetryOf = (award: GargulAward, other: GargulAward) =>
  award.itemGuid
    ? award.itemGuid === other.itemGuid && oldestFirst(other, award) < 0
    : Boolean(other.itemGuid) || oldestFirst(other, award) < 0;

/** The refs of awards that repeat another. One an officer changed or restored is never among them. */
export function retriedAwards(awards: readonly GargulAward[]): Set<string> {
  const rollOffs = new Map<string, GargulAward[]>();
  for (const award of awards) {
    const key = award.removed ? null : rollOffKey(award);
    if (key) rollOffs.set(key, [...(rollOffs.get(key) ?? []), award]);
  }
  return new Set(
    [...rollOffs.values()].flatMap((same) =>
      same
        .filter((award) => !award.changes.length)
        .filter((award) => same.some((other) => other !== award && isRetryOf(award, other)))
        .map((award) => award.ref),
    ),
  );
}

/** Two copies of the item for certain: each has its own id, or its own rolls. */
const areTwoDrops = (a: GargulAward, b: GargulAward) =>
  Boolean(a.itemGuid && b.itemGuid && a.itemGuid !== b.itemGuid) ||
  Boolean(a.rolls.length && b.rolls.length);

/**
 * The refs of awards that may repeat another: same item, winner, and night, but one of the two has
 * no rolls to compare. That one is named, or the later when neither has any. An officer decides.
 */
export function possibleDuplicates(
  awards: readonly GargulAward[],
  night: (award: GargulAward) => string,
): Set<string> {
  const seen = new Map<string, GargulAward[]>();
  const found = new Set<string>();
  for (const award of [...awards].sort(oldestFirst)) {
    if (award.removed || award.winner === null) continue;
    const key = JSON.stringify([award.itemId, nameKey(award.winner), night(award)]);
    const earlier = seen.get(key) ?? [];
    seen.set(key, [...earlier, award]);
    for (const other of earlier) {
      if (!areTwoDrops(award, other)) found.add(award.rolls.length ? other.ref : award.ref);
    }
  }
  return found;
}
