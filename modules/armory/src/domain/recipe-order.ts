// The order every recipe list shows: highest level first, then rarity, then name.
import type { StoredRecipeItem } from '../contract';

const QUALITIES = ['poor', 'common', 'uncommon', 'rare', 'epic', 'legendary', 'artifact'];

/**
 * An enchant or a tinker makes no item, and Blizzard doesn't say what skill a recipe needs, so its
 * level is that of its best material. Item levels from Wowhead's Forever tooltips, 2026-12-31.
 */
const MATERIAL_LEVELS: Readonly<Record<string, number>> = {
  'Mote of Magic': 5,
  'Strange Dust': 10,
  'Lesser Magic Essence': 10,
  'Greater Magic Essence': 15,
  'Lesser Astral Essence': 20,
  'Small Glimmering Shard': 20,
  'Soul Dust': 25,
  'Greater Astral Essence': 25,
  'Large Glimmering Shard': 25,
  'Lesser Mystic Essence': 30,
  'Small Glowing Shard': 30,
  'Vision Dust': 35,
  'Greater Mystic Essence': 35,
  'Large Glowing Shard': 35,
  'Lesser Nether Essence': 40,
  'Small Radiant Shard': 40,
  'Dream Dust': 45,
  'Greater Nether Essence': 45,
  'Large Radiant Shard': 45,
  'Lesser Eternal Essence': 50,
  'Small Brilliant Shard': 50,
  'Illusion Dust': 55,
  'Greater Eternal Essence': 55,
  'Large Brilliant Shard': 55,
  'Delicate Arcanite Converter': 58,
  'Nexus Crystal': 60,
  'Righteous Orb': 60,
};

/** What sorts last: no details yet, or no material above. */
const UNKNOWN = -1;

const levelOf = (item: StoredRecipeItem | undefined): number =>
  item?.itemLevel ??
  Math.max(UNKNOWN, ...(item?.materials ?? []).map((name) => MATERIAL_LEVELS[name] ?? UNKNOWN));

/** Compares two recipes by what the catalog sync knows about them. */
export function recipeOrder(items: readonly StoredRecipeItem[]) {
  const ranks = new Map(
    items.map((item) => [
      item.recipeId,
      { level: levelOf(item), quality: QUALITIES.indexOf(item.quality ?? '') },
    ]),
  );
  const none = { level: UNKNOWN, quality: UNKNOWN };
  return (a: { id: number; name: string }, b: { id: number; name: string }): number => {
    const [x, y] = [ranks.get(a.id) ?? none, ranks.get(b.id) ?? none];
    return y.level - x.level || y.quality - x.quality || a.name.localeCompare(b.name);
  };
}
