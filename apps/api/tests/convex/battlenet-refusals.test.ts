// Refused Battle.net claims over convex-test (#461): the officer's holder lookup through the real
// armory adapters, and the component keeping each refusal only until it expires. Synthetic ids
// and accounts only.
import { armoryCommands } from '@vintage/armory/commands';
import { BNET_REFUSAL_TTL_MS } from '@vintage/armory/contract';
import { type Caller, createGuildRegistry, systemCaller, type Tier } from '@vintage/guild-kit';
import { makeCaller } from '@vintage/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { components } from '../../convex/_generated/api';
import { armoryDeps, type RunCommand } from '../../convex/stores';
import type { VintageDeps } from '../../src/registry';
import { createConvexBackend, GUILD_A } from './harness';

const ACCOUNT = 900001;
const caller = (memberId: string, tier: Tier): Caller =>
  makeCaller(tier, { guildId: GUILD_A, memberId, discordId: `discord-${memberId}` });
const system = systemCaller(GUILD_A);

afterEach(() => {
  vi.useRealTimers();
});

describe('armory-battlenet-holder-get over the armory component', () => {
  it('keeps a refused claim on the claimant and names the holder to an officer only', {
    timeout: 30_000,
  }, async () => {
    const t = await createConvexBackend();
    const now = Date.UTC(2026, 11, 16, 12);
    const registry = createGuildRegistry<VintageDeps>({
      commands: [...armoryCommands],
      confirmSecret: 'convex-test-secret',
      now: () => now,
    });
    const exec = (who: Caller, name: string, input: unknown) =>
      t.run(async (ctx) => {
        const runNested: RunCommand = (c, n, i) =>
          registry.execute({ name: n, input: i, caller: c }, deps);
        const deps = armoryDeps(ctx, runNested) as unknown as VintageDeps;
        return registry.execute({ name, input, caller: who }, deps);
      });
    const hold = (memberId: string, claimId: string) =>
      exec(system, 'armory-battlenet-hold', {
        memberId,
        claimId,
        bnetAccountId: ACCOUNT,
        characters: [{ name: 'Testfen', surname: 'Il', slug: 'testfen-il', level: 40 }],
      });

    await hold('m-holder', 'a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0');
    await exec(caller('m-holder', 'member'), 'armory-battlenet-claim', {
      claimId: 'a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0',
    });
    await hold('m-claimant', 'b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0');
    const taken = await exec(caller('m-claimant', 'member'), 'armory-battlenet-claim', {
      claimId: 'b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0',
    });
    expect(taken).toMatchObject({ success: false, error: { code: 'ARMORY_BNET_ACCOUNT_TAKEN' } });

    const answer = await exec(caller('m-officer', 'officer'), 'armory-battlenet-holder-get', {
      memberId: 'm-claimant',
    });
    expect(answer).toMatchObject({
      success: true,
      data: {
        refusal: {
          memberId: 'm-claimant',
          refusedAt: now,
          expiresAt: now + BNET_REFUSAL_TTL_MS,
          holderMemberIds: ['m-holder'],
        },
      },
    });
    expect(JSON.stringify(answer)).not.toContain(String(ACCOUNT));
    expect(JSON.stringify(answer)).not.toContain('testfen');

    const denied = await exec(caller('m-claimant', 'raider'), 'armory-battlenet-holder-get', {
      memberId: 'm-claimant',
    });
    expect(denied).toMatchObject({ success: false, error: { code: 'COMMAND_NOT_FOUND' } });
  });
});

describe('the battleNetRefusals table', () => {
  const refusal = (memberId: string, refusedAt: number) => ({
    guildId: GUILD_A,
    memberId,
    bnetAccountId: ACCOUNT,
    refusedAt,
    expiresAt: refusedAt + BNET_REFUSAL_TTL_MS,
  });
  /** Whatever row is stored, expired or not (a read at time 0 ignores expiry). */
  const stored = (t: Awaited<ReturnType<typeof createConvexBackend>>, memberId: string) =>
    t.run((ctx) =>
      ctx.runQuery(components.armory.battlenet.refusal, { guildId: GUILD_A, memberId, now: 0 }),
    );

  it('answers a refusal until it expires, then deletes it on schedule', {
    timeout: 30_000,
  }, async () => {
    vi.useFakeTimers();
    const t = await createConvexBackend();
    const t0 = Date.now();
    await t.run((ctx) =>
      ctx.runMutation(components.armory.battlenet.refuse, {
        refusal: refusal('m-claimant', t0),
        now: t0,
      }),
    );
    const read = (now: number) =>
      t.run((ctx) =>
        ctx.runQuery(components.armory.battlenet.refusal, {
          guildId: GUILD_A,
          memberId: 'm-claimant',
          now,
        }),
      );
    expect(await read(t0 + BNET_REFUSAL_TTL_MS - 1)).toMatchObject({ bnetAccountId: ACCOUNT });
    expect(await read(t0 + BNET_REFUSAL_TTL_MS)).toBeNull();
    // Not purged early: the row is still there just before expiry.
    vi.advanceTimersByTime(BNET_REFUSAL_TTL_MS - 1000);
    await t.finishInProgressScheduledFunctions();
    expect(await stored(t, 'm-claimant')).not.toBeNull();
    // At expiry, the scheduled purge deletes it.
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await stored(t, 'm-claimant')).toBeNull();
  });

  it('a later refusal moves the expiry; the first one’s purge leaves the row', {
    timeout: 30_000,
  }, async () => {
    vi.useFakeTimers();
    const t = await createConvexBackend();
    const t0 = Date.now();
    const refuse = (at: number) =>
      t.run((ctx) =>
        ctx.runMutation(components.armory.battlenet.refuse, {
          refusal: refusal('m-claimant', at),
          now: at,
        }),
      );
    await refuse(t0);
    vi.advanceTimersByTime(BNET_REFUSAL_TTL_MS / 2);
    await refuse(t0 + BNET_REFUSAL_TTL_MS / 2);
    // The first purge fires at t0 + TTL and finds a row that expires later.
    vi.advanceTimersByTime(BNET_REFUSAL_TTL_MS / 2);
    await t.finishInProgressScheduledFunctions();
    expect(await stored(t, 'm-claimant')).toMatchObject({
      expiresAt: t0 + BNET_REFUSAL_TTL_MS * 1.5,
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await stored(t, 'm-claimant')).toBeNull();
  });

  it('drops the guild’s expired refusals on the next one, and forgets on request', {
    timeout: 30_000,
  }, async () => {
    const t = await createConvexBackend();
    const t0 = Date.UTC(2026, 11, 16, 12);
    await t.run((ctx) =>
      ctx.runMutation(components.armory.battlenet.refuse, {
        refusal: refusal('m-old', t0),
        now: t0,
      }),
    );
    const later = t0 + BNET_REFUSAL_TTL_MS;
    await t.run((ctx) =>
      ctx.runMutation(components.armory.battlenet.refuse, {
        refusal: refusal('m-new', later),
        now: later,
      }),
    );
    expect(await stored(t, 'm-old')).toBeNull();
    expect(await stored(t, 'm-new')).not.toBeNull();

    await t.run((ctx) =>
      ctx.runMutation(components.armory.battlenet.forgetRefusal, {
        guildId: GUILD_A,
        memberId: 'm-new',
      }),
    );
    expect(await stored(t, 'm-new')).toBeNull();
  });
});
