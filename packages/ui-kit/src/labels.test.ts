// Class names as the game writes them (#518): every ui-kit element and the web app name a class
// through titleCase, which hands class ids to wow-data's classLabel.
import { CLASS_NAMES, classLabel } from '@vintage/wow-data';
import { describe, expect, it } from 'vitest';
import { rankLabel, titleCase } from './labels';

describe('titleCase', () => {
  it("writes retail's two-word classes as two words", () => {
    expect(titleCase('deathknight')).toBe('Death Knight');
    expect(titleCase('demonhunter')).toBe('Demon Hunter');
  });

  it('writes every class as classLabel does, so Forever reads as before', () => {
    for (const c of CLASS_NAMES) expect(titleCase(c)).toBe(classLabel(c));
    expect(
      ['warrior', 'paladin', 'hunter', 'rogue', 'priest', 'shaman', 'mage', 'warlock', 'druid'].map(
        titleCase,
      ),
    ).toEqual([
      'Warrior',
      'Paladin',
      'Hunter',
      'Rogue',
      'Priest',
      'Shaman',
      'Mage',
      'Warlock',
      'Druid',
    ]);
  });

  it('still title-cases spec and other kebab ids', () => {
    expect(titleCase('beast-mastery')).toBe('Beast Mastery');
    expect(titleCase('flex-raider')).toBe('Flex Raider');
  });
});

describe('rankLabel', () => {
  it('names guild ranks, keeping OnO as the guild writes it', () => {
    expect(rankLabel('ono-raider')).toBe('OnO raider');
    expect(rankLabel('flex-raider')).toBe('Flex raider');
    expect(rankLabel('officer')).toBe('Officer');
  });
});
