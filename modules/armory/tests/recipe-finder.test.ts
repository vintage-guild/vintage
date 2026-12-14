import { type Caller, systemCaller } from '@vintage/guild-kit';
import { fixedClock, makeCaller, testRegistry } from '@vintage/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  armoryCommands,
  encodeRecipeToken,
  parseRecipeSubmission,
  professionRecipeNames,
  splitRecipeSegments,
  suggestRecipes,
} from '../src/commands';
import {
  RECIPE_FINDER_AUTOCOMPLETE_MAX_CHOICES,
  RECIPE_FINDER_AUTOCOMPLETE_MAX_LENGTH,
  RECIPE_FINDER_MAX_RECIPES,
  type RecipeFinderResult,
  type RosterFetchResult,
  type RosterMember,
  type RosterRecipe,
} from '../src/contract';
import type { ArmoryDeps } from '../src/store';
import { createMemoryArmoryDeps, type MemoryArmoryDeps } from '../src/testing';

const GUILD_A = 'g-vintage';
const GUILD_B = 'g-other';
const memberCaller = (guildId = GUILD_A): Caller => ({
  ...makeCaller('member'),
  guildId,
});

let deps: MemoryArmoryDeps;
let registry: ReturnType<typeof testRegistry<ArmoryDeps>>;

beforeEach(() => {
  deps = createMemoryArmoryDeps();
  registry = testRegistry<ArmoryDeps>([...armoryCommands], fixedClock(Date.UTC(2026, 11, 10)));
});

const run = (name: string, input: unknown, caller: Caller) =>
  registry.execute({ name, input, caller }, deps);

const rosterMember = (
  blizzardId: number,
  name: string,
  surname: string,
  realm?: string,
): RosterMember => ({
  blizzardId,
  name,
  surname,
  ...(realm ? { realm } : {}),
  slug: realm ? `${name}-${realm}`.toLowerCase() : `${name}-${surname}`.toLowerCase(),
  level: 60,
  guildRank: 3,
});

const enriched = (
  profession: string,
  skill: number,
  recipes: RosterRecipe[],
): RosterFetchResult => ({
  status: 'found',
  className: 'Rogue',
  raceName: 'Human',
  activeSpec: 'Combat',
  professions: [{ name: profession, level: skill, maxLevel: 300 }],
  recipes,
  avatarUrl: null,
  profileUrl: null,
});

describe('comma-aware tokenization and escaping', () => {
  it('splits unescaped commas while keeping escaped commas and backslashes intact', () => {
    expect(splitRecipeSegments('Rugged Leather Pack, Reinforced Leather Gloves')).toEqual([
      'Rugged Leather Pack',
      ' Reinforced Leather Gloves',
    ]);
    expect(splitRecipeSegments('Elixir of Might\\, Greater, Flask of the Titans')).toEqual([
      'Elixir of Might, Greater',
      ' Flask of the Titans',
    ]);
    expect(splitRecipeSegments('Path\\\\One, Path\\,Two')).toEqual(['Path\\One', ' Path,Two']);
    expect(splitRecipeSegments('Rugged Leather Pack, ')).toEqual(['Rugged Leather Pack', ' ']);
  });

  it('normalizes whitespace, deduplicates case-insensitively, and coalesces unescaped comma names', () => {
    const catalog = [
      'Rugged Leather Pack',
      'Reinforced Leather Gloves',
      'Elixir of Might, Greater',
    ];
    expect(
      parseRecipeSubmission(
        '  rugged   leather  pack , , RUGGED LEATHER PACK , Elixir of Might, Greater , Mystery Boots , mystery boots ',
        catalog,
      ),
    ).toEqual({
      resolved: ['Rugged Leather Pack', 'Elixir of Might, Greater'],
      unknown: ['Mystery Boots'],
      duplicateCount: 2,
    });
  });
});

describe('suggestRecipes (comma-aware multi-recipe autocomplete)', () => {
  const leatherRecipes = [
    'Rugged Leather Pack',
    'Reinforced Leather Gloves',
    'Heavy Scorpid Bracers',
    'Devilsaur Gauntlets',
    'Elixir of Might, Greater',
  ];

  it('completes partial matches for the first segment with canonical names', () => {
    expect(suggestRecipes('rug', leatherRecipes)).toEqual([
      { name: 'Rugged Leather Pack', value: 'Rugged Leather Pack' },
    ]);
  });

  it('completes the current segment after a comma, preserves prior selections, and excludes them', () => {
    const suggestions = suggestRecipes('Rugged Leather Pack, ', leatherRecipes);
    expect(suggestions.map((s) => s.name)).not.toContain('Rugged Leather Pack');
    expect(suggestions).toContainEqual({
      name: 'Reinforced Leather Gloves',
      value: 'Rugged Leather Pack, Reinforced Leather Gloves',
    });

    const filtered = suggestRecipes('rugged leather pack, rein', leatherRecipes);
    expect(filtered).toEqual([
      {
        name: 'Reinforced Leather Gloves',
        value: 'Rugged Leather Pack, Reinforced Leather Gloves',
      },
    ]);
  });

  it('deduplicates repeated prior selections before building suggestion values', () => {
    const suggestions = suggestRecipes(
      'rugged leather pack, Rugged Leather Pack, dev',
      leatherRecipes,
    );
    expect(suggestions).toEqual([
      {
        name: 'Devilsaur Gauntlets',
        value: 'Rugged Leather Pack, Devilsaur Gauntlets',
      },
    ]);
  });

  it('escapes commas in canonical recipe names and handles both escaped and unescaped typing', () => {
    const first = suggestRecipes('elixir of might', leatherRecipes);
    expect(first).toEqual([
      {
        name: 'Elixir of Might, Greater',
        value: encodeRecipeToken('Elixir of Might, Greater'),
      },
    ]);
    expect(first[0]?.value).toBe('Elixir of Might\\, Greater');

    // Unescaped comma while typing a comma-containing catalog name keeps completing it.
    const unescaped = suggestRecipes('Elixir of Might, Gre', leatherRecipes);
    expect(unescaped).toEqual([
      {
        name: 'Elixir of Might, Greater',
        value: 'Elixir of Might\\, Greater',
      },
    ]);

    // Continuing after selecting an escaped comma recipe appends cleanly.
    const next = suggestRecipes('Elixir of Might\\, Greater, rug', leatherRecipes);
    expect(next).toEqual([
      {
        name: 'Rugged Leather Pack',
        value: 'Elixir of Might\\, Greater, Rugged Leather Pack',
      },
    ]);
  });

  it('enforces Discord’s 100-character choice value limit without mid-recipe truncation', () => {
    const longPrefix =
      'Rugged Leather Pack, Reinforced Leather Gloves, Heavy Scorpid Bracers, Devilsaur Gauntlets';
    // longPrefix is 90 chars; adding ", Short Bag" = 101 (> 100), adding ", Fur Bag" = 99 (<= 100).
    expect(longPrefix.length).toBe(90);
    const catalog = [...leatherRecipes, 'Fur Bag', 'Short Bag', 'Very Long Leather Mantle'];
    const suggestions = suggestRecipes(`${longPrefix}, `, catalog);
    expect(suggestions).toEqual([
      {
        name: 'Fur Bag',
        value: `${longPrefix}, Fur Bag`,
      },
    ]);
    for (const choice of suggestions) {
      expect(choice.name.length).toBeLessThanOrEqual(RECIPE_FINDER_AUTOCOMPLETE_MAX_LENGTH);
      expect(choice.value.length).toBeLessThanOrEqual(RECIPE_FINDER_AUTOCOMPLETE_MAX_LENGTH);
    }

    // When the prefix leaves no room for any remaining recipe, return no broken suggestions.
    expect(suggestRecipes(`${'A'.repeat(98)}, `, ['Fur Bag'])).toEqual([]);
  });

  it('caps autocomplete results at Discord’s 25-choice limit and stops at maxRecipes', () => {
    const many = Array.from({ length: 40 }, (_, i) => `Leather Item ${String(i).padStart(2, '0')}`);
    const suggestions = suggestRecipes('leather', many);
    expect(suggestions).toHaveLength(RECIPE_FINDER_AUTOCOMPLETE_MAX_CHOICES);

    const tenSelected = many.slice(0, RECIPE_FINDER_MAX_RECIPES).join(', ');
    expect(suggestRecipes(`${tenSelected}, `, many, { maxLength: 500 })).toEqual([]);
  });
});

describe('armory-recipe-find command', () => {
  const pack: RosterRecipe = {
    id: 2001,
    name: 'Rugged Leather Pack',
    profession: 'Leatherworking',
  };
  const gloves: RosterRecipe = {
    id: 2002,
    name: 'Reinforced Leather Gloves',
    profession: 'Leatherworking',
  };
  const unusedBelt: RosterRecipe = {
    id: 2003,
    name: 'Unlearned Leather Belt',
    profession: 'Leatherworking',
  };
  const skillRank: RosterRecipe = {
    id: 2004,
    name: 'Leatherworking',
    profession: 'Leatherworking',
  };
  const flask: RosterRecipe = { id: 3001, name: 'Flask of the Titans', profession: 'Alchemy' };

  async function seedGuildA() {
    await run(
      'armory-catalog-record',
      {
        profession: 'Leatherworking',
        professionId: 165,
        categories: [
          {
            name: 'Bags & Armor',
            recipes: [
              { id: pack.id, name: pack.name },
              { id: gloves.id, name: gloves.name },
              { id: unusedBelt.id, name: unusedBelt.name },
              { id: skillRank.id, name: skillRank.name },
            ],
          },
        ],
      },
      systemCaller(GUILD_A),
    );
    await run(
      'armory-catalog-record',
      {
        profession: 'Alchemy',
        professionId: 171,
        categories: [{ name: 'Flasks', recipes: [{ id: flask.id, name: flask.name }] }],
      },
      systemCaller(GUILD_A),
    );

    await run(
      'armory-guild-roster-record',
      {
        members: [
          rosterMember(1, 'Rowan', 'Swift'),
          rosterMember(2, 'Rowanalt', 'Swift'),
          rosterMember(3, 'Mira', 'Vale'),
          rosterMember(4, 'Jax', 'Stone'),
          rosterMember(5, 'Ghost', 'Departed'),
          rosterMember(6, 'Unlinked', 'Crafter'),
        ],
        enriched: [
          {
            slug: 'rowan-swift',
            result: enriched('Leatherworking', 300, [pack, gloves, skillRank]),
          },
          { slug: 'rowanalt-swift', result: enriched('Leatherworking', 225, [pack]) },
          { slug: 'mira-vale', result: enriched('Leatherworking', 280, [pack]) },
          { slug: 'jax-stone', result: enriched('Leatherworking', 290, [gloves]) },
          { slug: 'ghost-departed', result: enriched('Leatherworking', 300, [pack]) },
          { slug: 'unlinked-crafter', result: enriched('Leatherworking', 250, [gloves]) },
        ],
      },
      systemCaller(GUILD_A),
    );

    deps.auditMembers.set(GUILD_A, [
      { id: 'm-rowan', discordId: 'd-rowan', displayName: 'Rowan', rank: 'raider', inServer: true },
      { id: 'm-mira', discordId: 'd-mira', displayName: 'Mira', rank: 'member', inServer: true },
      { id: 'm-jax', discordId: 'd-jax', displayName: 'Jax', rank: 'recruit', inServer: true },
      {
        id: 'm-ghost',
        discordId: 'd-ghost',
        displayName: 'Ghost',
        rank: 'raider',
        inServer: false,
      },
    ]);

    deps.characters.set(GUILD_A, [
      // Matched via registered full name ("First Last")
      { id: 'c-rowan', memberId: 'm-rowan', name: 'Rowan Swift', class: 'rogue' },
      { id: 'c-rowanalt', memberId: 'm-rowan', name: 'Rowanalt Swift', class: 'hunter' },
      // Matched via explicit armory link (character has first-name-only registration)
      { id: 'c-mira', memberId: 'm-mira', name: 'Mira', class: 'druid' },
      { id: 'c-jax', memberId: 'm-jax', name: 'Jax Stone', class: 'shaman' },
      { id: 'c-ghost', memberId: 'm-ghost', name: 'Ghost Departed', class: 'rogue' },
    ]);

    await deps.armory.insertLink({
      guildId: GUILD_A,
      characterId: 'c-mira',
      name: 'Mira',
      surname: 'Vale',
      slug: 'mira-vale',
      status: 'found',
      profile: null,
      equipment: [],
      avatarUrl: null,
      classMismatch: false,
      error: null,
      linkedBy: 'm-mira',
      linkedAt: 1,
      requestedAt: 1,
      checkedAt: 1,
      fetchedAt: 1,
    });
  }

  beforeEach(async () => {
    await seedGuildA();
  });

  it('resolves multiple recipes with Discord attribution, deduplicating multi-alt makers and departed users', async () => {
    const res = await run(
      'armory-recipe-find',
      {
        profession: 'Leatherworking',
        recipes: 'Rugged Leather Pack, Reinforced Leather Gloves, rugged leather pack',
      },
      memberCaller(GUILD_A),
    );
    expect(res.success).toBe(true);
    const data = res.data as RecipeFinderResult;
    expect(data.profession).toBe('Leatherworking');
    expect(data.hasCatalogData).toBe(true);
    expect(data.unknown).toEqual([]);
    expect(data.duplicateCount).toBe(1);
    expect(data.recipes.map((r) => r.name)).toEqual([
      'Rugged Leather Pack',
      'Reinforced Leather Gloves',
    ]);

    // Rugged Leather Pack: Rowan (deduped across 2 alts, skill 300), Mira (via explicit link, 280),
    // and Ghost Departed surfaced without Discord mention since inServer=false.
    expect(data.recipes[0]?.makers).toEqual([
      {
        memberId: 'm-rowan',
        discordId: 'd-rowan',
        displayName: 'Rowan',
        profession: 'Leatherworking',
        skill: 300,
        maxSkill: 300,
        characters: ['Rowan Swift', 'Rowanalt Swift'],
      },
      {
        memberId: 'm-mira',
        discordId: 'd-mira',
        displayName: 'Mira',
        profession: 'Leatherworking',
        skill: 280,
        maxSkill: 300,
        characters: ['Mira Vale'],
      },
      {
        memberId: null,
        discordId: null,
        displayName: null,
        profession: 'Leatherworking',
        skill: 300,
        maxSkill: 300,
        characters: ['Ghost Departed'],
      },
    ]);

    // Reinforced Leather Gloves: Rowan (300), Jax (290), Unlinked Crafter (no Discord id).
    expect(data.recipes[1]?.makers).toEqual([
      {
        memberId: 'm-rowan',
        discordId: 'd-rowan',
        displayName: 'Rowan',
        profession: 'Leatherworking',
        skill: 300,
        maxSkill: 300,
        characters: ['Rowan Swift'],
      },
      {
        memberId: 'm-jax',
        discordId: 'd-jax',
        displayName: 'Jax',
        profession: 'Leatherworking',
        skill: 290,
        maxSkill: 300,
        characters: ['Jax Stone'],
      },
      {
        memberId: null,
        discordId: null,
        displayName: null,
        profession: 'Leatherworking',
        skill: 250,
        maxSkill: 300,
        characters: ['Unlinked Crafter'],
      },
    ]);
  });

  it('reports no-maker catalog recipes, unknown recipes, cross-profession mismatches, and filters skill ranks', async () => {
    const res = await run(
      'armory-recipe-find',
      {
        profession: 'leatherworking',
        recipes: 'Unlearned Leather Belt, Flask of the Titans, Leatherworking, Mystery Boots',
      },
      memberCaller(GUILD_A),
    );
    expect(res.success).toBe(true);
    const data = res.data as RecipeFinderResult;
    expect(data.profession).toBe('Leatherworking');
    expect(data.recipes).toEqual([
      {
        name: 'Unlearned Leather Belt',
        recipeIds: [2003],
        profession: 'Leatherworking',
        makers: [],
      },
    ]);
    // Alchemy recipe, skill rank pseudo-recipe, and unknown name are all reported unknown in Leatherworking.
    expect(data.unknown).toEqual(['Flask of the Titans', 'Leatherworking', 'Mystery Boots']);
  });

  it('refuses empty input, too many recipes, unsupported professions, and callers below member tier', async () => {
    const empty = await run(
      'armory-recipe-find',
      { profession: 'Leatherworking', recipes: ' , , ' },
      memberCaller(GUILD_A),
    );
    expect(empty.success).toBe(false);
    expect(empty.error?.code).toBe('NO_RECIPES');

    const eleven = Array.from({ length: 11 }, (_, i) => `Recipe ${i + 1}`).join(', ');
    const tooMany = await run(
      'armory-recipe-find',
      { profession: 'Leatherworking', recipes: eleven },
      memberCaller(GUILD_A),
    );
    expect(tooMany.success).toBe(false);
    expect(tooMany.error?.code).toBe('TOO_MANY_RECIPES');

    const badProf = await run(
      'armory-recipe-find',
      { profession: 'Basket Weaving', recipes: 'Wicker Hat' },
      memberCaller(GUILD_A),
    );
    expect(badProf.success).toBe(false);
    expect(badProf.error?.code).toBe('PROFESSION_NOT_FOUND');

    // Jewelcrafting is retail-only; refused on default Forever flavor.
    const wrongFlavor = await run(
      'armory-recipe-find',
      { profession: 'Jewelcrafting', recipes: 'Bold Ruby' },
      memberCaller(GUILD_A),
    );
    expect(wrongFlavor.success).toBe(false);
    expect(wrongFlavor.error?.code).toBe('PROFESSION_NOT_FOUND');

    // Public and friend callers cannot query member Discord attributions.
    const pub = await run(
      'armory-recipe-find',
      { profession: 'Leatherworking', recipes: 'Rugged Leather Pack' },
      { ...makeCaller('public'), guildId: GUILD_A },
    );
    expect(pub.success).toBe(false);
    expect(pub.error?.code).toBe('COMMAND_NOT_FOUND');

    const friend = await run(
      'armory-recipe-find',
      { profession: 'Leatherworking', recipes: 'Rugged Leather Pack' },
      { ...makeCaller('friend'), guildId: GUILD_A },
    );
    expect(friend.success).toBe(false);
    expect(friend.error?.code).toBe('COMMAND_NOT_FOUND');
  });

  it('isolates recipe catalogs, makers, and autocomplete strictly by guildId', async () => {
    await run(
      'armory-catalog-record',
      {
        profession: 'Leatherworking',
        professionId: 165,
        categories: [{ name: 'Guild B', recipes: [{ id: 9001, name: 'Guild B Cloak' }] }],
      },
      systemCaller(GUILD_B),
    );
    await run(
      'armory-guild-roster-record',
      {
        members: [rosterMember(99, 'Rival', 'Crafter')],
        enriched: [
          {
            slug: 'rival-crafter',
            result: enriched('Leatherworking', 300, [
              { id: 9001, name: 'Guild B Cloak', profession: 'Leatherworking' },
              pack,
            ]),
          },
        ],
      },
      systemCaller(GUILD_B),
    );
    deps.auditMembers.set(GUILD_B, [
      { id: 'm-rival', discordId: 'd-rival', displayName: 'Rival', rank: 'raider', inServer: true },
    ]);
    deps.characters.set(GUILD_B, [
      { id: 'c-rival', memberId: 'm-rival', name: 'Rival Crafter', class: 'rogue' },
    ]);

    // Guild A never sees Guild B's recipes or Rival Crafter.
    const inA = await run(
      'armory-recipe-find',
      { profession: 'Leatherworking', recipes: 'Rugged Leather Pack, Guild B Cloak' },
      memberCaller(GUILD_A),
    );
    expect(inA.success).toBe(true);
    const dataA = inA.data as RecipeFinderResult;
    expect(dataA.unknown).toEqual(['Guild B Cloak']);
    expect(dataA.recipes[0]?.makers.map((m) => m.discordId)).not.toContain('d-rival');

    // Guild B never sees Guild A's makers or Guild A's catalog-only recipes.
    const inB = await run(
      'armory-recipe-find',
      {
        profession: 'Leatherworking',
        recipes: 'Guild B Cloak, Rugged Leather Pack, Unlearned Leather Belt',
      },
      memberCaller(GUILD_B),
    );
    expect(inB.success).toBe(true);
    const dataB = inB.data as RecipeFinderResult;
    expect(dataB.recipes.map((r) => r.name)).toEqual(['Guild B Cloak', 'Rugged Leather Pack']);
    expect(dataB.recipes[1]?.makers.map((m) => m.discordId)).toEqual(['d-rival']);
    expect(dataB.unknown).toEqual(['Unlearned Leather Belt']);

    // Guild-scoped autocomplete lists only that guild's recipes.
    const namesA = professionRecipeNames(
      'Leatherworking',
      await deps.armoryCatalog.listCatalog(GUILD_A),
      await deps.armoryRoster.listRecipes(GUILD_A),
    );
    const namesB = professionRecipeNames(
      'Leatherworking',
      await deps.armoryCatalog.listCatalog(GUILD_B),
      await deps.armoryRoster.listRecipes(GUILD_B),
    );
    expect(namesA).not.toContain('Guild B Cloak');
    expect(namesB).toContain('Guild B Cloak');
    expect(namesB).not.toContain('Unlearned Leather Belt');
  });

  it('supports retail professions and realm-qualified character matching', async () => {
    deps.gameFlavor = 'retail';
    deps.guildRealm = 'area-52';

    await run(
      'armory-catalog-record',
      {
        profession: 'Jewelcrafting',
        professionId: 755,
        categories: [{ name: 'Gems', recipes: [{ id: 5001, name: 'Masterful Emerald' }] }],
      },
      systemCaller(GUILD_A),
    );
    await run(
      'armory-guild-roster-record',
      {
        members: [rosterMember(77, 'Vex', '', 'area-52')],
        enriched: [
          {
            slug: 'vex-area-52',
            result: enriched('Jewelcrafting', 100, [
              { id: 5001, name: 'Masterful Emerald', profession: 'Jewelcrafting' },
            ]),
          },
        ],
      },
      systemCaller(GUILD_A),
    );
    deps.auditMembers.set(GUILD_A, [
      { id: 'm-vex', discordId: 'd-vex', displayName: 'Vex', rank: 'raider', inServer: true },
    ]);
    deps.characters.set(GUILD_A, [
      { id: 'c-vex', memberId: 'm-vex', name: 'Vex', class: 'mage', realm: 'area-52' },
    ]);

    const res = await run(
      'armory-recipe-find',
      { profession: 'Jewelcrafting', recipes: 'Masterful Emerald' },
      memberCaller(GUILD_A),
    );
    expect(res.success).toBe(true);
    const data = res.data as RecipeFinderResult;
    expect(data.recipes[0]?.makers).toEqual([
      {
        memberId: 'm-vex',
        discordId: 'd-vex',
        displayName: 'Vex',
        profession: 'Jewelcrafting',
        skill: 100,
        maxSkill: 300,
        characters: ['Vex-Area 52'],
      },
    ]);
  });
});
