import { describe, expect, it } from 'vitest';
import {
  CLASS_NAMES,
  classInFlavor,
  classLabel,
  classRoles,
  classSpecs,
  cleanAlsoRoles,
  flavorData,
  GAME_FLAVORS,
  isWowClass,
  normalizeCharacterName,
  PROFESSION_ICONS,
  parseGameFlavor,
  realmLabel,
  realmSlug,
  roleFor,
  SPEC_ICONS,
  specIcon,
  specLabel,
  wowheadUrl,
} from './index';
import { characterNameSchema, classSchema, realmSchema } from './schemas';

describe('specLabel', () => {
  it.each([
    ['restoration', 'Restoration', 'Restoration'],
    ['beast-mastery', 'Beast Mastery', 'Beast Mastery'],
    ['feral', 'Feral', 'Feral'],
    ['feral-tank', 'Feral (tank)', 'Feral'],
  ])('labels %s with and without the role', (spec, full, short) => {
    expect(specLabel(spec)).toBe(full);
    expect(specLabel(spec, { omitRole: true })).toBe(short);
  });
});

describe('spec icons', () => {
  it('cover every spec of both games and no other, and fall back to the class icon', () => {
    for (const c of CLASS_NAMES) {
      const specs = new Set(GAME_FLAVORS.flatMap((f) => Object.keys(classSpecs(c, f))));
      expect(Object.keys(SPEC_ICONS[c]).sort()).toEqual([...specs].sort());
    }
    for (const f of GAME_FLAVORS) {
      const data = flavorData(f);
      for (const c of data.classNames) {
        expect(Object.keys(data.specIcons[c] ?? {})).toEqual(Object.keys(classSpecs(c, f)));
      }
    }
    expect(specIcon('warrior', 'protection')).toBe('ability_warrior_defensivestance');
    expect(specIcon('warrior', 'gladiator')).toBe('classicon_warrior');
    expect(specIcon('monk', 'mistweaver')).toBe('spell_monk_mistweaver_spec');
    expect(specIcon('demonhunter', 'devourer')).toBe('classicon_demonhunter');
    expect(specIcon('paladin-ish', 'holy')).toBeNull();
  });
});

describe('game flavors', () => {
  it('keeps WoW: Forever as it was: nine classes, their specs and roles, level 60', () => {
    const forever = flavorData('forever');
    expect(forever.classNames).toEqual([
      'warrior',
      'paladin',
      'hunter',
      'rogue',
      'priest',
      'shaman',
      'mage',
      'warlock',
      'druid',
    ]);
    expect(classSpecs('druid', 'forever')).toEqual({
      balance: 'ranged',
      feral: 'melee',
      'feral-tank': 'tank',
      restoration: 'healer',
    });
    expect(classSpecs('rogue')).toEqual({
      assassination: 'melee',
      combat: 'melee',
      subtlety: 'melee',
    });
    expect(roleFor('hunter', 'survival')).toBe('ranged');
    expect(forever.maxLevel).toBe(60);
    expect(forever.wowheadPath).toBe('/forever/');
    expect(forever.professions.secondary).toEqual(['Cooking', 'First Aid', 'Fishing']);
    expect(forever.professions.primary).toHaveLength(9);
    expect(classInFlavor('deathknight', 'forever')).toBe(false);
    expect(classSpecs('monk', 'forever')).toEqual({});
    expect(roleFor('deathknight', 'blood')).toBeUndefined();
  });

  it('lists retail’s thirteen classes and their Midnight specs', () => {
    const retail = flavorData('retail');
    expect(retail.classNames).toHaveLength(13);
    expect([...retail.classNames].sort()).toEqual([...CLASS_NAMES].sort());
    const specCount = retail.classNames.reduce(
      (n, c) => n + Object.keys(classSpecs(c, 'retail')).length,
      0,
    );
    expect(specCount).toBe(40);
    expect(classSpecs('deathknight', 'retail')).toEqual({
      blood: 'tank',
      frost: 'melee',
      unholy: 'melee',
    });
    expect(classSpecs('demonhunter', 'retail')).toEqual({
      havoc: 'melee',
      vengeance: 'tank',
      devourer: 'ranged',
    });
    expect(classSpecs('evoker', 'retail')).toEqual({
      devastation: 'ranged',
      preservation: 'healer',
      augmentation: 'ranged',
    });
    expect(classSpecs('monk', 'retail')).toEqual({
      brewmaster: 'tank',
      mistweaver: 'healer',
      windwalker: 'melee',
    });
    expect(roleFor('hunter', 'survival', 'retail')).toBe('melee');
    expect(roleFor('druid', 'guardian', 'retail')).toBe('tank');
    expect(roleFor('druid', 'feral-tank', 'retail')).toBeUndefined();
    expect(roleFor('rogue', 'outlaw', 'retail')).toBe('melee');
    expect(roleFor('rogue', 'combat', 'retail')).toBeUndefined();
    expect(roleFor('rogue', 'outlaw')).toBeUndefined();
    expect(retail.maxLevel).toBe(90);
    expect(retail.wowheadPath).toBe('/');
    expect(retail.professions.primary).toEqual(
      expect.arrayContaining(['Inscription', 'Jewelcrafting']),
    );
    expect(retail.professions.primary).toHaveLength(11);
    expect(retail.professions.secondary).toEqual(['Cooking', 'Fishing', 'Archaeology']);
    for (const p of [...retail.professions.primary, ...retail.professions.secondary]) {
      expect(PROFESSION_ICONS[p], p).toBeDefined();
    }
  });

  it('has class ids without hyphens, as the addon and Wowhead write them', () => {
    for (const c of CLASS_NAMES) expect(c).toMatch(/^[a-z]+$/);
    expect(classLabel('deathknight')).toBe('Death Knight');
    expect(classLabel('demonhunter')).toBe('Demon Hunter');
    expect(classLabel('warrior')).toBe('Warrior');
  });

  it('gives flavor-aware roles: a monk tanks in retail, a hunter is melee or ranged there', () => {
    expect(classRoles('monk', 'retail')).toEqual(['tank', 'healer', 'melee']);
    expect(classRoles('monk')).toEqual([]);
    expect(classRoles('hunter')).toEqual(['ranged']);
    expect(classRoles('hunter', 'retail')).toEqual(['melee', 'ranged']);
    expect(classRoles('evoker', 'retail')).toEqual(['healer', 'ranged']);
    expect(cleanAlsoRoles('hunter', 'ranged', ['melee']).rejected).toEqual(['melee']);
    expect(cleanAlsoRoles('hunter', 'ranged', ['melee'], 'retail')).toEqual({
      alsoRoles: ['melee'],
      rejected: [],
    });
  });

  it('accepts both games’ classes in the static schema', () => {
    expect(classSchema.options).toEqual(CLASS_NAMES);
    expect(classSchema.safeParse('deathknight').success).toBe(true);
    expect(classSchema.safeParse('death-knight').success).toBe(false);
    expect(isWowClass('evoker')).toBe(true);
  });

  it('reads the deployment flavor, refusing a typo', () => {
    expect(parseGameFlavor(undefined)).toBe('forever');
    expect(parseGameFlavor('')).toBe('forever');
    expect(parseGameFlavor(' Retail ')).toBe('retail');
    expect(() => parseGameFlavor('classic')).toThrow(/forever or retail/);
  });

  it('links Wowhead in the flavor’s game', () => {
    expect(wowheadUrl('item=19019')).toBe('https://www.wowhead.com/forever/item=19019');
    expect(wowheadUrl('item=19019', 'retail')).toBe('https://www.wowhead.com/item=19019');
  });
});

describe('wow-data', () => {
  it('maps class + spec to a raid role', () => {
    expect(roleFor('druid', 'restoration')).toBe('healer');
    expect(roleFor('warrior', 'protection')).toBe('tank');
    expect(roleFor('mage', 'frost')).toBe('ranged');
  });

  it('rejects a spec from another class', () => {
    expect(roleFor('mage', 'holy')).toBeUndefined();
    expect(roleFor('rogue', 'constructor')).toBeUndefined();
  });

  it('lists the roles each class can play', () => {
    expect(classRoles('druid')).toEqual(['tank', 'healer', 'melee', 'ranged']);
    expect(classRoles('shaman')).toEqual(['healer', 'melee', 'ranged']);
    expect(classRoles('mage')).toEqual(['ranged']);
    expect(isWowClass('rogue')).toBe(true);
    expect(isWowClass('Rogue')).toBe(false);
  });

  it('cleans the other roles a character plays', () => {
    expect(cleanAlsoRoles('shaman', 'healer', ['ranged', 'healer', 'melee', 'ranged'])).toEqual({
      alsoRoles: ['melee', 'ranged'],
      rejected: [],
    });
    expect(cleanAlsoRoles('mage', 'ranged', ['tank'])).toEqual({
      alsoRoles: [],
      rejected: ['tank'],
    });
  });

  it('lists both games’ classes: Forever’s nine first, then retail’s four', () => {
    expect(CLASS_NAMES).toHaveLength(13);
    expect(CLASS_NAMES.slice(9)).toEqual(['deathknight', 'demonhunter', 'evoker', 'monk']);
  });

  it('validates character names', () => {
    expect(characterNameSchema.safeParse('Aeryn').success).toBe(true);
    expect(characterNameSchema.safeParse('Zoë').success).toBe(true);
    expect(characterNameSchema.safeParse('Bloodfen Il').success).toBe(true);
    expect(characterNameSchema.safeParse('A').success).toBe(false);
    expect(characterNameSchema.safeParse('Aeryn2').success).toBe(false);
    expect(characterNameSchema.safeParse('Bloodfen  Il').success).toBe(false);
    expect(characterNameSchema.safeParse('Bloodfen Il Iii').success).toBe(false);
    expect(normalizeCharacterName(' bloodfen   IL ')).toBe('Bloodfen Il');
    expect(normalizeCharacterName('AERYN')).toBe('Aeryn');
  });
});

describe('realms', () => {
  it('takes a realm as typed or as a slug, and slugs it the way Blizzard does', () => {
    for (const realm of ['Terenas', 'Area 52', "Kel'Thuzad", 'area-52', 'Aerie Peak']) {
      expect(realmSchema.safeParse(realm).success).toBe(true);
    }
    for (const realm of ['', ' ', '-terenas', 'tere/nas', 'a'.repeat(49)]) {
      expect(realmSchema.safeParse(realm).success).toBe(false);
    }
    expect(realmSlug(' Area 52 ')).toBe('area-52');
    expect(realmSlug("Kel'Thuzad")).toBe('kelthuzad');
    expect(realmSlug('area-52')).toBe('area-52');
    expect(realmLabel('area-52')).toBe('Area 52');
  });
});
