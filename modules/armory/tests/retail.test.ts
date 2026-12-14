// Retail guilds find characters by realm, not surname (second-guild plan, B2–B3). WoW: Forever's
// behavior is covered by the other armory tests, which run without a flavor.
import type { CharacterProfessions } from '@vintage/forever-api';
import { type Caller, systemCaller } from '@vintage/guild-kit';
import { fixedClock, makeCaller, testRegistry } from '@vintage/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { armoryCommands } from '../src/commands';
import type {
  ArmoryLink,
  BattleNetCharacterView,
  BattleNetFetchResult,
  RosterListing,
  RosterMember,
} from '../src/contract';
import { matchBattleNetCharacters } from '../src/domain/battlenet';
import { currentTiers, fetchCatalog } from '../src/domain/catalog';
import { type ArmoryClient, fetchArmory, toProfile } from '../src/domain/fetch';
import { characterLabel, registeredSlug } from '../src/domain/names';
import {
  currentProfessionTiers,
  fetchRosterEntry,
  type RosterClient,
  toProfessions,
  toRecipes,
  toRosterMembers,
} from '../src/domain/roster';
import type { ArmoryDeps } from '../src/store';
import { createMemoryArmoryDeps, type MemoryArmoryDeps } from '../src/testing';

const GUILD = 'g1';
const NOW = Date.UTC(2026, 11, 10, 12);

const alice = makeCaller('member', { memberId: 'm-alice' });
const recruit = makeCaller('recruit', { memberId: 'm-rhea' });
const system = systemCaller(GUILD);

let deps: MemoryArmoryDeps & Pick<ArmoryDeps, 'gameFlavor' | 'guildRealm'>;
let registry: ReturnType<typeof testRegistry<ArmoryDeps>>;

beforeEach(() => {
  deps = Object.assign(createMemoryArmoryDeps(), {
    gameFlavor: 'retail' as const,
    guildRealm: 'terenas',
  });
  deps.characters.set(GUILD, [
    { id: 'c-thrall', memberId: 'm-alice', name: 'Thrall', class: 'shaman' },
    { id: 'c-jaina', memberId: 'm-alice', name: 'Jaina', class: 'mage', realm: 'area-52' },
  ]);
  registry = testRegistry<ArmoryDeps>([...armoryCommands], fixedClock(NOW));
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

describe('armory-link on retail', () => {
  it('links by realm: the character’s, else the guild’s', async () => {
    const home = await ok<ArmoryLink>('armory-link', { characterId: 'c-thrall' }, alice);
    expect(home).toMatchObject({
      name: 'Thrall',
      surname: '',
      realm: 'terenas',
      slug: 'thrall-terenas',
      status: 'pending',
    });
    const away = await ok<ArmoryLink>('armory-link', { characterId: 'c-jaina' }, alice);
    expect(away).toMatchObject({ realm: 'area-52', slug: 'jaina-area-52' });
    expect(deps.fetches.map((f) => f.linkIds.length)).toEqual([1, 1]);
  });

  it('takes a typed realm for a character registered without one', async () => {
    const linked = await ok<ArmoryLink>(
      'armory-link',
      { characterId: 'c-thrall', realm: "Kel'Thuzad" },
      alice,
    );
    expect(linked).toMatchObject({ realm: 'kelthuzad', slug: 'thrall-kelthuzad' });
  });

  it('refuses a surname, another realm than the registered one, or no realm at all', async () => {
    expect(code(await run('armory-link', { characterId: 'c-thrall', surname: 'Il' }, alice))).toBe(
      'ARMORY_SURNAME_NOT_USED',
    );
    expect(
      code(await run('armory-link', { characterId: 'c-jaina', realm: 'Terenas' }, alice)),
    ).toBe('ARMORY_REALM_MISMATCH');
    deps.guildRealm = undefined;
    expect(code(await run('armory-link', { characterId: 'c-thrall' }, alice))).toBe(
      'ARMORY_REALM_NEEDED',
    );
  });

  it('is refused a realm on WoW: Forever', async () => {
    deps.gameFlavor = 'forever';
    deps.guildRealm = undefined;
    const result = await run(
      'armory-link',
      { characterId: 'c-thrall', surname: 'Il', realm: 'terenas' },
      alice,
    );
    expect(code(result)).toBe('ARMORY_REALM_NOT_USED');
  });
});

const retailMember = (over: Partial<RosterMember> = {}): RosterMember => ({
  blizzardId: 7,
  name: 'Thrall',
  surname: '',
  realm: 'terenas',
  slug: 'thrall-terenas',
  level: 90,
  guildRank: 0,
  ...over,
});

describe('the guild roster on retail', () => {
  it('keeps each member’s realm and matches registered characters by name and realm', async () => {
    const members = [
      retailMember(),
      retailMember({ blizzardId: 8, name: 'Jaina', realm: 'area-52', slug: 'jaina-area-52' }),
      // The same name on another realm is someone else's character.
      retailMember({ blizzardId: 9, realm: 'stormrage', slug: 'thrall-stormrage', guildRank: 3 }),
    ];
    await ok('armory-guild-roster-record', { members, enriched: [] }, system);
    const listed = await ok<RosterListing[]>('armory-guild-roster', {}, recruit);
    expect(listed.map((e) => [e.slug, e.realm, e.characterId])).toEqual([
      ['jaina-area-52', 'area-52', 'c-jaina'],
      ['thrall-terenas', 'terenas', 'c-thrall'],
      ['thrall-stormrage', 'stormrage', null],
    ]);
  });

  it('moves a realm transfer to its new realm and slug', async () => {
    await ok('armory-guild-roster-record', { members: [retailMember()], enriched: [] }, system);
    const moved = retailMember({ realm: 'stormrage', slug: 'thrall-stormrage' });
    await ok('armory-guild-roster-record', { members: [moved], enriched: [] }, system);
    const [entry] = await ok<RosterListing[]>('armory-guild-roster', {}, recruit);
    expect(entry).toMatchObject({
      realm: 'stormrage',
      slug: 'thrall-stormrage',
      characterId: null,
    });
  });

  it('reads Blizzard’s retail roster by realm', () => {
    expect(
      toRosterMembers({
        members: [
          {
            character: { id: 7, name: 'Thrall', level: 90, realm: { slug: 'terenas' } },
            rank: 0,
          },
        ],
      }),
    ).toEqual([retailMember()]);
  });
});

describe('Battle.net sign-in on retail', () => {
  const signIn: BattleNetFetchResult = {
    status: 'linked',
    bnetAccountId: 1,
    characters: [
      {
        name: 'Thrall',
        surname: '',
        realm: 'terenas',
        slug: 'thrall-terenas',
        level: 90,
        className: 'Shaman',
        activeSpec: 'Enhancement',
      },
      {
        name: 'Garrosh',
        surname: '',
        realm: 'terenas',
        slug: 'garrosh-terenas',
        level: 90,
        className: 'Warrior',
        activeSpec: 'Protection',
      },
    ],
  };

  it('matches registered characters by name and realm, and adds new ones with their realm', async () => {
    await ok('armory-battlenet-record', { memberId: 'm-alice', result: signIn }, system);
    const { link } = await ok<{ link: { characters: BattleNetCharacterView[] } }>(
      'armory-battlenet-get',
      {},
      alice,
    );
    expect(link.characters.map((c) => [c.slug, c.characterId, c.linkTo])).toEqual([
      ['thrall-terenas', 'c-thrall', null],
      ['garrosh-terenas', null, null],
    ]);
    const added = await ok<{ action: string; link: ArmoryLink }>(
      'armory-battlenet-add',
      { slug: 'garrosh-terenas' },
      alice,
    );
    expect(added).toMatchObject({
      action: 'added',
      link: { name: 'Garrosh', surname: '', realm: 'terenas', slug: 'garrosh-terenas' },
    });
    expect(deps.added).toMatchObject([
      { name: 'Garrosh', realm: 'terenas', class: 'warrior', spec: 'protection' },
    ]);
  });

  it('never offers another realm’s same-named character as a near match', () => {
    const views = matchBattleNetCharacters(
      [{ name: 'Thrall', surname: '', realm: 'stormrage', slug: 'thrall-stormrage', level: 90 }],
      [{ id: 'c-thrall', memberId: 'm-alice', name: 'Thrall', class: 'shaman' }],
      [],
      'retail',
      'terenas',
    );
    expect(views[0]).toMatchObject({ characterId: null, linkTo: null });
  });
});

describe('names', () => {
  it('slugs a registered character by realm on retail and by surname on Forever', () => {
    expect(registeredSlug({ name: 'Thrall' }, 'terenas')).toBe('thrall-terenas');
    expect(registeredSlug({ name: 'Jaina', realm: 'area-52' }, 'terenas')).toBe('jaina-area-52');
    expect(registeredSlug({ name: 'Bloodfen Il' })).toBe('bloodfen-il');
    expect(characterLabel({ name: 'Jaina', surname: '', realm: 'area-52' })).toBe('Jaina-Area 52');
    expect(characterLabel({ name: 'Bloodfen', surname: 'Il' })).toBe('Bloodfen Il');
  });
});

describe('the current expansion’s profession tier', () => {
  const tiers = [
    { id: 2477, name: 'Classic Blacksmithing' },
    { id: 2872, name: 'Khaz Algar Blacksmithing' },
    { id: 2822, name: 'Dragon Isles Blacksmithing' },
  ];

  it('reads only the newest skill tier on retail, every tier on Forever', async () => {
    expect(currentTiers(tiers, 'retail')).toEqual([tiers[1]]);
    expect(currentTiers(tiers, 'forever')).toEqual(tiers);
    const asked: number[] = [];
    await fetchCatalog(
      {
        profession: async () => ({ id: 164, skill_tiers: tiers }),
        professionSkillTier: async (_p, tierId) => {
          asked.push(tierId);
          return { id: tierId, categories: [] };
        },
      },
      164,
      'Blacksmithing',
      'retail',
    );
    expect(asked).toEqual([2872]);
  });

  const professions: CharacterProfessions = {
    primaries: [
      {
        profession: { id: 164, name: 'Blacksmithing' },
        tiers: [
          {
            tier: { id: 2477, name: 'Classic Blacksmithing' },
            skill_points: 300,
            max_skill_points: 300,
            known_recipes: [{ id: 1, name: 'Copper Chain Belt' }],
          },
          {
            tier: { id: 2872, name: 'Khaz Algar Blacksmithing' },
            skill_points: 40,
            max_skill_points: 100,
            known_recipes: [{ id: 2, name: 'Everforged Breastplate' }],
          },
        ],
      },
    ],
    secondaries: [],
  };

  it('reads a retail character’s skill and recipes from its newest tier', () => {
    expect(currentProfessionTiers(professions.primaries[0]!.tiers, 'retail')).toHaveLength(1);
    expect(toProfessions(professions, 'retail')).toEqual([
      { name: 'Blacksmithing', level: 40, maxLevel: 100 },
    ]);
    expect(toRecipes(professions, 'retail')).toEqual([
      { id: 2, name: 'Everforged Breastplate', profession: 'Blacksmithing' },
    ]);
    // Forever keeps every tier (it only ever has one), as before.
    expect(toRecipes(professions)).toHaveLength(2);
  });

  it('enriches a retail roster character by realm, with its retail armory page', async () => {
    const asked: unknown[] = [];
    const client: RosterClient = {
      characterProfile: async (ref) => {
        asked.push(ref);
        return { id: 7, name: 'Thrall', level: 90, character_class: { id: 7, name: 'Shaman' } };
      },
      characterSpecializations: async () => null,
      characterMedia: async () => null,
      characterProfessions: async () => professions,
    };
    const ref = { name: 'Thrall', surname: '', realm: 'terenas' };
    const result = await fetchRosterEntry(client, 'us', ref, 'retail');
    expect(asked).toEqual([ref]);
    expect(result).toMatchObject({
      status: 'found',
      className: 'Shaman',
      professions: [{ name: 'Blacksmithing', level: 40, maxLevel: 100 }],
      profileUrl: 'https://worldofwarcraft.blizzard.com/en-us/character/us/terenas/thrall',
    });

    // When the profile reports its own realm (e.g. a connected realm), profileUrl follows it.
    const moved = await fetchRosterEntry(
      {
        ...client,
        characterProfile: async () => ({
          id: 7,
          name: 'Thrall',
          realm: { slug: 'area-52', name: 'Area 52' },
          level: 90,
          character_class: { id: 7, name: 'Shaman' },
        }),
      },
      'us',
      ref,
      'retail',
    );
    expect(moved).toMatchObject({
      status: 'found',
      profileUrl: 'https://worldofwarcraft.blizzard.com/en-us/character/us/area-52/thrall',
    });
  });
});

describe('profile-reported realm on armory links (#513)', () => {
  const baseProfile = {
    blizzardId: 7,
    name: 'Thrall',
    surname: '',
    level: 90,
    className: 'Shaman',
    raceName: 'Orc',
    faction: 'HORDE',
    guildName: 'Mistakes Were Made',
    guildSlug: 'mistakes-were-made',
    activeSpec: 'Enhancement',
    equippedItemLevel: 630,
    averageItemLevel: 632,
    lastLoginAt: NOW,
  };

  it('reads the profile’s realm in fetchArmory, falls back to the ref’s realm, and omits it on Forever', async () => {
    const client: ArmoryClient = {
      characterProfile: async () => ({
        id: 7,
        name: 'Thrall',
        realm: { slug: 'hydraxis', name: 'Hydraxis' },
        level: 90,
      }),
      characterEquipment: async () => null,
      characterMedia: async () => null,
      characterSpecializations: async () => null,
    };
    const fetched = await fetchArmory(client, { name: 'Thrall', surname: '', realm: 'terenas' });
    expect(fetched).toMatchObject({ status: 'found', profile: { realm: 'hydraxis' } });

    // Single-realm fallback: when Blizzard omits realm (or sends an empty slug), keep the ref's realm.
    const fallback = toProfile({ id: 7, name: 'Thrall', level: 90 }, '', 'terenas');
    expect(fallback.realm).toBe('terenas');
    const emptySlug = toProfile(
      { id: 7, name: 'Thrall', realm: { slug: '' }, level: 90 },
      '',
      'terenas',
    );
    expect(emptySlug.realm).toBe('terenas');

    // WoW: Forever keeps no realm even if Blizzard sends one next to a surname.
    const forever = toProfile(
      { id: 1, name: 'Bloodfen', surname: 'Il', realm: { slug: 'ignored' }, level: 60 },
      'Il',
    );
    expect(forever.surname).toBe('Il');
    expect(forever).not.toHaveProperty('realm');
  });

  it('updates a retail link’s realm and slug to what the profile reports, unless another link owns it', async () => {
    const linked = await ok<ArmoryLink>('armory-link', { characterId: 'c-thrall' }, alice);
    expect(linked).toMatchObject({ realm: 'terenas', slug: 'thrall-terenas' });

    const recorded = await ok<{ recorded: boolean; link: ArmoryLink }>(
      'armory-record',
      {
        linkId: linked.id,
        slug: linked.slug,
        result: {
          status: 'found',
          profile: { ...baseProfile, realm: 'hydraxis' },
          equipment: [],
          avatarUrl: null,
        },
      },
      system,
    );
    expect(recorded).toMatchObject({
      recorded: true,
      link: {
        realm: 'hydraxis',
        slug: 'thrall-hydraxis',
        profile: { realm: 'hydraxis' },
      },
    });

    // Two characters sharing the name "Thrall" on different realms: recording a profile whose
    // reported realm is already linked to another character keeps the existing slug unique.
    deps.characters.set(GUILD, [
      ...deps.characters.get(GUILD)!,
      { id: 'c-thrall-2', memberId: 'm-rhea', name: 'Thrall', class: 'shaman', realm: 'area-52' },
    ]);
    const other = await ok<ArmoryLink>(
      'armory-link',
      { characterId: 'c-thrall-2' },
      makeCaller('member', { memberId: 'm-rhea' }),
    );
    expect(other).toMatchObject({ realm: 'area-52', slug: 'thrall-area-52' });
    const contested = await ok<{ recorded: boolean; link: ArmoryLink }>(
      'armory-record',
      {
        linkId: other.id,
        slug: other.slug,
        result: {
          status: 'found',
          profile: { ...baseProfile, realm: 'hydraxis' },
          equipment: [],
          avatarUrl: null,
        },
      },
      system,
    );
    expect(contested.link).toMatchObject({
      realm: 'area-52',
      slug: 'thrall-area-52',
      profile: { realm: 'hydraxis' },
    });
  });

  it('never writes a realm onto a Forever surname link when armory-record runs', async () => {
    deps.gameFlavor = 'forever';
    deps.guildRealm = undefined;
    const linked = await ok<ArmoryLink>(
      'armory-link',
      { characterId: 'c-thrall', surname: 'Il' },
      alice,
    );
    const recorded = await ok<{ recorded: boolean; link: ArmoryLink }>(
      'armory-record',
      {
        linkId: linked.id,
        slug: linked.slug,
        result: {
          status: 'found',
          profile: { ...baseProfile, surname: 'Il', realm: 'terenas' },
          equipment: [],
          avatarUrl: null,
        },
      },
      system,
    );
    expect(recorded.link).not.toHaveProperty('realm');
    expect(recorded.link.slug).toBe('thrall-il');
    expect(recorded.link.profile).not.toHaveProperty('realm');
  });
});
