// Raids on a retail deployment (second-guild B4): a raid's difficulty and its sizes, Mythic+
// runs with a keystone, schedules that copy both, and the retail catalog as raid types. A
// Forever guild refuses all of it and keeps working as before.
import type { Caller } from '@vintage/guild-kit';
import { systemCaller } from '@vintage/guild-kit';
import { fixedClock, makeCaller, TEST_GUILD_ID, testRegistry } from '@vintage/testing';
import { type GameFlavor, RETAIL_RAID_CATALOG } from '@vintage/wow-data';
import { beforeEach, describe, expect, it } from 'vitest';
import { raidsCommands } from '../src/commands';
import {
  instanceLabel,
  type RaidEvent,
  type RaidType,
  type Schedule,
  type Signup,
} from '../src/contract';
import { signupMatcher } from '../src/domain/export-check';
import type { RaidsDeps } from '../src/store';
import { createMemoryRaidsDeps, createMemoryRaidsMembers } from '../src/testing';

const NOW = Date.UTC(2027, 1, 1, 12);
const DAY = 24 * 60 * 60 * 1000;
const leader = makeCaller('leader', { memberId: 'leader-1' });

let registry: ReturnType<typeof testRegistry<RaidsDeps>>;
let deps: RaidsDeps;

const setup = (flavor?: GameFlavor) => {
  registry = testRegistry<RaidsDeps>([...raidsCommands], fixedClock(NOW));
  deps = { ...createMemoryRaidsDeps(), ...(flavor ? { gameFlavor: flavor } : {}) };
};

const run = (name: string, input: unknown, caller: Caller = leader) =>
  registry.execute({ name, input, caller }, deps);
const code = (r: Awaited<ReturnType<typeof run>>) => (r.success ? 'OK' : r.error?.code);
const raid = (over: Record<string, unknown>) => ({
  name: 'Progression',
  instance: 'The Voidspire',
  startsAt: NOW + DAY,
  ...over,
});

describe('a retail guild', () => {
  beforeEach(() => setup('retail'));

  it('runs a Mythic raid of 20 and flex raids of 10 to 30', async () => {
    const mythic = await run('raid-create', raid({ size: 20, difficulty: 'mythic' }));
    expect(mythic.data).toMatchObject({ difficulty: 'mythic', size: 20 });
    expect(instanceLabel(mythic.data as RaidEvent)).toBe('The Voidspire (Mythic)');
    expect(code(await run('raid-create', raid({ size: 25, difficulty: 'mythic' })))).toBe(
      'SIZE_NOT_ALLOWED',
    );
    expect(code(await run('raid-create', raid({ size: 25, difficulty: 'heroic' })))).toBe('OK');
    expect(code(await run('raid-create', raid({ size: 40 })))).toBe('SIZE_NOT_ALLOWED');
    expect(code(await run('raid-create', raid({ size: 9 })))).toBe('SIZE_NOT_ALLOWED');
  });

  it('runs Mythic+ with a keystone, and only Mythic+ takes one', async () => {
    const key = await run(
      'raid-create',
      raid({ kind: 'mythic-plus', instance: 'Sample Halls', size: 5, keystoneLevel: 12 }),
    );
    expect(key.data).toMatchObject({ kind: 'mythic-plus', keystoneLevel: 12, size: 5 });
    expect(instanceLabel(key.data as RaidEvent)).toBe('Sample Halls +12');
    expect(code(await run('raid-create', raid({ size: 20, keystoneLevel: 12 })))).toBe(
      'KEYSTONE_NOT_ALLOWED',
    );
    expect(
      code(await run('raid-create', raid({ kind: 'mythic-plus', size: 5, difficulty: 'mythic' }))),
    ).toBe('DIFFICULTY_NOT_ALLOWED');
    expect(code(await run('raid-create', raid({ kind: 'mythic-plus', size: 10 })))).toBe(
      'SIZE_NOT_ALLOWED',
    );
    expect(
      code(await run('raid-create', raid({ kind: 'mythic-plus', size: 5, keystoneLevel: 1 }))),
    ).toBe('VALIDATION_ERROR');
  });

  it('changes and clears a raid’s difficulty, checking the size against it', async () => {
    const made = (await run('raid-create', raid({ size: 25, difficulty: 'heroic' })))
      .data as RaidEvent;
    expect(code(await run('raid-update', { eventId: made.id, difficulty: 'mythic' }))).toBe(
      'SIZE_NOT_ALLOWED',
    );
    const mythic = await run('raid-update', { eventId: made.id, size: 20, difficulty: 'mythic' });
    expect(mythic.data).toMatchObject({ size: 20, difficulty: 'mythic' });
    expect(mythic.reasoning).toContain('difficulty set');
    const cleared = await run('raid-update', { eventId: made.id, difficulty: null });
    expect((cleared.data as RaidEvent).difficulty).toBeNull();
  });

  it('copies a schedule’s difficulty to every raid it makes', async () => {
    const made = await run('schedule-create', {
      name: 'Mythic nights',
      instance: 'The Voidspire',
      size: 20,
      difficulty: 'mythic',
      weekdays: ['fri', 'sun'],
      time: '19:00',
      timeZone: 'America/Los_Angeles',
    });
    expect(made.data).toMatchObject({ difficulty: 'mythic' });
    const schedule = made.data as Schedule;
    await run('schedule-materialize', { scheduleId: schedule.id });
    const events = await deps.raids.listEvents(TEST_GUILD_ID, { scheduleId: schedule.id });
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((e) => e.difficulty === 'mythic' && e.size === 20)).toBe(true);
    expect(code(await run('schedule-update', { scheduleId: schedule.id, size: 25 }))).toBe(
      'SIZE_NOT_ALLOWED',
    );
  });

  it('round-trips a Mythic+ keystone level through raid-update and recurring schedules', async () => {
    const made = (
      await run(
        'raid-create',
        raid({ kind: 'mythic-plus', instance: 'Sample Halls', size: 5, keystoneLevel: 10 }),
      )
    ).data as RaidEvent;
    const raised = await run('raid-update', { eventId: made.id, keystoneLevel: 14 });
    expect(raised.data).toMatchObject({ keystoneLevel: 14 });
    expect(raised.reasoning).toContain('keystone set');
    const cleared = await run('raid-update', { eventId: made.id, keystoneLevel: null });
    expect((cleared.data as RaidEvent).keystoneLevel).toBeNull();

    const sched = (
      await run('schedule-create', {
        name: 'Weekly keys',
        kind: 'mythic-plus',
        instance: 'Sample Halls',
        size: 5,
        keystoneLevel: 12,
        weekdays: ['thu'],
        time: '19:00',
        timeZone: 'America/Los_Angeles',
      })
    ).data as Schedule;
    expect(sched.keystoneLevel).toBe(12);
    await run('schedule-materialize', { scheduleId: sched.id });
    const runs = await deps.raids.listEvents(TEST_GUILD_ID, { scheduleId: sched.id });
    expect(runs.length).toBeGreaterThan(0);
    expect(runs.every((e) => e.kind === 'mythic-plus' && e.keystoneLevel === 12)).toBe(true);
    const updated = await run('schedule-update', { scheduleId: sched.id, keystoneLevel: 15 });
    expect(updated.data).toMatchObject({ keystoneLevel: 15 });
    const clearedSched = await run('schedule-update', {
      scheduleId: sched.id,
      keystoneLevel: null,
    });
    expect((clearedSched.data as Schedule).keystoneLevel).toBeNull();
  });

  it('lists the retail catalog as raid types, at Mythic’s 20 seats, and takes flex seats', async () => {
    const listed = (await run('raid-type-list', {})).data as { types: RaidType[]; sizes: number[] };
    // Every raid in the generated catalog, whatever the journal held when it was last fetched.
    expect(
      listed.types
        .filter((t) => t.builtIn)
        .map((t) => t.id)
        .sort(),
    ).toEqual(RETAIL_RAID_CATALOG.raids.map((r) => r.id).sort());
    expect(listed.types.map((t) => t.id)).toContain('the-voidspire');
    expect(listed.types.every((t) => t.size === 20)).toBe(true);
    expect(listed.sizes[0]).toBe(10);
    expect(listed.sizes.at(-1)).toBe(30);
    expect(code(await run('raid-type-add', { name: 'Old Raid Farm', size: 25, bosses: 8 }))).toBe(
      'OK',
    );
    expect(code(await run('raid-type-add', { name: 'Old Raid Huge', size: 40, bosses: 8 }))).toBe(
      'SIZE_NOT_ALLOWED',
    );
  });
});

describe('a Forever guild', () => {
  beforeEach(() => setup());

  it('has no Mythic+ and no difficulties, and keeps its own sizes', async () => {
    expect(
      code(await run('raid-create', raid({ kind: 'mythic-plus', size: 5, keystoneLevel: 3 }))),
    ).toBe('KIND_NOT_IN_GAME');
    expect(code(await run('raid-create', raid({ size: 20, difficulty: 'heroic' })))).toBe(
      'DIFFICULTY_NOT_ALLOWED',
    );
    expect(code(await run('raid-create', raid({ size: 25 })))).toBe('SIZE_NOT_ALLOWED');
    const plain = await run('raid-create', raid({ instance: 'Molten Core', size: 40 }));
    expect(plain.success).toBe(true);
    // Nothing new is written on a Forever event.
    expect(plain.data).not.toHaveProperty('difficulty');
    expect(plain.data).not.toHaveProperty('keystoneLevel');
    // Clearing what a Forever raid never had changes nothing, and says so.
    const id = (plain.data as RaidEvent).id;
    const noop = await run('raid-update', { eventId: id, difficulty: null, keystoneLevel: null });
    expect(noop.reasoning).toBe('Progression unchanged');
    const stored = await deps.raids.getEvent(TEST_GUILD_ID, id);
    expect(stored).not.toHaveProperty('difficulty');
    expect(stored).not.toHaveProperty('keystoneLevel');
    const weekly = await run('schedule-create', {
      name: 'Molten nights',
      instance: 'Molten Core',
      size: 40,
      weekdays: ['tue'],
      time: '19:00',
      timeZone: 'America/Chicago',
    });
    const scheduleId = (weekly.data as Schedule).id;
    expect((await run('schedule-update', { scheduleId, difficulty: null })).success).toBe(true);
    expect(await deps.raids.getSchedule(TEST_GUILD_ID, scheduleId)).not.toHaveProperty(
      'difficulty',
    );
    const types = (await run('raid-type-list', {})).data as { types: RaidType[]; sizes: number[] };
    expect(types.sizes).toEqual([10, 20, 40]);
    expect(types.types.map((t) => t.id)).toEqual(['barrow-deeps', 'hyjal-summit', 'onyxias-lair']);
  });
});

describe('a retail guild’s comp (B5)', () => {
  /** The memory store under `deps`, for seeding signups and reading their groups. */
  const store = () => deps.raids as ReturnType<typeof createMemoryRaidsDeps>['raids'];
  const going = (eventId: string, id: string, cls: string, spec: string, role: string) => ({
    id,
    guildId: TEST_GUILD_ID,
    eventId,
    memberId: `m-${id}`,
    characterId: `c-${id}`,
    characterName: id,
    class: cls,
    spec,
    role,
    alsoRoles: [],
    status: 'accepted',
    lateMinutes: null,
    note: null,
    signedUpAt: 0,
    updatedAt: 0,
    updatedBy: null,
    roster: 'pending',
    group: null,
    queued: false,
    promotedAt: null,
  });
  const seed = (eventId: string) => {
    const rows = [
      going(eventId, 'brew', 'monk', 'brewmaster', 'tank'),
      going(eventId, 'blood', 'deathknight', 'blood', 'tank'),
      going(eventId, 'pres', 'evoker', 'preservation', 'healer'),
      going(eventId, 'resto', 'shaman', 'restoration', 'healer'),
      going(eventId, 'surv', 'hunter', 'survival', 'melee'),
      going(eventId, 'mage', 'mage', 'frost', 'ranged'),
    ];
    for (const s of rows) store().signups.set(s.id, s as never);
  };
  type Comp = { gaps: { kind: string; reason: string; role?: string; target?: number }[] };

  it('suggests a Mythic comp against 2 tanks, 4 healers, 14 dps and retail’s buffs', async () => {
    setup('retail');
    const made = (await run('raid-create', raid({ size: 20, difficulty: 'mythic' })))
      .data as RaidEvent;
    seed(made.id);
    const comp = (await run('comp-suggest', { eventId: made.id })).data as Comp;
    const roles = comp.gaps.filter((g) => g.kind === 'role');
    expect(roles.map((g) => [g.role, g.target])).toEqual([
      ['healer', 4],
      ['dps', 14],
    ]);
    const buffs = comp.gaps.filter((g) => g.kind === 'requirement').map((g) => g.reason);
    expect(buffs).toEqual(['no Power Word: Fortitude', 'no Battle Shout', 'no Mark of the Wild']);
    // Arcane Intellect, Skyfury, Blessing of the Bronze, Bloodlust, and a battle res are seated.
  });

  it('drafts groups by role only: no Forever party buffs to place', async () => {
    setup('retail');
    const made = (await run('raid-create', raid({ size: 20, difficulty: 'mythic' })))
      .data as RaidEvent;
    seed(made.id);
    const drafted = await run('roster-draft', { eventId: made.id });
    expect(drafted).toMatchObject({ success: true, data: { seated: 6, missing: [] } });
    expect(store().signups.get('brew')?.group).toBe(1);
  });

  it('keeps Forever’s 20-player comp and buffs for a Forever guild', async () => {
    setup();
    const made = (await run('raid-create', raid({ instance: 'Molten Core', size: 20 })))
      .data as RaidEvent;
    seed(made.id);
    const comp = (await run('comp-suggest', { eventId: made.id })).data as Comp;
    expect(comp.gaps.find((g) => g.role === 'tank')?.target).toBe(3);
    expect(comp.gaps.map((g) => g.reason)).toContain('no Mark of the Wild');
    expect(comp.gaps.map((g) => g.reason)).not.toContain('no Skyfury');
  });
});

describe('signup characterRealm (#513)', () => {
  const raiderA = makeCaller('raider', { memberId: 'm-a' });
  const raiderB = makeCaller('raider', { memberId: 'm-b' });

  it('copies character.realm onto explicit and implicit signups, and clears it on switch to a realm-less character', async () => {
    setup('retail');
    deps = {
      ...deps,
      members: createMemoryRaidsMembers(
        [],
        [
          {
            id: 'c-thrall-a',
            guildId: TEST_GUILD_ID,
            memberId: 'm-a',
            name: 'Thrall',
            realm: 'area-52',
            class: 'shaman',
            spec: 'enhancement',
            role: 'melee',
            alsoRoles: [],
            isMain: true,
          },
          {
            id: 'c-thrall-b',
            guildId: TEST_GUILD_ID,
            memberId: 'm-b',
            name: 'Thrall',
            realm: 'terenas',
            class: 'shaman',
            spec: 'restoration',
            role: 'healer',
            alsoRoles: [],
            isMain: true,
          },
          {
            id: 'c-legacy',
            guildId: TEST_GUILD_ID,
            memberId: 'm-a',
            name: 'Jaina',
            class: 'mage',
            spec: 'frost',
            role: 'ranged',
            alsoRoles: [],
            isMain: false,
          },
        ],
      ),
    };

    const made = (await run('raid-create', raid({ size: 20, difficulty: 'mythic' })))
      .data as RaidEvent;

    const first = (
      await run(
        'signup-set',
        { eventId: made.id, characterId: 'c-thrall-a', status: 'accepted' },
        raiderA,
      )
    ).data as Signup;
    expect(first).toMatchObject({ characterName: 'Thrall', characterRealm: 'area-52' });

    // Implicit opt-out signup also carries the character's realm.
    await run(
      'signup-implicit-sync',
      { eventId: made.id, memberIds: ['m-a', 'm-b'] },
      systemCaller(TEST_GUILD_ID),
    );
    const implicit = (await run('signup-get', { eventId: made.id }, raiderB)).data as Signup;
    expect(implicit).toMatchObject({
      characterName: 'Thrall',
      characterRealm: 'terenas',
      implicit: true,
    });

    // Export matching keeps both same-named characters on different realms distinct.
    const signups = [first, implicit];
    const matchBoth = signupMatcher(signups, ['Thrall-Area52', 'Thrall-Terenas']);
    expect(matchBoth('Thrall-Area52')).toMatchObject({
      signup: { characterId: 'c-thrall-a' },
      withoutRealm: false,
    });
    expect(matchBoth('Thrall-Terenas')).toMatchObject({
      signup: { characterId: 'c-thrall-b' },
      withoutRealm: false,
    });
    expect(matchBoth('Thrall-Stormrage')).toBeNull();
    // Exporter on Terenas omits its own realm suffix: plain "Thrall" resolves to Terenas.
    const matchPlainHome = signupMatcher(signups, ['Thrall', 'Thrall-Area52']);
    expect(matchPlainHome('Thrall')).toMatchObject({
      signup: { characterId: 'c-thrall-b' },
      withoutRealm: false,
    });

    // With only the visitor signed up, the local namesake must stay unmatched.
    const visitorOnly = signupMatcher([first], ['Thrall', 'Thrall-Area52']);
    expect(visitorOnly('Thrall')).toBeNull();
    expect(visitorOnly('Thrall-Area52')?.signup.characterId).toBe('c-thrall-a');

    // Switching to a character without a realm clears the stale characterRealm.
    const switched = (
      await run(
        'signup-set',
        { eventId: made.id, characterId: 'c-legacy', status: 'accepted' },
        raiderA,
      )
    ).data as Signup;
    expect(switched.characterName).toBe('Jaina');
    expect(switched.characterRealm).toBeNull();
  });

  it('omits characterRealm when the character has no realm (Forever / single-realm fallback)', async () => {
    setup();
    deps = {
      ...deps,
      members: createMemoryRaidsMembers(
        [],
        [
          {
            id: 'c-aeryn',
            guildId: TEST_GUILD_ID,
            memberId: 'm-a',
            name: 'Aeryn',
            class: 'priest',
            spec: 'holy',
            role: 'healer',
            alsoRoles: [],
            isMain: true,
          },
        ],
      ),
    };
    const made = (await run('raid-create', raid({ instance: 'Molten Core', size: 40 })))
      .data as RaidEvent;
    const signed = (
      await run(
        'signup-set',
        { eventId: made.id, characterId: 'c-aeryn', status: 'accepted' },
        raiderA,
      )
    ).data as Signup;
    expect(signed).not.toHaveProperty('characterRealm');
    // Single-realm export fallback still matches a realm-less signup loosely.
    const match = signupMatcher([signed], ['Aeryn-Stonemaul']);
    expect(match('Aeryn-Stonemaul')).toMatchObject({
      signup: { characterId: 'c-aeryn' },
      withoutRealm: true,
    });
  });
});
