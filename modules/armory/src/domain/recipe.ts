// One recipe's details for the website: the item it makes (in Blizzard's own display strings) or
// what the enchant does, its icon, and its reagents. Pure but for the injected client.
import {
  type ForeverApi,
  type Item,
  itemSlotParts,
  itemStats,
  itemTooltipLines,
  type Recipe,
  tidyTooltipLines,
} from '@vintage/forever-api';
import type { RecipeDetail } from '../contract';

export type RecipeClient = Pick<ForeverApi, 'recipe' | 'item' | 'itemIcon' | 'recipeIcon'>;

export type RecipeDetailFetch = Required<Omit<RecipeDetail, 'id' | 'guildId' | 'syncedAt'>>;

/** Bounds `armory-recipe-detail-record` checks; an odd item is trimmed, not refused. */
export const RECIPE_LIMITS = {
  lines: 40,
  line: 300,
  reagents: 20,
  name: 120,
  quantity: 1000,
  level: 10_000,
};
const LIMITS = RECIPE_LIMITS;

/** Icons go into the page as they are, so only Blizzard's image server is taken. */
export const RECIPE_ICON_URL = /^https:\/\/render\.worldofwarcraft\.com\/[\w./-]+\.(jpg|png)$/;

/** A line cut at the limit ends in "…" rather than mid-word. */
const cut = (text: string) =>
  text.length <= LIMITS.line ? text : `${text.slice(0, LIMITS.line - 1).trimEnd()}…`;

/** What an enchant or a tinker does, one line per paragraph, as effect text. */
const effectLines = (recipe: Recipe | null): string[] =>
  tidyTooltipLines([recipe?.description], LIMITS).map((line) => cut(`~${line}`));

/**
 * What a recipe does or makes, on one line: an enchant's effect, "Head, Plate · +18 Strength" for
 * gear, a potion's use, and the item's name first when the recipe's doesn't say it (Smelt Copper).
 * Null when the name says it all.
 */
export function recipeSummary(recipe: Recipe | null, item: Item | null): string | null {
  const itemName = item?.name ?? recipe?.crafted_item?.name;
  if (!recipe?.crafted_item) {
    return cut((recipe?.description ?? '').replace(/\s+/g, ' ').trim()) || null;
  }
  const inventory = item?.preview_item?.inventory_type?.type;
  const parts = [itemName && itemName !== recipe.name ? `Makes ${itemName}` : ''];
  const bag = item?.preview_item?.container_slots?.display_string;
  const stats = item ? itemStats(item, false).join(', ') : '';
  if (item && bag) parts.push(bag);
  else if (item && inventory && inventory !== 'NON_EQUIP') {
    parts.push(itemSlotParts(item).join(', '), stats);
  }
  if (item && !bag && !stats) {
    const use = itemTooltipLines(item, LIMITS).find((line) => line.startsWith('~'));
    parts.push(use?.replace(/^~(Use: )?/, '').replace(/ \([^()]* Cooldown\)$/, '') ?? '');
  }
  return cut(parts.filter(Boolean).join(' · ').replace(/ {2,}/g, ' ')) || null;
}

export function toRecipeDetail(
  recipeId: number,
  recipe: Recipe | null,
  item: Item | null,
  iconUrl: string | null,
): RecipeDetailFetch {
  const name = item?.name ?? recipe?.crafted_item?.name ?? null;
  return {
    recipeId,
    itemId: recipe?.crafted_item?.id ?? null,
    itemName: name?.slice(0, LIMITS.name) ?? null,
    quality: item?.quality?.type.toLowerCase().slice(0, 24) ?? null,
    quantity: Math.min(Math.max(recipe?.crafted_quantity?.value ?? 1, 0), LIMITS.quantity),
    lines: item ? itemTooltipLines(item, LIMITS) : effectLines(recipe),
    reagents: (recipe?.reagents ?? [])
      .flatMap((r) =>
        r.reagent.name
          ? [
              {
                name: r.reagent.name.slice(0, LIMITS.name),
                quantity: Math.min(Math.max(r.quantity, 0), LIMITS.quantity),
              },
            ]
          : [],
      )
      .slice(0, LIMITS.reagents),
    itemLevel: item?.level ? Math.min(Math.max(Math.round(item.level), 0), LIMITS.level) : null,
    iconUrl: iconUrl && RECIPE_ICON_URL.test(iconUrl) ? iconUrl : null,
    summary: recipeSummary(recipe, item),
  };
}

/** Ask Blizzard about one recipe, the item it makes, and the icon. Throws when a request fails. */
export async function fetchRecipeDetail(
  client: RecipeClient,
  recipeId: number,
): Promise<RecipeDetailFetch> {
  const recipe = await client.recipe(recipeId);
  const itemId = recipe?.crafted_item?.id;
  // A recipe's own icon is often a generic one, so the item's comes first.
  const [item, icon] = itemId
    ? await Promise.all([client.item(itemId), client.itemIcon(itemId)])
    : [null, null];
  return toRecipeDetail(recipeId, recipe, item, icon ?? (await client.recipeIcon(recipeId)));
}
