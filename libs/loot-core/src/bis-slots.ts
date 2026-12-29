// One BIS win per gear slot (TJ, 2026-12-22). The guild rolls 101 for BIS, 100 for mainspec, and
// 99 for offspec, and a raider may win one item per slot with a BIS roll: two rings, two trinkets,
// and either a two-hander or a main hand and an off hand, with a one-hander able to be either.
// Losing a BIS roll, or winning with another roll, uses nothing. The addon's twin is
// `addon/Vintage/Core/BisSlots.lua`; both run the same cases (bis-slots.test.ts).
import type { GearSlot, WornSlot } from '@vintage/loot-table';

/** An item won with a BIS roll. */
export interface BisWin {
  slot: WornSlot;
}

const WEAPONS: ReadonlySet<WornSlot> = new Set(['main-hand', 'off-hand', 'one-hand', 'two-hand']);

const capacity = (slot: WornSlot): number => (slot === 'finger' || slot === 'trinket' ? 2 : 1);

/** Whether a weapon still fits beside the ones won. */
function weaponFits(won: readonly BisWin[], slot: WornSlot): boolean {
  const has = (name: WornSlot) => won.some((win) => win.slot === name);
  const both = has('two-hand');
  const main = both || has('main-hand');
  const off = both || has('off-hand');
  const used = Number(main) + Number(off) + won.filter((win) => win.slot === 'one-hand').length;
  if (slot === 'two-hand') return used === 0;
  if (slot === 'main-hand') return !main && used < 2;
  if (slot === 'off-hand') return !off && used < 2;
  return used < 2;
}

/** The earlier BIS wins that use up `slot`, or null while it's free. `won` is one raider's. */
export function bisConflict<W extends BisWin>(won: readonly W[], slot: WornSlot): W[] | null {
  const same = won.filter(
    (win) => win.slot === slot || (WEAPONS.has(win.slot) && WEAPONS.has(slot)),
  );
  const fits = WEAPONS.has(slot) ? weaponFits(same, slot) : same.length < capacity(slot);
  return fits ? null : same;
}

/** Keeps the wins that fit in order, setting repeats aside. */
function countedBisWins<W extends BisWin>(won: readonly W[]): W[] {
  const counted: W[] = [];
  for (const win of won) {
    if (!bisConflict(counted, win.slot)) counted.push(win);
  }
  return counted;
}

/**
 * Which gear slot each of one raider's BIS wins used, oldest first. A two-hander takes both
 * hands or neither; a one-hander takes whichever hand the others leave. A win that no longer
 * fits (a repeat that got past everyone in game) isn't placed.
 */
export function placeBisWins<W extends BisWin>(won: readonly W[]): Partial<Record<GearSlot, W>> {
  const counted = countedBisWins(won);
  const placed: Partial<Record<GearSlot, W>> = {};
  const put = (win: W, ...slots: GearSlot[]) => {
    const free = slots.find((slot) => !placed[slot]);
    if (free) placed[free] = win;
  };
  const putBoth = (win: W, first: GearSlot, second: GearSlot) => {
    if (!placed[first] && !placed[second]) {
      placed[first] = win;
      placed[second] = win;
    }
  };
  for (const win of counted) {
    if (win.slot === 'finger') put(win, 'finger-1', 'finger-2');
    else if (win.slot === 'trinket') put(win, 'trinket-1', 'trinket-2');
    else if (win.slot === 'two-hand') putBoth(win, 'main-hand', 'off-hand');
    else if (win.slot !== 'one-hand') put(win, win.slot);
  }
  for (const win of counted) if (win.slot === 'one-hand') put(win, 'main-hand', 'off-hand');
  return placed;
}
