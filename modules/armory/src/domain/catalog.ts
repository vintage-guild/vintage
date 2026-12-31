// One profession's recipe catalog from Blizzard's game data, as `armory-catalog-record` takes it.
import type { ForeverApi, ProfessionIndex } from '@vintage/forever-api';
import { DEFAULT_GAME_FLAVOR, type GameFlavor } from '@vintage/wow-data';
import { type CatalogCategory, isSkillRank } from '../contract';

export type CatalogClient = Pick<ForeverApi, 'profession' | 'professionSkillTier'>;

/**
 * The skill tiers worth reading. Forever gives a profession one tier, kept as is. Retail gives
 * one per expansion ("Khaz Algar Blacksmithing"); only the current expansion's counts, and it is
 * the newest: Blizzard numbers each expansion's tier above every older one, so the highest id.
 */
export function currentTiers<T extends { id: number }>(
  tiers: readonly T[],
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
): T[] {
  if (flavor !== 'retail' || tiers.length < 2) return [...tiers];
  return [tiers.reduce((newest, t) => (t.id > newest.id ? t : newest))];
}

/** The professions worth a catalog: all but Blizzard's "Test Profession". */
export const catalogProfessions = (index: ProfessionIndex) =>
  index.professions.flatMap(({ id, name }) => (name && !/^test/i.test(name) ? [{ id, name }] : []));

/**
 * Blizzard's Forever data still lists Season of Discovery's recipes, all in a category of that name.
 * They can't be learned in Forever, and many share a name with one that can, so go by the category.
 */
const isOtherGame = (category: string | undefined) =>
  /^season of discovery$/i.test(category?.trim() ?? '');

/**
 * Every category with a named recipe across the profession's current skill tiers
 * (`currentTiers`), without the skill's own ranks or
 * Season of Discovery's recipes. Throws on failure.
 */
export async function fetchCatalog(
  client: CatalogClient,
  id: number,
  profession: string,
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
): Promise<CatalogCategory[]> {
  const categories: CatalogCategory[] = [];
  for (const tier of currentTiers((await client.profession(id))?.skill_tiers ?? [], flavor)) {
    const detail = await client.professionSkillTier(id, tier.id);
    for (const c of detail?.categories ?? []) {
      if (isOtherGame(c.name)) continue;
      const recipes = c.recipes.flatMap((r) =>
        r.name && !isSkillRank({ name: r.name }, profession) ? [{ id: r.id, name: r.name }] : [],
      );
      if (recipes.length > 0) categories.push({ name: c.name ?? 'Other', recipes });
    }
  }
  return categories;
}
