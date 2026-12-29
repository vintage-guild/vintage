import { ForeverApiError } from '@vintage/forever-api';
import { type Caller, systemCaller } from '@vintage/guild-kit';
import { fixedClock, makeCaller, testRegistry } from '@vintage/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { armoryCommands } from '../src/commands';
import type { RosterEntry, RosterFetchResult, RosterListing, RosterMember } from '../src/contract';
import {
  chunkBySize,
  fetchRosterEntry,
  type RosterClient,
  serializedBytes,
  toRosterMembers,
} from '../src/domain/roster';
import type { ArmoryDeps } from '../src/store';
import { createMemoryArmoryDeps, type MemoryArmoryDeps } from '../src/testing';

const GUILD = 'g1';
const NOW = Date.UTC(2026, 10, 19, 12);

const officer = makeCaller('officer', { memberId: 'm-olga' });
const recruit = makeCaller('recruit', { memberId: 'm-rhea' });
const system = systemCaller(GUILD);

let clock: ReturnType<typeof fixedClock>;
let deps: MemoryArmoryDeps;
let registry: ReturnType<typeof testRegistry<ArmoryDeps>>;

beforeEach(() => {
  clock = fixedClock(NOW);
  deps = createMemoryArmoryDeps();
  registry = testRegistry<ArmoryDeps>([...armoryCommands], clock);
});

const run = (name: string, input: unknown, caller: Caller) =>
  registry.execute({ name, input, caller: { ...caller, guildId: GUILD } }, deps);

const ok = async <T>(name: string, input: unknown, caller: Caller): Promise<T> => {
  const result = await run(name, input, caller);
  if (!result.success) throw new Error(`${name} failed: ${result.error?.code}`);
  return result.data as T;
};

const code = (result: Awaited<ReturnType<typeof run>>) =>
  result.success ? 'OK' : result.error?.code;

const member = (over: Partial<RosterMember> = {}): RosterMember => ({
  blizzardId: 1,
  name: 'Judgement',
  surname: 'Judy',
  slug: 'judgement-judy',
  level: 60,
  guildRank: 2,
  ...over,
});

const record = (members: RosterMember[], enriched: { slug: string; result: RosterFetchResult }[]) =>
  run('armory-guild-roster-record', { members, enriched }, system);

describe('armory-guild-roster-record', () => {
  it('inserts new guild-roster characters as pending', async () => {
    await record([member()], []);
    const [entry] = await ok<RosterEntry[]>('armory-guild-roster', {}, recruit);
    expect(entry).toMatchObject({
      blizzardId: 1,
      name: 'Judgement',
      surname: 'Judy',
      slug: 'judgement-judy',
      level: 60,
      guildRank: 2,
      status: 'pending',
      className: null,
      professions: [],
      checkedAt: null,
    });
  });

  it('marks core-raid characters of members who raid as OnO, for visitors too', async () => {
    deps.characters.set(GUILD, [
      { id: 'c1', memberId: 'm-ono', name: 'Judgement Judy', class: 'paladin' },
      { id: 'c2', memberId: 'm-ono', name: 'Bank Judy', class: 'mage' },
      { id: 'c3', memberId: 'm-core', name: 'Rook Ash', class: 'warrior' },
    ]);
    const person = { discordId: 'd', displayName: 'x', inServer: true, tier: 'officer' as const };
    deps.auditMembers.set(GUILD, [
      { ...person, id: 'm-ono', rank: 'ono-raider' },
      { ...person, id: 'm-core', rank: 'officer' },
    ]);
    await record(
      [
        member({ guildRank: 1 }),
        member({ blizzardId: 2, name: 'Bank', slug: 'bank-judy', guildRank: 7 }),
        member({ blizzardId: 3, name: 'Rook', surname: 'Ash', slug: 'rook-ash', guildRank: 1 }),
        member({ blizzardId: 4, name: 'Nolink', slug: 'nolink-judy', guildRank: 3 }),
      ],
      [],
    );
    const listed = await ok<RosterListing[]>('armory-guild-roster', {}, makeCaller('public'));
    expect(Object.fromEntries(listed.map((e) => [e.slug, e.raidsAsOno]))).toEqual({
      'judgement-judy': true,
      'bank-judy': false,
      'rook-ash': false,
      'nolink-judy': false,
    });
    expect(listed.every((e) => e.memberId === null)).toBe(true);
  });

  it('updates level and guild rank when they change, leaving enrichment alone', async () => {
    await record(
      [member()],
      [
        {
          slug: 'judgement-judy',
          result: {
            status: 'found',
            className: 'Paladin',
            raceName: 'Human',
            activeSpec: 'Retribution',
            professions: [],
            recipes: [],
            avatarUrl: null,
            profileUrl:
              'https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/judgement-judy',
          },
        },
      ],
    );
    await record([member({ level: 61, guildRank: 1 })], []);
    const [entry] = await ok<RosterEntry[]>('armory-guild-roster', {}, recruit);
    expect(entry).toMatchObject({ level: 61, guildRank: 1, className: 'Paladin', status: 'found' });
  });

  it('removes entries no longer in the guild roster', async () => {
    await record(
      [
        member(),
        member({ blizzardId: 2, name: 'Bulwark', surname: 'Stone', slug: 'bulwark-stone' }),
      ],
      [],
    );
    await record([member()], []);
    const entries = await ok<RosterEntry[]>('armory-guild-roster', {}, recruit);
    expect(entries.map((e) => e.slug)).toEqual(['judgement-judy']);
  });

  it('records a found enrichment, and keeps the guild-roster listing on an error', async () => {
    await record([member()], []);
    await record(
      [member()],
      [
        {
          slug: 'judgement-judy',
          result: {
            status: 'found',
            className: 'Paladin',
            raceName: 'Human',
            activeSpec: 'Retribution',
            professions: [{ name: 'Blacksmithing', level: 150, maxLevel: 150 }],
            recipes: [{ id: 1993, name: 'Green Iron Bracers', profession: 'Blacksmithing' }],
            avatarUrl: 'https://render.worldofwarcraft.com/a.jpg',
            profileUrl:
              'https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/judgement-judy',
          },
        },
      ],
    );
    let [entry] = await ok<RosterEntry[]>('armory-guild-roster', {}, recruit);
    expect(entry).toMatchObject({
      status: 'found',
      className: 'Paladin',
      activeSpec: 'Retribution',
      professions: [{ name: 'Blacksmithing', level: 150, maxLevel: 150 }],
      checkedAt: NOW,
    });

    clock.advance(1000);
    await record(
      [member()],
      [{ slug: 'judgement-judy', result: { status: 'error', error: 'Blizzard /profile: 503' } }],
    );
    [entry] = await ok<RosterEntry[]>('armory-guild-roster', {}, recruit);
    // Still in the listing; still has the last good enrichment under a new error status.
    expect(entry).toMatchObject({
      status: 'error',
      error: 'Blizzard /profile: 503',
      checkedAt: NOW + 1000,
    });
  });

  it('ignores an enrichment for a slug dropped from the guild mid-sync', async () => {
    const result = await record(
      [],
      [{ slug: 'ghost-gone', result: { status: 'error', error: 'x' } }],
    );
    expect(result).toMatchObject({ success: true, data: { enriched: 0 } });
  });

  it('keeps the stored fields a found result leaves out (their request failed)', async () => {
    const full: RosterFetchResult = {
      status: 'found',
      className: 'Paladin',
      raceName: 'Human',
      activeSpec: 'Retribution',
      professions: [{ name: 'Blacksmithing', level: 300, maxLevel: 300 }],
      recipes: [{ id: 1993, name: 'Green Iron Bracers', profession: 'Blacksmithing' }],
      avatarUrl: 'https://render.worldofwarcraft.com/a.jpg',
      profileUrl:
        'https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/judgement-judy',
    };
    await record([member()], [{ slug: 'judgement-judy', result: full }]);
    clock.advance(1000);
    const { activeSpec: _s, professions: _p, recipes: _r, avatarUrl: _a, ...partial } = full;
    await record([member()], [{ slug: 'judgement-judy', result: partial }]);
    const [entry] = await ok<RosterEntry[]>('armory-guild-roster', {}, recruit);
    expect(entry).toMatchObject({
      status: 'found',
      activeSpec: 'Retribution',
      professions: full.professions,
      avatarUrl: full.avatarUrl,
      checkedAt: NOW + 1000,
    });
    expect([...deps.armoryRoster.recipes.values()].map((r) => r.recipes)).toEqual([full.recipes]);
  });

  it('refuses an empty member list while the roster has entries, changing nothing', async () => {
    await record([member()], []);
    const result = await record([], []);
    expect(code(result)).toBe('ARMORY_ROSTER_EMPTY');
    expect(await ok<RosterEntry[]>('armory-guild-roster', {}, recruit)).toHaveLength(1);
  });

  it('records an out-of-bounds answer as that character’s error, and the rest of the sync', async () => {
    await record([member()], []);
    const result = await record(
      [
        member(),
        member({ blizzardId: 2, name: 'Bulwark', surname: 'Stone', slug: 'bulwark-stone' }),
      ],
      [
        {
          slug: 'judgement-judy',
          result: {
            status: 'found',
            className: 'Paladin',
            raceName: 'Human',
            professions: [],
            recipes: [{ id: 1, name: 'x'.repeat(500), profession: 'Blacksmithing' }],
            avatarUrl: null,
            profileUrl: null,
          },
        },
      ],
    );
    expect(result).toMatchObject({ success: true, data: { inserted: 1, rejected: 1 } });
    const entries = await ok<RosterEntry[]>('armory-guild-roster', {}, recruit);
    expect(entries.map((e) => e.slug).sort()).toEqual(['bulwark-stone', 'judgement-judy']);
    expect(entries.find((e) => e.slug === 'judgement-judy')).toMatchObject({
      status: 'error',
      error: expect.stringContaining('out of bounds (recipes.0.name'),
    });
  });

  it('follows a rename by Blizzard’s id, keeping enrichment and recipes but re-checking it', async () => {
    await record(
      [member()],
      [
        {
          slug: 'judgement-judy',
          result: {
            status: 'found',
            className: 'Paladin',
            raceName: 'Human',
            activeSpec: 'Holy',
            professions: [],
            recipes: [{ id: 1, name: 'Iron Helm', profession: 'Blacksmithing' }],
            avatarUrl: null,
            profileUrl:
              'https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/judgement-judy',
          },
        },
      ],
    );
    const [before] = await ok<RosterEntry[]>('armory-guild-roster', {}, recruit);
    const result = await record([member({ surname: 'Jury', slug: 'judgement-jury' })], []);
    expect(result).toMatchObject({ data: { inserted: 0, removed: 0, renamed: 1 } });
    const [after] = await ok<RosterEntry[]>('armory-guild-roster', {}, recruit);
    expect(after).toMatchObject({
      id: before?.id,
      surname: 'Jury',
      slug: 'judgement-jury',
      activeSpec: 'Holy',
      // The old link named the old slug; the next sync rebuilds it first thing.
      profileUrl: null,
      checkedAt: null,
    });
    expect(deps.armoryRoster.recipes.get(before!.id)?.recipes).toHaveLength(1);
  });

  for (const order of ['renamed first', 'newcomer first'] as const) {
    it(`gives a freed slug to the new character, not the renamed one's row (${order})`, async () => {
      const recipe = { id: 1, name: 'Iron Helm', profession: 'Blacksmithing' };
      await record(
        [member({ blizzardId: 10, name: 'Alice', surname: 'Ash', slug: 'alice-ash' })],
        [
          {
            slug: 'alice-ash',
            result: {
              status: 'found',
              className: 'Warrior',
              raceName: 'Orc',
              recipes: [recipe],
              profileUrl: null,
            },
          },
        ],
      );
      const [alice] = await ok<RosterEntry[]>('armory-guild-roster', {}, recruit);
      const renamed = member({ blizzardId: 10, name: 'Beth', surname: 'Ash', slug: 'beth-ash' });
      const newcomer = member({ blizzardId: 20, name: 'Alice', surname: 'Ash', slug: 'alice-ash' });
      const result = await record(
        order === 'renamed first' ? [renamed, newcomer] : [newcomer, renamed],
        [{ slug: 'alice-ash', result: { status: 'error', error: 'Not in the armory yet' } }],
      );
      expect(result).toMatchObject({ data: { inserted: 1, removed: 0, renamed: 1 } });
      const entries = await ok<RosterEntry[]>('armory-guild-roster', {}, recruit);
      const bySlug = Object.fromEntries(entries.map((e) => [e.slug, e]));
      expect(bySlug['beth-ash']).toMatchObject({
        id: alice?.id,
        blizzardId: 10,
        className: 'Warrior',
      });
      expect(bySlug['alice-ash']).toMatchObject({
        blizzardId: 20,
        status: 'error',
        className: null,
      });
      expect(bySlug['alice-ash']?.id).not.toBe(alice?.id);
      expect(deps.armoryRoster.recipes.get(alice!.id)?.recipes).toEqual([recipe]);
    });
  }

  it('ignores a repeated id or slug in Blizzard’s list, keeping the first', async () => {
    const result = await record(
      [
        member(),
        member({ name: 'Copy', slug: 'copy-judy' }),
        member({ blizzardId: 3 }),
        member({ blizzardId: 4, name: 'Bulwark', surname: 'Stone', slug: 'bulwark-stone' }),
      ],
      [],
    );
    expect(result).toMatchObject({ data: { inserted: 2, duplicates: 2 } });
    const entries = await ok<RosterEntry[]>('armory-guild-roster', {}, recruit);
    expect(entries.map((e) => [e.blizzardId, e.slug])).toEqual([
      [4, 'bulwark-stone'],
      [1, 'judgement-judy'],
    ]);
  });

  it('drops a departed character’s recipes with it', async () => {
    await record(
      [
        member(),
        member({ blizzardId: 2, name: 'Bulwark', surname: 'Stone', slug: 'bulwark-stone' }),
      ],
      [
        {
          slug: 'bulwark-stone',
          result: {
            status: 'found',
            className: 'Warrior',
            raceName: 'Orc',
            recipes: [{ id: 1, name: 'Iron Helm', profession: 'Blacksmithing' }],
            profileUrl: null,
          },
        },
      ],
    );
    expect(deps.armoryRoster.recipes.size).toBe(1);
    await record([member()], []);
    expect(deps.armoryRoster.recipes.size).toBe(0);
  });

  it('is for the system only', async () => {
    expect(
      code(await run('armory-guild-roster-record', { members: [member()], enriched: [] }, officer)),
    ).toBe('COMMAND_NOT_FOUND');
  });
});

describe('armory-guild-roster-sync', () => {
  it('asks the roster effect to sync, and is system only', async () => {
    expect(await ok('armory-guild-roster-sync', {}, system)).toEqual({ requested: true });
    expect(deps.rosterSyncs).toEqual([GUILD]);
    expect(code(await run('armory-guild-roster-sync', {}, officer))).toBe('COMMAND_NOT_FOUND');
  });
});

describe('armory-guild-roster', () => {
  it('names the member who linked each character, else the one with its full name', async () => {
    deps.characters.set(GUILD, [
      { id: 'c-judy', memberId: 'm-judy', name: 'Judgement Judy', class: 'paladin' },
      { id: 'c-bul', memberId: 'm-bul', name: 'Bulwark', class: 'warrior' },
      { id: 'c-imp', memberId: 'm-imp', name: 'Bulwark Stone', class: 'warrior' },
    ]);
    await deps.armory.insertLink({
      guildId: GUILD,
      characterId: 'c-bul',
      name: 'Bulwark',
      surname: 'Stone',
      slug: 'bulwark-stone',
      status: 'found',
      profile: null,
      equipment: [],
      avatarUrl: null,
      classMismatch: false,
      error: null,
      linkedBy: 'm-bul',
      linkedAt: NOW,
      requestedAt: NOW,
      checkedAt: NOW,
      fetchedAt: NOW,
    });
    await record(
      [
        member(),
        member({ blizzardId: 2, name: 'Bulwark', surname: 'Stone', slug: 'bulwark-stone' }),
        member({ blizzardId: 3, name: 'Nobody', surname: 'Here', slug: 'nobody-here' }),
      ],
      [],
    );
    const entries = await ok<RosterListing[]>('armory-guild-roster', {}, recruit);
    expect(Object.fromEntries(entries.map((e) => [e.slug, e.memberId]))).toEqual({
      'judgement-judy': 'm-judy',
      'bulwark-stone': 'm-bul',
      'nobody-here': null,
    });
    // Visitors and members get the roster, but not who plays what.
    for (const tier of ['public', 'member'] as const) {
      const theirs = await ok<RosterListing[]>('armory-guild-roster', {}, makeCaller(tier));
      expect(theirs).toHaveLength(3);
      expect(theirs.every((e) => e.memberId === null)).toBe(true);
    }
  });

  it('is readable by everyone, sorted by guild rank then name', async () => {
    await record(
      [
        member({ blizzardId: 1, name: 'Zed', surname: 'Zeeb', slug: 'zed-zeeb', guildRank: 2 }),
        member({ blizzardId: 2, name: 'Alpha', surname: 'Judy', slug: 'alpha-judy', guildRank: 1 }),
        member({ blizzardId: 3, name: 'Beta', surname: 'Judy', slug: 'beta-judy', guildRank: 2 }),
      ],
      [],
    );
    for (const caller of [recruit, makeCaller('public')]) {
      const entries = await ok<RosterEntry[]>('armory-guild-roster', {}, caller);
      expect(entries.map((e) => e.name)).toEqual(['Alpha', 'Beta', 'Zed']);
    }
  });

  it('lets officers assign roles on unlinked roster entries and resolves declared roles publicly', async () => {
    await record(
      [
        member({ blizzardId: 10, name: 'Unlinked', surname: 'One', slug: 'unlinked-one' }),
        member({ blizzardId: 11, name: 'Linked', surname: 'Two', slug: 'linked-two' }),
      ],
      [],
    );
    deps.characters.set(GUILD, [
      {
        id: 'c-linked',
        memberId: 'm-linked',
        name: 'Linked Two',
        class: 'warrior',
        role: 'tank',
        alsoRoles: ['melee'],
      },
    ]);

    const denied = await run(
      'armory-guild-roster-role-set',
      { slug: 'unlinked-one', preferredRole: 'healer', alsoRoles: ['ranged'] },
      recruit,
    );
    expect(denied.success).toBe(false);

    const set = await ok<RosterEntry>(
      'armory-guild-roster-role-set',
      { slug: 'unlinked-one', preferredRole: 'healer', alsoRoles: ['ranged', 'healer', 'ranged'] },
      makeCaller('officer'),
    );
    expect(set).toMatchObject({ preferredRole: 'healer', alsoRoles: ['ranged'] });

    // Re-syncing from Blizzard preserves officer-assigned roles.
    await record(
      [
        member({
          blizzardId: 10,
          name: 'Unlinked',
          surname: 'One',
          slug: 'unlinked-one',
          level: 60,
        }),
        member({ blizzardId: 11, name: 'Linked', surname: 'Two', slug: 'linked-two', level: 60 }),
      ],
      [],
    );

    const pub = await ok<
      {
        slug: string;
        memberId: string | null;
        characterId: string | null;
        preferredRole: string | null;
        alsoRoles: string[];
      }[]
    >('armory-guild-roster', {}, makeCaller('public'));
    expect(pub.find((e) => e.slug === 'linked-two')).toMatchObject({
      memberId: null,
      characterId: null,
      preferredRole: 'tank',
      alsoRoles: ['melee'],
    });
    expect(pub.find((e) => e.slug === 'unlinked-one')).toMatchObject({
      memberId: null,
      characterId: null,
      preferredRole: 'healer',
      alsoRoles: ['ranged'],
    });

    const guild = await ok<{ slug: string; memberId: string | null; characterId: string | null }[]>(
      'armory-guild-roster',
      {},
      recruit,
    );
    expect(guild.find((e) => e.slug === 'linked-two')).toMatchObject({
      memberId: 'm-linked',
      characterId: 'c-linked',
    });

    const cleared = await ok<RosterEntry>(
      'armory-guild-roster-role-set',
      { slug: 'unlinked-one', preferredRole: null },
      makeCaller('officer'),
    );
    expect(cleared).toMatchObject({ preferredRole: null, alsoRoles: [] });
  });

  it('takes only roles the entry’s class can play once its class is known', async () => {
    await record(
      [member()],
      [
        {
          slug: 'judgement-judy',
          result: {
            status: 'found',
            className: 'Paladin',
            raceName: 'Human',
            activeSpec: 'Retribution',
            professions: [],
            recipes: [],
            avatarUrl: null,
            profileUrl: null,
          },
        },
      ],
    );
    const ranged = await run(
      'armory-guild-roster-role-set',
      { slug: 'judgement-judy', preferredRole: 'melee', alsoRoles: ['ranged'] },
      officer,
    );
    expect(code(ranged)).toBe('INVALID_ROLE');
    const set = await ok<RosterEntry>(
      'armory-guild-roster-role-set',
      { slug: 'judgement-judy', preferredRole: 'melee', alsoRoles: ['tank', 'healer'] },
      officer,
    );
    expect(set.alsoRoles).toEqual(['tank', 'healer']);
    // A new main role leaves the list; an omitted list is otherwise kept.
    const tank = await ok<RosterEntry>(
      'armory-guild-roster-role-set',
      { slug: 'judgement-judy', preferredRole: 'tank' },
      officer,
    );
    expect(tank).toMatchObject({ preferredRole: 'tank', alsoRoles: ['healer'] });
  });
});

describe('toRosterMembers', () => {
  it("maps Blizzard's guild roster to the record command's members", () => {
    expect(
      toRosterMembers({
        members: [
          { character: { id: 7, name: 'Lornn', surname: 'Arcos', level: 60 }, rank: 4 },
          { character: { id: 8, name: 'Quill' }, rank: 7 },
        ],
      }),
    ).toEqual([
      {
        blizzardId: 7,
        name: 'Lornn',
        surname: 'Arcos',
        slug: 'lornn-arcos',
        level: 60,
        guildRank: 4,
      },
      { blizzardId: 8, name: 'Quill', surname: '', slug: 'quill-', level: 0, guildRank: 7 },
    ]);
  });

  it('keeps a Forever slug by surname even when Blizzard sends a realm too', () => {
    const [member] = toRosterMembers({
      members: [
        {
          character: { id: 7, name: 'Lornn', surname: 'Arcos', realm: { slug: 'forever' } },
          rank: 4,
        },
      ],
    });
    expect(member).toMatchObject({ surname: 'Arcos', slug: 'lornn-arcos' });
    expect(member?.realm).toBeUndefined();
  });
});

describe('fetchRosterEntry', () => {
  const PROFILE = {
    id: 1,
    name: 'Judgement',
    surname: 'Judy',
    level: 60,
    character_class: { id: 2, name: 'Paladin' },
    race: { id: 1, name: 'Human' },
  };

  const client = (over: Partial<RosterClient> = {}): RosterClient => ({
    characterProfile: async () => PROFILE,
    characterMedia: async () => ({
      assets: [{ key: 'avatar', value: 'https://render.example/avatar.jpg' }],
    }),
    characterSpecializations: async () => ({
      specialization_groups: [
        {
          is_active: true,
          specializations: [{ specialization: { name: 'Retribution' }, spent_points: 31 }],
        },
      ],
    }),
    // Blacksmithing in Forever's live shape (points per tier); Cooking flat, as a fallback.
    characterProfessions: async () => ({
      primaries: [
        {
          profession: { id: 164, name: 'Blacksmithing' },
          tiers: [
            {
              skill_points: 150,
              max_skill_points: 150,
              known_recipes: [
                { id: 1993, name: 'Green Iron Bracers' },
                { id: 1993, name: 'Green Iron Bracers' },
                { id: 9999 },
              ],
            },
          ],
        },
      ],
      secondaries: [{ profession: { id: 185, name: 'Cooking' }, skill_points: 10, tiers: [] }],
    }),
    ...over,
  });

  it('maps class, race, spec, professions, portrait, and the armory link', async () => {
    expect(await fetchRosterEntry(client(), 'us', { name: 'Judgement', surname: 'Judy' })).toEqual({
      status: 'found',
      className: 'Paladin',
      raceName: 'Human',
      activeSpec: 'Retribution',
      professions: [
        { name: 'Blacksmithing', level: 150, maxLevel: 150 },
        { name: 'Cooking', level: 10, maxLevel: null },
      ],
      // Each recipe once, named ones only.
      recipes: [{ id: 1993, name: 'Green Iron Bracers', profession: 'Blacksmithing' }],
      avatarUrl: 'https://render.example/avatar.jpg',
      profileUrl:
        'https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/judgement-judy',
    });
  });

  it('answers an error, not a throw, when the profile is missing or fails', async () => {
    expect(
      await fetchRosterEntry(client({ characterProfile: async () => null }), 'us', {
        name: 'Judgement',
        surname: 'Judy',
      }),
    ).toEqual({ status: 'error', error: 'Not in the armory yet' });
    const failing = await fetchRosterEntry(
      client({
        characterProfile: async () => {
          throw new ForeverApiError('http', '/profile', 503, 'Blizzard: 503');
        },
      }),
      'us',
      { name: 'Judgement', surname: 'Judy' },
    );
    expect(failing).toEqual({ status: 'error', error: 'Blizzard: 503' });
  });

  it('records the profile even when professions or media fail, leaving their fields out', async () => {
    const result = await fetchRosterEntry(
      client({
        characterProfessions: async () => {
          throw new ForeverApiError('http', '/professions', 429, 'Blizzard: 429');
        },
        characterSpecializations: async () => {
          throw new ForeverApiError('http', '/specializations', 503, 'Blizzard: 503');
        },
        // A 404: Blizzard has no media, which is an answer.
        characterMedia: async () => null,
      }),
      'us',
      { name: 'Judgement', surname: 'Judy' },
    );
    expect(result).toMatchObject({ status: 'found', className: 'Paladin', avatarUrl: null });
    expect(result).not.toHaveProperty('professions');
    expect(result).not.toHaveProperty('recipes');
    expect(result).not.toHaveProperty('activeSpec');
  });
});

describe('chunkBySize', () => {
  const found = (slug: string, recipes: number) => ({
    slug,
    result: {
      status: 'found' as const,
      className: 'Mage',
      raceName: 'Gnome',
      recipes: Array.from({ length: recipes }, (_, i) => ({
        id: i,
        name: `Recipe ${i}`,
        profession: 'Tailoring',
      })),
      profileUrl: null,
    },
  });

  it('always answers one chunk, so the membership is recorded with nothing enriched', () => {
    expect(chunkBySize([], 1000)).toEqual([[]]);
  });

  it('splits enrichments so no chunk passes the budget, keeping their order', () => {
    const items = ['a', 'b', 'c', 'd'].map((slug) => found(slug, 20));
    const one = serializedBytes(items[0]);
    const chunks = chunkBySize(items, one * 2 + 10);
    expect(chunks.map((c) => c.map((e) => e.slug))).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
    for (const chunk of chunks) {
      expect(chunk.reduce((n, e) => n + serializedBytes(e), 0)).toBeLessThanOrEqual(one * 2 + 10);
    }
  });

  it('sends one answer too big on its own as that character’s error', () => {
    const [chunk] = chunkBySize([found('huge', 500), found('small', 1)], 2000);
    expect(chunk?.[0]).toMatchObject({
      slug: 'huge',
      result: { status: 'error', error: expect.stringContaining('too large') },
    });
    expect(chunk?.[1]?.slug).toBe('small');
  });
});
