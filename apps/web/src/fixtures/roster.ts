// The guild roster in development: what one `armory-guild-roster-record` call would bring back
// from Blizzard's guild roster and the armory, built from the example guild plus a few in-game
// characters who never joined the site. Seeded through the real command (seed.ts).
import type {
  RosterFetchResult,
  RosterMember,
  RosterProfession,
  RosterRecipe,
} from '@vintage/armory/contract';
import { titleCase } from '@vintage/ui-kit/labels';
import type { WowClass } from '@vintage/wow-data';
import { type FixtureMember, MEMBERS } from './data';
import recipeDetails from './recipe-details.json';

/**
 * The guild's in-game rank index for each site rank (the game has no raid-leader rank; they
 * are officers). Blizzard counts from 0: 0 is the Guild Master (Stridulent here), 2 Officer Alt.
 */
const RANK_INDEX: Record<FixtureMember['rank'], number> = {
  officer: 1,
  'raid-leader': 1,
  raider: 3,
  'ono-raider': 4,
  'flex-raider': 5,
  recruit: 6,
  member: 7,
};

const SURNAMES = [
  'Arcos',
  'Ashvale',
  'Blackmoor',
  'Crowe',
  'Dunmere',
  'Emberly',
  'Fairwind',
  'Greymane',
  'Hollow',
  'Ironwood',
  'Kestrel',
  'Lornwick',
  'Marsh',
  'Northcott',
  'Oakheart',
  'Pyre',
];

const RACES: Partial<Record<WowClass, string>> = {
  warrior: 'Orc',
  paladin: 'Human',
  hunter: 'Night Elf',
  rogue: 'Undead',
  priest: 'Dwarf',
  shaman: 'Tauren',
  mage: 'Gnome',
  warlock: 'Undead',
  druid: 'Night Elf',
};

/** Primary pairs people actually run, by class. */
const PRIMARIES: Partial<Record<WowClass, [string, string][]>> = {
  warrior: [
    ['Mining', 'Blacksmithing'],
    ['Mining', 'Engineering'],
  ],
  paladin: [
    ['Mining', 'Blacksmithing'],
    ['Herbalism', 'Alchemy'],
  ],
  hunter: [
    ['Skinning', 'Leatherworking'],
    ['Mining', 'Engineering'],
  ],
  rogue: [
    ['Skinning', 'Leatherworking'],
    ['Mining', 'Engineering'],
  ],
  priest: [
    ['Tailoring', 'Enchanting'],
    ['Herbalism', 'Alchemy'],
  ],
  shaman: [
    ['Skinning', 'Leatherworking'],
    ['Herbalism', 'Alchemy'],
  ],
  mage: [
    ['Tailoring', 'Enchanting'],
    ['Herbalism', 'Alchemy'],
  ],
  warlock: [
    ['Tailoring', 'Enchanting'],
    ['Tailoring', 'Engineering'],
  ],
  druid: [
    ['Herbalism', 'Alchemy'],
    ['Skinning', 'Leatherworking'],
  ],
};

const SECONDARIES = ['First Aid', 'Cooking', 'Fishing'];

/** A few real recipes per profession, with the skill they need. Gathering skills have none. */
const RECIPES: Record<string, [name: string, skill: number][]> = {
  Alchemy: [
    ['Minor Healing Potion', 1],
    ['Elixir of Giants', 245],
    ['Major Healing Potion', 275],
    ['Greater Fire Protection Potion', 290],
    ['Flask of the Titans', 300],
  ],
  Blacksmithing: [
    ['Rough Sharpening Stone', 1],
    ['Green Iron Bracers', 165],
    ['Dense Sharpening Stone', 250],
    ['Thorium Belt', 250],
    ['Lionheart Helm', 300],
  ],
  Enchanting: [
    ['Runed Copper Rod', 1],
    ['Enchant Chest - Major Health', 275],
    ['Enchant Weapon - Crusader', 300],
  ],
  Engineering: [
    ['Rough Copper Bomb', 30],
    ['Goblin Sapper Charge', 205],
    ['Thorium Grenade', 260],
    ['Arcanite Dragonling', 300],
  ],
  Leatherworking: [
    ['Light Armor Kit', 1],
    ['Thick Armor Kit', 200],
    ['Rugged Armor Kit', 250],
    ['Devilsaur Gauntlets', 290],
  ],
  Tailoring: [
    ['Linen Cloak', 1],
    ['Mooncloth', 250],
    ['Runecloth Bag', 260],
    ['Robe of the Void', 300],
  ],
  Mining: [
    ['Smelt Copper', 1],
    ['Smelt Iron', 125],
    ['Smelt Dark Iron', 230],
    ['Smelt Thorium', 250],
  ],
  Cooking: [
    ['Spiced Wolf Meat', 10],
    ['Grilled Squid', 240],
    ['Smoked Desert Dumplings', 285],
  ],
  'First Aid': [
    ['Linen Bandage', 1],
    ['Heavy Runecloth Bandage', 290],
  ],
};

/** Stable ids for the fixture recipes (made up: only the dev site uses them). */
const RECIPE_IDS = new Map(
  Object.values(RECIPES)
    .flat()
    .map(([name], i) => [name, 90000 + i]),
);

/** Recipes in the catalog that no example character knows (above everyone's skill). */
const UNKNOWN: Record<string, string[]> = {
  Alchemy: ['Elixir of the Mongoose', 'Flask of Supreme Power'],
  Blacksmithing: ['Elemental Sharpening Stone', 'Dark Iron Plate'],
  Engineering: ['Gnomish Battle Chicken'],
  Leatherworking: ['Onyxia Scale Cloak'],
  Tailoring: ['Runecloth Robe'],
};

/** One `armory-catalog-record` input per profession: the recipes above, plus the unknown ones. */
export function fixtureCatalog(): {
  profession: string;
  professionId: number;
  categories: { name: string; recipes: { id: number; name: string }[] }[];
}[] {
  return Object.entries(RECIPES).map(([profession, list], i) => {
    const unknown = (UNKNOWN[profession] ?? []).map((name, j) => ({
      id: 95000 + i * 10 + j,
      name,
    }));
    return {
      profession,
      professionId: 100 + i,
      categories: [
        {
          name: 'Recipes',
          recipes: [...list.map(([name]) => ({ id: RECIPE_IDS.get(name) ?? 0, name })), ...unknown],
        },
      ],
    };
  });
}

/**
 * What Blizzard answered for the recipes above on 2026-12-31, by name. The few it doesn't have by
 * that name stay without details, as a recipe the sync hasn't reached would.
 */
export const fixtureRecipeDetails = () =>
  fixtureCatalog()
    .flatMap((p) => p.categories.flatMap((c) => c.recipes))
    .flatMap(({ id, name }) => {
      const detail = (recipeDetails as Record<string, object>)[name];
      return detail ? [{ recipeId: id, ...detail }] : [];
    });

/** Every recipe the character's professions are high enough to know. */
const knownRecipes = (professions: RosterProfession[]): RosterRecipe[] =>
  professions.flatMap((p) =>
    (RECIPES[p.name] ?? [])
      .filter(([, skill]) => skill <= p.level)
      .map(([name]) => ({ id: RECIPE_IDS.get(name) ?? 0, name, profession: p.name })),
  );

/** A stable small number from a name, so the example roster is the same every load. */
const hash = (s: string) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);

const slugOf = (name: string, surname: string) => `${name}-${surname}`.toLowerCase();

const profileUrl = (slug: string) =>
  `https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/${slug}`;

interface Character {
  name: string;
  surname: string;
  class: WowClass;
  spec: string;
  rank: number;
  level: number;
}

/** In-game only: alts and a new invite who haven't signed in to the site. */
const IN_GAME_ONLY: Character[] = [
  { name: 'Aerwyn', surname: 'Marsh', class: 'druid', spec: 'restoration', rank: 2, level: 60 },
  { name: 'Stridalt', surname: 'Crowe', class: 'hunter', spec: 'marksmanship', rank: 2, level: 44 },
  { name: 'Grimtusk', surname: 'Ashvale', class: 'warrior', spec: 'arms', rank: 6, level: 38 },
  { name: 'Lornn', surname: 'Arcos', class: 'priest', spec: 'holy', rank: 6, level: 60 },
  { name: 'Quill', surname: 'Pyre', class: 'mage', spec: 'fire', rank: 5, level: 17 },
  // Below level 10: Blizzard's armory 404s them, and the roster page leaves them out.
  { name: 'Tinker', surname: 'Ashvale', class: 'rogue', spec: 'combat', rank: 6, level: 3 },
  { name: 'Pip', surname: 'Northcott', class: 'priest', spec: 'holy', rank: 5, level: 6 },
];

/** The surname a site member's character has in game (their registered one, if any). */
export function fixtureSurname(m: FixtureMember): string {
  const last = (m.character ?? m.name).split(' ')[1];
  return last ?? SURNAMES[hash(m.name) % SURNAMES.length] ?? 'Arcos';
}

function characters(): Character[] {
  const fromSite = MEMBERS.map((m) => {
    const first = (m.character ?? m.name).split(' ')[0];
    const h = hash(m.name);
    const lowLevel = m.rank === 'recruit' || m.rank === 'member';
    return {
      name: first ?? m.name,
      surname: fixtureSurname(m),
      class: m.class,
      spec: m.spec,
      rank: m.name === 'Stridulent' ? 0 : RANK_INDEX[m.rank],
      level: lowLevel && h % 3 === 0 ? 50 + (h % 10) : 60,
    };
  });
  return [...fromSite, ...IN_GAME_ONLY];
}

function enrichment(c: Character): RosterFetchResult {
  const h = hash(c.name);
  const pairs = PRIMARIES[c.class] ?? [];
  const pair = pairs[h % 2] ?? pairs[0] ?? ['Herbalism', 'Alchemy'];
  const cap = c.level >= 60 ? 300 : Math.min(300, c.level * 5);
  const skill = (offset: number) => Math.max(1, cap - ((h >>> offset) % 4) * 15);
  const professions = [
    { name: pair[0], level: skill(2), maxLevel: 300 },
    { name: pair[1], level: skill(4), maxLevel: 300 },
    ...SECONDARIES.filter((_, i) => (h >>> (6 + i)) % 2 === 0).map((name, i) => ({
      name,
      level: skill(8 + i),
      maxLevel: 300,
    })),
  ];
  return {
    status: 'found',
    className: titleCase(c.class),
    raceName: RACES[c.class] ?? 'Human',
    activeSpec: titleCase(c.spec.replace('feral-tank', 'feral').replaceAll('-', ' ')),
    professions,
    recipes: knownRecipes(professions),
    // No portraits in development: nothing leaves the machine, and the page shows the class.
    avatarUrl: null,
    profileUrl: profileUrl(slugOf(c.name, c.surname)),
  };
}

/** One sync's input: everyone in the guild, everyone enriched but one pending and one error. */
export function fixtureRosterSync(): {
  members: RosterMember[];
  enriched: { slug: string; result: RosterFetchResult }[];
} {
  const all = characters();
  const members = all.map((c, i) => ({
    blizzardId: 700000 + i,
    name: c.name,
    surname: c.surname,
    slug: slugOf(c.name, c.surname),
    level: c.level,
    guildRank: c.rank,
  }));
  const enriched = all.flatMap((c) => {
    const slug = slugOf(c.name, c.surname);
    if (c.name === 'Quill') return []; // Just invited: not enriched yet.
    if (c.name === 'Grimtusk' || c.level < 10) {
      return [{ slug, result: { status: 'error' as const, error: 'Not in the armory yet' } }];
    }
    return [{ slug, result: enrichment(c) }];
  });
  return { members, enriched };
}
