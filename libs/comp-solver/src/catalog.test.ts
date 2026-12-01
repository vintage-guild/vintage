import { SPELLS } from '@vintage/wow-data';
import { describe, expect, it } from 'vitest';
import { BUFFS, REQUIREMENTS } from './catalog';

describe('BUFFS', () => {
  it("names a spell wow-data has for every entry, cast by the provider's class", () => {
    for (const buff of BUFFS) {
      const spell = buff.spellId === undefined ? undefined : SPELLS[buff.spellId];
      expect(
        spell,
        `${buff.id}: add ${buff.spellId} to scripts/fetch-wowhead-spells.mjs`,
      ).toBeDefined();
      const classes = buff.providers.map((p) => `requires ${p.class}`);
      expect(spell?.rows.flat().some((cell) => classes.includes(cell.toLowerCase()))).toBe(true);
    }
  });

  it('lists each buff once, every requirement among them, and never Flametongue', () => {
    const ids = BUFFS.map((b) => b.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of Object.keys(REQUIREMENTS)) expect(ids).toContain(id);
    expect(ids.some((id) => id.includes('flametongue'))).toBe(false);
  });
});
