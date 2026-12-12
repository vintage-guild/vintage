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

describe('the crit buff', () => {
  it('is one entry: Moonkin Aura and Leader of the Pack both provide it, so a second one never shows', () => {
    const crit = BUFFS.filter((b) => b.id === 'moonkin-aura');
    expect(crit).toHaveLength(1);
    expect(BUFFS.some((b) => b.id === 'leader-of-the-pack')).toBe(false);
    const providers = crit[0]?.providers.map((p) => `${p.class}/${p.spec}`);
    expect(providers).toEqual(
      expect.arrayContaining(['druid/balance', 'druid/feral', 'druid/feral-tank']),
    );
  });
});
