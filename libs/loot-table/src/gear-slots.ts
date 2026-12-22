// The slots of a character, and which items go in them.
import type { LootTableSlot } from './contract';

/** A character's gear slots, in the order lists show them. */
export const GEAR_SLOTS = [
  'head',
  'neck',
  'shoulder',
  'back',
  'chest',
  'wrist',
  'hands',
  'waist',
  'legs',
  'feet',
  'finger-1',
  'finger-2',
  'trinket-1',
  'trinket-2',
  'main-hand',
  'off-hand',
  'ranged',
] as const;
export type GearSlot = (typeof GEAR_SLOTS)[number];

export const GEAR_SLOT_LABELS: Record<GearSlot, string> = {
  head: 'Head',
  neck: 'Neck',
  shoulder: 'Shoulder',
  back: 'Back',
  chest: 'Chest',
  wrist: 'Wrist',
  hands: 'Hands',
  waist: 'Waist',
  legs: 'Legs',
  feet: 'Feet',
  'finger-1': 'Ring 1',
  'finger-2': 'Ring 2',
  'trinket-1': 'Trinket 1',
  'trinket-2': 'Trinket 2',
  'main-hand': 'Main hand',
  'off-hand': 'Off hand',
  ranged: 'Ranged',
};

/** What an item counts as: the table's slot with the spellings of one place folded together. */
export type WornSlot = Exclude<LootTableSlot, 'shirt' | 'tabard' | 'held-in-off-hand' | 'relic'>;

/** Null for a shirt or a tabard, which no loot rule covers. */
export function wornSlot(slot: LootTableSlot): WornSlot | null {
  if (slot === 'shirt' || slot === 'tabard') return null;
  if (slot === 'held-in-off-hand') return 'off-hand';
  if (slot === 'relic') return 'ranged';
  return slot;
}

/** Whether an item of `slot` can go in a character's `place`. A two-hander goes in the main hand. */
export function fitsGearSlot(place: GearSlot, slot: LootTableSlot): boolean {
  const worn = wornSlot(slot);
  if (worn === null) return false;
  if (place === 'main-hand') return ['main-hand', 'one-hand', 'two-hand'].includes(worn);
  if (place === 'off-hand') return worn === 'off-hand' || worn === 'one-hand';
  return place.replace(/-\d$/, '') === worn;
}
