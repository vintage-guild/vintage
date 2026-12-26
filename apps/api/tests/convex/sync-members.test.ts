// Regression tests for `commands:syncMembers` batch setup and roleRanks caching (#588).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const counters = vi.hoisted(() => ({
  registryBuilds: 0,
  adapterBuilds: 0,
}));

const DEPS_FACTORIES = vi.hoisted(
  () =>
    [
      'identityDeps',
      'raidsDeps',
      'coordinatorDeps',
      'pollsDeps',
      'progressDeps',
      'siteDeps',
      'agentDeps',
      'applicationsDeps',
      'insightsDeps',
      'lootDeps',
      'armoryDeps',
      'wishlistDeps',
    ] as const,
);

vi.mock('@vintage/guild-kit', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@vintage/guild-kit')>();
  return {
    ...mod,
    createGuildRegistry: (...args: Parameters<typeof mod.createGuildRegistry>) => {
      counters.registryBuilds += 1;
      return mod.createGuildRegistry(...args);
    },
  };
});

vi.mock('../../convex/stores', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../convex/stores')>();
  const wrapped: Record<string, unknown> = { ...mod };
  for (const name of DEPS_FACTORIES) {
    const fn = mod[name] as (...args: unknown[]) => unknown;
    wrapped[name] = (...args: unknown[]) => {
      counters.adapterBuilds += 1;
      return fn(...args);
    };
  }
  return wrapped;
});

import { internal } from '../../convex/_generated/api';
import { GUILD_ID } from '../../convex/commands';
import { applicationsStore, identityStore } from '../../convex/stores';
import { type ComponentCall, createConvexBackend } from './harness';

const OFFICER_ROLE = '200000000000000001';
const RAIDER_ROLE = '200000000000000002';
const RECRUIT_ROLE = '200000000000000003';
const ADMIN_ROLE = '200000000000000099';

const makeBatch = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    discordId: String(100000000000000000n + BigInt(i)),
    displayName: `Member ${i}`,
    inServer: true,
    roleIds: i % 10 === 0 ? [OFFICER_ROLE] : [RAIDER_ROLE],
  }));

const countCalls = (calls: ComponentCall[], component: string, mod: string, fn: string) =>
  calls.filter((c) => c.component === component && c.module === mod && c.fn === fn).length;

describe('commands:syncMembers batch efficiency (#588)', () => {
  let prevSecret: string | undefined;
  let prevAdminRoles: string | undefined;

  beforeEach(() => {
    prevSecret = process.env.VINTAGE_CONFIRM_SECRET;
    prevAdminRoles = process.env.VINTAGE_ADMIN_ROLE_IDS;
    process.env.VINTAGE_CONFIRM_SECRET = 'convex-test-secret';
    delete process.env.VINTAGE_ADMIN_ROLE_IDS;
    counters.registryBuilds = 0;
    counters.adapterBuilds = 0;
  });

  afterEach(() => {
    if (prevSecret === undefined) delete process.env.VINTAGE_CONFIRM_SECRET;
    else process.env.VINTAGE_CONFIRM_SECRET = prevSecret;
    if (prevAdminRoles === undefined) delete process.env.VINTAGE_ADMIN_ROLE_IDS;
    else process.env.VINTAGE_ADMIN_ROLE_IDS = prevAdminRoles;
  });

  it('builds the registry and store adapters once and reads roleRanks.list once for 100 unchanged members', async () => {
    const calls: ComponentCall[] = [];
    const t = await createConvexBackend({
      onComponentCall: (call) => calls.push(call),
    });

    await t.run((ctx) =>
      identityStore(ctx).setRoleRankMap(GUILD_ID, {
        [OFFICER_ROLE]: 'officer',
        [RAIDER_ROLE]: 'raider',
      }),
    );

    const members = makeBatch(100);
    const first = await t.mutation(internal.commands.syncMembers, { members });
    expect(first).toEqual({ synced: 100, failed: [] });

    const beforeRows = await t.run((ctx) => identityStore(ctx).listMembers(GUILD_ID));
    expect(beforeRows).toHaveLength(100);
    const rankSinceBefore = new Map(beforeRows.map((m) => [m.discordId, m.rankSince]));

    calls.length = 0;
    counters.registryBuilds = 0;
    counters.adapterBuilds = 0;

    const second = await t.mutation(internal.commands.syncMembers, { members });
    expect(second).toEqual({ synced: 100, failed: [] });

    // Setup and rank lookup run once per batch (12 module adapters = 1 deps(ctx) call).
    expect(countCalls(calls, 'identity', './roleRanks.ts', 'list')).toBe(1);
    expect(counters.registryBuilds).toBe(1);
    expect(counters.adapterBuilds).toBe(DEPS_FACTORIES.length);

    // Every member is still read and written identically (skipping unchanged members is separate).
    expect(countCalls(calls, 'identity', './members.ts', 'byDiscordId')).toBe(100);
    expect(countCalls(calls, 'identity', './members.ts', 'upsert')).toBe(100);

    const afterRows = await t.run((ctx) => identityStore(ctx).listMembers(GUILD_ID));
    expect(afterRows).toHaveLength(100);
    for (const row of afterRows) {
      const idx = Number(BigInt(row.discordId) - 100000000000000000n);
      const expectedRank = idx % 10 === 0 ? 'officer' : 'raider';
      expect(row.rank).toBe(expectedRank);
      expect(row.tier).toBe(expectedRank);
      expect(row.inServer).toBe(true);
      expect(row.rankSince).toBe(rankSinceBefore.get(row.discordId));
    }
  });

  it('does no setup or rank reads for an empty batch', async () => {
    const calls: ComponentCall[] = [];
    const t = await createConvexBackend({
      onComponentCall: (call) => calls.push(call),
    });

    const result = await t.mutation(internal.commands.syncMembers, { members: [] });
    expect(result).toEqual({ synced: 0, failed: [] });
    expect(calls).toEqual([]);
    expect(counters.registryBuilds).toBe(0);
    expect(counters.adapterBuilds).toBe(0);
  });

  it('keeps onboarding, adminAccess, departures, and partial failures working on one shared runtime', async () => {
    process.env.VINTAGE_ADMIN_ROLE_IDS = ADMIN_ROLE;
    const calls: ComponentCall[] = [];
    const t = await createConvexBackend({
      onComponentCall: (call) => calls.push(call),
    });

    await t.run(async (ctx) => {
      await identityStore(ctx).setRoleRankMap(GUILD_ID, {
        [RAIDER_ROLE]: 'raider',
        [RECRUIT_ROLE]: 'recruit',
      });
      // Seed an accepted applicant waiting for the recruit role (dmOptOut avoids scheduled action noise).
      await identityStore(ctx).upsertMember({
        guildId: GUILD_ID,
        discordId: '100000000000000010',
        displayName: 'NewRecruit',
        roleIds: [],
        inServer: true,
        rank: null,
        tier: 'public',
        syncedAt: 1000,
        rankSince: null,
      });
      const seeded = await identityStore(ctx).getMemberByDiscordId(GUILD_ID, '100000000000000010');
      await identityStore(ctx).setPrefs(GUILD_ID, seeded!.id, { dmOptOut: true });
      await applicationsStore(ctx).insert({
        guildId: GUILD_ID,
        discordId: '100000000000000010',
        applicantName: 'NewRecruit',
        characterName: 'Freshblade',
        wowClass: 'warrior',
        spec: 'Arms',
        role: 'raider',
        about: 'Ready to raid',
        experience: 'Cleared MC',
        availability: 'Tue/Thu',
        status: 'accepted',
        labels: null,
        reply: null,
        reviewedBy: 'officer-1',
        reviewedAt: 2000,
        postChannelId: null,
        postMessageId: null,
        onboardedAt: null,
        createdAt: 1000,
        updatedAt: 2000,
      });
      // Seed a member who is about to leave the server.
      await identityStore(ctx).upsertMember({
        guildId: GUILD_ID,
        discordId: '100000000000000011',
        displayName: 'Departed',
        roleIds: [RAIDER_ROLE],
        inServer: true,
        rank: 'raider',
        tier: 'raider',
        syncedAt: 1000,
        rankSince: 1000,
      });
    });

    calls.length = 0;
    counters.registryBuilds = 0;
    counters.adapterBuilds = 0;

    const result = await t.mutation(internal.commands.syncMembers, {
      members: [
        {
          discordId: '100000000000000010',
          displayName: 'NewRecruit',
          inServer: true,
          roleIds: [RECRUIT_ROLE],
        },
        {
          discordId: '100000000000000011',
          displayName: 'Departed',
          inServer: false,
          roleIds: [],
        },
        {
          discordId: '100000000000000012',
          displayName: 'AdminRaider',
          inServer: true,
          roleIds: [RAIDER_ROLE, ADMIN_ROLE],
        },
        {
          discordId: '100000000000000013',
          displayName: '',
          inServer: true,
          roleIds: [RAIDER_ROLE],
        },
      ],
    });

    expect(result).toEqual({
      synced: 3,
      failed: [{ discordId: '100000000000000013', code: 'VALIDATION_ERROR' }],
    });
    expect(countCalls(calls, 'identity', './roleRanks.ts', 'list')).toBe(1);
    expect(counters.registryBuilds).toBe(1);
    expect(counters.adapterBuilds).toBe(DEPS_FACTORIES.length);

    await t.run(async (ctx) => {
      const recruit = await identityStore(ctx).getMemberByDiscordId(GUILD_ID, '100000000000000010');
      expect(recruit).toMatchObject({ rank: 'recruit', tier: 'recruit', inServer: true });
      const apps = await applicationsStore(ctx).list(GUILD_ID, {
        discordId: '100000000000000010',
      });
      expect(apps[0]?.onboardedAt).not.toBeNull();

      const departed = await identityStore(ctx).getMemberByDiscordId(
        GUILD_ID,
        '100000000000000011',
      );
      expect(departed).toMatchObject({ rank: null, tier: 'public', inServer: false });

      const admin = await identityStore(ctx).getMemberByDiscordId(GUILD_ID, '100000000000000012');
      expect(admin).toMatchObject({ rank: 'raider', tier: 'officer', inServer: true });
    });
  });

  it('reads fresh roleRanks on the next syncMembers transaction after the map changes', async () => {
    const calls: ComponentCall[] = [];
    const t = await createConvexBackend({
      onComponentCall: (call) => calls.push(call),
    });

    await t.run((ctx) => identityStore(ctx).setRoleRankMap(GUILD_ID, { [RAIDER_ROLE]: 'raider' }));
    const member = {
      discordId: '100000000000000020',
      displayName: 'Shifter',
      inServer: true,
      roleIds: [RAIDER_ROLE],
    };
    await t.mutation(internal.commands.syncMembers, { members: [member] });
    expect(
      (await t.run((ctx) => identityStore(ctx).getMemberByDiscordId(GUILD_ID, member.discordId)))
        ?.rank,
    ).toBe('raider');

    await t.run((ctx) => identityStore(ctx).setRoleRankMap(GUILD_ID, { [RAIDER_ROLE]: 'officer' }));
    calls.length = 0;

    await t.mutation(internal.commands.syncMembers, { members: [member] });
    expect(countCalls(calls, 'identity', './roleRanks.ts', 'list')).toBe(1);
    expect(
      (await t.run((ctx) => identityStore(ctx).getMemberByDiscordId(GUILD_ID, member.discordId)))
        ?.rank,
    ).toBe('officer');
  });

  it('still syncs a single member through commands:syncMember', async () => {
    const t = await createConvexBackend();
    await t.run((ctx) => identityStore(ctx).setRoleRankMap(GUILD_ID, { [RAIDER_ROLE]: 'raider' }));

    const result = await t.mutation(internal.commands.syncMember, {
      discordId: '100000000000000030',
      displayName: 'Solo',
      inServer: true,
      roleIds: [RAIDER_ROLE],
    });
    expect(result).toMatchObject({
      success: true,
      data: { member: { discordId: '100000000000000030', rank: 'raider', tier: 'raider' } },
    });
    expect(counters.registryBuilds).toBe(1);
    expect(counters.adapterBuilds).toBe(DEPS_FACTORIES.length);
  });
});
