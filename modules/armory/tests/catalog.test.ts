import type { Item } from '@vintage/forever-api';
import { type Caller, systemCaller } from '@vintage/guild-kit';
import { fixedClock, makeCaller, testRegistry } from '@vintage/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  armoryCommands,
  catalogProfessions,
  fetchCatalog,
  fetchRecipeDetail,
  toRecipeDetail,
} from '../src/commands';
import type {
  CharacterRecipes,
  ProfessionDetail,
  ProfessionSummary,
  RecipeMatch,
  RosterFetchResult,
  RosterMember,
  RosterRecipe,
} from '../src/contract';
import type { ArmoryDeps } from '../src/store';
import { createMemoryArmoryDeps, type MemoryArmoryDeps } from '../src/testing';

const GUILD = 'g1';
const HELM_ICON = 'https://render.worldofwarcraft.com/forever-us/icons/56/133122.jpg';
const NOW = Date.UTC(2026, 10, 20);
const visitor = makeCaller('public');
const officer = makeCaller('officer', { memberId: 'm-olga' });
const system = systemCaller(GUILD);

let deps: MemoryArmoryDeps;
let registry: ReturnType<typeof testRegistry<ArmoryDeps>>;

beforeEach(() => {
  deps = createMemoryArmoryDeps();
  registry = testRegistry<ArmoryDeps>([...armoryCommands], fixedClock(NOW));
});

const run = (name: string, input: unknown, caller: Caller) =>
  registry.execute({ name, input, caller: { ...caller, guildId: GUILD } }, deps);

const ok = async <T>(name: string, input: unknown, caller: Caller = visitor): Promise<T> => {
  const result = await run(name, input, caller);
  if (!result.success) throw new Error(`${name} failed: ${result.error?.code}`);
  return result.data as T;
};

const member = (name: string, level = 60): RosterMember => ({
  blizzardId: [...name].reduce((n, c) => n * 31 + c.charCodeAt(0), 7),
  name,
  surname: 'Stone',
  slug: `${name}-stone`.toLowerCase(),
  level,
  guildRank: 3,
});

const smith = (skill: number, recipes: RosterRecipe[]): RosterFetchResult => ({
  status: 'found',
  className: 'Warrior',
  raceName: 'Orc',
  activeSpec: 'Arms',
  professions: [{ name: 'Blacksmithing', level: skill, maxLevel: 300 }],
  recipes,
  avatarUrl: null,
  profileUrl: null,
});

const stone = { id: 1631, name: 'Rough Sharpening Stone', profession: 'Blacksmithing' };
const helm = { id: 9001, name: 'Lionheart Helm', profession: 'Blacksmithing' };
const forever = { id: 77777, name: 'Forever Anvil', profession: 'Blacksmithing' };

const recordCatalog = () =>
  run(
    'armory-catalog-record',
    {
      profession: 'Blacksmithing',
      professionId: 164,
      categories: [
        { name: 'Weapon Stones', recipes: [{ id: stone.id, name: stone.name }] },
        { name: 'Plate Helmets', recipes: [{ id: helm.id, name: helm.name }] },
      ],
    },
    system,
  );

beforeEach(async () => {
  await run(
    'armory-guild-roster-record',
    {
      members: [member('Anvil'), member('Brick'), member('Pip', 5)],
      enriched: [
        { slug: 'anvil-stone', result: smith(210, [stone]) },
        { slug: 'brick-stone', result: smith(255, [stone, forever]) },
      ],
    },
    system,
  );
});

describe('armory-catalog-record and armory-catalog-sync', () => {
  it('records one profession, replacing it on the next sync', async () => {
    await recordCatalog();
    await recordCatalog();
    expect(deps.armoryCatalog.rows).toHaveLength(1);
    expect(deps.armoryCatalog.rows[0]).toMatchObject({
      profession: 'Blacksmithing',
      syncedAt: NOW,
    });
  });

  it('asks the catalog effect to sync, and both are for the system only', async () => {
    expect(await ok('armory-catalog-sync', {}, system)).toEqual({ requested: true });
    expect(deps.catalogSyncs).toEqual([GUILD]);
    const refused = await run(
      'armory-catalog-record',
      { profession: 'X', professionId: 1, categories: [] },
      officer,
    );
    expect(refused.success).toBe(false);
    expect((await run('armory-catalog-sync', {}, officer)).success).toBe(false);
  });
});

describe('armory-profession-list', () => {
  it('sums each profession: catalog size, known recipes, crafters, and the best three', async () => {
    await recordCatalog();
    const [bs] = await ok<ProfessionSummary[]>('armory-profession-list', {});
    expect(bs).toMatchObject({
      profession: 'Blacksmithing',
      recipeCount: 2,
      knownCount: 1,
      crafterCount: 2,
    });
    expect(bs?.top.map((c) => [c.name, c.skill])).toEqual([
      ['Brick', 255],
      ['Anvil', 210],
    ]);
  });

  it('lists professions the roster knows before the catalog syncs, with no recipe count', async () => {
    const [bs] = await ok<ProfessionSummary[]>('armory-profession-list', {});
    expect(bs).toMatchObject({ profession: 'Blacksmithing', recipeCount: null, knownCount: 2 });
  });
});

describe('armory-profession-get', () => {
  it('answers every catalog recipe with its crafters, and known extras under Other', async () => {
    await recordCatalog();
    const detail = await ok<ProfessionDetail>('armory-profession-get', {
      profession: 'blacksmithing',
    });
    expect(detail).toMatchObject({ profession: 'Blacksmithing', recipeCount: 3, knownCount: 2 });
    expect(
      detail.categories.map((c) => [c.name, c.recipes.map((r) => [r.name, r.crafters.length])]),
    ).toEqual([
      ['Weapon Stones', [['Rough Sharpening Stone', 2]]],
      ['Plate Helmets', [['Lionheart Helm', 0]]],
      ['Other', [['Forever Anvil', 1]]],
    ]);
    expect(detail.categories[0]?.recipes[0]?.crafters.map((c) => c.name)).toEqual([
      'Brick',
      'Anvil',
    ]);
  });

  it('takes the profession with hyphens and any case, and says when there is none', async () => {
    await run(
      'armory-catalog-record',
      {
        profession: 'First Aid',
        professionId: 129,
        categories: [{ name: 'Bandages', recipes: [{ id: 3275, name: 'Linen Bandage' }] }],
      },
      system,
    );
    expect(
      (await ok<ProfessionDetail>('armory-profession-get', { profession: 'first-aid' })).profession,
    ).toBe('First Aid');
    const missing = await run('armory-profession-get', { profession: 'Jewelcrafting' }, visitor);
    expect(missing.success ? 'OK' : missing.error?.code).toBe('PROFESSION_NOT_FOUND');
  });
});

describe('armory-recipe-search with the catalog', () => {
  it('finds recipes nobody knows yet, with no crafters', async () => {
    await recordCatalog();
    const { recipes } = await ok<{ recipes: RecipeMatch[] }>('armory-recipe-search', {
      query: 'helm',
    });
    expect(recipes).toEqual([
      {
        id: helm.id,
        name: helm.name,
        profession: 'Blacksmithing',
        itemId: null,
        quality: null,
        iconUrl: null,
        summary: null,
        crafters: [],
      },
    ]);
  });
});

describe('fetchCatalog and catalogProfessions', () => {
  it('skips only the test profession', () => {
    const names = catalogProfessions({
      professions: [
        { id: 164, name: 'Blacksmithing' },
        { id: 182, name: 'Herbalism' },
        { id: 999, name: 'Test Profession' },
        { id: 186, name: 'Mining' },
      ],
    }).map((p) => p.name);
    expect(names).toEqual(['Blacksmithing', 'Herbalism', 'Mining']);
  });

  it('collects named recipes from every skill tier, dropping empty categories', async () => {
    const categories = await fetchCatalog(
      {
        profession: async () => ({ id: 164, skill_tiers: [{ id: 2938 }] }),
        professionSkillTier: async () => ({
          id: 2938,
          categories: [
            {
              name: 'Weapon Stones',
              recipes: [{ id: 1631, name: 'Rough Sharpening Stone' }, { id: 1 }],
            },
            { name: 'Empty', recipes: [] },
          ],
        }),
      },
      164,
      'Blacksmithing',
    );
    expect(categories).toEqual([
      { name: 'Weapon Stones', recipes: [{ id: 1631, name: 'Rough Sharpening Stone' }] },
    ]);
  });

  it('leaves out Season of Discovery, keeping a Forever recipe of the same name', async () => {
    const categories = await fetchCatalog(
      {
        profession: async () => ({ id: 164, skill_tiers: [{ id: 1 }] }),
        professionSkillTier: async () => ({
          id: 1,
          categories: [
            { name: 'Two-Handed Maces', recipes: [{ id: 21161, name: 'Sulfuron Hammer' }] },
            { name: 'SEASON OF DISCOVERY', recipes: [{ id: 50000, name: 'Sulfuron Hammer' }] },
          ],
        }),
      },
      164,
      'Blacksmithing',
    );
    expect(categories).toEqual([
      { name: 'Two-Handed Maces', recipes: [{ id: 21161, name: 'Sulfuron Hammer' }] },
    ]);
  });

  it('leaves out the skill’s own ranks', async () => {
    const categories = await fetchCatalog(
      {
        profession: async () => ({ id: 356, skill_tiers: [{ id: 1 }] }),
        professionSkillTier: async () => ({
          id: 1,
          categories: [
            {
              name: 'Fishing',
              recipes: [
                { id: 7620, name: 'Fishing' },
                { id: 9000, name: 'Fish Bowl' },
              ],
            },
          ],
        }),
      },
      356,
      'Fishing',
    );
    expect(categories).toEqual([{ name: 'Fishing', recipes: [{ id: 9000, name: 'Fish Bowl' }] }]);
  });
});

describe('skill ranks among known recipes', () => {
  it('are left out of the professions, the search, and a character’s crafting', async () => {
    await run(
      'armory-guild-roster-record',
      {
        members: [member('Anvil'), member('Brick'), member('Pip', 5), member('Cast')],
        enriched: [
          {
            slug: 'cast-stone',
            result: {
              ...smith(0, []),
              professions: [{ name: 'Fishing', level: 150, maxLevel: 150 }],
              recipes: [
                { id: 7620, name: 'Fishing', profession: 'Fishing' },
                { id: 9002, name: 'Fish Bowl', profession: 'Fishing' },
              ],
            },
          },
        ],
      },
      system,
    );
    const list = await ok<ProfessionSummary[]>('armory-profession-list', {});
    expect(list.find((p) => p.profession === 'Fishing')).toMatchObject({
      knownCount: 1,
      crafterCount: 1,
    });
    const search = await ok<{ recipes: RecipeMatch[] }>('armory-recipe-search', { query: 'fish' });
    expect(search.recipes.map((r) => r.name)).toEqual(['Fish Bowl']);
    const cast = await ok<CharacterRecipes>('armory-character-recipes', { slug: 'cast-stone' });
    expect(cast.professions).toMatchObject([
      { profession: 'Fishing', known: [{ id: 9002, name: 'Fish Bowl' }], missing: [] },
    ]);
  });
});

describe('recipe details', () => {
  const lionheart = {
    recipeId: helm.id,
    itemId: 12640,
    itemName: 'Lionheart Helm',
    quality: 'epic',
    quantity: 1,
    lines: ['Binds when equipped', '+18 Strength'],
    reagents: [{ name: 'Thorium Bar', quantity: 80 }],
    itemLevel: 61,
    iconUrl: HELM_ICON,
    summary: 'Head, Plate · +18 Strength',
  };

  it('records details for the system, answers them to anyone, and lists the item and its quality', async () => {
    await recordCatalog();
    expect(
      await ok('armory-recipe-detail-record', { details: [lionheart, { recipeId: 7 }] }, system),
    ).toEqual({
      recorded: 1,
      refused: [{ recipeId: 7, issue: expect.stringMatching(/^itemId: /) }],
    });
    const refused = await run('armory-recipe-detail-record', { details: [lionheart] }, officer);
    expect(refused.success).toBe(false);
    const { detail } = await ok<{ detail: Record<string, unknown> | null }>('armory-recipe-get', {
      recipeId: helm.id,
    });
    expect(detail).toMatchObject({ ...lionheart, syncedAt: NOW });
    const page = await ok<ProfessionDetail>('armory-profession-get', {
      profession: 'Blacksmithing',
    });
    expect(page.categories[1]?.recipes[0]).toMatchObject({
      name: 'Lionheart Helm',
      itemId: 12640,
      quality: 'epic',
      iconUrl: HELM_ICON,
      summary: 'Head, Plate · +18 Strength',
    });
    const found = await ok<{ recipes: RecipeMatch[] }>('armory-recipe-search', {
      query: 'lionheart',
    });
    expect(found.recipes[0]).toMatchObject({ itemId: 12640, quality: 'epic' });
  });

  it('refuses an icon that isn’t on Blizzard’s image server', async () => {
    const odd = { ...lionheart, iconUrl: 'https://example.com/a.jpg' };
    expect(await ok('armory-recipe-detail-record', { details: [odd] }, system)).toMatchObject({
      recorded: 0,
      refused: [{ recipeId: helm.id }],
    });
  });

  it('lists a row from before icons were kept without one', async () => {
    await recordCatalog();
    const { itemLevel: _l, iconUrl: _i, summary: _s, ...old } = lionheart;
    await deps.armoryCatalog.putRecipeDetails([{ ...old, guildId: GUILD, syncedAt: NOW }]);
    // The sync tells such a row by its absent icon, and fetches it again.
    expect((await deps.armoryCatalog.listRecipeItems(GUILD))[0]).not.toHaveProperty('iconUrl');
    const found = await ok<{ recipes: RecipeMatch[] }>('armory-recipe-search', {
      query: 'lionheart',
    });
    expect(found.recipes[0]).toMatchObject({ itemId: 12640, iconUrl: null, summary: null });
  });

  it('lists the highest item level first on every page', async () => {
    const recipes = [
      { id: 1, name: 'Copper Axe' },
      { id: 2, name: 'Thorium Axe' },
      { id: 3, name: 'Arcanite Axe' },
    ];
    await ok(
      'armory-catalog-record',
      { profession: 'Blacksmithing', professionId: 164, categories: [{ name: 'Axes', recipes }] },
      system,
    );
    const details = [
      { ...lionheart, recipeId: 1, itemLevel: 9, quality: 'common' },
      { ...lionheart, recipeId: 2, itemLevel: 60, quality: 'rare' },
      { ...lionheart, recipeId: 3, itemLevel: 60, quality: 'epic' },
    ];
    await ok('armory-recipe-detail-record', { details }, system);
    const sorted = ['Arcanite Axe', 'Thorium Axe', 'Copper Axe'];
    const page = await ok<ProfessionDetail>('armory-profession-get', {
      profession: 'Blacksmithing',
    });
    expect(page.categories[0]?.recipes.map((r) => r.name)).toEqual(sorted);
    const found = await ok<{ recipes: RecipeMatch[] }>('armory-recipe-search', { query: 'axe' });
    expect(found.recipes.map((r) => r.name)).toEqual(sorted);
    const brick = await ok<CharacterRecipes>('armory-character-recipes', { slug: 'brick-stone' });
    expect(brick.professions[0]?.missing.map((r) => r.name)).toEqual(sorted);
  });

  it('answers null for a recipe whose details have not synced', async () => {
    expect(await ok('armory-recipe-get', { recipeId: 1 })).toEqual({ detail: null });
  });
});

describe('armory-character-recipes', () => {
  it('splits a character’s professions into known and missing catalog recipes', async () => {
    await recordCatalog();
    const brick = await ok<CharacterRecipes>('armory-character-recipes', { slug: 'Brick-Stone' });
    expect(brick).toMatchObject({ name: 'Brick', slug: 'brick-stone' });
    expect(brick.professions).toEqual([
      {
        profession: 'Blacksmithing',
        skill: 255,
        maxSkill: 300,
        known: [
          {
            id: forever.id,
            name: forever.name,
            itemId: null,
            quality: null,
            iconUrl: null,
            summary: null,
          },
          {
            id: stone.id,
            name: stone.name,
            itemId: null,
            quality: null,
            iconUrl: null,
            summary: null,
          },
        ],
        missing: [
          {
            id: helm.id,
            name: helm.name,
            itemId: null,
            quality: null,
            iconUrl: null,
            summary: null,
          },
        ],
      },
    ]);
  });

  it('says when there is no such character', async () => {
    const missing = await run('armory-character-recipes', { slug: 'nobody-here' }, visitor);
    expect(missing.success ? 'OK' : missing.error?.code).toBe('CHARACTER_NOT_FOUND');
  });
});

describe('toRecipeDetail', () => {
  it('reads Blizzard’s display strings in tooltip order, marking equip bonuses', () => {
    const detail = toRecipeDetail(
      9331,
      {
        id: 9331,
        name: 'Lionheart Helm',
        crafted_item: { id: 12640, name: 'Lionheart Helm' },
        crafted_quantity: { value: 1 },
        reagents: [{ reagent: { id: 12359, name: 'Thorium Bar' }, quantity: 80 }],
      },
      {
        id: 12640,
        name: 'Lionheart Helm',
        level: 61,
        quality: { type: 'EPIC', name: 'Epic' },
        preview_item: {
          binding: { name: 'Binds when equipped' },
          inventory_type: { type: 'HEAD', name: 'Head' },
          item_subclass: { name: 'Plate' },
          armor: { display: { display_string: '565 Armor' } },
          stats: [
            { display: { display_string: '+18 Strength' } },
            { is_equip_bonus: true, display: { display_string: '+20 Hit' } },
          ],
          spells: [],
          requirements: { level: { display_string: 'Requires Level 56' } },
        },
      },
      HELM_ICON,
    );
    expect(detail).toEqual({
      recipeId: 9331,
      itemId: 12640,
      itemName: 'Lionheart Helm',
      quality: 'epic',
      quantity: 1,
      lines: [
        'Binds when equipped',
        'Head\tPlate',
        '565 Armor',
        '+18 Strength',
        'Requires Level 56',
        '~Equip: +20 Hit',
      ],
      reagents: [{ name: 'Thorium Bar', quantity: 80 }],
      itemLevel: 61,
      iconUrl: HELM_ICON,
      summary: 'Head, Plate · +18 Strength',
    });
  });

  it('says what an enchant does, since it makes no item', () => {
    const detail = toRecipeDetail(
      52088,
      {
        id: 52088,
        name: 'Tinker: Teleport',
        description: 'Augment your belt:\r\n\r\nTeleport forward 20 yds.',
        reagents: [{ reagent: { id: 238737, name: 'Tinkerbox' }, quantity: 1 }],
      },
      null,
      'https://example.com/odd.jpg',
    );
    expect(detail).toMatchObject({
      itemId: null,
      quality: null,
      lines: ['~Augment your belt:', '~Teleport forward 20 yds.'],
      iconUrl: null,
      summary: 'Augment your belt: Teleport forward 20 yds.',
    });
  });

  it('sums up what a recipe makes when its name doesn’t say', () => {
    const summary = (name: string, item: Item) =>
      toRecipeDetail(
        1,
        { id: 1, name, crafted_item: { id: item.id, name: item.name }, reagents: [] },
        item,
        null,
      ).summary;
    const item = (
      name: string,
      preview: Partial<NonNullable<Item['preview_item']>> = {},
    ): Item => ({
      id: 5,
      name,
      preview_item: { stats: [], spells: [], ...preview },
    });
    expect(summary('Smelt Copper', item('Copper Bar'))).toBe('Makes Copper Bar');
    expect(summary('Mooncloth', item('Mooncloth'))).toBeNull();
    expect(
      summary(
        'Runecloth Bag',
        item('Runecloth Bag', {
          inventory_type: { type: 'BAG', name: 'Bag' },
          container_slots: { display_string: '14 Slot Bag' },
        }),
      ),
    ).toBe('14 Slot Bag');
    expect(
      summary(
        'Rough Bomb',
        item('Rough Bomb', {
          spells: [{ description: 'Use: Inflicts 22 damage.  Stuns. (1 Min Cooldown)' }],
        }),
      ),
    ).toBe('Inflicts 22 damage. Stuns.');
  });
});

describe('fetchRecipeDetail', () => {
  const client = (craftedItem: boolean) => ({
    recipe: async () => ({
      id: 1,
      name: 'R',
      reagents: [],
      ...(craftedItem ? { crafted_item: { id: 5, name: 'R' } } : {}),
    }),
    item: async () => ({ id: 5, name: 'R' }),
    itemIcon: async () => HELM_ICON,
    recipeIcon: async () => HELM_ICON.replace('133122', '135913'),
  });

  it('takes the item’s icon, and the recipe’s own when it makes no item', async () => {
    expect((await fetchRecipeDetail(client(true), 1)).iconUrl).toContain('133122');
    expect((await fetchRecipeDetail(client(false), 1)).iconUrl).toContain('135913');
  });
});
