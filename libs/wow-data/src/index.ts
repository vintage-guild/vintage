import { z } from 'zod';
import { RETAIL_SPELLS } from './retail-spells.generated';
import { SPELLS, type SpellTooltip } from './spells';

export {
  buildRaidCatalog,
  expansionRaids,
  type JournalInstance,
  type JournalRef,
  latestExpansion,
  parseJournalEncounter,
  parseJournalInstance,
  renderRaidCatalogModule,
} from './journal';
export {
  type CatalogBoss,
  type CatalogRaid,
  catalogSlug,
  DIFFICULTY_LABELS,
  DIFFICULTY_SHORT,
  difficultyTally,
  isRaidDifficulty,
  RAID_DIFFICULTIES,
  type RaidCatalog,
  type RaidDifficulty,
  raidDifficultySchema,
} from './raid-catalog';
export { RETAIL_RAID_BUFFS, type RetailRaidBuff } from './retail-buffs';
export { RETAIL_RAID_CATALOG } from './retail-raids.generated';
export { RETAIL_SPELLS } from './retail-spells.generated';
export { SPELLS, type SpellTooltip, spellIconUrl } from './spells';

/**
 * Which game a deployment plays: WoW: Forever (Vintage) or retail WoW. One deployment plays one
 * flavor, set by `VINTAGE_GAME_FLAVOR` on the server and `VITE_GAME_FLAVOR` on the website.
 */
export const GAME_FLAVORS = ['forever', 'retail'] as const;
export type GameFlavor = (typeof GAME_FLAVORS)[number];
export const gameFlavorSchema = z.enum(GAME_FLAVORS);
/** Vintage's flavor, and what every flavor-aware helper assumes when it isn't told. */
export const DEFAULT_GAME_FLAVOR: GameFlavor = 'forever';

export function isGameFlavor(value: string): value is GameFlavor {
  return (GAME_FLAVORS as readonly string[]).includes(value);
}

/**
 * A deployment's flavor from its environment: unset or empty is `forever`; anything else must
 * name a flavor, so a typo fails loudly instead of running a retail guild as Forever.
 */
export function parseGameFlavor(value: string | null | undefined): GameFlavor {
  const flavor = value?.trim().toLowerCase();
  if (!flavor) return DEFAULT_GAME_FLAVOR;
  if (isGameFlavor(flavor)) return flavor;
  throw new Error(`Unknown game flavor "${value}": use ${GAME_FLAVORS.join(' or ')}`);
}

/** Raid roles used for comp and signups. */
export const ROLES = ['tank', 'healer', 'melee', 'ranged'] as const;
export type Role = (typeof ROLES)[number];
export const roleSchema = z.enum(ROLES);

/**
 * Every class id in either flavor: Forever's nine launch-era classes in their usual order, then
 * the four retail adds. Ids are the game's class token lowercased, so they have no hyphens
 * (`deathknight`), like Wowhead's `classicon_<class>` icons. New classes go at the end: Discord
 * custom ids store a class's index in this list.
 */
const ALL_CLASSES = [
  'warrior',
  'paladin',
  'hunter',
  'rogue',
  'priest',
  'shaman',
  'mage',
  'warlock',
  'druid',
  'deathknight',
  'demonhunter',
  'evoker',
  'monk',
] as const;

export type WowClass = (typeof ALL_CLASSES)[number];

/** How a class is written for people: `deathknight` → "Death Knight". */
const CLASS_LABELS: Readonly<Partial<Record<WowClass, string>>> = {
  deathknight: 'Death Knight',
  demonhunter: 'Demon Hunter',
};

/** A class's name as the game writes it ("Warrior", "Death Knight"). */
export function classLabel(wowClass: WowClass): string {
  return CLASS_LABELS[wowClass] ?? wowClass.charAt(0).toUpperCase() + wowClass.slice(1);
}
type ClassSpecs = Readonly<Partial<Record<WowClass, Readonly<Record<string, Role>>>>>;

/** WoW: Forever's classes and their specs with the role each spec fills. */
const FOREVER_CLASSES = {
  warrior: { arms: 'melee', fury: 'melee', protection: 'tank' },
  paladin: { holy: 'healer', protection: 'tank', retribution: 'melee' },
  hunter: { 'beast-mastery': 'ranged', marksmanship: 'ranged', survival: 'ranged' },
  rogue: { assassination: 'melee', combat: 'melee', subtlety: 'melee' },
  priest: { discipline: 'healer', holy: 'healer', shadow: 'ranged' },
  shaman: { elemental: 'ranged', enhancement: 'melee', restoration: 'healer' },
  mage: { arcane: 'ranged', fire: 'ranged', frost: 'ranged' },
  warlock: { affliction: 'ranged', demonology: 'ranged', destruction: 'ranged' },
  druid: { balance: 'ranged', feral: 'melee', 'feral-tank': 'tank', restoration: 'healer' },
} as const satisfies ClassSpecs;

/** Retail's classes (Midnight) and their specs, in the game's alphabetical class order. */
const RETAIL_CLASSES = {
  deathknight: { blood: 'tank', frost: 'melee', unholy: 'melee' },
  demonhunter: { havoc: 'melee', vengeance: 'tank', devourer: 'ranged' },
  druid: { balance: 'ranged', feral: 'melee', guardian: 'tank', restoration: 'healer' },
  evoker: { devastation: 'ranged', preservation: 'healer', augmentation: 'ranged' },
  hunter: { 'beast-mastery': 'ranged', marksmanship: 'ranged', survival: 'melee' },
  mage: { arcane: 'ranged', fire: 'ranged', frost: 'ranged' },
  monk: { brewmaster: 'tank', mistweaver: 'healer', windwalker: 'melee' },
  paladin: { holy: 'healer', protection: 'tank', retribution: 'melee' },
  priest: { discipline: 'healer', holy: 'healer', shadow: 'ranged' },
  rogue: { assassination: 'melee', outlaw: 'melee', subtlety: 'melee' },
  shaman: { elemental: 'ranged', enhancement: 'melee', restoration: 'healer' },
  warlock: { affliction: 'ranged', demonology: 'ranged', destruction: 'ranged' },
  warrior: { arms: 'melee', fury: 'melee', protection: 'tank' },
} as const satisfies ClassSpecs;

/**
 * Every spec's icon name on Wowhead's icon CDN (`wow.zamimg.com/images/wow/icons/<size>/<icon>.jpg`),
 * across both flavors: the same icons as the bot's spec emoji, so the website and the Discord
 * post look alike. A spec both flavors share keeps one icon. `scripts/discord-emojis.json` lists
 * them for the emoji upload; a test keeps the two equal.
 */
export const SPEC_ICONS: { readonly [C in WowClass]: Readonly<Record<string, string>> } = {
  warrior: {
    arms: 'ability_warrior_savageblow',
    fury: 'ability_warrior_innerrage',
    protection: 'ability_warrior_defensivestance',
  },
  paladin: {
    holy: 'spell_holy_holybolt',
    protection: 'spell_holy_devotionaura',
    retribution: 'spell_holy_auraoflight',
  },
  hunter: {
    'beast-mastery': 'ability_hunter_beasttaming',
    marksmanship: 'ability_marksmanship',
    survival: 'ability_hunter_swiftstrike',
  },
  rogue: {
    assassination: 'ability_rogue_eviscerate',
    combat: 'ability_backstab',
    outlaw: 'ability_rogue_waylay',
    subtlety: 'ability_stealth',
  },
  priest: {
    discipline: 'spell_holy_wordfortitude',
    holy: 'spell_holy_guardianspirit',
    shadow: 'spell_shadow_shadowwordpain',
  },
  shaman: {
    elemental: 'spell_nature_lightning',
    enhancement: 'spell_nature_lightningshield',
    restoration: 'spell_nature_magicimmunity',
  },
  mage: {
    arcane: 'spell_holy_magicalsentry',
    fire: 'spell_fire_firebolt02',
    frost: 'spell_frost_frostbolt02',
  },
  warlock: {
    affliction: 'spell_shadow_deathcoil',
    demonology: 'spell_shadow_metamorphosis',
    destruction: 'spell_shadow_rainoffire',
  },
  druid: {
    balance: 'spell_nature_starfall',
    feral: 'ability_druid_catform',
    'feral-tank': 'ability_racial_bearform',
    guardian: 'ability_racial_bearform',
    restoration: 'spell_nature_healingtouch',
  },
  deathknight: {
    blood: 'spell_deathknight_bloodpresence',
    frost: 'spell_deathknight_frostpresence',
    unholy: 'spell_deathknight_unholypresence',
  },
  demonhunter: {
    havoc: 'ability_demonhunter_specdps',
    vengeance: 'ability_demonhunter_spectank',
    // Midnight's new spec: no verified Wowhead icon name yet, so the class icon stands in.
    devourer: 'classicon_demonhunter',
  },
  evoker: {
    devastation: 'classicon_evoker_devastation',
    preservation: 'classicon_evoker_preservation',
    augmentation: 'classicon_evoker_augmentation',
  },
  monk: {
    brewmaster: 'spell_monk_brewmaster_spec',
    mistweaver: 'spell_monk_mistweaver_spec',
    windwalker: 'spell_monk_windwalker_spec',
  },
};

/** Each profession's icon name on Wowhead's icon CDN (checked to load, 2026-11-19 and 2026-12-09). */
export const PROFESSION_ICONS: Readonly<Record<string, string>> = {
  Alchemy: 'trade_alchemy',
  Blacksmithing: 'trade_blacksmithing',
  Enchanting: 'trade_engraving',
  Engineering: 'trade_engineering',
  Herbalism: 'trade_herbalism',
  Inscription: 'inv_inscription_tradeskill01',
  Jewelcrafting: 'inv_misc_gem_01',
  Leatherworking: 'trade_leatherworking',
  Mining: 'trade_mining',
  Skinning: 'inv_misc_pelt_wolf_01',
  Tailoring: 'trade_tailoring',
  Archaeology: 'trade_archaeology',
  Cooking: 'inv_misc_food_15',
  'First Aid': 'spell_holy_sealofsacrifice',
  Fishing: 'trade_fishing',
};

/** What a flavor plays: its classes, specs, professions, level cap, and Wowhead site. */
export interface FlavorData {
  flavor: GameFlavor;
  /** The flavor's classes in display order. */
  classNames: readonly WowClass[];
  /** Each class's specs and the role each fills. */
  classes: ClassSpecs;
  /** Each class's spec icons (`SPEC_ICONS`, cut to this flavor's specs). */
  specIcons: Readonly<Partial<Record<WowClass, Readonly<Record<string, string>>>>>;
  professions: { primary: readonly string[]; secondary: readonly string[] };
  maxLevel: number;
  /** Wowhead's path for this game: `/forever/` for Forever, `/` for retail. */
  wowheadPath: string;
  /** Tooltips of the buff spells the raid board shows, keyed by the flavor's spell ids. */
  spells: Readonly<Record<number, SpellTooltip>>;
}

function iconsFor(classes: ClassSpecs): FlavorData['specIcons'] {
  return Object.fromEntries(
    Object.entries(classes).map(([c, specs]) => [
      c,
      Object.fromEntries(Object.keys(specs).map((s) => [s, SPEC_ICONS[c as WowClass][s]!])),
    ]),
  );
}

const FOREVER: FlavorData = {
  flavor: 'forever',
  classNames: ALL_CLASSES.filter((c) => Object.hasOwn(FOREVER_CLASSES, c)),
  classes: FOREVER_CLASSES,
  specIcons: iconsFor(FOREVER_CLASSES),
  professions: {
    primary: [
      'Alchemy',
      'Blacksmithing',
      'Enchanting',
      'Engineering',
      'Herbalism',
      'Leatherworking',
      'Mining',
      'Skinning',
      'Tailoring',
    ],
    secondary: ['Cooking', 'First Aid', 'Fishing'],
  },
  maxLevel: 60,
  wowheadPath: '/forever/',
  spells: SPELLS,
};

const RETAIL: FlavorData = {
  flavor: 'retail',
  classNames: Object.keys(RETAIL_CLASSES) as WowClass[],
  classes: RETAIL_CLASSES,
  specIcons: iconsFor(RETAIL_CLASSES),
  professions: {
    primary: [
      'Alchemy',
      'Blacksmithing',
      'Enchanting',
      'Engineering',
      'Herbalism',
      'Inscription',
      'Jewelcrafting',
      'Leatherworking',
      'Mining',
      'Skinning',
      'Tailoring',
    ],
    secondary: ['Cooking', 'Fishing', 'Archaeology'],
  },
  maxLevel: 90,
  wowheadPath: '/',
  spells: RETAIL_SPELLS,
};

const FLAVORS: Readonly<Record<GameFlavor, FlavorData>> = { forever: FOREVER, retail: RETAIL };

/** A flavor's classes, specs and roles, spec icons, professions, max level, and Wowhead path. */
export function flavorData(flavor: GameFlavor = DEFAULT_GAME_FLAVOR): FlavorData {
  return FLAVORS[flavor];
}

/**
 * Every class id in either flavor, so Zod inputs and the command manifest don't change per
 * deployment. Handlers check a class against the deployment's flavor (`classInFlavor`).
 */
export const CLASS_NAMES = [...ALL_CLASSES] as WowClass[];
export const classSchema = z.enum(ALL_CLASSES);

/** Whether `value` is a class id in either flavor (`warrior`, lowercase). */
export function isWowClass(value: string): value is WowClass {
  return (ALL_CLASSES as readonly string[]).includes(value);
}

/** Whether a flavor has the class (a Forever guild has no death knights). */
export function classInFlavor(wowClass: WowClass, flavor: GameFlavor = DEFAULT_GAME_FLAVOR) {
  return Object.hasOwn(FLAVORS[flavor].classes, wowClass);
}

/** A class's specs and the role each fills in a flavor; empty when the flavor lacks the class. */
export function classSpecs(
  wowClass: WowClass,
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
): Readonly<Record<string, Role>> {
  return FLAVORS[flavor].classes[wowClass] ?? {};
}

/** The role a class/spec fills, or undefined when the spec isn't the class's in that flavor. */
export function roleFor(
  wowClass: WowClass,
  spec: string,
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
): Role | undefined {
  const specs = classSpecs(wowClass, flavor);
  return Object.hasOwn(specs, spec) ? specs[spec] : undefined;
}

/** The raid roles a class can play, in `ROLES` order (one for mage, warlock, rogue, Forever hunter). */
export function classRoles(wowClass: WowClass, flavor: GameFlavor = DEFAULT_GAME_FLAVOR): Role[] {
  const played = new Set<Role>(Object.values(classSpecs(wowClass, flavor)));
  return ROLES.filter((r) => played.has(r));
}

/** A spec's Wowhead icon name, else the class icon (`classicon_<class>`), else null. */
export function specIcon(wowClass: string, spec: string): string | null {
  if (!isWowClass(wowClass)) return null;
  const icons = SPEC_ICONS[wowClass];
  return Object.hasOwn(icons, spec) ? icons[spec]! : `classicon_${wowClass}`;
}

/** A buff spell's tooltip in the flavor's game, or null when the flavor has no such spell. */
export function spellTooltip(
  spellId: number,
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
): SpellTooltip | null {
  const { spells } = FLAVORS[flavor];
  return Object.hasOwn(spells, spellId) ? spells[spellId]! : null;
}

/** A Wowhead page in the flavor's game: `wowheadUrl('item=19019')`. */
export function wowheadUrl(path: string, flavor: GameFlavor = DEFAULT_GAME_FLAVOR): string {
  return `https://www.wowhead.com${FLAVORS[flavor].wowheadPath}${path.replace(/^\/+/, '')}`;
}

/**
 * The other roles a character also plays, cleaned: roles its class can play, besides its main
 * role, each once, in `ROLES` order. Answers the roles the class can't play in `rejected`.
 */
export function cleanAlsoRoles(
  wowClass: WowClass,
  mainRole: Role,
  roles: readonly Role[],
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
): { alsoRoles: Role[]; rejected: Role[] } {
  const playable = new Set(classRoles(wowClass, flavor));
  const wanted = new Set(roles);
  return {
    alsoRoles: ROLES.filter((r) => wanted.has(r) && playable.has(r) && r !== mainRole),
    rejected: ROLES.filter((r) => wanted.has(r) && !playable.has(r)),
  };
}

/**
 * Character names on WoW: Forever: a first name of 2–12 letters and, since Forever gives
 * characters first and last names, an optional last name of 1–12 letters after one space
 * ("Bloodfen Il"). Capitalization is normalized by `normalizeCharacterName`.
 */
export const characterNameSchema = z
  .string()
  .trim()
  .regex(
    /^\p{L}{2,12}( \p{L}{1,12})?$/u,
    'a first name of 2–12 letters, then an optional last name',
  );

/** "bloodfen IL" → "Bloodfen Il": each part capitalized, the rest lowercase, one space. */
export function normalizeCharacterName(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

/**
 * A retail realm as a member types it ("Area 52", "Kel'Thuzad") or as Blizzard slugs it
 * (`area-52`). WoW: Forever has no realms. Store it as `realmSlug`.
 */
export const realmSchema = z
  .string()
  .trim()
  .regex(/^[\p{L}\p{N}][\p{L}\p{N}'’ -]{0,47}$/u, 'a realm name, like Terenas or Area 52');

/** A realm's slug, the way Blizzard builds them: `Area 52` → `area-52`, `Kel'Thuzad` → `kelthuzad`. */
export function realmSlug(realm: string): string {
  return realm
    .trim()
    .toLocaleLowerCase('en-US')
    .replace(/['’]/g, '')
    .replace(/[\s-]+/g, '-');
}

/** A realm slug for people: `area-52` → "Area 52". Apostrophes are lost in the slug. */
export function realmLabel(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}
