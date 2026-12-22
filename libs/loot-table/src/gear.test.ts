import { describe, expect, it } from 'vitest';
import {
  FOREVER_TIER_TOKENS,
  findGearItem,
  fitsGearSlot,
  GEAR_SLOTS,
  gearItems,
  LOOT_TABLE,
  piecesOfToken,
  readGearPlannerLink,
  TIER_TOKEN_CLASSES,
  wornSlot,
} from './index';

/** Wowhead's own Survival Hunter best-in-slot set, from the guide's Open in Gear Planner button. */
const HUNTER =
  'https://www.wowhead.com/forever/gear-planner/hunter/orc/FQBgcL8BRvgwXhGwXlQ8A4Ci64XiRGvgakgdATAA0dXBB47u41UYBC47-q8AosDAD48UhBF47130oZAG47sEBH47uE1UYBI48Ue0oXBJ47vD8Aok3BK47qd13YAL472BAM47uBAN1MRAO0c5BP0L8zIaBQz6MzIqBR0L61jYBS47xq8A22KAY46uz';

describe('the item table', () => {
  it('holds each item once, in a slot some gear slot takes', () => {
    const items = gearItems();
    expect(items.length).toBeGreaterThan(6000);
    expect(new Set(items.map((i) => i.itemId)).size).toBe(items.length);
    for (const item of items) {
      expect(
        GEAR_SLOTS.some((place) => fitsGearSlot(place, item.slot)),
        item.itemName,
      ).toBe(true);
      expect(item.itemLevel, item.itemName).toBeGreaterThan(0);
    }
  });

  it('knows a raid drop and where it comes from', () => {
    expect(findGearItem(280450)).toMatchObject({
      itemName: 'Manaflare Robes',
      slot: 'chest',
      quality: 'epic',
      instance: 'Hyjal Summit',
      boss: 'The Wild King',
      fromToken: 279024,
      classes: ['mage'],
    });
  });

  it('agrees with the tier token list, and ties each token to its pieces', () => {
    for (const token of FOREVER_TIER_TOKENS) {
      const item = findGearItem(token.itemId);
      expect(item, token.itemName).toMatchObject({
        itemName: token.itemName,
        slot: token.slot,
        isToken: true,
        classes: TIER_TOKEN_CLASSES[token.set],
      });
      const pieces = piecesOfToken(token.itemId);
      expect(pieces.length, token.itemName).toBeGreaterThan(0);
      for (const id of pieces) expect(findGearItem(id)?.slot).toBe(token.slot);
    }
  });

  it('lists only items with a known drop location as loot', () => {
    expect(LOOT_TABLE.length).toBeGreaterThan(1000);
    expect(LOOT_TABLE.every((entry) => entry.instance && entry.boss)).toBe(true);
  });
});

describe('gear slots', () => {
  it('takes a one-hander in either hand and a two-hander in the main hand only', () => {
    expect(fitsGearSlot('main-hand', 'one-hand')).toBe(true);
    expect(fitsGearSlot('off-hand', 'one-hand')).toBe(true);
    expect(fitsGearSlot('main-hand', 'two-hand')).toBe(true);
    expect(fitsGearSlot('off-hand', 'two-hand')).toBe(false);
    expect(fitsGearSlot('finger-2', 'finger')).toBe(true);
    expect(fitsGearSlot('head', 'chest')).toBe(false);
  });

  it('folds relics and held items into ranged and off hand, and leaves out shirts', () => {
    expect(wornSlot('relic')).toBe('ranged');
    expect(wornSlot('held-in-off-hand')).toBe('off-hand');
    expect(wornSlot('shirt')).toBeNull();
  });
});

describe('readGearPlannerLink', () => {
  const problem = (link: string) => {
    const read = readGearPlannerLink(link);
    return read.ok ? null : read.problem;
  };

  it('reads a set from Wowhead’s own guide', () => {
    const read = readGearPlannerLink(HUNTER);
    if (!read.ok) throw new Error(read.problem);
    expect(read.class).toBe('hunter');
    expect(Object.fromEntries(read.items.map((i) => [i.slot, i.itemId]))).toEqual({
      head: 278488,
      neck: 279498,
      shoulder: 280897,
      chest: 278935,
      waist: 278308,
      legs: 278436,
      feet: 280894,
      wrist: 278499,
      hands: 278205,
      'finger-1': 278945,
      'finger-2': 278433,
      'trinket-1': 22321,
      'trinket-2': 19289,
      back: 18204,
      'main-hand': 17068,
      'off-hand': 18202,
      ranged: 278666,
    });
  });

  it('says what is wrong with anything else', () => {
    expect(problem('https://www.wowhead.com/forever/guide/classes/hunter/survival/bis-gear')).toBe(
      'guide-page',
    );
    expect(problem('hello')).toBe('not-a-link');
    expect(problem('https://example.com/forever/gear-planner/hunter/orc/FQB')).toBe('not-a-link');
    expect(problem(HUNTER.replace('/forever/', '/classic/'))).toBe('other-game');
    expect(problem('https://www.wowhead.com/forever/gear-planner/hunter')).toBe('empty');
    expect(problem(HUNTER.replace('/FQB', '/GQB'))).toBe('version');
  });

  it('never reads a cut-off link as a smaller or different set', () => {
    const start = HUNTER.lastIndexOf('/') + 1;
    for (let end = start + 1; end < HUNTER.length; end++) {
      expect(problem(HUNTER.slice(0, end)), `cut at ${end}`).not.toBeNull();
    }
  });
});
