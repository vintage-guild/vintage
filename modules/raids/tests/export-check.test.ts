import { encodeBridge, type RaidExport } from '@vintage/bridge-format';
import type { Caller } from '@vintage/guild-kit';
import type { Character, Member } from '@vintage/identity/contract';
import {
  fixedClock,
  makeCaller,
  previewAndConfirm,
  TEST_GUILD_ID,
  testRegistry,
} from '@vintage/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { raidsCommands } from '../src/commands';
import type { ExportCheck, RaidAttendance, RaidEvent, RaidRecord, Signup } from '../src/contract';
import { checkExport, expectedSignups } from '../src/domain/export-check';
import type { RaidsDeps } from '../src/store';
import { createMemoryRaidsDeps } from '../src/testing';

const G = TEST_GUILD_ID;
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
/** Tue 27 Oct 2026, 00:00 UTC: the night nightExport() was taken (its first snapshot is 00:01). */
const RAID_START = Date.UTC(2026, 9, 27, 0);
const AT_START = RAID_START / 1000;

const member = (id: string): Member => ({
  id,
  guildId: G,
  discordId: `d-${id}`,
  displayName: id,
  roleIds: [],
  inServer: true,
  rank: 'raider',
  tier: 'raider',
  prefs: { dmOptOut: false },
  syncedAt: 0,
  rankSince: null,
});

const character = (
  id: string,
  name: string,
  cls: Character['class'],
  spec: string,
  role: Character['role'],
): Character => ({
  id,
  guildId: G,
  memberId: id,
  name,
  class: cls,
  spec,
  role,
  alsoRoles: [],
  isMain: true,
});

const MEMBERS = ['aeryn', 'bram', 'cade', 'dara'].map(member);
const CHARACTERS = [
  character('aeryn', 'Aeryn', 'warrior', 'protection', 'tank'),
  character('bram', 'Bramble', 'priest', 'holy', 'healer'),
  character('cade', 'Cade', 'mage', 'frost', 'ranged'),
  character('dara', 'Dara', 'rogue', 'combat', 'melee'),
];

/** An export of one evening: Aeryn and Bramble in every snapshot, a pick-up for two. */
function nightExport(overrides: Partial<RaidExport> = {}): RaidExport {
  return {
    v: 1,
    kind: 'raid-export',
    exportedAt: 1_793_070_000,
    addonVersion: '0.1.0',
    exporter: 'Aeryn',
    attendance: [
      {
        at: 1_793_059_300,
        label: 'start',
        members: [
          { name: 'Aeryn', class: 'warrior', group: 1, online: true },
          { name: 'Bramble', class: 'priest', group: 1, online: true },
          { name: 'Doran-Stonemaul', class: 'rogue', group: 2, online: true },
        ],
      },
      {
        at: 1_793_062_900,
        label: 'Lucifron',
        members: [
          { name: 'Aeryn', class: 'warrior', group: 1, online: true },
          { name: 'Bramble', class: 'priest', group: 1, online: false },
          { name: 'Doran-Stonemaul', class: 'rogue', group: 2, online: true },
        ],
      },
      {
        at: 1_793_066_500,
        members: [
          { name: 'Aeryn', group: 1, online: true },
          { name: 'Bramble', group: 1, online: true },
        ],
      },
    ],
    loot: [
      { itemId: 16_800, looter: 'Bramble', at: 1_793_063_000, source: 'Lucifron' },
      { itemId: 17_011, looter: 'Doran-Stonemaul', at: 1_793_063_100, count: 2 },
    ],
    items: [{ itemId: 16_800, name: 'Arcanist Boots', quality: 4 }],
    ...overrides,
  };
}

const members = (...names: string[]) => names.map((name) => ({ name, group: 1, online: true }));

const encode = (payload: RaidExport) => {
  const encoded = encodeBridge(payload);
  if (!encoded.ok) throw new Error(encoded.error.message);
  return encoded.value;
};

describe('raid-export-check', () => {
  let clock: ReturnType<typeof fixedClock>;
  let registry: ReturnType<typeof testRegistry<RaidsDeps>>;
  let deps: ReturnType<typeof createMemoryRaidsDeps>;
  let raid: RaidEvent;
  const leader = makeCaller('leader', { memberId: 'leader-1' });
  const as = (memberId: string) => makeCaller('raider', { memberId });

  const run = (input: unknown, caller: Caller = leader) =>
    registry.execute({ name: 'raid-export-check', input, caller }, deps);
  const check = async (input: unknown): Promise<{ data: ExportCheck; reasoning?: string }> => {
    const result = await run(input);
    if (!result.success) throw new Error(JSON.stringify(result.error));
    return { data: result.data as ExportCheck, reasoning: result.reasoning };
  };
  const ok = async <T>(name: string, input: unknown, caller: Caller): Promise<T> => {
    const result = await registry.execute({ name, input, caller }, deps);
    if (!result.success) throw new Error(`${name} failed: ${JSON.stringify(result.error)}`);
    return result.data as T;
  };

  beforeEach(async () => {
    clock = fixedClock(RAID_START - 2 * DAY);
    registry = testRegistry<RaidsDeps>([...raidsCommands], clock);
    deps = createMemoryRaidsDeps(MEMBERS, CHARACTERS);
    raid = await ok<RaidEvent>(
      'raid-create',
      { name: 'Molten Core', instance: 'Molten Core', size: 10, startsAt: RAID_START },
      leader,
    );
    for (const [who, status] of [
      ['aeryn', 'accepted'],
      ['bram', 'accepted'],
      ['cade', 'accepted'],
      ['dara', 'declined'],
    ] as const) {
      await ok('signup-set', { eventId: raid.id, characterId: who, status }, as(who));
    }
  });

  it('is for raid leaders and officers', async () => {
    expect(await run({ exportString: encode(nightExport()) }, as('aeryn'))).toMatchObject({
      error: { code: 'COMMAND_NOT_FOUND' },
    });
  });

  it('refuses what is not an export, with the bridge format’s own codes and advice', async () => {
    expect(await run({ exportString: 'great raid everyone' })).toMatchObject({
      success: false,
      error: { code: 'NOT_A_BRIDGE_STRING', suggestion: expect.stringContaining('!VIN:') },
    });
    const importString = encodeBridge({
      v: 1,
      kind: 'raid-import',
      guildId: G,
      generatedAt: 1,
      raid: { eventId: raid.id, title: 'Molten Core', startsAt: 1 },
      roster: [],
      groups: [],
      loot: { methodId: 'unset', methodVersion: 1, configVersion: 0, mode: 'group' },
      candidates: [],
    });
    expect(importString.ok).toBe(true);
    expect(await run({ exportString: importString.ok ? importString.value : '' })).toMatchObject({
      error: {
        code: 'WRONG_KIND',
        suggestion: expect.stringContaining('export string into the website'),
      },
    });
  });

  it('matches the export to the raid the leader picks', async () => {
    const { data, reasoning } = await check({
      exportString: encode(nightExport()),
      eventId: raid.id,
    });
    expect(data.event).toMatchObject({ id: raid.id, name: 'Molten Core', status: 'open' });
    expect(data.eventSource).toBe('input');
    expect(data.snapshots).toEqual([
      { at: 1_793_059_300, label: 'start', present: 3, online: 3 },
      { at: 1_793_062_900, label: 'Lucifron', present: 3, online: 2 },
      { at: 1_793_066_500, label: null, present: 2, online: 2 },
    ]);
    const seen = (name: string, cls: string, snapshots: number, id: string | null) => ({
      name,
      class: cls,
      snapshots,
      characterId: id,
      memberId: id,
      status: id ? 'accepted' : null,
      matchedWithoutRealm: false,
    });
    expect(data.attendees).toEqual([
      seen('Aeryn', 'warrior', 3, 'aeryn'),
      seen('Bramble', 'priest', 3, 'bram'),
      seen('Doran-Stonemaul', 'rogue', 2, null),
    ]);
    expect(data.loot).toEqual([
      {
        itemId: 16_800,
        itemName: 'Arcanist Boots',
        looter: 'Bramble',
        characterId: 'bram',
        at: 1_793_063_000,
        count: 1,
        source: 'Lucifron',
      },
      {
        itemId: 17_011,
        itemName: null,
        looter: 'Doran-Stonemaul',
        characterId: null,
        at: 1_793_063_100,
        count: 2,
        source: null,
      },
    ]);
    expect(data.unknownNames).toEqual(['Doran-Stonemaul']);
    // Cade said yes and never showed; Dara declined, so she isn't missed.
    expect(data.absent).toEqual([
      { characterId: 'cade', characterName: 'Cade', status: 'accepted' },
    ]);
    expect(data.otherGuild).toBe(false);
    expect(data.declinedButSeen).toEqual([]);
    expect(data.warnings).toEqual([]);
    expect(reasoning).toBe(
      'Molten Core: 3 people over 3 snapshots, 2 drops; 1 not signed up, 1 expected but not seen',
    );
  });

  it('uses the raid the export names when the addon imported it in this guild', async () => {
    const { data } = await check({
      exportString: encode(nightExport({ guildId: G, eventId: raid.id })),
    });
    expect(data.event?.id).toBe(raid.id);
    expect(data.eventSource).toBe('export');
  });

  it('ignores a raid id from another guild and says so', async () => {
    const { data, reasoning } = await check({
      exportString: encode(nightExport({ guildId: 'g_other', eventId: raid.id })),
    });
    expect(data).toMatchObject({ event: null, eventSource: null, otherGuild: true, absent: [] });
    expect(data.warnings.map((w) => w.code)).toEqual(['OTHER_GUILD']);
    expect(data.unknownNames).toEqual([]);
    expect(reasoning).toMatch(/^No raid matched: 3 people/);
  });

  it('refuses a raid the leader names that does not exist', async () => {
    expect(await run({ exportString: encode(nightExport()), eventId: 'evt_nope' })).toMatchObject({
      error: { code: 'RAID_NOT_FOUND' },
    });
  });

  it('matches names in another case, and with a realm only when nobody else could be meant', async () => {
    const payload = nightExport({
      attendance: [{ at: AT_START, members: members('Aeryn-Stonemaul', 'bramble') }],
      loot: [],
    });
    const { data } = await check({ exportString: encode(payload), eventId: raid.id });
    expect(data.attendees.map((a) => [a.characterId, a.matchedWithoutRealm])).toEqual([
      ['aeryn', true],
      ['bram', false],
    ]);
  });

  it('does not lend a signup to a stranger from another realm', async () => {
    // The guild's Aeryn is there too, so Aeryn-Stonemaul is someone else.
    const both = nightExport({
      attendance: [{ at: AT_START, members: members('Aeryn', 'Aeryn-Stonemaul') }],
      loot: [{ itemId: 16_800, looter: 'Aeryn-Stonemaul', at: AT_START }],
    });
    const withPlain = (await check({ exportString: encode(both), eventId: raid.id })).data;
    expect(withPlain.attendees.map((a) => a.characterId)).toEqual(['aeryn', null]);
    expect(withPlain.loot[0]?.characterId).toBeNull();
    expect(withPlain.unknownNames).toEqual(['Aeryn-Stonemaul']);
    // Two Aeryns from two other realms: neither is ours for sure.
    const twoRealms = nightExport({
      attendance: [{ at: AT_START, members: members('Aeryn-Stonemaul', 'Aeryn-Bloodfen') }],
      loot: [],
    });
    const either = (await check({ exportString: encode(twoRealms), eventId: raid.id })).data;
    expect(either.attendees.map((a) => a.characterId)).toEqual([null, null]);
  });

  it('lists someone who declined but came, and does not miss them', async () => {
    const payload = nightExport({
      attendance: [{ at: AT_START, members: members('Aeryn', 'Bramble', 'Cade', 'Dara') }],
      loot: [],
    });
    const { data, reasoning } = await check({ exportString: encode(payload), eventId: raid.id });
    expect(data.declinedButSeen).toEqual(['Dara']);
    expect(data.unknownNames).toEqual([]);
    expect(data.absent).toEqual([]);
    expect(reasoning).toContain('1 declined but came');
  });

  it('lists the bench people who stood by, and keeps them out of the missing', async () => {
    const payload = nightExport({
      standby: [
        { characterId: 'c_fenna', name: 'Fenna', reason: 'standby' },
        { characterId: 'c_garrick', name: 'Garrick', reason: 'queued' },
      ],
    });
    const { data, reasoning } = await check({ exportString: encode(payload), eventId: raid.id });
    expect(data.standby).toEqual([
      { characterId: 'c_fenna', name: 'Fenna', reason: 'standby' },
      { characterId: 'c_garrick', name: 'Garrick', reason: 'queued' },
    ]);
    expect(reasoning).toContain('2 stood by');
    // An export from before the list has none.
    expect(
      (await check({ exportString: encode(nightExport()), eventId: raid.id })).data.standby,
    ).toEqual([]);
  });

  it('groups the boss attempts by boss: kills, wipes, time, and the first kill', async () => {
    const payload = nightExport({
      encounters: [
        {
          encounterId: 663,
          name: 'Lucifron',
          startedAt: 100,
          endedAt: 400,
          killed: false,
          size: 40,
        },
        {
          encounterId: 663,
          name: 'Lucifron',
          startedAt: 600,
          endedAt: 900,
          killed: true,
          size: 40,
        },
        { name: 'Magmadar', startedAt: 1000, endedAt: 1400, killed: false },
      ],
    });
    const { data, reasoning } = await check({ exportString: encode(payload), eventId: raid.id });
    expect(data.bosses).toEqual([
      {
        encounterId: 663,
        name: 'Lucifron',
        attempts: 2,
        kills: 1,
        wipes: 1,
        firstKilledAt: 900,
        seconds: 600,
      },
      {
        encounterId: null,
        name: 'Magmadar',
        attempts: 1,
        kills: 0,
        wipes: 1,
        firstKilledAt: null,
        seconds: 400,
      },
    ]);
    expect(reasoning).toContain('1 boss killed, 2 wipes');
    expect(
      (await check({ exportString: encode(nightExport()), eventId: raid.id })).data.bosses,
    ).toEqual([]);
  });

  it('does not count a benched signup as missing', async () => {
    const signups = await ok<Signup[]>('signup-list', { eventId: raid.id }, leader);
    const cade = signups.find((s) => s.characterId === 'cade');
    await ok('roster-bench', { signupId: cade?.id }, leader);
    const { data } = await check({ exportString: encode(nightExport()), eventId: raid.id });
    expect(data.absent).toEqual([]);
  });

  it('warns when the picked raid is not the one the addon made the export for', async () => {
    const { data, reasoning } = await check({
      exportString: encode(nightExport({ guildId: G, eventId: 'evt_other' })),
      eventId: raid.id,
    });
    expect(data.warnings).toEqual([
      {
        code: 'OTHER_RAID',
        message: 'The addon made this export for a different raid than Molten Core.',
      },
    ]);
    expect(reasoning).toMatch(/1 warning$/);
  });

  it('warns when no snapshot is near the raid’s start', async () => {
    const later = await ok<RaidEvent>(
      'raid-create',
      { name: 'Onyxia', instance: 'Onyxia’s Lair', size: 40, startsAt: RAID_START + 2 * DAY },
      leader,
    );
    const { data } = await check({ exportString: encode(nightExport()), eventId: later.id });
    expect(data.warnings).toEqual([
      {
        code: 'TIMES_APART',
        message: 'The export’s first snapshot is 2 days before Onyxia started.',
      },
    ]);
    const early = nightExport({
      attendance: [{ at: AT_START - 3 * 3600, label: 'start', members: members('Aeryn') }],
    });
    const { data: before } = await check({ exportString: encode(early), eventId: raid.id });
    expect(before.warnings.map((w) => w.message)).toEqual([
      'The export’s first snapshot is 3 hours before Molten Core started.',
    ]);
  });

  it('records nothing', async () => {
    const before = await ok('signup-list', { eventId: raid.id }, leader);
    const emitted = deps.events.emitted.length;
    await check({ exportString: encode(nightExport()), eventId: raid.id });
    expect(await ok('signup-list', { eventId: raid.id }, leader)).toEqual(before);
    expect(deps.events.emitted.length).toBe(emitted);
  });
});

describe('expectedSignups', () => {
  const signup = (characterId: string, over: Partial<Signup> = {}): Signup => ({
    id: `s-${characterId}`,
    guildId: G,
    eventId: 'evt',
    memberId: characterId,
    characterId,
    characterName: characterId,
    class: 'mage',
    spec: 'frost',
    role: 'ranged',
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
    ...over,
  });

  it('is everyone going with a spot before a roster is made', () => {
    const ids = expectedSignups([
      signup('yes'),
      signup('late', { status: 'late' }),
      signup('benched', { roster: 'benched' }),
      signup('maybe', { status: 'tentative' }),
      signup('no', { status: 'declined' }),
    ]).map((s) => s.characterId);
    expect(ids).toEqual(['yes', 'late']);
  });

  it('is the roster once there is one, as raid-complete counts it', () => {
    const ids = expectedSignups([
      signup('yes'),
      signup('in', { roster: 'rostered', group: 1 }),
      signup('maybe', { status: 'tentative', roster: 'rostered', group: 2 }),
    ]).map((s) => s.characterId);
    expect(ids).toEqual(['in', 'maybe']);
  });

  it('leaves nobody missing when there is no raid', () => {
    const check = checkExport(nightExport(), null, [signup('yes')], {
      guildId: G,
      eventSource: null,
    });
    expect(check.absent).toEqual([]);
  });
});

describe('raid-export-record', () => {
  let clock: ReturnType<typeof fixedClock>;
  let registry: ReturnType<typeof testRegistry<RaidsDeps>>;
  let deps: ReturnType<typeof createMemoryRaidsDeps>;
  let raid: RaidEvent;
  const officer = makeCaller('officer', { memberId: 'officer-1' });
  const leader = makeCaller('leader', { memberId: 'leader-1' });
  const as = (memberId: string) => makeCaller('raider', { memberId });

  const ok = async <T>(name: string, input: unknown, caller: Caller): Promise<T> => {
    const result = await registry.execute({ name, input, caller }, deps);
    if (!result.success) throw new Error(`${name} failed: ${JSON.stringify(result.error)}`);
    return result.data as T;
  };
  const record = (input: unknown, caller: Caller = officer) =>
    previewAndConfirm(registry, { name: 'raid-export-record', input, caller }, deps);
  const attendance = (eventId = raid.id) =>
    ok<{ record: RaidRecord | null; attendance: RaidAttendance[] }>(
      'attendance-list',
      { eventId },
      as('aeryn'),
    );
  const raidEvents = () => deps.events.emitted.filter((e) => e.type.startsWith('raid-'));

  beforeEach(async () => {
    clock = fixedClock(RAID_START - 2 * DAY);
    registry = testRegistry<RaidsDeps>([...raidsCommands], clock);
    deps = createMemoryRaidsDeps(MEMBERS, CHARACTERS);
    raid = await ok<RaidEvent>(
      'raid-create',
      { name: 'Molten Core', instance: 'Molten Core', size: 10, startsAt: RAID_START },
      leader,
    );
    for (const who of ['aeryn', 'bram', 'cade']) {
      await ok('signup-set', { eventId: raid.id, characterId: who, status: 'accepted' }, as(who));
    }
    clock.advance(2 * DAY + 6 * HOUR);
  });

  it('is for officers', async () => {
    expect(
      await registry.execute(
        {
          name: 'raid-export-record',
          input: { exportString: encode(nightExport()), eventId: raid.id },
          caller: leader,
        },
        deps,
      ),
    ).toMatchObject({ error: { code: 'COMMAND_NOT_FOUND' } });
  });

  it('previews the record without saving it', async () => {
    const preview = await registry.execute(
      {
        name: 'raid-export-record',
        input: { exportString: encode(nightExport()), eventId: raid.id },
        caller: officer,
      },
      deps,
    );
    expect(preview).toMatchObject({
      success: true,
      data: {
        confirmToken: expect.any(String),
        preview: {
          event: { id: raid.id, status: 'open' },
          replaces: null,
          completes: true,
          check: { unknownNames: ['Doran-Stonemaul'], absent: [{ characterId: 'cade' }] },
        },
      },
    });
    expect((await attendance()).record).toBeNull();
    expect(deps.raidLoot.drops.size).toBe(0);
    expect(raidEvents()).toEqual([]);
  });

  it('keeps a character’s realm on attendance: the game’s Name-Realm, else the signup’s', async () => {
    const bram = [...deps.raids.signups.values()].find((s) => s.characterId === 'bram')!;
    bram.characterRealm = 'Terenas';
    await record({ exportString: encode(nightExport()), eventId: raid.id });
    const people = (await attendance()).attendance;
    expect(people.map((p) => [p.name, p.characterRealm ?? null])).toEqual([
      ['Aeryn', null],
      ['Bramble', 'Terenas'],
      ['Doran-Stonemaul', 'Stonemaul'],
    ]);
    // No realm known: the row keeps its old shape.
    expect(people[0]).not.toHaveProperty('characterRealm');
  });

  it('records who was in any snapshot and what dropped, then completes the raid', async () => {
    const { result } = await record({ exportString: encode(nightExport()), eventId: raid.id });
    expect(result).toMatchObject({
      success: true,
      reasoning: 'Recorded Molten Core: 3 attended, 2 drops; completes Molten Core',
      data: { event: { status: 'completed' } },
    });

    const { record: saved, attendance: people } = await attendance();
    expect(saved).toMatchObject({
      guildId: G,
      eventId: raid.id,
      exporter: 'Aeryn',
      exportedAt: 1_793_070_000_000,
      snapshots: 3,
      attended: 3,
      drops: 2,
      recordedBy: 'officer-1',
    });
    expect(people.map((p) => [p.name, p.characterId, p.snapshots, p.labels])).toEqual([
      ['Aeryn', 'aeryn', 3, ['start', 'Lucifron']],
      ['Bramble', 'bram', 3, ['start', 'Lucifron']],
      ['Doran-Stonemaul', null, 2, ['start', 'Lucifron']],
    ]);
    expect(people[0]).toMatchObject({
      class: 'warrior',
      memberId: 'aeryn',
      firstSeenAt: 1_793_059_300_000,
      lastSeenAt: 1_793_066_500_000,
    });

    expect(deps.raidLoot.drops.get(`${G}/${raid.id}`)).toEqual([
      {
        itemId: 16_800,
        itemName: 'Arcanist Boots',
        count: 1,
        looter: 'Bramble',
        characterId: 'bram',
        memberId: 'bram',
        at: 1_793_063_000_000,
        source: 'Lucifron',
        lootMethodId: raid.lootMethodId,
        recordedAt: clock.now(),
      },
      expect.objectContaining({ itemId: 17_011, looter: 'Doran-Stonemaul', count: 2 }),
    ]);

    const attendees = [
      { memberId: 'aeryn', characterId: 'aeryn' },
      { memberId: 'bram', characterId: 'bram' },
    ];
    expect(raidEvents()).toEqual([
      {
        guildId: G,
        type: 'raid-completed',
        payload: { eventId: raid.id, scheduleId: null, startsAt: RAID_START, attendees },
      },
      {
        guildId: G,
        type: 'raid-recorded',
        payload: { eventId: raid.id, attendees, drops: 2, replaced: false },
      },
    ]);
  });

  it('counts a standby player seen under Name-Realm once', async () => {
    const payload = nightExport({
      attendance: [
        { at: 1_793_059_300, label: 'start', members: members('Aeryn', 'Cade-Stonemaul') },
      ],
      loot: [],
      items: [],
      standby: [{ characterId: 'cade', name: 'Cade', reason: 'benched' }],
    });
    await record({ exportString: encode(payload), eventId: raid.id });
    const rows = (await attendance()).attendance.filter((p) => p.characterId === 'cade');
    expect(rows.map((p) => [p.name, p.snapshots, p.stoodBy ?? false])).toEqual([
      ['Cade-Stonemaul', 1, false],
    ]);
  });

  it('credits who stood by as attending, matched to their signup, once each', async () => {
    const payload = nightExport({
      standby: [
        { characterId: 'cade', name: 'Cade', reason: 'benched' },
        { characterId: 'c_stranger', name: 'Stranger', reason: 'standby' },
        // Listed as standby but came in after all: one attendance, from the snapshots.
        { characterId: 'aeryn', name: 'Aeryn', reason: 'standby' },
      ],
    });
    const { result } = await record({ exportString: encode(payload), eventId: raid.id });
    expect(result.reasoning).toMatch(/^Recorded Molten Core: 5 attended/);

    const { attendance: people } = await attendance();
    expect(
      people.map((p) => [p.name, p.characterId, p.memberId, p.snapshots, p.stoodBy ?? false]),
    ).toEqual([
      ['Aeryn', 'aeryn', 'aeryn', 3, false],
      ['Bramble', 'bram', 'bram', 3, false],
      ['Cade', 'cade', 'cade', 0, true],
      ['Doran-Stonemaul', null, null, 2, false],
      ['Stranger', null, null, 0, true],
    ]);
    // Cade's credit reaches the raid's attendees like anyone who came.
    const completed = raidEvents().find((e) => e.type === 'raid-completed');
    expect(completed?.payload.attendees).toContainEqual({ memberId: 'cade', characterId: 'cade' });
  });

  it('uses the raid the export names when the officer names none', async () => {
    const { result } = await record({
      exportString: encode(nightExport({ guildId: G, eventId: raid.id })),
    });
    expect(result).toMatchObject({ success: true, data: { event: { id: raid.id } } });
  });

  it('changes nothing when the same export is pasted again', async () => {
    const exportString = encode(nightExport());
    await record({ exportString, eventId: raid.id });
    const before = await attendance();
    const emitted = deps.events.emitted.length;

    const { preview, result } = await record({ exportString, eventId: raid.id });
    expect(preview).toMatchObject({ data: { preview: { unchanged: true } } });
    expect(result).toMatchObject({
      success: true,
      data: { unchanged: true, record: before.record },
      reasoning: 'Molten Core already has this export recorded; nothing changed',
    });
    expect(await attendance()).toEqual(before);
    expect(deps.events.emitted).toHaveLength(emitted);
  });

  it('replaces the earlier record when a different export is confirmed', async () => {
    await record({ exportString: encode(nightExport()), eventId: raid.id });
    const later = nightExport({
      exportedAt: 1_793_071_000,
      attendance: [{ at: 1_793_066_500, label: 'end', members: members('Aeryn') }],
      loot: [],
    });
    const { preview, result } = await record({ exportString: encode(later), eventId: raid.id });
    expect(preview).toMatchObject({
      data: { preview: { replaces: { exporter: 'Aeryn', attended: 3 }, completes: false } },
    });
    expect(result).toMatchObject({
      success: true,
      reasoning: 'Recorded Molten Core: 1 attended, 0 drops; replaces the export recorded before',
    });
    const { attendance: people } = await attendance();
    expect(people.map((p) => p.name)).toEqual(['Aeryn']);
    expect(deps.raidLoot.drops.get(`${G}/${raid.id}`)).toEqual([]);
    expect(raidEvents().map((e) => e.type)).toEqual([
      'raid-completed',
      'raid-recorded',
      'raid-recorded',
    ]);
    expect(deps.events.emitted.at(-1)).toMatchObject({
      type: 'raid-recorded',
      payload: { replaced: true, drops: 0 },
    });
  });

  describe('loot council awards (loot-council plan, Part A)', () => {
    const award = (fields: Partial<NonNullable<RaidExport['awards']>[number]>) => ({
      itemId: 16_800,
      winner: 'Bramble',
      at: 1_793_063_060,
      source: 'rclc' as const,
      ref: '1793063060-1',
      verified: true,
      ...fields,
    });
    const withAwards = (overrides: Partial<RaidExport> = {}) =>
      nightExport({
        awards: [
          award({ response: 'Mainspec/Need', responseId: '1', votes: 3, boss: 'Lucifron' }),
          // Forever's "First Last": matched to the one attendee with that first name.
          award({ itemId: 17_011, winner: 'Cade Ashford', ref: '1793063160-2', verified: false }),
          award({
            itemId: 18_203,
            winner: 'Stranger',
            ref: '1793063260-3',
            verified: false,
            response: 'Disenchant',
            responseId: 'DISENCHANT',
            awardReason: true,
            note: 'Nobody needed it',
          }),
        ],
        attendance: [
          ...nightExport().attendance,
          { at: 1_793_067_000, label: 'end', members: members('Aeryn', 'Bramble', 'Cade') },
        ],
        ...overrides,
      });

    it('lists them in the check with each winner matched, and says how many are unverified', async () => {
      const check = await ok<ExportCheck>(
        'raid-export-check',
        { exportString: encode(withAwards()), eventId: raid.id },
        officer,
      );
      expect(check.awards.map((a) => [a.winner, a.characterId, a.verified])).toEqual([
        ['Bramble', 'bram', true],
        ['Cade Ashford', 'cade', false],
        ['Stranger', null, false],
      ]);
      expect(check.awards[0]).toMatchObject({ itemName: 'Arcanist Boots', votes: 3 });
      const result = await registry.execute(
        {
          name: 'raid-export-check',
          input: { exportString: encode(withAwards()), eventId: raid.id },
          caller: officer,
        },
        deps,
      );
      expect(result.reasoning).toContain('3 loot council awards (2 unverified)');
    });

    it('matches a winner through who they were in the raid, and never changes attendance', async () => {
      /** The check for one snapshot of `names`, with an award to each of `winners`. */
      const checkOf = (names: string[], winners: string[]) =>
        ok<ExportCheck>(
          'raid-export-check',
          {
            exportString: encode(
              nightExport({
                attendance: [{ at: 1_793_059_300, label: 'start', members: members(...names) }],
                loot: [],
                awards: winners.map((winner, i) => award({ winner, ref: `1793063060-${i}` })),
              }),
            ),
            eventId: raid.id,
          },
          officer,
        );
      const winners = async (names: string[], awarded: string[]) =>
        (await checkOf(names, awarded)).awards.map((a) => a.characterId);

      // A bare winner keeps the realm-written attendee matched to her signup, and matches her.
      const bare = await checkOf(['Aeryn-Stonemaul', 'Bramble'], ['Aeryn']);
      expect(bare.attendees.map((a) => [a.name, a.characterId])).toEqual([
        ['Aeryn-Stonemaul', 'aeryn'],
        ['Bramble', 'bram'],
      ]);
      expect(bare.awards[0]?.characterId).toBe('aeryn');
      // RCLootCouncil writing the realm for someone the game showed without it.
      expect(await winners(['Aeryn', 'Bramble'], ['Bramble-Stonemaul'])).toEqual(['bram']);
      // The same name on another realm is someone else.
      expect(await winners(['Aeryn-Stonemaul'], ['Aeryn-Doomhowl'])).toEqual([null]);
      // A "First Last" winner when two attendees share the first name: nobody.
      expect(await winners(['Cade', 'Cade-Doomhowl'], ['Cade Ashford'])).toEqual([null]);
    });

    it('records them for loot, unverified ones too, and a second paste replaces them', async () => {
      const { preview, result } = await record({
        exportString: encode(withAwards()),
        eventId: raid.id,
      });
      expect(preview.data).toMatchObject({ preview: { awards: [{ winner: 'Bramble' }, {}, {}] } });
      expect(result).toMatchObject({
        success: true,
        reasoning: expect.stringContaining('2 drops, 3 loot council awards (2 unverified)'),
      });
      const stored = deps.raidLoot.awards.get(`${G}/${raid.id}`) ?? [];
      expect(stored).toHaveLength(3);
      expect(stored[0]).toEqual({
        source: 'rclc',
        ref: '1793063060-1',
        itemId: 16_800,
        itemName: 'Arcanist Boots',
        winner: 'Bramble',
        characterId: 'bram',
        memberId: 'bram',
        awardedAt: 1_793_063_060_000,
        verified: true,
        response: 'Mainspec/Need',
        responseId: '1',
        awardReason: false,
        votes: 3,
        note: null,
        boss: 'Lucifron',
        recordedAt: clock.now(),
      });
      expect(stored[2]).toMatchObject({
        winner: 'Stranger',
        characterId: null,
        memberId: null,
        awardReason: true,
        responseId: 'DISENCHANT',
      });

      // A later export of the same night, without RCLootCouncil, leaves the raid with none.
      await record({
        exportString: encode(withAwards({ exportedAt: 1_793_071_000, awards: undefined })),
        eventId: raid.id,
      });
      expect(deps.raidLoot.awards.get(`${G}/${raid.id}`)).toEqual([]);
    });

    it('records an outside run’s export against the open event an officer made for it (LC9)', async () => {
      // A pick-up run in RCLootCouncil: the export names no guild or raid, and nobody signed up.
      const outside = await ok<RaidEvent>(
        'raid-create',
        {
          name: 'Pick-up MC',
          instance: 'Molten Core',
          size: 40,
          access: 'open',
          startsAt: RAID_START,
        },
        officer,
      );
      const { result } = await record({ exportString: encode(withAwards()), eventId: outside.id });
      expect(result).toMatchObject({
        success: true,
        data: { event: { id: outside.id, status: 'completed' } },
      });
      const stored = deps.raidLoot.awards.get(`${G}/${outside.id}`) ?? [];
      expect(stored.map((a) => [a.winner, a.characterId])).toEqual([
        ['Bramble', null],
        ['Cade Ashford', null],
        ['Stranger', null],
      ]);
    });
  });

  it('refuses an export it cannot place on a raid that happened', async () => {
    const run = async (input: unknown) => (await record(input)).result;
    expect(await run({ exportString: encode(nightExport()) })).toMatchObject({
      error: { code: 'RAID_NOT_MATCHED', suggestion: expect.stringContaining('eventId') },
    });
    expect(
      await run({ exportString: encode(nightExport({ attendance: [] })), eventId: raid.id }),
    ).toMatchObject({ error: { code: 'EXPORT_EMPTY' } });
    expect(await run({ exportString: encode(nightExport()), eventId: 'nope' })).toMatchObject({
      error: { code: 'RAID_NOT_FOUND' },
    });

    const next = await ok<RaidEvent>(
      'raid-create',
      { name: 'Onyxia', instance: 'Onyxia’s Lair', size: 40, startsAt: clock.now() + DAY },
      leader,
    );
    expect(await run({ exportString: encode(nightExport()), eventId: next.id })).toMatchObject({
      error: { code: 'RAID_NOT_STARTED' },
    });
    await previewAndConfirm(
      registry,
      { name: 'raid-cancel', input: { eventId: next.id }, caller: leader },
      deps,
    );
    clock.advance(2 * DAY);
    expect(await run({ exportString: encode(nightExport()), eventId: next.id })).toMatchObject({
      error: { code: 'RAID_CANCELLED' },
    });
  });

  it('shows attendance to recruits and up, empty until recorded', async () => {
    expect(await attendance()).toMatchObject({ record: null, attendance: [] });
    expect(
      await registry.execute(
        { name: 'attendance-list', input: { eventId: raid.id }, caller: makeCaller('member') },
        deps,
      ),
    ).toMatchObject({ error: { code: 'COMMAND_NOT_FOUND' } });
  });
});

describe('raid-export-record: boss kills (#221)', () => {
  /** Thu 10 Dec 2026, 20:00 New York: the second night the raids are open. */
  const NIGHT = Date.UTC(2026, 11, 11, 1);
  const S = NIGHT / 1000;
  const MIN = 60;
  let clock: ReturnType<typeof fixedClock>;
  let registry: ReturnType<typeof testRegistry<RaidsDeps>>;
  let deps: ReturnType<typeof createMemoryRaidsDeps>;
  let raid: RaidEvent;
  const officer = makeCaller('officer', { memberId: 'officer-1' });
  const leader = makeCaller('leader', { memberId: 'leader-1' });

  const ok = async <T>(name: string, input: unknown, caller: Caller): Promise<T> => {
    const result = await registry.execute({ name, input, caller }, deps);
    if (!result.success) throw new Error(`${name} failed: ${JSON.stringify(result.error)}`);
    return result.data as T;
  };
  const record = (exported: RaidExport, eventId = raid.id) =>
    previewAndConfirm(
      registry,
      {
        name: 'raid-export-record',
        input: { exportString: encode(exported), eventId },
        caller: officer,
      },
      deps,
    );
  /** A raid made a day before it starts, as a leader would have; the clock comes back after. */
  const raidAt = async (input: Record<string, unknown> & { startsAt: number }) => {
    const back = clock.now() - (input.startsAt - DAY);
    clock.advance(-back);
    const made = await ok<RaidEvent>('raid-create', input, leader);
    clock.advance(back);
    return made;
  };
  const savedRecord = async (eventId = raid.id) =>
    (
      await ok<{ record: RaidRecord }>(
        'attendance-list',
        { eventId },
        makeCaller('raider', { memberId: 'aeryn' }),
      )
    ).record;
  const attempt = (name: string, from: number, minutes: number, killed: boolean) => ({
    name,
    startedAt: S + from * MIN,
    endedAt: S + (from + minutes) * MIN,
    killed,
    size: 10,
  });
  /**
   * Barrow Deeps: a wipe then a kill on Chillhowl, Tangleclaw down, two Khalith wipes, and a
   * kill the ledger has no boss for.
   */
  const barrowNight = (overrides: Partial<RaidExport> = {}): RaidExport =>
    nightExport({
      exportedAt: S + 4 * 60 * MIN,
      attendance: [{ at: S + MIN, label: 'start', members: members('Aeryn', 'Bramble') }],
      loot: [],
      encounters: [
        attempt('Chillhowl', 10, 4, false),
        attempt('Chillhowl', 20, 5, true),
        attempt('Elder Tangleclaw', 40, 6, true),
        attempt('Khalith the Dreadspinner', 60, 3, false),
        attempt('Khalith the Dreadspinner', 70, 2, false),
        attempt('Gloomfang', 90, 4, true),
      ],
      ...overrides,
    });
  const outcomes = (result: { data?: unknown }) =>
    (result.data as { ledger: { name: string; outcome: string }[] }).ledger.map((k) => [
      k.name,
      k.outcome,
    ]);

  beforeEach(async () => {
    clock = fixedClock(NIGHT - DAY);
    registry = testRegistry<RaidsDeps>([...raidsCommands], clock);
    deps = createMemoryRaidsDeps(MEMBERS, CHARACTERS);
    raid = await ok<RaidEvent>(
      'raid-create',
      { name: 'Barrow Deeps', instance: 'Barrow Deeps', size: 10, startsAt: NIGHT },
      leader,
    );
    clock.advance(DAY + 5 * HOUR);
  });

  it('previews which kills go on the ledger and which matched no boss', async () => {
    // The preview alone, without confirming.
    const preview = await registry.execute(
      {
        name: 'raid-export-record',
        input: { exportString: encode(barrowNight()), eventId: raid.id },
        caller: officer,
      },
      deps,
    );
    expect(preview).toMatchObject({
      data: {
        preview: {
          kills: [
            {
              name: 'Chillhowl',
              encounterId: null,
              killedAt: (S + 25 * MIN) * 1000,
              raidId: 'barrow-deeps',
              bossId: 'chillhowl',
            },
            { name: 'Elder Tangleclaw', raidId: 'barrow-deeps', bossId: 'elder-tangleclaw' },
            { name: 'Gloomfang', raidId: null, bossId: null },
          ],
        },
      },
    });
    expect(deps.raidProgress.kills).toEqual([]);
  });

  it('records each first kill once, as the officer, and keeps the night in sum', async () => {
    const { result } = await record(barrowNight());
    expect(result).toMatchObject({
      success: true,
      reasoning:
        'Recorded Barrow Deeps: 2 attended, 0 drops; completes Barrow Deeps; ' +
        '2 first kills on the ledger; 1 kill matched no boss (Gloomfang)',
    });
    expect(outcomes(result)).toEqual([
      ['Chillhowl', 'first'],
      ['Elder Tangleclaw', 'first'],
      ['Gloomfang', 'unmatched'],
    ]);
    expect(deps.raidProgress.kills).toEqual([
      {
        caller: officer,
        raidId: 'barrow-deeps',
        bossId: 'chillhowl',
        killedAt: (S + 25 * MIN) * 1000,
        note: 'From the addon export for Barrow Deeps',
      },
      expect.objectContaining({ bossId: 'elder-tangleclaw', killedAt: (S + 46 * MIN) * 1000 }),
    ]);
    // Gloomfang isn't a Barrow Deeps boss, so it doesn't count toward 2/9; the ledger says so.
    expect((await savedRecord())!.bosses).toEqual({
      killed: 2,
      total: 9,
      wipes: 3,
      firstPullAt: (S + 10 * MIN) * 1000,
      lastEndAt: (S + 94 * MIN) * 1000,
    });
  });

  describe('editing a typed raid or schedule (#703)', () => {
    const barrow = { name: 'Thursday', raidTypeId: 'barrow-deeps' };
    const ony = { instance: "Onyxia's Lair", size: 40 };
    const scheduleInput = {
      ...barrow,
      weekdays: ['thu'],
      time: '20:00',
      timeZone: 'America/New_York',
    };
    const recordOnyxia = async (event: RaidEvent) => {
      await record(barrowNight({ encounters: [attempt('Onyxia', 10, 4, true)] }), event.id);
      expect((await savedRecord(event.id)).bosses).toMatchObject({ killed: 1, total: 1 });
    };

    it('counts Onyxia after changing the instance by hand', async () => {
      const typed = await raidAt({ ...barrow, startsAt: NIGHT });
      const edited = await ok<RaidEvent>('raid-update', { eventId: typed.id, ...ony }, leader);
      await recordOnyxia(edited);
      expect(edited.raidTypeId).toBeNull();
    });

    it('counts Onyxia in the raid made by an edited schedule', async () => {
      clock.advance(-2 * DAY);
      const { id } = await ok<{ id: string }>('schedule-create', scheduleInput, leader);
      const edited = await ok<{ raidTypeId: string | null }>(
        'schedule-update',
        { scheduleId: id, ...ony },
        leader,
      );
      const [first] = await deps.raids.listEvents(G, { scheduleId: id });
      expect(first?.startsAt).toBe(NIGHT);
      clock.advance(2 * DAY);
      await recordOnyxia(first!);
      expect(edited.raidTypeId).toBeNull();
      expect(first?.raidTypeId).toBeNull();
    });

    it('drops an unsent type notice even without a split or size change', async () => {
      const eventId = raid.id;
      const typed = await ok<RaidEvent>('raid-update', { eventId, ...barrow }, leader);
      expect(typed.raidTypeChange?.raidTypeId).toBe(barrow.raidTypeId);
      const edited = await ok<RaidEvent>(
        'raid-update',
        { eventId, instance: ony.instance },
        leader,
      );
      expect(edited.raidTypeChange).toBeNull();
      expect(edited.raidTypeId).toBeNull();
    });

    it.each([
      { notes: 'Bring potions' },
      { size: 20 },
      { instance: 'Barrow Deeps' },
      { instance: 'barrow  deeps' },
    ])('keeps the raid and schedule type for %o', async (edit) => {
      const typed = await raidAt({ ...barrow, startsAt: NIGHT });
      const schedule = await ok<{ id: string }>('schedule-create', scheduleInput, leader);
      expect(await ok('raid-update', { eventId: typed.id, ...edit }, leader)).toMatchObject({
        raidTypeId: barrow.raidTypeId,
      });
      expect(
        await ok('schedule-update', { scheduleId: schedule.id, ...edit }, leader),
      ).toMatchObject({ raidTypeId: barrow.raidTypeId });
    });

    it('keeps the raw count for an unknown boss after the edit', async () => {
      const typed = await raidAt({ ...barrow, startsAt: NIGHT });
      await ok('raid-update', { eventId: typed.id, ...ony }, leader);
      await record(barrowNight({ encounters: [attempt('Gloomfang', 10, 4, true)] }), typed.id);
      expect((await savedRecord(typed.id)).bosses).toMatchObject({ killed: 1, total: null });
    });

    it('counts the explicitly chosen type over a typed instance', async () => {
      const edited = await ok<RaidEvent>(
        'raid-update',
        { eventId: raid.id, instance: 'Other', raidTypeId: 'onyxias-lair' },
        leader,
      );
      expect(edited.raidTypeId).toBe('onyxias-lair');
      await recordOnyxia(edited);
    });
  });

  it('counts bosses from both raid parts and excludes encounters outside them', async () => {
    const both = await raidAt({
      name: 'Two raids',
      startsAt: NIGHT,
      instance: 'Two raids',
      size: 40,
      parts: [{ raidTypeId: 'onyxias-lair' }, { raidTypeId: 'barrow-deeps' }],
    });
    const payload = barrowNight({
      encounters: [
        attempt('Onyxia', 10, 4, true),
        attempt('Chillhowl', 20, 3, false),
        attempt('Chillhowl', 30, 5, true),
        attempt('Gloomfang', 40, 4, true),
        attempt('Bandalar', 50, 4, true), // Hyjal Summit isn't part of this night.
      ],
    });
    await record(payload, both.id);
    expect((await savedRecord(both.id)).bosses).toMatchObject({ killed: 2, total: 10, wipes: 1 });
  });

  it('keeps the raw kill count when no boss names match a typed raid', async () => {
    const typed = await raidAt({
      name: 'Barrow Deeps',
      startsAt: NIGHT,
      raidTypeId: 'barrow-deeps',
      instance: 'Barrow Deeps',
      size: 10,
    });
    expect(typed.raidTypeId).toBe('barrow-deeps');
    await record(barrowNight({ encounters: [attempt('Gloomfang', 10, 4, true)] }), typed.id);
    expect((await savedRecord(typed.id)).bosses).toMatchObject({ killed: 1, total: null });
  });

  it('a second paste, or a later export of the same night, adds no kills', async () => {
    await record(barrowNight());
    const again = await record(barrowNight());
    expect(again.result).toMatchObject({ data: { unchanged: true } });
    expect(deps.raidProgress.kills).toHaveLength(2);

    const { result } = await record(barrowNight({ exportedAt: S + 5 * 60 * MIN }));
    expect(outcomes(result).map(([, outcome]) => outcome)).toEqual([
      'duplicate',
      'duplicate',
      'unmatched',
    ]);
    expect(result.reasoning).toBe(
      'Recorded Barrow Deeps: 2 attended, 0 drops; replaces the export recorded before; ' +
        '1 kill matched no boss (Gloomfang)',
    );
    expect(deps.raidProgress.kills).toHaveLength(2);
  });

  it('says when kill-record turns a kill down, and still records the raid', async () => {
    // A night before the raids open (the Forever spike, say): progress refuses the kill.
    const spike = Date.UTC(2026, 10, 5, 1);
    const early = await raidAt({
      name: 'Spike night',
      instance: 'Barrow Deeps',
      size: 10,
      startsAt: spike,
    });
    const at = spike / 1000;
    const { result } = await record(
      nightExport({
        exportedAt: at + 3600,
        attendance: [{ at: at + 60, label: 'start', members: members('Aeryn') }],
        loot: [],
        encounters: [{ name: 'Chillhowl', startedAt: at + 600, endedAt: at + 900, killed: true }],
      }),
      early.id,
    );
    expect(result).toMatchObject({
      success: true,
      reasoning:
        'Recorded Spike night: 1 attended, 0 drops; completes Spike night; ' +
        '1 kill not recorded (Chillhowl: Forever’s raids opened December 9, 2026)',
      data: { event: { status: 'completed' }, ledger: [{ outcome: 'refused' }] },
    });
  });

  it('puts nothing on the ledger for a dungeon, or for an export without attempts', async () => {
    const dungeon = await raidAt({
      name: 'Barrow run',
      instance: 'Barrow Deeps',
      kind: 'dungeon',
      size: 5,
      startsAt: NIGHT,
    });
    const { result } = await record(barrowNight(), dungeon.id);
    expect(result).toMatchObject({ success: true, data: { ledger: [] } });
    expect(deps.raidProgress.kills).toEqual([]);
    // Its record still counts the night's bosses for the summary.
    expect((await savedRecord(dungeon.id))!.bosses).toMatchObject({ killed: 2, wipes: 3 });

    const { result: plain } = await record(barrowNight({ encounters: undefined }));
    expect(plain).toMatchObject({ success: true, data: { ledger: [] } });
    expect((await savedRecord())!.bosses).toBeNull();
  });
});

describe('raid-export-check / raid-export-record on a split raid (#418)', () => {
  let clock: ReturnType<typeof fixedClock>;
  let registry: ReturnType<typeof testRegistry<RaidsDeps>>;
  let deps: ReturnType<typeof createMemoryRaidsDeps>;
  let raid: RaidEvent;
  const officer = makeCaller('officer', { memberId: 'officer-1' });
  const leader = makeCaller('leader', { memberId: 'leader-1' });
  const as = (memberId: string) => makeCaller('raider', { memberId });

  const ok = async <T>(name: string, input: unknown, caller: Caller = leader): Promise<T> => {
    const result = await registry.execute({ name, input, caller }, deps);
    if (!result.success) throw new Error(`${name} failed: ${JSON.stringify(result.error)}`);
    return result.data as T;
  };
  const record = (input: unknown) =>
    previewAndConfirm(registry, { name: 'raid-export-record', input, caller: officer }, deps);
  const check = (input: unknown) =>
    registry.execute({ name: 'raid-export-check', input, caller: officer }, deps);

  const seatSignup = (id: string, characterName: string, group: number): Signup => ({
    id,
    guildId: G,
    eventId: raid.id,
    memberId: id,
    characterId: id,
    characterName,
    class: 'warrior',
    spec: 'protection',
    role: 'tank',
    alsoRoles: [],
    status: 'accepted',
    lateMinutes: null,
    note: null,
    signedUpAt: 0,
    updatedAt: 0,
    updatedBy: null,
    roster: 'rostered',
    group,
    queued: false,
    promotedAt: null,
  });

  /** One sub-raid's export: one attendee, no loot. */
  const subRaidExport = (exporter: string, attendee: string): RaidExport => ({
    v: 1,
    kind: 'raid-export',
    exportedAt: AT_START + 600,
    addonVersion: '0.1.0',
    exporter,
    attendance: [{ at: AT_START + 60, label: 'start', members: members(attendee) }],
    loot: [],
    items: [],
  });

  beforeEach(async () => {
    clock = fixedClock(RAID_START - 2 * DAY);
    registry = testRegistry<RaidsDeps>([...raidsCommands], clock);
    deps = createMemoryRaidsDeps(MEMBERS, CHARACTERS);
    raid = await ok<RaidEvent>('raid-create', {
      name: 'Hyjal Summit',
      instance: 'Hyjal Summit',
      size: 20,
      startsAt: RAID_START,
    });
    await ok('raid-split', { eventId: raid.id, subRaidCount: 2 });
    // groupsPerSubRaid(20, 2) = 2: sub-raid 1 is groups 1-2, sub-raid 2 is groups 3-4.
    deps.raids.signups.set('aeryn', seatSignup('aeryn', 'Aeryn', 1));
    deps.raids.signups.set('bram', seatSignup('bram', 'Bramble', 2));
    deps.raids.signups.set('cade', seatSignup('cade', 'Cade', 3));
    deps.raids.signups.set('dara', seatSignup('dara', 'Dara', 4));
    clock.advance(2 * DAY + 6 * HOUR);
  });

  it('raid-export-check requires subRaid once the raid is split', async () => {
    expect(
      await check({ exportString: encode(subRaidExport('Aeryn', 'Aeryn')), eventId: raid.id }),
    ).toMatchObject({ error: { code: 'SUBRAID_REQUIRED' } });
    expect(
      await check({
        exportString: encode(subRaidExport('Aeryn', 'Aeryn')),
        eventId: raid.id,
        subRaid: 3,
      }),
    ).toMatchObject({ error: { code: 'SUBRAID_NOT_FOUND' } });
  });

  it.each([
    ['raid-convert', { raidTypeId: 'barrow-deeps' }],
    ['raid-update', { size: 10 }],
  ])('needs no subRaid once %s makes it one raid again (#620)', async (name, change) => {
    await ok(name, { eventId: raid.id, ...change });
    const input = { exportString: encode(subRaidExport('Aeryn', 'Aeryn')), eventId: raid.id };
    expect(await check(input)).toMatchObject({ success: true });
    expect((await record(input)).result).toMatchObject({
      success: true,
      data: { event: { status: 'completed' } },
    });
  });

  it('checks a sub-raid’s export against only its own roster', async () => {
    const result = await check({
      exportString: encode(subRaidExport('Aeryn', 'Aeryn')),
      eventId: raid.id,
      subRaid: 1,
    });
    expect(result).toMatchObject({
      success: true,
      data: { absent: [{ characterId: 'bram' }] }, // Bramble (sub-raid 1) missing; Cade/Dara aren't expected here.
    });
  });

  it('records each sub-raid separately, completing the event only once both are in', async () => {
    const first = await record({
      exportString: encode(subRaidExport('Aeryn', 'Aeryn')),
      eventId: raid.id,
      subRaid: 1,
    });
    expect(first.result).toMatchObject({
      success: true,
      reasoning: 'Recorded Hyjal Summit (Raid 1 of 2): 1 attended, 0 drops',
      data: { event: { status: 'open' } },
    });

    const second = await record({
      exportString: encode(subRaidExport('Cade', 'Cade')),
      eventId: raid.id,
      subRaid: 2,
    });
    expect(second.result).toMatchObject({
      success: true,
      reasoning: 'Recorded Hyjal Summit (Raid 2 of 2): 1 attended, 0 drops; completes Hyjal Summit',
      data: { event: { status: 'completed' } },
    });

    const records = await ok<{ records: RaidRecord[]; attendance: RaidAttendance[] }>(
      'attendance-list',
      { eventId: raid.id },
      as('aeryn'),
    );
    expect(records.records.map((r) => r.subRaid)).toEqual([1, 2]);
    expect(records.attendance.map((a) => a.name).sort()).toEqual(['Aeryn', 'Cade']);
  });

  it('hands loot each sub-raid’s drops on their own, so recording one keeps the other’s (#430)', async () => {
    const withLoot = (exporter: string, itemId: number): RaidExport => ({
      ...subRaidExport(exporter, exporter),
      loot: [{ itemId, looter: exporter, at: AT_START + 120 }],
    });
    await record({ exportString: encode(withLoot('Aeryn', 101)), eventId: raid.id, subRaid: 1 });
    await record({ exportString: encode(withLoot('Cade', 202)), eventId: raid.id, subRaid: 2 });
    expect(deps.raidLoot.drops.get(`${G}/${raid.id}/1`)?.map((d) => d.itemId)).toEqual([101]);
    expect(deps.raidLoot.drops.get(`${G}/${raid.id}/2`)?.map((d) => d.itemId)).toEqual([202]);
    expect(deps.raidLoot.drops.has(`${G}/${raid.id}`)).toBe(false);
  });

  it('is for officers, and refuses a subRaid past the split', async () => {
    expect(
      await registry.execute(
        {
          name: 'raid-export-record',
          input: {
            exportString: encode(subRaidExport('Aeryn', 'Aeryn')),
            eventId: raid.id,
            subRaid: 9,
          },
          caller: officer,
        },
        deps,
      ),
    ).toMatchObject({ error: { code: 'SUBRAID_NOT_FOUND' } });
  });
});
