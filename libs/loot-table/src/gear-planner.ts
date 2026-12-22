// Reads a link from Wowhead's WoW: Forever gear planner. The whole set is in the address, so
// nothing asks Wowhead for anything. The address is base64 digits holding variable-length numbers
// (format 5, worked out from Wowhead's own guide links and checked by opening links made here).
import type { GearSlot } from './gear-slots';

const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const FORMAT = 5;

/** The planner's slot numbers. Shirts, tabards, quivers, and bags have others and are left out. */
const PLANNER_SLOTS: Readonly<Record<number, GearSlot>> = {
  1: 'head',
  2: 'neck',
  3: 'shoulder',
  5: 'chest',
  6: 'waist',
  7: 'legs',
  8: 'feet',
  9: 'wrist',
  10: 'hands',
  11: 'finger-1',
  12: 'finger-2',
  13: 'trinket-1',
  14: 'trinket-2',
  15: 'back',
  16: 'main-hand',
  17: 'off-hand',
  18: 'ranged',
};

export type GearPlannerProblem =
  /** A Wowhead guide, whose own button opens the planner. */
  | 'guide-page'
  | 'not-a-link'
  | 'other-game'
  | 'empty'
  /** Wowhead changed the format. */
  | 'version'
  /** Part of the link is missing. */
  | 'broken';

export type GearPlannerRead =
  | { ok: true; class: string; level: number; items: { slot: GearSlot; itemId: number }[] }
  | { ok: false; problem: GearPlannerProblem };

/** Reads the address's numbers in order. Past the end it answers 0, as the planner does. */
class Digits {
  private at = 1;
  cut = false;
  constructor(private readonly digits: readonly number[]) {}

  next(): number {
    if (this.at >= this.digits.length) return 0;
    const first = this.digits[this.at++] ?? 0;
    let extra = 0;
    while (extra < 5 && first & (32 >> extra)) extra++;
    let value = first & (63 >> (extra + 1));
    let offset = 0;
    for (let i = 1; i <= extra; i++) {
      const digit = this.digits[this.at++];
      if (digit === undefined) this.cut = true;
      offset += 2 ** (5 * i);
      value = value * 64 + (digit ?? 0);
    }
    return value + offset;
  }

  skipNumbers(count: number): void {
    for (let i = 0; i < count; i++) this.next();
  }

  skipDigits(count: number): void {
    this.at += count;
  }
}

const MAX_ITEMS = 40;

function readItem(digits: Digits): { slot: number; itemId: number } {
  const flags = digits.next();
  const slot = digits.next();
  const itemId = digits.next();
  // A random suffix, an upgrade, and a reforge take a number each; then gems and enchants.
  const extras = [128, 64, 32].filter((flag) => flags & flag).length;
  digits.skipNumbers(extras + ((flags >> 2) & 7) + (flags & 3));
  return { slot, itemId };
}

const refuse = (problem: GearPlannerProblem): GearPlannerRead => ({ ok: false, problem });

export function readGearPlannerLink(link: string): GearPlannerRead {
  const text = link.trim();
  if (/wowhead\.com\/[a-z-]+\/guide\//i.test(text)) return refuse('guide-page');
  const match =
    /^(?:https?:\/\/)?(?:www\.)?wowhead\.com\/([a-z-]+)\/gear-planner\/([a-z-]+)(?:\/([a-z-]+)(?:\/([\w-]+))?)?\/?(?:[?#].*)?$/i.exec(
      text,
    );
  if (!match) return refuse('not-a-link');
  const [, game, className, , set] = match;
  if (game?.toLowerCase() !== 'forever') return refuse('other-game');
  if (!set) return refuse('empty');
  const numbers = [...set].map((digit) => DIGITS.indexOf(digit));
  if (numbers[0] !== FORMAT) return refuse('version');

  const digits = new Digits(numbers);
  digits.skipNumbers(2); // game data version, gender
  const level = digits.next();
  // Three talent trees, seven talents to a number.
  for (let tree = 0; tree < 3; tree++) digits.skipNumbers(Math.ceil(digits.next() / 7));
  digits.skipDigits(digits.next());
  digits.skipDigits(digits.next());

  const count = digits.next();
  if (count > MAX_ITEMS) return refuse('broken');
  const items: { slot: GearSlot; itemId: number }[] = [];
  for (let i = 0; i < count; i++) {
    const item = readItem(digits);
    if (!item.itemId || digits.cut) return refuse('broken');
    const slot = PLANNER_SLOTS[item.slot];
    if (slot) items.push({ slot, itemId: item.itemId });
  }
  if (!items.length) return refuse('empty');
  return { ok: true, class: (className ?? '').toLowerCase().replace('-', ''), level, items };
}
