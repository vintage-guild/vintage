import type { WornSlot } from '@vintage/loot-table';
import { describe, expect, it } from 'vitest';
import { bisConflict, placeBisWins } from './bis-slots';

const won = (...slots: WornSlot[]) => slots.map((slot, n) => ({ slot, n }));

describe('bisConflict', () => {
  // [already won, the next item, whether it is refused]; the addon's spec runs the same cases.
  const cases: [WornSlot[], WornSlot, boolean][] = [
    [[], 'hands', false],
    [['hands'], 'hands', true],
    [['hands'], 'head', false],
    [['finger'], 'finger', false],
    [['finger', 'finger'], 'finger', true],
    [['trinket'], 'trinket', false],
    [['trinket', 'trinket'], 'trinket', true],
    [['two-hand'], 'off-hand', true],
    [['two-hand'], 'one-hand', true],
    [['main-hand'], 'two-hand', true],
    [['one-hand'], 'two-hand', true],
    [['main-hand'], 'off-hand', false],
    [['main-hand'], 'one-hand', false],
    [['main-hand'], 'main-hand', true],
    [['one-hand'], 'main-hand', false],
    [['one-hand'], 'one-hand', false],
    [['main-hand', 'off-hand'], 'one-hand', true],
    [['one-hand', 'one-hand'], 'off-hand', true],
    [['two-hand'], 'ranged', false],
  ];
  it.each(cases)('after %j, %s: refused is %s', (before, next, refused) => {
    expect(bisConflict(won(...before), next) !== null).toBe(refused);
  });

  it('names the wins that used the slot', () => {
    expect(bisConflict(won('head', 'finger', 'finger'), 'finger')?.map((w) => w.n)).toEqual([1, 2]);
  });
});

describe('placeBisWins', () => {
  const at = (...slots: WornSlot[]) =>
    Object.fromEntries(Object.entries(placeBisWins(won(...slots))).map(([k, w]) => [k, w.n]));

  it('fills both rings and both trinkets', () => {
    expect(at('finger', 'trinket', 'finger')).toEqual({
      'finger-1': 0,
      'trinket-1': 1,
      'finger-2': 2,
    });
  });

  it('puts a two-hander in both hands', () => {
    expect(at('two-hand')).toEqual({ 'main-hand': 0, 'off-hand': 0 });
  });

  it('gives a one-hander the hand the others leave', () => {
    expect(at('one-hand', 'main-hand')).toEqual({ 'main-hand': 1, 'off-hand': 0 });
    expect(at('one-hand', 'off-hand')).toEqual({ 'main-hand': 0, 'off-hand': 1 });
  });

  it('leaves out a win with no slot left', () => {
    expect(at('hands', 'hands')).toEqual({ hands: 0 });
  });

  it('places a two-hander in both hands or neither', () => {
    expect(at('main-hand', 'two-hand')).toEqual({ 'main-hand': 0 });
    expect(at('off-hand', 'two-hand')).toEqual({ 'off-hand': 0 });
    expect(at('main-hand', 'two-hand', 'off-hand')).toEqual({ 'main-hand': 0, 'off-hand': 2 });
    expect(at('off-hand', 'two-hand', 'main-hand')).toEqual({ 'main-hand': 2, 'off-hand': 0 });
  });

  it('keeps an earlier one-hander when a later two-hander does not fit', () => {
    expect(at('one-hand', 'two-hand')).toEqual({ 'main-hand': 0 });
    expect(at('one-hand', 'two-hand', 'main-hand')).toEqual({ 'main-hand': 2, 'off-hand': 0 });
    expect(at('one-hand', 'two-hand', 'off-hand')).toEqual({ 'main-hand': 0, 'off-hand': 2 });
  });
});
