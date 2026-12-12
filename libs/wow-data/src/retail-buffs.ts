// Retail's raid buffs, debuffs, and raid utility (B5 of the second-guild plan): who provides
// each, and whether the comp seats a provider for it. Spell ids are retail's, with their
// tooltips in `RETAIL_SPELLS` (`scripts/fetch-wowhead-spells.mjs --retail`). Pure data; the
// comp-solver turns these into its requirements when the flavor is retail.
import type { WowClass } from './index';

/** One raid buff, debuff, or utility a retail raid plans around. */
export interface RetailRaidBuff {
  /** Stable id, kebab-case: `arcane-intellect`. */
  id: string;
  /** Shown in gaps and on the board: "Arcane Intellect". */
  label: string;
  /** `'buff'` on the raid, `'debuff'` on the enemy, or `'utility'` a raid wants on hand. */
  category: 'buff' | 'debuff' | 'utility';
  /** Its retail spell, a key of `RETAIL_SPELLS`, for the icon and tooltip. */
  spellId: number;
  /** Who can provide it: a class, or one spec of it. Any match counts. */
  providers: readonly { class: WowClass; spec?: string }[];
  /** True when the comp seats a provider for it (a gap without one); false shows it only. */
  required: boolean;
}

/**
 * Retail's raid-wide buffs and debuffs, plus Bloodlust and a battle res (each spell checked
 * against Wowhead's retail tooltips on 2026-12-09). Every raid-wide buff and both utilities
 * steer the comp; the three debuffs are shown, not required. Every one benefits the whole raid,
 * so there are no party buffs to place in groups.
 */
export const RETAIL_RAID_BUFFS: readonly RetailRaidBuff[] = [
  {
    id: 'arcane-intellect',
    label: 'Arcane Intellect',
    category: 'buff',
    spellId: 1459,
    providers: [{ class: 'mage' }],
    required: true,
  },
  {
    id: 'power-word-fortitude',
    label: 'Power Word: Fortitude',
    category: 'buff',
    spellId: 21562,
    providers: [{ class: 'priest' }],
    required: true,
  },
  {
    id: 'battle-shout',
    label: 'Battle Shout',
    category: 'buff',
    spellId: 6673,
    providers: [{ class: 'warrior' }],
    required: true,
  },
  {
    id: 'mark-of-the-wild',
    label: 'Mark of the Wild',
    category: 'buff',
    spellId: 1126,
    providers: [{ class: 'druid' }],
    required: true,
  },
  {
    id: 'skyfury',
    label: 'Skyfury',
    category: 'buff',
    spellId: 462854,
    providers: [{ class: 'shaman' }],
    required: true,
  },
  {
    id: 'blessing-of-the-bronze',
    label: 'Blessing of the Bronze',
    category: 'buff',
    spellId: 364342,
    providers: [{ class: 'evoker' }],
    required: true,
  },
  {
    id: 'mystic-touch',
    label: 'Mystic Touch',
    category: 'debuff',
    spellId: 8647,
    providers: [{ class: 'monk' }],
    required: false,
  },
  {
    id: 'chaos-brand',
    label: 'Chaos Brand',
    category: 'debuff',
    spellId: 1490,
    providers: [{ class: 'demonhunter' }],
    required: false,
  },
  {
    id: 'hunters-mark',
    label: "Hunter's Mark",
    category: 'debuff',
    spellId: 257284,
    providers: [{ class: 'hunter' }],
    required: false,
  },
  {
    // Heroism, Time Warp, and Fury of the Aspects are the same effect. A hunter's Primal Rage
    // needs the right pet, so hunters aren't counted.
    id: 'bloodlust',
    label: 'Bloodlust or Heroism',
    category: 'utility',
    spellId: 2825,
    providers: [{ class: 'shaman' }, { class: 'mage' }, { class: 'evoker' }],
    required: true,
  },
  {
    // Rebirth, Raise Ally, Soulstone, and Intercession.
    id: 'battle-res',
    label: 'Battle res',
    category: 'utility',
    spellId: 20484,
    providers: [
      { class: 'druid' },
      { class: 'deathknight' },
      { class: 'warlock' },
      { class: 'paladin' },
    ],
    required: true,
  },
];
