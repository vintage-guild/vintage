// Profession-filtered multi-recipe maker lookup (#491). Resolves one or more comma-separated
// canonical recipe names in a chosen profession to the guild members (with Discord attribution)
// who can craft them. Requires member tier because it returns guild member Discord ids.
import { error, success } from '@vintage/guild-kit';
import { DEFAULT_GAME_FLAVOR } from '@vintage/wow-data';
import { z } from 'zod';
import { RECIPE_FINDER_MAX_INPUT_LENGTH, RECIPE_FINDER_MAX_RECIPES } from '../contract';
import { findRecipeMakers, resolveProfession, supportedProfessions } from '../domain/recipe-finder';
import { command } from '../store';

export const armoryRecipeFind = command({
  name: 'armory-recipe-find',
  description:
    'Find guild members who can craft one or more comma-separated recipes in a chosen ' +
    'profession. Normalizes whitespace, deduplicates repeated recipes, validates names against ' +
    'the guild’s synced profession catalog and roster recipes, and groups makers under each ' +
    'recipe with Discord member attribution (deduplicated across a member’s alts). Accepts at ' +
    `most ${RECIPE_FINDER_MAX_RECIPES} distinct recipes per lookup. Errors: ` +
    'PROFESSION_NOT_FOUND, NO_RECIPES, TOO_MANY_RECIPES.',
  tier: 'member',
  input: z.object({
    profession: z.string().trim().min(1).max(48),
    recipes: z.string().max(RECIPE_FINDER_MAX_INPUT_LENGTH),
  }),
  handler: async ({ profession, recipes }, { guildId, deps }) => {
    const flavor = deps.gameFlavor ?? DEFAULT_GAME_FLAVOR;
    const canonicalProfession = resolveProfession(profession, flavor);
    if (!canonicalProfession) {
      return error('PROFESSION_NOT_FOUND', `Unsupported profession "${profession}"`, {
        suggestion: `Choose one of: ${supportedProfessions(flavor).join(', ')}`,
        retryable: false,
      });
    }

    const [catalog, entries, known, links, characters, members] = await Promise.all([
      deps.armoryCatalog.listCatalog(guildId),
      deps.armoryRoster.listEntries(guildId),
      deps.armoryRoster.listRecipes(guildId),
      deps.armory.listLinks(guildId),
      deps.armoryCharacters.listCharacters(guildId),
      deps.armoryMembers ? deps.armoryMembers.listMembers(guildId) : Promise.resolve([]),
    ]);

    const outcome = findRecipeMakers(canonicalProfession, recipes, {
      catalog,
      entries,
      known,
      links,
      characters,
      members,
      ...(deps.guildRealm ? { guildRealm: deps.guildRealm } : {}),
    });

    if (!outcome.ok) {
      return error(outcome.code, outcome.message, {
        suggestion: outcome.suggestion,
        retryable: false,
      });
    }

    const { result } = outcome;
    const unknownNote = result.unknown.length > 0 ? `, ${result.unknown.length} unknown` : '';
    return success(result, {
      reasoning: `${canonicalProfession}: ${result.recipes.length} recipe(s) resolved${unknownNote}`,
    });
  },
});
