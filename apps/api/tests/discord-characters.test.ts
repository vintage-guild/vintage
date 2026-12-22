// The edges of /vintage character (#149) with stub ports: autocomplete that answers nothing
// outside the guild, names matched loosely, and custom ids within Discord's 100 characters. The
// JTBD host runs the whole flow against the registry (J40, J41).
import {
  ApplicationCommandOptionType,
  type Interaction,
  InteractionType,
} from '@vintage/discord-kit';
import type { Character, Member } from '@vintage/identity/contract';
import { describe, expect, it } from 'vitest';
import {
  type AutocompletePorts,
  type CharacterPorts,
  findCharacter,
  handleCharacterAutocomplete,
  handleCharacterInteraction,
  newCharacterForm,
  parseAlsoRoles,
  readNewCharacter,
} from '../src/discord-characters';
import { isAutocomplete } from '../src/gateway-auth';

const SERVER = '100000000000000001';
const T = ApplicationCommandOptionType;

const member: Member = {
  id: 'fen',
  guildId: 'g',
  discordId: 'd-fen',
  displayName: 'Fen',
  roleIds: [],
  inServer: true,
  rank: 'raider',
  tier: 'raider',
  prefs: { dmOptOut: false },
  syncedAt: 0,
  rankSince: null,
};
const id32 = 'k'.repeat(32);
const thorg: Character = {
  id: id32,
  guildId: 'g',
  memberId: 'fen',
  name: 'Thorg Il',
  class: 'warrior',
  spec: 'fury',
  role: 'tank',
  rolePicked: true,
  alsoRoles: [],
  isMain: true,
};

const slash = (
  sub: string,
  options: { name: string; value: string; focused?: boolean }[],
  type: Interaction['type'] = InteractionType.APPLICATION_COMMAND,
  guild = SERVER,
): Interaction => ({
  id: 'i',
  application_id: 'app',
  token: 't',
  type,
  guild_id: guild,
  member: { user: { id: 'd-fen', username: 'fen' }, roles: [] },
  data: {
    name: 'vintage',
    options: [
      {
        name: 'character',
        type: T.SUB_COMMAND_GROUP,
        options: [
          {
            name: sub,
            type: T.SUB_COMMAND,
            options: options.map((o) => ({ ...o, type: T.STRING })),
          },
        ],
      },
    ],
  },
});

const autocompletePorts: AutocompletePorts = {
  discordGuildId: SERVER,
  guildId: 'g',
  memberByDiscordId: async (d) => (d === 'd-fen' ? member : null),
  characters: async () => [thorg],
};
const choices = (r: unknown) =>
  (r as { data: { choices: { name: string; value: string }[] } }).data.choices;

describe('/vintage character', () => {
  it('reads the also option as roles, ignored for a class with one role', () => {
    expect(parseAlsoRoles('Tank, melee', 'warrior')).toEqual({ alsoRoles: ['tank', 'melee'] });
    expect(parseAlsoRoles('healer ranged', 'druid')).toEqual({ alsoRoles: ['healer', 'ranged'] });
    expect(parseAlsoRoles('tank dps', 'paladin')).toEqual({ unknown: ['dps'] });
    expect(parseAlsoRoles('tank', 'mage')).toBeNull();
    expect(parseAlsoRoles(undefined, 'warrior')).toBeNull();
  });

  it('passes also to character-add and refuses words that are not roles', async () => {
    const calls: unknown[] = [];
    const ports: CharacterPorts = {
      discordGuildId: SERVER,
      guildId: 'g',
      memberByDiscordId: async () => member,
      run: async (_caller, _name, input) => {
        calls.push(input);
        return { success: true, data: { ...thorg, alsoRoles: ['melee'] } };
      },
    };
    const options = [
      { name: 'name', value: 'Thorg Il' },
      { name: 'class', value: 'warrior' },
      { name: 'spec', value: 'protection' },
    ];
    await handleCharacterInteraction(
      slash('add', [...options, { name: 'also', value: 'melee' }]),
      ports,
    );
    expect(calls[0]).toMatchObject({ alsoRoles: ['melee'] });
    const refused = await handleCharacterInteraction(
      slash('add', [...options, { name: 'also', value: 'tonk' }]),
      ports,
    );
    expect(JSON.stringify(refused)).toContain("isn't a role");
    expect(calls).toHaveLength(1);
  });

  it('the HTTP route sends autocomplete, and only autocomplete, to the query', () => {
    expect(isAutocomplete({ type: InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE })).toBe(true);
    for (const other of [
      { type: InteractionType.APPLICATION_COMMAND },
      { type: InteractionType.MESSAGE_COMPONENT },
      { type: '4' },
      null,
      4,
    ]) {
      expect(isAutocomplete(other)).toBe(false);
    }
  });

  it('suggests specs by class, or every spec once with its class when none is chosen', async () => {
    const typing = (options: { name: string; value: string; focused?: boolean }[]) =>
      handleCharacterAutocomplete(
        slash('add', options, InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE),
        autocompletePorts,
      );
    expect(
      choices(
        await typing([
          { name: 'class', value: 'druid' },
          { name: 'spec', value: 'FER', focused: true },
        ]),
      ),
    ).toEqual([
      { name: 'Feral (melee DPS)', value: 'feral' },
      { name: 'Feral (tank)', value: 'feral-tank' },
    ]);
    const any = choices(await typing([{ name: 'spec', value: 'prot', focused: true }]));
    expect(any).toEqual([{ name: 'Protection Warrior (tank)', value: 'protection' }]);
  });

  it('suggests only your own characters, and nothing outside the guild server or to strangers', async () => {
    const name = (guild = SERVER, who = 'd-fen') => {
      const i = slash(
        'main',
        [{ name: 'name', value: 'th', focused: true }],
        InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE,
        guild,
      );
      i.member!.user.id = who;
      return handleCharacterAutocomplete(i, autocompletePorts);
    };
    expect(choices(await name())).toEqual([
      { name: 'Thorg Il · Fury Warrior, tank · main', value: 'Thorg Il' },
    ]);
    expect(choices(await name('999'))).toEqual([]);
    expect(choices(await name(SERVER, 'stranger'))).toEqual([]);
    // A slash command is not autocomplete, and autocomplete is not a slash command.
    expect(await handleCharacterAutocomplete(slash('list', []), autocompletePorts)).toBeNull();
  });

  it('matches a typed name in any capitalization, and keeps ids within 100 characters', async () => {
    expect(findCharacter([thorg], 'thorg IL')).toBe(thorg);
    expect(findCharacter([thorg], id32)).toBe(thorg);
    expect(findCharacter([thorg], 'thorgil')).toBeUndefined();

    const ports: CharacterPorts = {
      discordGuildId: SERVER,
      guildId: 'g',
      memberByDiscordId: async () => member,
      run: async (_caller, name) =>
        name === 'character-list'
          ? { success: true, data: [thorg] }
          : { success: true, data: { preview: { willRemove: thorg }, confirmToken: 'tok' } },
    };
    const preview = await handleCharacterInteraction(
      slash('remove', [{ name: 'name', value: 'Thorg Il' }]),
      ports,
    );
    const form = newCharacterForm(`signup-new:${'e'.repeat(32)}:tentative`, 'New character', {
      label: 'What might stop you? (optional)',
      placeholder: 'x',
    });
    const ids = JSON.stringify([preview, form]).match(/"custom_id":"[^"]*"/g) ?? [];
    expect(ids.join()).toContain(`char-rm:${id32}`);
    for (const customId of ids) {
      expect(customId.length - '"custom_id":""'.length).toBeLessThanOrEqual(100);
    }
    // The form holds at most five fields, and the spec list fits one select menu.
    const fields = (form as { data: { components: unknown[] } }).data.components;
    expect(fields).toHaveLength(5);
    expect(JSON.stringify(form)).toContain('"custom_id":"spec"');
  });

  it('passes realm on add, disambiguates same-named characters across realms, and falls back when unique (#513)', async () => {
    const thrallArea52: Character = {
      id: 'c-thrall-a',
      guildId: 'g',
      memberId: 'fen',
      name: 'Thrall',
      realm: 'area-52',
      class: 'shaman',
      spec: 'enhancement',
      role: 'melee',
      alsoRoles: [],
      isMain: true,
    };
    const thrallTerenas: Character = {
      id: 'c-thrall-b',
      guildId: 'g',
      memberId: 'fen',
      name: 'Thrall',
      realm: 'terenas',
      class: 'shaman',
      spec: 'restoration',
      role: 'healer',
      alsoRoles: [],
      isMain: false,
    };

    // Disambiguation by realm option, Name-Realm value, or id; ambiguous plain name returns undefined.
    expect(findCharacter([thrallArea52, thrallTerenas], 'Thrall')).toBeUndefined();
    expect(findCharacter([thrallArea52, thrallTerenas], 'Thrall', 'Area 52')).toBe(thrallArea52);
    expect(findCharacter([thrallArea52, thrallTerenas], 'Thrall-Terenas')).toBe(thrallTerenas);
    expect(findCharacter([thrallArea52, thrallTerenas], 'c-thrall-b')).toBe(thrallTerenas);
    // Single-realm / unique-name fallback still matches plain name.
    expect(findCharacter([thrallArea52], 'Thrall')).toBe(thrallArea52);

    // Autocomplete suggests Name-Realm values and filters by realm.
    const autoPorts: AutocompletePorts = {
      ...autocompletePorts,
      characters: async () => [thrallArea52, thrallTerenas],
    };
    const allThralls = choices(
      await handleCharacterAutocomplete(
        slash(
          'main',
          [{ name: 'name', value: 'thrall', focused: true }],
          InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE,
        ),
        autoPorts,
      ),
    );
    expect(allThralls).toEqual([
      { name: 'Thrall-Area 52 · Enhancement Shaman, melee DPS · main', value: 'Thrall-Area 52' },
      { name: 'Thrall-Terenas · Restoration Shaman, healer', value: 'Thrall-Terenas' },
    ]);
    const filteredByRealm = choices(
      await handleCharacterAutocomplete(
        slash(
          'remove',
          [{ name: 'name', value: 'terenas', focused: true }],
          InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE,
        ),
        autoPorts,
      ),
    );
    expect(filteredByRealm).toEqual([
      { name: 'Thrall-Terenas · Restoration Shaman, healer', value: 'Thrall-Terenas' },
    ]);

    const calls: { name: string; input: unknown }[] = [];
    const ports: CharacterPorts = {
      discordGuildId: SERVER,
      guildId: 'g',
      memberByDiscordId: async () => member,
      run: async (_caller, name, input) => {
        calls.push({ name, input });
        if (name === 'character-add') return { success: true, data: thrallArea52 };
        if (name === 'character-list')
          return { success: true, data: [thrallArea52, thrallTerenas] };
        if (name === 'character-update')
          return { success: true, data: { ...thrallTerenas, isMain: true } };
        return {
          success: true,
          data: { preview: { willRemove: thrallTerenas }, confirmToken: 'tok' },
        };
      },
    };

    const added = await handleCharacterInteraction(
      slash('add', [
        { name: 'name', value: 'Thrall' },
        { name: 'class', value: 'shaman' },
        { name: 'spec', value: 'enhancement' },
        { name: 'realm', value: 'Area 52' },
      ]),
      ports,
    );
    expect(calls[0]).toEqual({
      name: 'character-add',
      input: { name: 'Thrall', class: 'shaman', spec: 'enhancement', realm: 'Area 52' },
    });
    expect(JSON.stringify(added)).toContain('Thrall-Area 52');

    // Ambiguous plain name asks the member to specify a realm instead of picking the first.
    const ambiguous = await handleCharacterInteraction(
      slash('main', [{ name: 'name', value: 'Thrall' }]),
      ports,
    );
    expect(JSON.stringify(ambiguous)).toContain('more than one character');
    expect(JSON.stringify(ambiguous)).toContain('Thrall-Area 52');
    expect(JSON.stringify(ambiguous)).toContain('Thrall-Terenas');

    // Passing realm picks the exact character.
    const setMain = await handleCharacterInteraction(
      slash('main', [
        { name: 'name', value: 'Thrall' },
        { name: 'realm', value: 'Terenas' },
      ]),
      ports,
    );
    expect(calls.at(-1)).toEqual({
      name: 'character-update',
      input: { characterId: 'c-thrall-b', isMain: true },
    });
    expect(JSON.stringify(setMain)).toContain('Thrall-Terenas');

    // Remove preview works with Name-Realm too.
    const preview = await handleCharacterInteraction(
      slash('remove', [{ name: 'name', value: 'Thrall-Terenas' }]),
      ports,
    );
    expect(JSON.stringify(preview)).toContain('char-rm:c-thrall-b');
    expect(JSON.stringify(preview)).toContain('Remove **Thrall-Terenas**');
  });

  it('offers an optional realm field in the retail New character modal within 5 fields', () => {
    const prev = process.env.VINTAGE_GAME_FLAVOR;
    process.env.VINTAGE_GAME_FLAVOR = 'retail';
    try {
      const form = newCharacterForm('signup-new:ev1:accepted', 'New character');
      const fields = (form as { data: { components: unknown[] } }).data.components;
      expect(fields).toHaveLength(5);
      expect(JSON.stringify(form)).toContain('"custom_id":"realm"');

      const parsed = readNewCharacter({
        id: 'm1',
        application_id: 'app',
        token: 't',
        type: InteractionType.MODAL_SUBMIT,
        data: {
          custom_id: 'signup-new:ev1:accepted',
          components: [
            { type: 18, component: { type: 4, custom_id: 'name', value: 'Thrall' } },
            { type: 18, component: { type: 4, custom_id: 'realm', value: 'Area 52' } },
            { type: 18, component: { type: 3, custom_id: 'class', values: ['shaman'] } },
          ],
        },
      } as unknown as Interaction);
      expect(parsed.input).toMatchObject({ name: 'Thrall', realm: 'Area 52', class: 'shaman' });
    } finally {
      if (prev === undefined) delete process.env.VINTAGE_GAME_FLAVOR;
      else process.env.VINTAGE_GAME_FLAVOR = prev;
    }
  });
});
