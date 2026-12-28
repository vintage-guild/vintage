// End-to-end Convex query-count regression tests for raid suggestion and roster commands (#595).
import type { Character, GuildRank, Member } from '@vintage/identity/contract';
import { RAIDS_OPEN_AT } from '@vintage/progress/contract';
import type { RaidEvent, Signup, SignupGuess } from '@vintage/raids/contract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api } from '../../convex/_generated/api';
import { GUILD_ID } from '../../convex/commands';
import { identityStore, raidsStore } from '../../convex/stores';
import { type ComponentCall, createConvexBackend } from './harness';

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const NOW = RAIDS_OPEN_AT + 14 * DAY;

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

const tierForRank = (rank: GuildRank): Member['tier'] =>
  rank === 'officer' ? 'officer' : rank === 'raid-leader' ? 'leader' : 'raider';

const countCalls = (calls: ComponentCall[], component: string, mod: string, fn: string) =>
  calls.filter((c) => c.component === component && c.module === mod && c.fn === fn).length;

const summarizeCalls = (calls: ComponentCall[]) => {
  const counts: Record<string, number> = {};
  for (const c of calls) {
    const key = `${c.component}/${c.module}:${c.fn}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
};

function makeRaidEventInput(
  startsAt: number,
  opts: { scheduleId: string | null; name: string; instance: string; status: RaidEvent['status'] },
): Omit<RaidEvent, 'id'> {
  return {
    guildId: GUILD_ID,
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

function makeSignupInput(
  eventId: string,
  memberId: string,
  char: Character,
  at: number,
  roster: Signup['roster'] = 'pending',
  group: number | null = null,
): Omit<Signup, 'id'> {
  return {
    guildId: GUILD_ID,
    eventId,
    memberId,
    characterId: char.id,
    characterName: char.name,
    class: char.class,
    spec: char.spec,
    role: char.role,
    alsoRoles: [],
    status: 'accepted',
    lateMinutes: null,
    note: null,
    signedUpAt: at,
    updatedAt: at,
    updatedBy: memberId,
    roster,
    group,
    queued: false,
    promotedAt: null,
  };
}

type Backend = Awaited<ReturnType<typeof createConvexBackend>>;
type RunCtx = Parameters<Parameters<Backend['run']>[0]>[0];

async function seedMembersForTwoRaids(ctx: RunCtx, draftEventId: string, approveEventId: string) {
  const idStore = identityStore(ctx);
  const rStore = raidsStore(ctx);
  // Seed 45 members once (40 signed up to both raids + 5 extra guild members not signed up).
  for (let i = 0; i < 45; i++) {
    const rank = RANKS[i % RANKS.length]!;
    const discordId = String(200000000000000000n + BigInt(i));
    const member = await idStore.upsertMember({
      guildId: GUILD_ID,
      discordId,
      displayName: `Member ${i}`,
      roleIds: [],
      inServer: true,
      rank,
      tier: tierForRank(rank),
      syncedAt: NOW,
      rankSince: NOW,
    });
    if (i < 40) {
      const tpl = ROSTER_TEMPLATES[i % ROSTER_TEMPLATES.length]!;
      const char: Character = {
        id: `c-${i}`,
        guildId: GUILD_ID,
        memberId: member.id,
        name: `Hero${i}`,
        class: tpl.cls,
        spec: tpl.spec,
        role: tpl.role,
        alsoRoles: [],
        isMain: true,
      };
      await rStore.insertSignup(makeSignupInput(draftEventId, member.id, char, NOW + i * 1000));
      await rStore.insertSignup(makeSignupInput(approveEventId, member.id, char, NOW + i * 1000));
    }
  }
}

async function seedFiftyHistoryRaids(
  ctx: RunCtx,
  memberId: string,
  alt1: Character,
  alt2: Character,
) {
  const rStore = raidsStore(ctx);
  for (let i = 0; i < 50; i++) {
    const isMc = i % 2 === 0;
    const past = await rStore.insertEvent(
      makeRaidEventInput(NOW - (50 - i) * DAY, {
        scheduleId: isMc ? 'sched-mc' : 'sched-bwl',
        name: isMc ? `MC #${i}` : `BWL #${i}`,
        instance: isMc ? 'Molten Core' : 'Blackwing Lair',
        status: 'completed',
      }),
    );
    const chosen = isMc ? alt1 : alt2;
    await rStore.insertSignup(
      makeSignupInput(past.id, memberId, chosen, past.startsAt - HOUR, 'rostered', 1),
    );
  }
}

describe('Convex component query counts for raid suggestions (#595)', () => {
  let prevSecret: string | undefined;

  beforeEach(() => {
    prevSecret = process.env.VINTAGE_CONFIRM_SECRET;
    process.env.VINTAGE_CONFIRM_SECRET = 'convex-test-secret';
  });

  afterEach(() => {
    if (prevSecret === undefined) delete process.env.VINTAGE_CONFIRM_SECRET;
    else process.env.VINTAGE_CONFIRM_SECRET = prevSecret;
  });

  it('comp-suggest, roster-draft, and roster-approve each run 4 read queries (1 member batch) for 40 signups', async () => {
    const calls: ComponentCall[] = [];
    const t = await createConvexBackend({ onComponentCall: (call) => calls.push(call) });

    const { draftEvent, approveEvent } = await t.run(async (ctx) => {
      const rStore = raidsStore(ctx);
      const draftEv = await rStore.insertEvent(
        makeRaidEventInput(NOW + 2 * DAY, {
          scheduleId: null,
          name: 'Molten Core Draft',
          instance: 'Molten Core',
          status: 'open',
        }),
      );
      const approveEv = await rStore.insertEvent(
        makeRaidEventInput(NOW + 3 * DAY, {
          scheduleId: null,
          name: 'Molten Core Approve',
          instance: 'Molten Core',
          status: 'open',
        }),
      );
      await seedMembersForTwoRaids(ctx, draftEv.id, approveEv.id);
      return { draftEvent: draftEv, approveEvent: approveEv };
    });

    const leaderDiscordId = String(200000000000000001n);
    const raiderDiscordId = String(200000000000000002n);

    // 1. comp-suggest (read-only)
    calls.length = 0;
    const suggested = await t
      .withIdentity({ discordId: raiderDiscordId })
      .query(api.commands.read, { name: 'comp-suggest', input: { eventId: draftEvent.id } });
    expect(suggested).toMatchObject({ success: true, data: { counts: { selected: 40 } } });
    expect(calls.length, JSON.stringify(summarizeCalls(calls))).toBe(4);
    expect(countCalls(calls, 'identity', './members.ts', 'get')).toBe(0);
    expect(countCalls(calls, 'identity', './members.ts', 'getMany')).toBe(1);

    // 2. roster-draft (writes 40 seats)
    calls.length = 0;
    const drafted = await t
      .withIdentity({ discordId: leaderDiscordId })
      .mutation(api.commands.run, { name: 'roster-draft', input: { eventId: draftEvent.id } });
    expect(drafted).toMatchObject({ success: true, data: { seated: 40, placed: 40 } });
    const draftReads = calls.filter((c) => c.fn !== 'update');
    expect(draftReads.length, JSON.stringify(summarizeCalls(calls))).toBe(4);
    expect(countCalls(calls, 'identity', './members.ts', 'get')).toBe(0);
    expect(countCalls(calls, 'identity', './members.ts', 'getMany')).toBe(1);
    expect(countCalls(calls, 'raids', './signups.ts', 'update')).toBe(40);

    // 3. roster-approve (materializes 40 pending seats + updates event)
    calls.length = 0;
    const approved = await t
      .withIdentity({ discordId: leaderDiscordId })
      .mutation(api.commands.run, { name: 'roster-approve', input: { eventId: approveEvent.id } });
    expect(approved).toMatchObject({ success: true });
    const approveReads = calls.filter((c) => c.fn !== 'update');
    expect(approveReads.length, JSON.stringify(summarizeCalls(calls))).toBe(4);
    expect(countCalls(calls, 'identity', './members.ts', 'get')).toBe(0);
    expect(countCalls(calls, 'identity', './members.ts', 'getMany')).toBe(1);
    expect(countCalls(calls, 'raids', './signups.ts', 'update')).toBe(40);
    expect(countCalls(calls, 'raids', './raidEvents.ts', 'update')).toBe(1);
  }, 15_000);

  it('signup-suggest batches 50 history raids into one raidEvents query', async () => {
    const calls: ComponentCall[] = [];
    const t = await createConvexBackend({ onComponentCall: (call) => calls.push(call) });
    const discordId = '200000000000000500';

    const { upcoming, alt1Id } = await t.run(async (ctx) => {
      const idStore = identityStore(ctx);
      const member = await idStore.upsertMember({
        guildId: GUILD_ID,
        discordId,
        displayName: 'AltPlayer',
        roleIds: [],
        inServer: true,
        rank: 'raider',
        tier: 'raider',
        syncedAt: NOW,
        rankSince: NOW,
      });
      const alt1 = await idStore.insertCharacter({
        guildId: GUILD_ID,
        memberId: member.id,
        name: 'Alpha',
        class: 'mage',
        spec: 'frost',
        role: 'ranged',
        alsoRoles: [],
        isMain: false,
      });
      const alt2 = await idStore.insertCharacter({
        guildId: GUILD_ID,
        memberId: member.id,
        name: 'Beta',
        class: 'rogue',
        spec: 'combat',
        role: 'melee',
        alsoRoles: [],
        isMain: false,
      });
      await seedFiftyHistoryRaids(ctx, member.id, alt1, alt2);
      const next = await raidsStore(ctx).insertEvent(
        makeRaidEventInput(NOW + 2 * DAY, {
          scheduleId: 'sched-mc',
          name: 'MC Next',
          instance: 'Molten Core',
          status: 'open',
        }),
      );
      return { upcoming: next, alt1Id: alt1.id };
    });

    calls.length = 0;

    const res = await t
      .withIdentity({ discordId })
      .query(api.commands.read, { name: 'signup-suggest', input: { eventId: upcoming.id } });

    expect(res).toMatchObject({
      success: true,
      data: {
        characterId: alt1Id,
        characterName: 'Alpha',
        spec: 'frost',
        role: 'ranged',
        reason: 'your last 5 Molten Core nights',
      } satisfies SignupGuess,
    });
    // Caller (byDiscordId) + target event (get) + characters (list) + existing signup (byMember)
    // + history signups (listByMember) + history attendance (attendanceByMember) + history events (getMany) = 7.
    expect(calls.length, JSON.stringify(summarizeCalls(calls))).toBe(7);
    expect(countCalls(calls, 'raids', './raidEvents.ts', 'get')).toBe(1);
    expect(countCalls(calls, 'raids', './raidEvents.ts', 'getMany')).toBe(1);
  });
});
