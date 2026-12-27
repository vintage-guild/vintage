// B5 of the second-guild plan: retail's buffs, role targets, and roles, and Forever's unchanged.
import { classLabel, flavorData, RETAIL_SPELLS, SPELLS, spellTooltip } from '@vintage/wow-data';
import { describe, expect, it } from 'vitest';
import {
  BUFFS,
  buffsFor,
  defaultTemplate,
  eventTemplate,
  RETAIL_BUFFS,
  RETAIL_REQUIREMENTS,
  raidTemplate,
  requirementsFor,
  retailRoleTargets,
} from './catalog';
import { groupDraft } from './groups';
import { compSize, defaultRoleTargets, targetsOf } from './kinds';
import { DEFAULT_PARTY_PRIORITIES, needsFor, partyPrioritiesFor } from './needs';
import { solveComp } from './solve';
import { FLEX_RAID_SIZES, totalRoleTargets } from './types';

describe('retail buffs', () => {
  it('names a retail spell for every entry, cast by one of its providers', () => {
    for (const buff of RETAIL_BUFFS) {
      const spell = buff.spellId === undefined ? null : spellTooltip(buff.spellId, 'retail');
      expect(spell, `${buff.id}: add ${buff.spellId} to RETAIL_SPELLS`).not.toBeNull();
      const classes = buff.providers.map((p) => `Requires ${classLabel(p.class)}`);
      expect(spell!.rows.flat().some((cell) => classes.includes(cell))).toBe(true);
    }
  });

  it('lists each entry once, all raid-wide, from retail classes only', () => {
    const ids = RETAIL_BUFFS.map((b) => b.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const buff of RETAIL_BUFFS) {
      expect(buff.scope).toBe('raid');
      for (const p of buff.providers) expect(flavorData('retail').classNames).toContain(p.class);
    }
  });

  it('steers the comp with every raid-wide buff, Bloodlust, and a battle res', () => {
    expect(RETAIL_REQUIREMENTS.map((r) => r.id)).toEqual([
      'arcane-intellect',
      'power-word-fortitude',
      'battle-shout',
      'mark-of-the-wild',
      'skyfury',
      'blessing-of-the-bronze',
      'bloodlust',
      'battle-res',
    ]);
    expect(requirementsFor('retail')).toEqual(RETAIL_REQUIREMENTS);
  });

  it('picks the catalog by flavor, and Forever keeps its own', () => {
    expect(buffsFor('retail')).toBe(RETAIL_BUFFS);
    expect(buffsFor('forever')).toBe(BUFFS);
    expect(buffsFor()).toBe(BUFFS);
    expect(spellTooltip(1459, 'retail')?.name).toBe('Arcane Intellect');
    expect(spellTooltip(1459, 'forever')).toBeNull();
    expect(spellTooltip(23028)).toBe(SPELLS[23028]);
    expect(flavorData('retail').spells).toBe(RETAIL_SPELLS);
  });
});

describe('retail role targets', () => {
  it('plays Mythic with 2 tanks, 4 healers, and 14 dps', () => {
    expect(retailRoleTargets(20, 'mythic')).toEqual({ tank: 2, healer: 4, dps: 14 });
    expect(retailRoleTargets(25, 'mythic')).toBeNull();
  });

  it('scales healers with flex sizes: 2 tanks and a healer per 5 players, at least 2', () => {
    expect(retailRoleTargets(10, 'heroic')).toEqual({ tank: 2, healer: 2, dps: 6 });
    expect(retailRoleTargets(13)).toEqual({ tank: 2, healer: 3, dps: 8 });
    expect(retailRoleTargets(20, 'normal')).toEqual({ tank: 2, healer: 4, dps: 14 });
    expect(retailRoleTargets(25)).toEqual({ tank: 2, healer: 5, dps: 18 });
    expect(retailRoleTargets(30)).toEqual({ tank: 2, healer: 6, dps: 22 });
    expect(retailRoleTargets(9)).toBeNull();
    expect(retailRoleTargets(31)).toBeNull();
    for (const size of FLEX_RAID_SIZES) {
      const t = retailRoleTargets(size)!;
      expect(totalRoleTargets(t)).toBe(size);
      expect(t.healer).toBeLessThanOrEqual(t.dps);
    }
  });

  it('gives every retail raid size a default, with the retail buffs', () => {
    for (const size of FLEX_RAID_SIZES) {
      expect(totalRoleTargets(defaultRoleTargets('raid', size, 'retail'))).toBe(size);
    }
    expect(defaultRoleTargets('raid', 20, 'retail', 'mythic')).toEqual({
      tank: 2,
      healer: 4,
      dps: 14,
    });
    const event = {
      kind: 'raid' as const,
      size: 20,
      roleTargets: null,
      difficulty: 'mythic' as const,
    };
    expect(targetsOf(event, 'retail')).toEqual({ tank: 2, healer: 4, dps: 14 });
    expect(eventTemplate(event, 'retail').requirements).toEqual(RETAIL_REQUIREMENTS);
    expect(raidTemplate(40, 'retail')).toBeNull();
    expect(compSize({ kind: 'other', size: null, roleTargets: null }, 3, 'retail')).toBe(3);
  });
});

describe('Forever is unchanged', () => {
  it('keeps its targets and buffs for 10, 20, and 40', () => {
    expect(defaultRoleTargets('raid', 10)).toEqual({ tank: 2, healer: 3, dps: 5 });
    expect(defaultRoleTargets('raid', 20, 'forever')).toEqual({ tank: 3, healer: 5, dps: 12 });
    expect(defaultRoleTargets('raid', 40, 'forever')).toEqual({ tank: 4, healer: 10, dps: 26 });
    expect(defaultRoleTargets('raid', 25, 'forever')).toEqual({ tank: 0, healer: 0, dps: 0 });
    for (const size of [10, 20, 40] as const) {
      expect(raidTemplate(size, 'forever')).toEqual(defaultTemplate(size));
      expect(eventTemplate({ size, roleTargets: null })).toEqual(defaultTemplate(size));
    }
    expect(requirementsFor().map((r) => r.id)).toEqual([
      'mark-of-the-wild',
      'power-word-fortitude',
      'arcane-intellect',
      'tremor-totem',
    ]);
    expect(BUFFS).toHaveLength(30);
    expect(needsFor()).toEqual(DEFAULT_PARTY_PRIORITIES);
    expect(partyPrioritiesFor('forever')).toBe(DEFAULT_PARTY_PRIORITIES);
  });

  it('a difficulty never changes Forever targets', () => {
    expect(defaultRoleTargets('raid', 20, 'forever', 'mythic')).toEqual({
      tank: 3,
      healer: 5,
      dps: 12,
    });
  });
});

const signup = (id: string, cls: string, spec: string) => ({
  id,
  name: id,
  class: cls as 'hunter',
  spec,
  status: 'accepted' as const,
  signedUpAt: 1,
});

describe('retail roles in the solver', () => {
  it("reads a signup's role from retail's specs (#507)", () => {
    const signups = [signup('a', 'hunter', 'survival'), signup('b', 'evoker', 'devastation')];
    const template = { targets: { tank: 0, healer: 0, melee: 1, ranged: 1 } };
    const retail = solveComp({ raidSize: 2, template, signups, flavor: 'retail' });
    expect(retail.selected.map((d) => [d.signup.id, d.role])).toEqual([
      ['a', 'melee'],
      ['b', 'ranged'],
    ]);
    expect(retail.excluded).toEqual([]);
    // Forever's survival hunter is ranged, and it has no evokers.
    const forever = solveComp({ raidSize: 2, template, signups });
    expect(forever.excluded.map((e) => e.code)).toEqual(['unknown-role']);
  });

  it('places retail groups by role only, with no Forever party buffs', () => {
    expect(partyPrioritiesFor('retail')).toEqual([]);
    expect(needsFor([], 'retail')).toEqual([]);
    const draft = groupDraft(
      [
        { id: 't', role: 'tank', group: null, class: 'monk', spec: 'brewmaster' },
        { id: 'h', role: 'healer', group: null, class: 'shaman', spec: 'restoration' },
      ],
      { raidSize: 10, flavor: 'retail' },
    );
    expect(draft.coverage).toEqual([]);
  });
});
