// Forever's tier tokens: the item a boss drops in place of a set piece, and the slot that piece
// fills, so a council or a wishlist can treat a token like the gear it turns into.
//
// Source: the `-- Forever` block of RCLootCouncil 3.26.1's `Utils/tokenData.lua`
// (evil-morfar/RCLootCouncil2, LGPL-3.0), the only part of its table that is Forever's. Its other
// entries (Naxxramas, retail) are other game versions' tokens and are left out. Item 279027 sits
// in the run but isn't in that table; it is left out rather than guessed. The addon's twin is
// `addon/Vintage/Core/Tokens.lua`, and a test keeps the two the same.
import type { LootTableSlot } from './contract';

/** The three token families, as the token names say ("… of the Warden"). */
export const TIER_TOKEN_SETS = ['warden', 'sentinel', 'harbinger'] as const;
export type TierTokenSet = (typeof TIER_TOKEN_SETS)[number];

/** The classes each family serves, as the tokens' tooltips say. */
export const TIER_TOKEN_CLASSES: Record<TierTokenSet, readonly string[]> = {
  warden: ['hunter', 'mage', 'druid'],
  sentinel: ['paladin', 'rogue', 'priest'],
  harbinger: ['warrior', 'shaman', 'warlock'],
};

/** A token and the set piece's slot. */
export interface TierToken {
  itemId: number;
  itemName: string;
  slot: LootTableSlot;
  set: TierTokenSet;
}

export const FOREVER_TIER_TOKENS: readonly TierToken[] = [
  { itemId: 279024, itemName: 'Corrupted Chestguard of the Warden', slot: 'chest', set: 'warden' },
  {
    itemId: 279025,
    itemName: 'Corrupted Chestguard of the Sentinel',
    slot: 'chest',
    set: 'sentinel',
  },
  {
    itemId: 279026,
    itemName: 'Corrupted Chestguard of the Harbinger',
    slot: 'chest',
    set: 'harbinger',
  },
  {
    itemId: 279028,
    itemName: 'Corrupted Pauldrons of the Warden',
    slot: 'shoulder',
    set: 'warden',
  },
  {
    itemId: 279029,
    itemName: 'Corrupted Pauldrons of the Sentinel',
    slot: 'shoulder',
    set: 'sentinel',
  },
  {
    itemId: 279030,
    itemName: 'Corrupted Pauldrons of the Harbinger',
    slot: 'shoulder',
    set: 'harbinger',
  },
  { itemId: 279031, itemName: 'Corrupted Helm of the Warden', slot: 'head', set: 'warden' },
  { itemId: 279032, itemName: 'Corrupted Helm of the Sentinel', slot: 'head', set: 'sentinel' },
  { itemId: 279033, itemName: 'Corrupted Helm of the Harbinger', slot: 'head', set: 'harbinger' },
  { itemId: 279034, itemName: 'Corrupted Gloves of the Warden', slot: 'hands', set: 'warden' },
  { itemId: 279035, itemName: 'Corrupted Gloves of the Sentinel', slot: 'hands', set: 'sentinel' },
  {
    itemId: 279036,
    itemName: 'Corrupted Gloves of the Harbinger',
    slot: 'hands',
    set: 'harbinger',
  },
  { itemId: 279037, itemName: 'Corrupted Leggings of the Warden', slot: 'legs', set: 'warden' },
  {
    itemId: 279038,
    itemName: 'Corrupted Leggings of the Sentinel',
    slot: 'legs',
    set: 'sentinel',
  },
  {
    itemId: 279039,
    itemName: 'Corrupted Leggings of the Harbinger',
    slot: 'legs',
    set: 'harbinger',
  },
  { itemId: 279040, itemName: 'Corrupted Boots of the Warden', slot: 'feet', set: 'warden' },
  { itemId: 279041, itemName: 'Corrupted Boots of the Sentinel', slot: 'feet', set: 'sentinel' },
  { itemId: 279042, itemName: 'Corrupted Boots of the Harbinger', slot: 'feet', set: 'harbinger' },
];

/** The token with this item id, or undefined for anything that isn't a known Forever token. */
export function findTierToken(
  itemId: number,
  tokens: readonly TierToken[] = FOREVER_TIER_TOKENS,
): TierToken | undefined {
  return tokens.find((token) => token.itemId === itemId);
}
