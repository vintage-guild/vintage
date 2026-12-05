import { describe, expect, it } from 'vitest';
import { partsInvalid, partsLabel, partsSeats, partsSplit } from './parts';

const ony = { name: "Onyxia's Lair", size: 40 };
const bd = { name: 'Barrow Deeps', size: 10 };
const hyjal = { name: 'Hyjal Summit', size: 20 };

describe('raid parts', () => {
  it('labels the night in the order it runs', () => {
    expect(
      partsLabel([
        { ...ony, groups: 1 },
        { ...bd, groups: 2 },
      ]),
    ).toBe("Onyxia's Lair, then Barrow Deeps ×2");
    expect(partsLabel([{ ...bd, groups: 1 }])).toBe('Barrow Deeps');
  });

  it('seats the largest split raid, else the largest raid', () => {
    expect(
      partsSeats([
        { ...ony, groups: 1 },
        { ...bd, groups: 2 },
      ]),
    ).toBe(20);
    expect(partsSeats([{ ...bd, groups: 2 }])).toBe(20);
    expect(partsSeats([{ ...bd, groups: 4 }])).toBe(40);
    expect(
      partsSeats([
        { ...hyjal, groups: 1 },
        { ...ony, groups: 1 },
      ]),
    ).toBe(40);
  });

  it('splits the night the way its split raids run', () => {
    expect(
      partsSplit([
        { ...ony, groups: 1 },
        { ...bd, groups: 2 },
      ]),
    ).toBe(2);
    expect(partsSplit([{ ...ony, groups: 1 }])).toBeNull();
  });

  it('accepts the nights leaders run', () => {
    expect(partsInvalid([{ ...bd, groups: 2 }])).toBeNull();
    expect(
      partsInvalid([
        { ...ony, groups: 1 },
        { ...bd, groups: 2 },
      ]),
    ).toBeNull();
    expect(
      partsInvalid([
        { ...bd, groups: 2 },
        { ...hyjal, groups: 1 },
      ]),
    ).toBeNull();
  });

  it('refuses nights that cannot seat together', () => {
    expect(partsInvalid([])).toMatch(/at least one/);
    expect(partsInvalid([{ ...hyjal, groups: 4 }])).toMatch(/80 players/);
    expect(
      partsInvalid([
        { ...bd, groups: 2 },
        { ...hyjal, groups: 4 },
      ]),
    ).toMatch(/80 players/);
    expect(
      partsInvalid([
        { ...bd, groups: 4 },
        { ...hyjal, groups: 2 },
      ]),
    ).toMatch(/same way/);
    expect(
      partsInvalid([
        { ...bd, groups: 2 },
        { ...hyjal, groups: 2 },
      ]),
    ).toMatch(/same seats/);
    expect(partsInvalid(Array.from({ length: 5 }, () => ({ ...bd, groups: 1 })))).toMatch(
      /at most 4/,
    );
  });
});
