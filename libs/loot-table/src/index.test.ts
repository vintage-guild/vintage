import { describe, expect, it } from 'vitest';
import type { LootTableEntry } from './contract';
import { findLootTableEntry, listLootTableByInstance, searchLootTable } from './index';

const FIXTURE: LootTableEntry[] = [
  {
    itemId: 10775,
    itemName: "Carapace of Tuten'kash",
    slot: 'chest',
    quality: 'rare',
    instanceKind: 'dungeon',
    instance: 'Razorfen Downs',
    boss: "Tuten'kash",
  },
  {
    itemId: 10776,
    itemName: 'Silky Spider Cape',
    slot: 'back',
    quality: 'rare',
    instanceKind: 'dungeon',
    instance: 'Razorfen Downs',
    boss: "Tuten'kash",
  },
  {
    itemId: 10762,
    itemName: 'Robes of the Lich',
    slot: 'chest',
    quality: 'rare',
    instanceKind: 'dungeon',
    instance: 'Razorfen Downs',
    boss: 'Amnennar the Coldbringer',
  },
];

describe('findLootTableEntry', () => {
  it('finds an entry by item id', () => {
    expect(findLootTableEntry(10776, FIXTURE)?.itemName).toBe('Silky Spider Cape');
  });

  it('returns undefined for an item not in the table', () => {
    expect(findLootTableEntry(1, FIXTURE)).toBeUndefined();
  });
});

describe('searchLootTable', () => {
  it('ranks a starts-with match before a contains-only match', () => {
    const results = searchLootTable('cara', 20, FIXTURE);
    expect(results.map((e) => e.itemName)).toEqual(["Carapace of Tuten'kash"]);
  });

  it('is case-insensitive and matches mid-name', () => {
    const results = searchLootTable('LICH', 20, FIXTURE);
    expect(results.map((e) => e.itemName)).toEqual(['Robes of the Lich']);
  });

  it('returns nothing for a blank query', () => {
    expect(searchLootTable('   ', 20, FIXTURE)).toEqual([]);
  });

  it('respects the limit', () => {
    expect(searchLootTable('e', 1, FIXTURE)).toHaveLength(1);
  });
});

describe('listLootTableByInstance', () => {
  it('lists every entry for the instance, grouped by boss then item name', () => {
    const results = listLootTableByInstance('Razorfen Downs', FIXTURE);
    expect(results.map((e) => e.itemName)).toEqual([
      'Robes of the Lich',
      "Carapace of Tuten'kash",
      'Silky Spider Cape',
    ]);
  });

  it('returns nothing for an instance with no entries', () => {
    expect(listLootTableByInstance('Scholomance', FIXTURE)).toEqual([]);
  });
});
