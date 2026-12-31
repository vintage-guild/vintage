// End-to-end command execution over convex-test (#260): verifies cross-module Convex adapter
// wiring (identity, raids, loot, progress; no stored events, #261) and strict guildId isolation through
// the real guild-kit registry.
import { type Caller, createGuildRegistry } from '@vintage/guild-kit';
import type { Character, Member } from '@vintage/identity/contract';
import { RAIDS_OPEN_AT } from '@vintage/progress/contract';
import type { RaidEvent, Signup, SignupGuess } from '@vintage/raids/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../convex/_generated/api';
import { GUILD_ID } from '../../convex/commands';
import {
  agentDeps,
  applicationsDeps,
  armoryDeps,
  coordinatorDeps,
  identityDeps,
  identityStore,
  insightsDeps,
  logsDeps,
  lootDeps,
  pollsDeps,
  progressDeps,
  type RunCommand,
  raidsDeps,
  siteDeps,
  wishlistDeps,
} from '../../convex/stores';
import { commands, type VintageDeps } from '../../src/registry';
import { createConvexBackend, GUILD_A, GUILD_B } from './harness';

const NOW = RAIDS_OPEN_AT + 7 * 86_400_000;

function makeRegistry(now: () => number = () => NOW) {
  return createGuildRegistry<VintageDeps>({
    commands,
    confirmSecret: 'convex-test-secret',
    now,
  });
}

type Backend = Awaited<ReturnType<typeof createConvexBackend>>;

/** Runs a command through the registry over the real Convex adapters. */
function makeExec(t: Backend, registry: ReturnType<typeof makeRegistry>) {
  return async <T>(caller: Caller, name: string, input: unknown, confirmToken?: string) =>
    t.run(async (ctx) => {
      const runNested: RunCommand = (c, n, i) =>
        registry.execute({ name: n, input: i, caller: c }, deps);
      const deps: VintageDeps = {
        ...identityDeps(ctx),
        ...raidsDeps(ctx, runNested),
        ...coordinatorDeps(ctx, runNested),
        ...pollsDeps(ctx),
        ...progressDeps(ctx),
        ...siteDeps(ctx),
        ...agentDeps(ctx, (c, n, i, tok) =>
          registry.execute({ name: n, input: i, caller: c, confirmToken: tok }, deps),
        ),
        ...applicationsDeps(ctx),
        ...insightsDeps(ctx),
        ...lootDeps(ctx),
        ...logsDeps(ctx),
        ...armoryDeps(ctx, runNested),
        ...wishlistDeps(ctx),
      };
      return (await registry.execute({ name, input, caller, confirmToken }, deps)) as {
        success: boolean;
        data?: T;
        error?: { code: string; message: string };
      };
    });
}

describe('commands over convex-test adapters', () => {
  it('wires identity, raids, loot, and progress with strict guildId isolation', async () => {
    const t = await createConvexBackend();
    const exec = makeExec(t, makeRegistry());

    // Sync an officer in GUILD_A and an officer in GUILD_B.
    const OFFICER_ROLE = '100000000000000099';
    const sysA: Caller = { surface: 'system', guildId: GUILD_A, tier: 'officer' };
    const sysB: Caller = { surface: 'system', guildId: GUILD_B, tier: 'officer' };
    const setRoles = async (sys: Caller) => {
      const input = { roles: { [OFFICER_ROLE]: 'officer' } };
      const p = await exec<{ confirmToken: string }>(sys, 'guild-roles-set', input);
      expect(p.success).toBe(true);
      const r = await exec(sys, 'guild-roles-set', input, p.data!.confirmToken);
      expect(r.success).toBe(true);
    };
    await setRoles(sysA);
    await setRoles(sysB);

    const syncedA = await exec<{ member: Member }>(sysA, 'member-sync', {
      discordId: '100000000000000001',
      displayName: 'Ana',
      roleIds: [OFFICER_ROLE],
      inServer: true,
    });
    expect(syncedA).toMatchObject({ success: true });
    const syncedB = await exec<{ member: Member }>(sysB, 'member-sync', {
      discordId: '100000000000000002',
      displayName: 'Bram',
      roleIds: [OFFICER_ROLE],
      inServer: true,
    });
    expect(syncedB).toMatchObject({ success: true });
    const officerA: Caller = {
      surface: 'web',
      guildId: GUILD_A,
      tier: 'officer',
      memberId: syncedA.data!.member.id,
      discordId: syncedA.data!.member.discordId,
    };
    const officerB: Caller = {
      surface: 'web',
      guildId: GUILD_B,
      tier: 'officer',
      memberId: syncedB.data!.member.id,
      discordId: syncedB.data!.member.discordId,
    };

    // Add character, create raid, sign up, and suggest in GUILD_A.
    const charA = await exec<Character>(officerA, 'character-add', {
      name: 'Anarra',
      class: 'paladin',
      spec: 'holy',
      isMain: true,
    });
    expect(charA).toMatchObject({ success: true });

    const raidA = await exec<RaidEvent>(officerA, 'raid-create', {
      name: 'Barrow Deeps',
      instance: 'Barrow Deeps',
      size: 10,
      startsAt: NOW + 86_400_000,
    });
    expect(raidA.success).toBe(true);
    expect(raidA.data?.shortCode).toBeTruthy();

    const signupA = await exec<Signup>(officerA, 'signup-set', {
      eventId: raidA.data!.id,
      characterId: charA.data!.id,
      status: 'accepted',
    });
    expect(signupA.success).toBe(true);

    const guessA = await exec<SignupGuess | null>(officerA, 'signup-suggest', {
      eventId: raidA.data!.id,
    });
    expect(guessA.data).toMatchObject({
      characterId: charA.data!.id,
      reason: 'your signup for this raid',
    });

    // The signup published signup-changed, but nothing is stored until the bus has a reader (#261).
    expect(await t.run((ctx) => ctx.db.query('events').collect())).toEqual([]);

    // Cross-guild isolation: GUILD_B cannot read GUILD_A's raid by id or shortCode,
    // nor sign up using GUILD_A's event or character, nor see GUILD_A's kills.
    const probeById = await exec(officerB, 'raid-get', { eventId: raidA.data!.id });
    expect(probeById).toMatchObject({ success: false, error: { code: 'RAID_NOT_FOUND' } });

    const probeByCode = await exec(officerB, 'raid-get', { shortCode: raidA.data!.shortCode });
    expect(probeByCode).toMatchObject({ success: false, error: { code: 'RAID_NOT_FOUND' } });

    const killA = await exec(officerA, 'kill-record', {
      raidId: 'barrow-deeps',
      bossId: 'chillhowl',
      killedAt: NOW,
    });
    expect(killA.success).toBe(true);
    const killsB = await exec<{ kills: unknown[] }>(officerB, 'kill-list', {
      raidId: 'barrow-deeps',
    });
    expect(killsB).toMatchObject({ success: true, data: { kills: [] } });

    // Battle.net add (armory) registers through identity's own character-add, as the member.
    // The OAuth callback holds the sign-in; only the member who started it claims it (#454).
    const claimId = '0123456789abcdef0123456789abcdef';
    const held = await exec(sysA, 'armory-battlenet-hold', {
      memberId: officerA.memberId,
      claimId,
      bnetAccountId: 1,
      characters: [
        {
          name: 'Mendfen',
          surname: 'Il',
          slug: 'mendfen-il',
          level: 40,
          className: 'Priest',
          activeSpec: 'Holy',
        },
      ],
    });
    expect(held.success).toBe(true);
    // Another guild can't reach it by its id.
    expect(await exec(officerB, 'armory-battlenet-claim', { claimId })).toMatchObject({
      success: false,
      error: { code: 'ARMORY_BNET_CLAIM_EXPIRED' },
    });
    expect((await exec(officerA, 'armory-battlenet-claim', { claimId })).success).toBe(true);
    // Single-use.
    expect(await exec(officerA, 'armory-battlenet-claim', { claimId })).toMatchObject({
      success: false,
      error: { code: 'ARMORY_BNET_CLAIM_EXPIRED' },
    });
    const addedA = await exec<{ action: string; characterId: string }>(
      officerA,
      'armory-battlenet-add',
      { slug: 'mendfen-il' },
    );
    expect(addedA).toMatchObject({ success: true, data: { action: 'added' } });
    const mine = await exec<Character[]>(officerA, 'character-list', {});
    expect(mine.data?.find((c) => c.id === addedA.data!.characterId)).toMatchObject({
      name: 'Mendfen Il',
      class: 'priest',
      spec: 'holy',
      role: 'healer',
      isMain: false,
    });
    const addedB = await exec(officerB, 'armory-battlenet-add', { slug: 'mendfen-il' });
    expect(addedB).toMatchObject({ success: false, error: { code: 'ARMORY_BNET_NOT_CONFIRMED' } });
  });

  it('runs every publishing command without storing events, keeping existing rows (#261)', async () => {
    const t = await createConvexBackend();
    let clock = NOW;
    const exec = makeExec(
      t,
      makeRegistry(() => clock),
    );
    // A row from before #261 stays: this change stops writes, it doesn't drop data.
    const kept = await t.run((ctx) =>
      ctx.db.insert('events', {
        guildId: GUILD_A,
        type: 'signup-changed',
        payload: { legacy: true },
        emittedAt: NOW - 86_400_000,
      }),
    );

    const OFFICER_ROLE = '100000000000000099';
    const sys: Caller = { surface: 'system', guildId: GUILD_A, tier: 'officer' };
    const roles = { roles: { [OFFICER_ROLE]: 'officer' } };
    const preview = await exec<{ confirmToken: string }>(sys, 'guild-roles-set', roles);
    expect((await exec(sys, 'guild-roles-set', roles, preview.data!.confirmToken)).success).toBe(
      true,
    );
    const synced = await exec<{ member: Member }>(sys, 'member-sync', {
      discordId: '100000000000000001',
      displayName: 'Ana',
      roleIds: [OFFICER_ROLE],
      inServer: true,
    });
    const officer: Caller = {
      surface: 'web',
      guildId: GUILD_A,
      tier: 'officer',
      memberId: synced.data!.member.id,
      discordId: synced.data!.member.discordId,
    };
    const char = await exec<Character>(officer, 'character-add', {
      name: 'Anarra',
      class: 'paladin',
      spec: 'holy',
      isMain: true,
    });
    expect(char.success).toBe(true);

    // raids: signup-changed, absence-changed, raid-completed.
    const raid = await exec<RaidEvent>(officer, 'raid-create', {
      name: 'Barrow Deeps',
      instance: 'Barrow Deeps',
      size: 10,
      startsAt: NOW + 3_600_000,
    });
    expect(raid.success).toBe(true);
    const signup = await exec<Signup>(officer, 'signup-set', {
      eventId: raid.data!.id,
      characterId: char.data!.id,
      status: 'accepted',
    });
    expect(signup).toMatchObject({ success: true, data: { status: 'accepted' } });
    const changed = await exec<Signup>(officer, 'signup-set', {
      eventId: raid.data!.id,
      characterId: char.data!.id,
      status: 'tentative',
    });
    expect(changed).toMatchObject({ success: true, data: { status: 'tentative' } });
    const absence = await exec(officer, 'absence-add', { from: '2027-01-04' });
    expect(absence.success).toBe(true);
    clock = NOW + 2 * 3_600_000;
    const done = await exec<{ completed: RaidEvent }>(officer, 'raid-complete', {
      eventId: raid.data!.id,
    });
    expect(done).toMatchObject({ success: true, data: { completed: { status: 'completed' } } });

    // polls: poll-opened, vote-cast, poll-closed.
    const poll = await exec<{ id: string; options: { id: string }[] }>(officer, 'poll-create', {
      question: 'Off-night?',
      options: ['Fri', 'Sat'],
      eligibleTier: 'member',
    });
    expect(poll.success).toBe(true);
    const vote = await exec(officer, 'vote-cast', {
      pollId: poll.data!.id,
      choices: [poll.data!.options[0]!.id],
    });
    expect(vote.success).toBe(true);
    const closePreview = await exec<{ confirmToken: string }>(officer, 'poll-close', {
      pollId: poll.data!.id,
    });
    const closed = await exec(
      officer,
      'poll-close',
      { pollId: poll.data!.id },
      closePreview.data!.confirmToken,
    );
    expect(closed.success).toBe(true);

    const rows = await t.run((ctx) => ctx.db.query('events').collect());
    expect(rows.map((r) => r._id)).toEqual([kept]);
  });
});

describe('commands.run poll post refresh scheduling (#633)', () => {
  beforeEach(() => {
    vi.stubEnv('VINTAGE_CONFIRM_SECRET', 'convex-test-secret');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('schedules internal.pollPosts.refresh on confirmed poll-close and poll-cancel, not on preview', async () => {
    const t = await createConvexBackend();
    const officerDiscordId = '100000000000000001';
    await t.run((ctx) =>
      identityStore(ctx).upsertMember({
        guildId: GUILD_ID,
        discordId: officerDiscordId,
        displayName: 'Ana',
        roleIds: [],
        inServer: true,
        rank: 'officer',
        tier: 'officer',
        syncedAt: NOW,
        rankSince: NOW,
      }),
    );

    const asOfficer = t.withIdentity({ discordId: officerDiscordId });
    const createPoll = async (question: string) => {
      const res = (await asOfficer.mutation(api.commands.run, {
        name: 'poll-create',
        input: { question, options: ['Wed', 'Thu'], eligibleTier: 'member' },
      })) as { success: boolean; data?: { id: string } };
      expect(res.success).toBe(true);
      return res.data!.id;
    };
    const refreshJobs = async () => {
      const all = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
      return all.filter((j) => j.name === 'pollPosts:refresh');
    };

    const closePollId = await createPoll('Close me?');
    const cancelPollId = await createPoll('Cancel me?');

    // Previews must not schedule a Discord post refresh.
    const closePreview = (await asOfficer.mutation(api.commands.run, {
      name: 'poll-close',
      input: { pollId: closePollId },
    })) as { success: boolean; data?: { confirmToken: string } };
    expect(closePreview.success).toBe(true);
    expect(await refreshJobs()).toEqual([]);

    const cancelPreview = (await asOfficer.mutation(api.commands.run, {
      name: 'poll-cancel',
      input: { pollId: cancelPollId },
    })) as { success: boolean; data?: { confirmToken: string } };
    expect(cancelPreview.success).toBe(true);
    expect(await refreshJobs()).toEqual([]);

    // Confirmed poll-close and poll-cancel each schedule internal.pollPosts.refresh for their pollId.
    const closed = (await asOfficer.mutation(api.commands.run, {
      name: 'poll-close',
      input: { pollId: closePollId },
      confirmToken: closePreview.data!.confirmToken,
    })) as { success: boolean };
    expect(closed.success).toBe(true);

    const cancelled = (await asOfficer.mutation(api.commands.run, {
      name: 'poll-cancel',
      input: { pollId: cancelPollId },
      confirmToken: cancelPreview.data!.confirmToken,
    })) as { success: boolean };
    expect(cancelled.success).toBe(true);

    expect((await refreshJobs()).map((j) => j.args)).toEqual([
      [{ pollId: closePollId }],
      [{ pollId: cancelPollId }],
    ]);
  });
});
