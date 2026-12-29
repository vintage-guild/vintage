// Who loot counts as a raider: Discord rank or in-game rank, matched by the game's full name.
import { describe, expect, it } from 'vitest';
import { createLootPeople } from '../src/loot-raids';

const member = (id: string, tier: string, inServer = true) => ({
  id,
  tier,
  inServer,
  displayName: `${id}#1`,
});
const character = (id: string, name: string, memberId: string) => ({
  id,
  name,
  memberId,
  class: 'shaman',
  isMain: true,
});
const entry = (name: string, surname: string, guildRank: number, className = 'Warrior') => ({
  name,
  surname,
  guildRank,
  className,
});

const people = async (stores: {
  members?: object[];
  characters?: object[];
  links?: object[];
  entries?: object[];
}) =>
  createLootPeople(
    {
      listMembers: async () => stores.members ?? [],
      listCharacters: async () => stores.characters ?? [],
    } as never,
    { listLinks: async () => stores.links ?? [] } as never,
    { listEntries: async () => stores.entries ?? [] } as never,
  ).listCharacters('g');

describe('createLootPeople', () => {
  it('counts an unregistered character by its in-game rank', async () => {
    const listed = await people({
      entries: [
        entry('Aeryn', 'Vale', 0),
        entry('Bram', 'Ble', 3, 'Death Knight'),
        entry('Cass', 'Alt', 4),
        entry('Cole', 'Flex', 5),
        entry('Dain', 'New', 6),
        entry('Ella', 'Bank', 7),
      ],
    });
    expect(listed.map((c) => [c.name, c.id, c.raids])).toEqual([
      ['Aeryn Vale', null, true],
      ['Bram Ble', null, true],
      ['Cass Alt', null, true],
      ['Cole Flex', null, true],
      ['Dain New', null, false],
      ['Ella Bank', null, false],
    ]);
    expect(listed[0]?.class).toBe('warrior');
  });

  it('lists a registered character once, a raider by either rank', async () => {
    const listed = await people({
      members: [member('m1', 'raider'), member('m2', 'member'), member('m3', 'raider', false)],
      characters: [
        character('c1', 'Bram Ble', 'm1'),
        character('c2', 'Mina Vale', 'm2'),
        character('c3', 'Gone Away', 'm3'),
      ],
      entries: [entry('Bram', 'Ble', 7), entry('Mina', 'Vale', 3)],
    });
    expect(listed.map((c) => [c.id, c.name, c.raids])).toEqual([
      ['c1', 'Bram Ble', true],
      ['c2', 'Mina Vale', true],
      ['c3', 'Gone Away', false],
    ]);
  });

  it('gives a character registered by first name its surname from the armory link', async () => {
    const listed = await people({
      members: [member('m1', 'raider')],
      characters: [character('c1', 'Bram', 'm1')],
      links: [{ characterId: 'c1', name: 'Bram', surname: 'Ble' }],
      entries: [entry('Bram', 'Ble', 3)],
    });
    expect(listed.map((c) => [c.id, c.name])).toEqual([['c1', 'Bram Ble']]);
  });
});
