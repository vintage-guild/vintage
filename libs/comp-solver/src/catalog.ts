import {
  DEFAULT_GAME_FLAVOR,
  type GameFlavor,
  type RaidDifficulty,
  RETAIL_RAID_BUFFS,
} from '@vintage/wow-data';
import {
  type CompTemplate,
  type LegacyRoleTargets,
  MYTHIC_RAID_SIZE,
  RAID_SIZES,
  type RaidSize,
  type Requirement,
  raidSizeFits,
} from './types';

/**
 * What every raid template requires, so `solveComp` seats a provider for each (and reports a gap
 * without one). A starting set: add entries as the guild decides what it plans around. The
 * spells are the raid-wide casts (Gift of the Wild, not Mark), which reach everyone in Forever.
 */
export const REQUIREMENTS = {
  'mark-of-the-wild': {
    id: 'mark-of-the-wild',
    label: 'Mark of the Wild',
    category: 'buff',
    scope: 'raid',
    spellId: 21850,
    providers: [{ class: 'druid' }],
  },
  'power-word-fortitude': {
    id: 'power-word-fortitude',
    label: 'Power Word: Fortitude',
    category: 'buff',
    scope: 'raid',
    spellId: 21564,
    providers: [{ class: 'priest' }],
  },
  'arcane-intellect': {
    id: 'arcane-intellect',
    label: 'Arcane Intellect',
    category: 'buff',
    scope: 'raid',
    spellId: 23028,
    providers: [{ class: 'mage' }],
  },
  /**
   * Situational, not a standing buff: a shaman who can drop it when a fight calls for it. It
   * reaches the shaman's party only (30 yd); as a requirement it only asks for a shaman in the
   * raid, so surfaces must not call it raid coverage.
   */
  'tremor-totem': {
    id: 'tremor-totem',
    label: 'Tremor Totem',
    category: 'utility',
    scope: 'party',
    spellId: 8143,
    providers: [{ class: 'shaman' }],
  },
} as const satisfies Record<string, Requirement>;

const buff = (
  id: string,
  label: string,
  spellId: number,
  providers: Requirement['providers'],
  more: Pick<Requirement, 'category' | 'scope' | 'slot'> = {},
): Requirement => ({ id, label, spellId, providers, category: 'buff', scope: 'raid', ...more });

const debuff = { category: 'debuff' } as const;
const utility = { category: 'utility' } as const;
const party = { scope: 'party' } as const;
/** A Paladin runs one aura at a time ("Players may only have one Aura on them per Paladin"). */
const aura = { slot: 'aura' } as const;

/**
 * Every buff, debuff, and party aura the quarters show, from the research the raid team checked
 * in game on 2026-11-30 (Windfury, never Flametongue). `REQUIREMENTS` are the ones that steer the
 * comp; the rest are shown, not required. Spells are Wowhead's Forever max ranks.
 */
export const BUFFS: readonly Requirement[] = [
  ...Object.values(REQUIREMENTS).filter((r) => r.scope === 'raid'),
  buff('battle-shout', 'Battle Shout', 25289, [{ class: 'warrior' }]),
  buff('trueshot-aura', 'Trueshot Aura', 20906, [{ class: 'hunter', spec: 'marksmanship' }]),
  // One crit buff, not two: a raid with a Balance Moonkin Aura or a Feral Leader of the Pack has
  // it, and the second never adds anything. Each druid form is a provider of the same buff.
  buff('moonkin-aura', 'Moonkin Aura or Leader of the Pack', 24907, [
    { class: 'druid', spec: 'balance' },
    { class: 'druid', spec: 'feral' },
    { class: 'druid', spec: 'feral-tank' },
  ]),
  buff('strength-of-earth', 'Strength of Earth Totem', 25361, [{ class: 'shaman' }]),
  buff('grace-of-air', 'Grace of Air Totem', 25359, [{ class: 'shaman' }]),
  buff('windfury-totem', 'Windfury Totem', 10614, [{ class: 'shaman' }]),
  buff('sunder-armor', 'Sunder Armor', 11597, [{ class: 'warrior' }], debuff),
  buff('faerie-fire', 'Faerie Fire', 9907, [{ class: 'druid' }], debuff),
  buff('curse-of-recklessness', 'Curse of Recklessness', 1225841, [{ class: 'warlock' }], debuff),
  buff('curse-of-the-elements', 'Curse of the Elements', 1311680, [{ class: 'warlock' }], debuff),
  buff('judgement-of-wisdom', 'Judgement of Wisdom', 20355, [{ class: 'paladin' }], debuff),
  buff('judgement-of-light', 'Judgement of Light', 20346, [{ class: 'paladin' }], debuff),
  buff('fire-resistance-totem', 'Fire Resistance Totem', 10538, [{ class: 'shaman' }], utility),
  buff('frost-resistance-totem', 'Frost Resistance Totem', 10479, [{ class: 'shaman' }], utility),
  buff('nature-resistance-totem', 'Nature Resistance Totem', 10601, [{ class: 'shaman' }], utility),
  buff('fire-resistance-aura', 'Fire Resistance Aura', 19900, [{ class: 'paladin' }], {
    ...utility,
    ...aura,
  }),
  buff('frost-resistance-aura', 'Frost Resistance Aura', 19898, [{ class: 'paladin' }], {
    ...utility,
    ...aura,
  }),
  buff('shadow-resistance-aura', 'Shadow Resistance Aura', 19896, [{ class: 'paladin' }], {
    ...utility,
    ...aura,
  }),
  buff('mana-spring-totem', 'Mana Spring Totem', 10497, [{ class: 'shaman' }], party),
  buff(
    'mana-tide-totem',
    'Mana Tide Totem',
    1325256,
    [{ class: 'shaman', spec: 'restoration' }],
    party,
  ),
  REQUIREMENTS['tremor-totem'],
  buff('devotion-aura', 'Devotion Aura', 10293, [{ class: 'paladin' }], { ...party, ...aura }),
  buff('retribution-aura', 'Retribution Aura', 10301, [{ class: 'paladin' }], {
    ...party,
    ...aura,
  }),
  buff('concentration-aura', 'Concentration Aura', 19746, [{ class: 'paladin' }], {
    ...party,
    ...aura,
  }),
  buff('vampiric-embrace', 'Vampiric Embrace', 15286, [{ class: 'priest', spec: 'shadow' }], party),
  buff(
    'dark-inspiration',
    'Dark Inspiration',
    1326159,
    [{ class: 'priest', spec: 'shadow' }],
    party,
  ),
  buff('blood-pact', 'Blood Pact', 11767, [{ class: 'warlock' }], { ...party, ...utility }),
];

const DEFAULT_TARGETS: Record<RaidSize, CompTemplate['targets']> = {
  10: { tank: 2, healer: 3, dps: 5 },
  20: { tank: 3, healer: 5, dps: 12 },
  40: { tank: 4, healer: 10, dps: 26 },
};

const copyRequirement = (r: Requirement): Requirement => ({
  ...r,
  providers: r.providers.map((p) => ({ ...p })),
});

/** WoW: Forever's starting template per raid size; officers tune targets per schedule. */
export function defaultTemplate(raidSize: RaidSize): CompTemplate {
  return {
    targets: { ...DEFAULT_TARGETS[raidSize] },
    requirements: Object.values(REQUIREMENTS).map(copyRequirement),
  };
}

/**
 * Retail's buffs, debuffs, and utility as the solver reads them (from wow-data's
 * `RETAIL_RAID_BUFFS`). Every one reaches the whole raid.
 */
export const RETAIL_BUFFS: readonly Requirement[] = RETAIL_RAID_BUFFS.map((b) => ({
  id: b.id,
  label: b.label,
  category: b.category,
  scope: 'raid',
  spellId: b.spellId,
  providers: b.providers.map((p) => ({ ...p })),
}));

/** The retail entries that steer the comp: every raid-wide buff, Bloodlust, and a battle res. */
export const RETAIL_REQUIREMENTS: readonly Requirement[] = RETAIL_BUFFS.filter(
  (b) => RETAIL_RAID_BUFFS.find((r) => r.id === b.id)?.required,
);

/** Every buff, debuff, and utility the raid board shows in the flavor; spells are the flavor's. */
export function buffsFor(flavor: GameFlavor = DEFAULT_GAME_FLAVOR): readonly Requirement[] {
  return flavor === 'retail' ? RETAIL_BUFFS : BUFFS;
}

/** The buffs that steer the comp in the flavor (a provider is seated, or it's a gap). */
export function requirementsFor(flavor: GameFlavor = DEFAULT_GAME_FLAVOR): Requirement[] {
  const list = flavor === 'retail' ? RETAIL_REQUIREMENTS : Object.values(REQUIREMENTS);
  return list.map(copyRequirement);
}

/** Retail's Mythic raid: 20 players, 2 tanks, 4 healers. */
const MYTHIC_TARGETS: LegacyRoleTargets = { tank: 2, healer: 4, dps: 14 };

/**
 * Retail's default role targets for a raid of `size` at `difficulty`, or null when the size
 * doesn't fit (Mythic is exactly 20; the rest flex from 10 to 30). Flex raids take 2 tanks and
 * a healer per 5 players, at least 2: 10 → 2/2/6, 20 → 2/4/14, 25 → 2/5/18, 30 → 2/6/22.
 */
export function retailRoleTargets(
  size: number,
  difficulty: RaidDifficulty | null = null,
): LegacyRoleTargets | null {
  if (!raidSizeFits(size, 'retail', difficulty)) return null;
  if (difficulty === 'mythic' && size === MYTHIC_RAID_SIZE) return { ...MYTHIC_TARGETS };
  const healer = Math.max(2, Math.round(size / 5));
  return { tank: 2, healer, dps: size - 2 - healer };
}

/**
 * The starting template for a raid of `size` in the flavor (and, on retail, the difficulty):
 * role targets and the buffs that steer the comp. Null when the flavor has no raid that size.
 */
export function raidTemplate(
  size: number,
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
  difficulty: RaidDifficulty | null = null,
): CompTemplate | null {
  if (flavor === 'forever') {
    return (RAID_SIZES as readonly number[]).includes(size)
      ? defaultTemplate(size as RaidSize)
      : null;
  }
  const targets = retailRoleTargets(size, difficulty);
  return targets ? { targets, requirements: requirementsFor('retail') } : null;
}
