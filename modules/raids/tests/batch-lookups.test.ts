// Query-count and parity regression tests for raid suggestion and roster commands (#595).
import type { Caller } from '@vintage/guild-kit';
import type { Character, GuildRank, Member } from '@vintage/identity/contract';
import { fixedClock, makeCaller, TEST_GUILD_ID, testRegistry } from '@vintage/testing';
import { describe, expect, it } from 'vitest';
import { raidsCommands } from '../src/commands';
import {
  draftEventGroups,
  type RaidEvent,
  type Signup,
  type SignupGuess,
  solveEventComp,
} from '../src/contract';
import type { RaidsDeps } from '../src/store';
import { createMemoryRaidsDeps } from '../src/testing';

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const G = TEST_GUILD_ID;

const RANKS: GuildRank[] = ['officer', 'raid-leader', 'raider', 'recruit', 'flex-raider', 'member'];
const ROSTER_TEMPLATES: {
  cls: Character['class'];
  spec: string;
  role: Character['role'];
}[] = [
  { cls: 'warrior', spec: 'protection', role: 'tank' },
  { cls: 'paladin', spec: 'holy', role: 'healer' },
  { cls: 'priest', spec: 'holy', role: 'healer' },
  { cls: 'shaman', spec: 'restoration', role: 'healer' },
  { cls: 'druid', spec: 'restoration', role: 'healer' },
  { cls: 'rogue', spec: 'combat', role: 'melee' },
  { cls: 'warrior', spec: 'fury', role: 'melee' },
  { cls: 'mage', spec: 'frost', role: 'ranged' },
  { cls: 'warlock', spec: 'destruction', role: 'ranged' },
  { cls: 'hunter', spec: 'marksmanship', role: 'ranged' },
];

const tierForRank = (rank: GuildRank | null): Member['tier'] =>
  rank === 'officer' ? 'officer' : rank === 'raid-leader' ? 'leader' : 'raider';

function makeMember(i: number, guildId = G, rankOverride?: GuildRank | null): Member {
  const rank = rankOverride === undefined ? RANKS[i % RANKS.length]! : rankOverride;
  return {
    id: `m-${i}`,
    guildId,
    discordId: `d-${i}`,
    displayName: `Member ${i}`,
    roleIds: [],
    inServer: true,
    rank,
    tier: tierForRank(rank),
    prefs: { dmOptOut: false },
    syncedAt: 0,
    rankSince: null,
  };
}

function makeCharacter(i: number, isMain = true): Character {
  const tpl = ROSTER_TEMPLATES[i % ROSTER_TEMPLATES.length]!;
  return {
    id: `c-${i}`,
    guildId: G,
    memberId: `m-${i}`,
    name: `Hero${i}`,
    class: tpl.cls,
    spec: tpl.spec,
    role: tpl.role,
    alsoRoles: [],
    isMain,
  };
}

const makeFrostMage = (i: number): Character => ({
  id: `c-${i}`,
  guildId: G,
  memberId: `m-${i}`,
  name: `Hero${i}`,
  class: 'mage',
  spec: 'frost',
  role: 'ranged',
  alsoRoles: [],
  isMain: true,
});

function spyObject<T extends object>(target: T): { proxy: T; calls: Record<string, number> } {
  const calls: Record<string, number> = {};
  const proxy = new Proxy(target, {
    get(obj, prop, receiver) {
      const value = Reflect.get(obj, prop, receiver);
      if (typeof value === 'function' && typeof prop === 'string') {
        return (...args: unknown[]) => {
          calls[prop] = (calls[prop] ?? 0) + 1;
          return (value as (...a: unknown[]) => unknown).apply(obj, args);
        };
      }
      return value;
    },
  });
  return { proxy, calls };
}

function resetCounts(counts: Record<string, number>) {
  for (const key of Object.keys(counts)) delete counts[key];
}

function memberLookupCount(calls: Record<string, number>): number {
  return (calls.getMember ?? 0) + (calls.getMembers ?? 0) + (calls.listMembers ?? 0);
}

function eventLookupCount(calls: Record<string, number>): number {
  return (calls.getEvent ?? 0) + (calls.getEvents ?? 0) + (calls.listEvents ?? 0);
}

async function setupFortySignupRaid(signupCount = 40) {
  const clock = fixedClock(Date.parse('2026-12-15T18:00:00Z'));
  const members = Array.from({ length: signupCount + 10 }, (_, i) => makeMember(i));
  const characters = Array.from({ length: signupCount + 10 }, (_, i) => makeCharacter(i));
  const baseDeps = createMemoryRaidsDeps(members, characters);
  const memberSpy = spyObject(baseDeps.members);
  const raidSpy = spyObject(baseDeps.raids);
  const deps: RaidsDeps = {
    ...baseDeps,
    members: memberSpy.proxy,
    raids: raidSpy.proxy,
  };
  const registry = testRegistry<RaidsDeps>(raidsCommands, clock);
  const leader = makeCaller('leader', { memberId: 'm-1' });
  const raider = makeCaller('raider', { memberId: 'm-2' });

  const created = await registry.execute(
    {
      name: 'raid-create',
      input: {
        name: 'Molten Core',
        instance: 'Molten Core',
        size: 40,
        startsAt: clock.now() + 2 * DAY,
      },
      caller: leader,
    },
    deps,
  );
  if (!created.success) throw new Error(JSON.stringify(created.error));
  const event = created.data as RaidEvent;

  for (let i = 0; i < signupCount; i++) {
    clock.advance(1000);
    const res = await registry.execute(
      {
        name: 'signup-set',
        input: {
          eventId: event.id,
          characterId: `c-${i}`,
          status: 'accepted',
        },
        caller: leader,
      },
      deps,
    );
    if (!res.success) throw new Error(JSON.stringify(res.error));
  }

  resetCounts(memberSpy.calls);
  resetCounts(raidSpy.calls);

  return { clock, deps, baseDeps, memberSpy, raidSpy, registry, leader, raider, event, members };
}

function makeHistoryEventInput(
  startsAt: number,
  opts: { scheduleId: string; name: string; instance: string; status: RaidEvent['status'] },
): Omit<RaidEvent, 'id'> {
  return {
    guildId: G,
    scheduleId: opts.scheduleId,
    name: opts.name,
    instance: opts.instance,
    kind: 'raid',
    access: 'guild',
    size: 40,
    startsAt,
    durationMinutes: 180,
    status: opts.status,
    roleTargets: null,
    lootMethodId: null,
    notes: null,
    rosterApprovedAt: null,
    rosterApprovedBy: null,
    configVersion: 1,
  };
}

async function seedHistoryRaids(
  raids: ReturnType<typeof createMemoryRaidsDeps>['raids'],
  now: number,
  memberId: string,
  alt1: Character,
  alt2: Character,
  count: number,
) {
  for (let i = 0; i < count; i++) {
    const isMc = i % 2 === 0;
    const pastEvent = await raids.insertEvent(
      makeHistoryEventInput(now - (count - i) * DAY, {
        scheduleId: isMc ? 'sched-mc' : 'sched-bwl',
        name: isMc ? `MC #${i}` : `BWL #${i}`,
        instance: isMc ? 'Molten Core' : 'Blackwing Lair',
        status: 'completed',
      }),
    );
    const chosen = isMc ? alt1 : alt2;
    await raids.insertSignup({
      guildId: G,
      eventId: pastEvent.id,
      memberId,
      characterId: chosen.id,
      characterName: chosen.name,
      class: chosen.class,
      spec: chosen.spec,
      role: chosen.role,
      alsoRoles: [],
      status: 'accepted',
      lateMinutes: null,
      note: null,
      signedUpAt: pastEvent.startsAt - HOUR,
      updatedAt: pastEvent.startsAt - HOUR,
      updatedBy: memberId,
      roster: 'rostered',
      group: 1,
      queued: false,
      promotedAt: null,
    } satisfies Omit<Signup, 'id'>);
  }
}

function assertApprovedGroupsMatch(
  signups: readonly Signup[],
  expectedGroupById: ReadonlyMap<string, number>,
) {
  for (const s of signups) {
    const expectedGroup = expectedGroupById.get(s.id) ?? null;
    if (expectedGroup !== null) {
      expect(s.roster).toBe('rostered');
      expect(s.group).toBe(expectedGroup);
    } else {
      expect(s.roster).toBe('benched');
      expect(s.group).toBeNull();
    }
  }
}

function makeTwoAlts(memberId: string): [Character, Character] {
  return [
    {
      id: 'c-alt1',
      guildId: G,
      memberId,
      name: 'Alpha',
      class: 'mage',
      spec: 'frost',
      role: 'ranged',
      alsoRoles: [],
      isMain: false,
    },
    {
      id: 'c-alt2',
      guildId: G,
      memberId,
      name: 'Beta',
      class: 'rogue',
      spec: 'combat',
      role: 'melee',
      alsoRoles: [],
      isMain: false,
    },
  ];
}

describe('batched member and event lookups (#595)', () => {
  it('comp-suggest loads 40 signed-up members in one lookup', async () => {
    const { deps, memberSpy, raidSpy, registry, raider, event } = await setupFortySignupRaid(40);

    const res = await registry.execute(
      { name: 'comp-suggest', input: { eventId: event.id }, caller: raider },
      deps,
    );
    expect(res.success).toBe(true);
    expect((res.data as { counts: { selected: number } }).counts.selected).toBe(40);
    expect(memberLookupCount(memberSpy.calls)).toBe(1);
    expect(memberSpy.calls.getMember ?? 0).toBe(0);
    expect(memberSpy.calls.getMembers ?? 0).toBe(1);
    expect(raidSpy.calls.getEvent ?? 0).toBe(1);
    expect(raidSpy.calls.listSignups ?? 0).toBe(1);
  });

  it('roster-draft loads 40 signed-up members in one lookup', async () => {
    const { deps, memberSpy, raidSpy, registry, leader, event } = await setupFortySignupRaid(40);

    const res = await registry.execute(
      { name: 'roster-draft', input: { eventId: event.id }, caller: leader },
      deps,
    );
    expect(res.success).toBe(true);
    expect((res.data as { seated: number }).seated).toBe(40);
    expect(memberLookupCount(memberSpy.calls)).toBe(1);
    expect(memberSpy.calls.getMember ?? 0).toBe(0);
    expect(memberSpy.calls.getMembers ?? 0).toBe(1);
    expect(raidSpy.calls.getEvent ?? 0).toBe(1);
    expect(raidSpy.calls.listSignups ?? 0).toBe(1);
  });

  it('roster-approve loads 40 signed-up members in one lookup when materializing seats', async () => {
    const { deps, memberSpy, raidSpy, registry, leader, event } = await setupFortySignupRaid(40);

    const res = await registry.execute(
      { name: 'roster-approve', input: { eventId: event.id }, caller: leader },
      deps,
    );
    expect(res.success).toBe(true);
    expect(memberLookupCount(memberSpy.calls)).toBe(1);
    expect(memberSpy.calls.getMember ?? 0).toBe(0);
    expect(memberSpy.calls.getMembers ?? 0).toBe(1);
    expect(raidSpy.calls.getEvent ?? 0).toBe(1);
    expect(raidSpy.calls.listSignups ?? 0).toBe(1);
  });

  it('skips member lookups when a raid has zero signups', async () => {
    const { deps, memberSpy, registry, leader, raider, event } = await setupFortySignupRaid(0);

    expect(
      (
        await registry.execute(
          { name: 'comp-suggest', input: { eventId: event.id }, caller: raider },
          deps,
        )
      ).success,
    ).toBe(true);
    expect(
      (
        await registry.execute(
          { name: 'roster-draft', input: { eventId: event.id }, caller: leader },
          deps,
        )
      ).success,
    ).toBe(true);
    expect(
      (
        await registry.execute(
          { name: 'roster-approve', input: { eventId: event.id }, caller: leader },
          deps,
        )
      ).success,
    ).toBe(true);
    expect(memberLookupCount(memberSpy.calls)).toBe(0);
  });

  it('preserves exact rank priority, missing-member null fallback, and guild isolation on overflow', async () => {
    const clock = fixedClock(Date.parse('2026-12-15T18:00:00Z'));
    // 44 same-guild members + 1 other-guild officer (must not leak rank) + 1 signup with no member row.
    // All 46 play the same crowded spec so rank priority alone decides the 40 seated vs 6 benched.
    const sameGuildMembers = Array.from({ length: 44 }, (_, i) => makeMember(i, G));
    const otherGuildOfficer = makeMember(44, 'other-guild', 'officer');
    const characters = Array.from({ length: 46 }, (_, i) => makeFrostMage(i));
    const baseDeps = createMemoryRaidsDeps([...sameGuildMembers, otherGuildOfficer], characters);
    const memberSpy = spyObject(baseDeps.members);
    const deps: RaidsDeps = { ...baseDeps, members: memberSpy.proxy };
    const registry = testRegistry<RaidsDeps>(raidsCommands, clock);
    const leader = makeCaller('leader', { memberId: 'm-1' });
    const raider = makeCaller('raider', { memberId: 'm-2' });

    const created = await registry.execute(
      {
        name: 'raid-create',
        input: {
          name: 'Molten Core Overflow',
          instance: 'Molten Core',
          size: 40,
          startsAt: clock.now() + 2 * DAY,
        },
        caller: leader,
      },
      deps,
    );
    const event = created.data as RaidEvent;

    for (let i = 0; i < 46; i++) {
      clock.advance(1000);
      await registry.execute(
        {
          name: 'signup-set',
          input: { eventId: event.id, characterId: `c-${i}`, status: 'accepted' },
          caller: leader,
        },
        deps,
      );
    }

    const signups = await baseDeps.raids.listSignups(G, event.id);
    const byId = new Map(signups.map((s) => [s.id, s]));
    const rankById = new Map(sameGuildMembers.map((m) => [m.id, m.rank]));
    const expectedRanks = new Map(
      signups.map((s) => [s.memberId, rankById.get(s.memberId) ?? null]),
    );
    const expectedComp = solveEventComp(event, signups, expectedRanks, { goingOnly: true });
    const expectedGroups = draftEventGroups(
      expectedComp.selected
        .map((d) => byId.get(d.signup.id))
        .filter((s): s is Signup => Boolean(s)),
      40,
    );

    resetCounts(memberSpy.calls);
    const suggested = await registry.execute(
      { name: 'comp-suggest', input: { eventId: event.id }, caller: raider },
      deps,
    );
    expect(suggested.success).toBe(true);
    expect(suggested.data).toEqual({ event, ...expectedComp });
    expect(memberLookupCount(memberSpy.calls)).toBe(1);

    // Other-guild officer (m-44) and missing member (m-45) both resolve to null rank, so they
    // lose seats to ranked same-guild raiders of the same role.
    const benchMemberIds = new Set(expectedComp.bench.map((d) => byId.get(d.signup.id)?.memberId));
    expect(benchMemberIds.has('m-44')).toBe(true);
    expect(benchMemberIds.has('m-45')).toBe(true);

    resetCounts(memberSpy.calls);
    const approved = await registry.execute(
      { name: 'roster-approve', input: { eventId: event.id }, caller: leader },
      deps,
    );
    expect(approved.success).toBe(true);
    expect(memberLookupCount(memberSpy.calls)).toBe(1);

    const expectedGroupById = new Map(
      expectedGroups.groups.flatMap((g) => g.ids.map((id) => [id, g.group] as const)),
    );
    assertApprovedGroupsMatch(await baseDeps.raids.listSignups(G, event.id), expectedGroupById);
  });

  it('signup-suggest loads 50 history raids together in one batched lookup', async () => {
    const clock = fixedClock(Date.parse('2026-12-15T18:00:00Z'));
    const member = makeMember(0);
    const [alt1, alt2] = makeTwoAlts(member.id);

    const baseDeps = createMemoryRaidsDeps([member], [alt1, alt2]);
    const memberSpy = spyObject(baseDeps.members);
    const raidSpy = spyObject(baseDeps.raids);
    const deps: RaidsDeps = { ...baseDeps, members: memberSpy.proxy, raids: raidSpy.proxy };
    const registry = testRegistry<RaidsDeps>(raidsCommands, clock);
    const caller: Caller = makeCaller('raider', { memberId: member.id });

    await seedHistoryRaids(baseDeps.raids, clock.now(), member.id, alt1, alt2, 50);
    const upcoming = await baseDeps.raids.insertEvent(
      makeHistoryEventInput(clock.now() + 2 * DAY, {
        scheduleId: 'sched-mc',
        name: 'MC Next',
        instance: 'Molten Core',
        status: 'open',
      }),
    );

    resetCounts(memberSpy.calls);
    resetCounts(raidSpy.calls);

    const res = await registry.execute(
      { name: 'signup-suggest', input: { eventId: upcoming.id }, caller },
      deps,
    );
    expect(res.success).toBe(true);
    expect(res.data as SignupGuess).toMatchObject({
      characterId: alt1.id,
      characterName: alt1.name,
      spec: 'frost',
      role: 'ranged',
      reason: 'your last 5 Molten Core nights',
    });
    // 1 getEvent for the target raid + 1 batched getEvents for the 50 history raids = 2 total.
    expect(eventLookupCount(raidSpy.calls)).toBe(2);
    expect(raidSpy.calls.getEvent ?? 0).toBe(1);
    expect(raidSpy.calls.getEvents ?? 0).toBe(1);
  });

  it('signup-suggest merges attendance overriding declined signups and skips getEvents on empty history', async () => {
    const clock = fixedClock(Date.parse('2026-12-15T18:00:00Z'));
    const member = makeMember(0);
    const [alt1, alt2] = makeTwoAlts(member.id);

    const baseDeps = createMemoryRaidsDeps([member], [alt1, alt2]);
    const raidSpy = spyObject(baseDeps.raids);
    const deps: RaidsDeps = { ...baseDeps, raids: raidSpy.proxy };
    const registry = testRegistry<RaidsDeps>(raidsCommands, clock);
    const caller: Caller = makeCaller('raider', { memberId: member.id });

    const upcoming = await baseDeps.raids.insertEvent(
      makeHistoryEventInput(clock.now() + 2 * DAY, {
        scheduleId: 'sched-mc',
        name: 'MC Next',
        instance: 'Molten Core',
        status: 'open',
      }),
    );

    // Empty history: no getEvents call.
    resetCounts(raidSpy.calls);
    const emptyRes = await registry.execute(
      { name: 'signup-suggest', input: { eventId: upcoming.id }, caller },
      deps,
    );
    expect(emptyRes.success).toBe(true);
    expect(emptyRes.data).toBeNull();
    expect(raidSpy.calls.getEvents ?? 0).toBe(0);

    // Declined signup on raid A + recorded attendance on alt2 for raid A (attendance must win).
    const pastA = await baseDeps.raids.insertEvent(
      makeHistoryEventInput(clock.now() - 2 * DAY, {
        scheduleId: 'sched-mc',
        name: 'MC Past A',
        instance: 'Molten Core',
        status: 'completed',
      }),
    );
    await baseDeps.raids.insertSignup({
      guildId: G,
      eventId: pastA.id,
      memberId: member.id,
      characterId: alt1.id,
      characterName: alt1.name,
      class: alt1.class,
      spec: alt1.spec,
      role: alt1.role,
      alsoRoles: [],
      status: 'declined',
      lateMinutes: null,
      note: null,
      signedUpAt: pastA.startsAt - HOUR,
      updatedAt: pastA.startsAt - HOUR,
      updatedBy: member.id,
      roster: 'pending',
      group: null,
      queued: false,
      promotedAt: null,
    });
    await baseDeps.raids.putRecord(
      {
        guildId: G,
        eventId: pastA.id,
        exportKey: 'exp@1',
        exporter: 'Leader',
        exportedAt: pastA.startsAt + HOUR,
        addonVersion: '0.1.0',
        snapshots: 1,
        attended: 1,
        drops: 0,
        bosses: null,
        recordedAt: pastA.startsAt + HOUR,
        recordedBy: 'leader-1',
      },
      [
        {
          name: alt2.name,
          characterId: alt2.id,
          memberId: member.id,
          class: alt2.class,
          snapshots: 1,
          labels: ['pull'],
          firstSeenAt: pastA.startsAt,
          lastSeenAt: pastA.startsAt + HOUR,
        },
      ],
    );

    resetCounts(raidSpy.calls);
    const res = await registry.execute(
      { name: 'signup-suggest', input: { eventId: upcoming.id }, caller },
      deps,
    );
    expect(res.success).toBe(true);
    expect(res.data as SignupGuess).toMatchObject({
      characterId: alt2.id,
      characterName: alt2.name,
      reason: 'your last Molten Core night',
    });
    expect(raidSpy.calls.getEvent ?? 0).toBe(1);
    expect(raidSpy.calls.getEvents ?? 0).toBe(1);
  });
});
