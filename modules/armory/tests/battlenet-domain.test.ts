import type { CharacterProfile, CharacterSpecializations } from '@vintage/forever-api';
import { describe, expect, it } from 'vitest';
import {
  type BattleNetDetailsClient,
  BNET_DETAILS_FRESH_MS,
  classFromArmory,
  MAX_DETAIL_READS,
  readBattleNetDetails,
  specFromArmory,
} from '../src/domain/battlenet';

describe('classFromArmory', () => {
  it('maps Blizzard’s class names to Vintage’s ids, any case', () => {
    expect(classFromArmory('Warrior')).toBe('warrior');
    expect(classFromArmory('DRUID')).toBe('druid');
  });

  it('is null for none, or a class Vintage doesn’t know', () => {
    expect(classFromArmory(null)).toBeNull();
    expect(classFromArmory('Death Knight')).toBeNull();
  });
});

describe('specFromArmory', () => {
  it('maps a talent tree name to the class’s spec id', () => {
    expect(specFromArmory('warrior', 'Fury')).toBe('fury');
    expect(specFromArmory('hunter', 'Beast Mastery')).toBe('beast-mastery');
    expect(specFromArmory('druid', 'Feral Combat')).toBe('feral');
    expect(specFromArmory('paladin', 'Protection')).toBe('protection');
  });

  it('is null for no tree, or one the class doesn’t have', () => {
    expect(specFromArmory('warrior', null)).toBeNull();
    expect(specFromArmory('warrior', 'Holy')).toBeNull();
  });
});

const profile = (className: string) =>
  ({ id: 1, name: 'x', level: 40, character_class: { name: className } }) as CharacterProfile;

const specs = (tree: string, points: number) =>
  ({
    specialization_groups: [
      {
        is_active: true,
        specializations: [
          { specialization_name: tree, spent_points: points },
          { specialization_name: 'Other', spent_points: 1 },
        ],
      },
    ],
  }) as unknown as CharacterSpecializations;

describe('readBattleNetDetails', () => {
  const character = (name: string) => ({
    name,
    surname: 'Il',
    slug: `${name.toLowerCase()}-il`,
    level: 40,
  });

  it('adds each character’s class and its talents’ spec', async () => {
    const client: BattleNetDetailsClient = {
      characterProfile: async () => profile('Warrior'),
      characterSpecializations: async () => specs('Protection', 31),
    };
    expect(await readBattleNetDetails(client, [character('Bloodfen')])).toEqual([
      { ...character('Bloodfen'), className: 'Warrior', activeSpec: 'Protection' },
    ]);
  });

  it('leaves details null when Blizzard fails or has nothing, without throwing', async () => {
    const client: BattleNetDetailsClient = {
      characterProfile: async ({ name }) => {
        if (name === 'Brokenfen') throw new Error('503');
        return null;
      },
      characterSpecializations: async () => {
        throw new Error('503');
      },
    };
    expect(
      await readBattleNetDetails(client, [character('Brokenfen'), character('Newfen')]),
    ).toEqual([
      { ...character('Brokenfen'), className: null, activeSpec: null },
      { ...character('Newfen'), className: null, activeSpec: null },
    ]);
  });

  it('reuses a sign-in from minutes ago instead of asking Blizzard again', async () => {
    let reads = 0;
    const client: BattleNetDetailsClient = {
      characterProfile: async () => {
        reads++;
        return profile('Warrior');
      },
      characterSpecializations: async () => specs('Fury', 31),
    };
    const previous = {
      linkedAt: 1_000,
      characters: [{ ...character('Bloodfen'), className: 'Warrior', activeSpec: 'Arms' }],
    };
    const soon = await readBattleNetDetails(
      client,
      [character('Bloodfen'), character('Bladefen')],
      previous,
      1_000 + BNET_DETAILS_FRESH_MS - 1,
    );
    expect(reads).toBe(1);
    expect(soon[0]).toMatchObject({ className: 'Warrior', activeSpec: 'Arms' });
    expect(soon[1]).toMatchObject({ className: 'Warrior', activeSpec: 'Fury' });

    await readBattleNetDetails(
      client,
      [character('Bloodfen')],
      previous,
      1_000 + BNET_DETAILS_FRESH_MS,
    );
    expect(reads).toBe(2);
  });

  it('reads at most MAX_DETAIL_READS characters', async () => {
    let reads = 0;
    const client: BattleNetDetailsClient = {
      characterProfile: async () => {
        reads++;
        return profile('Mage');
      },
      characterSpecializations: async () => null,
    };
    const many = Array.from({ length: MAX_DETAIL_READS + 3 }, (_, i) =>
      character(`Fen${String.fromCharCode(97 + (i % 26))}${i}`),
    );
    const out = await readBattleNetDetails(client, many);
    expect(reads).toBe(MAX_DETAIL_READS);
    expect(out.at(-1)).toMatchObject({ className: null, activeSpec: null });
  });
});
