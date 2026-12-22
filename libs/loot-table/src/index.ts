export {
  LOOT_TABLE_INSTANCE_KINDS,
  LOOT_TABLE_QUALITIES,
  LOOT_TABLE_SLOTS,
  type LootTableEntry,
  type LootTableInstanceKind,
  type LootTableQuality,
  type LootTableSlot,
} from './contract';
export { type GearPlannerProblem, type GearPlannerRead, readGearPlannerLink } from './gear-planner';
export {
  fitsGearSlot,
  GEAR_SLOT_LABELS,
  GEAR_SLOTS,
  type GearSlot,
  type WornSlot,
  wornSlot,
} from './gear-slots';
export { findGearItem, type GearItem, gearItems, piecesOfToken } from './items';
export {
  FOREVER_TIER_TOKENS,
  findTierToken,
  TIER_TOKEN_CLASSES,
  TIER_TOKEN_SETS,
  type TierToken,
  type TierTokenSet,
} from './tokens';

import type { LootTableEntry } from './contract';
import { gearItems } from './items';

const RAIDS = new Set(['Hyjal Summit', "Onyxia's Lair", 'The Barrow Deeps']);

/** Every item with a known drop location (#420 decision 1), dungeons and raids. */
export const LOOT_TABLE: readonly LootTableEntry[] = gearItems().flatMap((item) =>
  item.instance && item.boss
    ? [
        {
          itemId: item.itemId,
          itemName: item.itemName,
          slot: item.slot,
          quality: item.quality,
          instanceKind: RAIDS.has(item.instance) ? ('raid' as const) : ('dungeon' as const),
          instance: item.instance,
          boss: item.boss,
        },
      ]
    : [],
);

/** The entry for `itemId`, or undefined when it isn't in the curated table (decision 4). */
export function findLootTableEntry(
  itemId: number,
  table: readonly LootTableEntry[] = LOOT_TABLE,
): LootTableEntry | undefined {
  return table.find((entry) => entry.itemId === itemId);
}

/**
 * Items whose name starts with or contains `query` (case-insensitive), for the Gear page's
 * type-to-search picker (decision 3). Starts-with matches sort first, then alphabetically.
 */
export function searchLootTable(
  query: string,
  limit = 20,
  table: readonly LootTableEntry[] = LOOT_TABLE,
): LootTableEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const starts: LootTableEntry[] = [];
  const contains: LootTableEntry[] = [];
  for (const entry of table) {
    const name = entry.itemName.toLowerCase();
    if (name.startsWith(needle)) starts.push(entry);
    else if (name.includes(needle)) contains.push(entry);
  }
  const byName = (a: LootTableEntry, b: LootTableEntry) => a.itemName.localeCompare(b.itemName);
  return [...starts.sort(byName), ...contains.sort(byName)].slice(0, limit);
}

/** Every curated entry for one instance, boss first then alphabetical by item (browse view, decision 3). */
export function listLootTableByInstance(
  instance: string,
  table: readonly LootTableEntry[] = LOOT_TABLE,
): LootTableEntry[] {
  return table
    .filter((entry) => entry.instance === instance)
    .sort((a, b) => a.boss.localeCompare(b.boss) || a.itemName.localeCompare(b.itemName));
}
