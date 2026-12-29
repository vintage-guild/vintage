import { usageKey } from '@vintage/agent/contract';
import { DecisionRefused, type DecisionRequest } from '@vintage/decisions';
import { afterEach, expect, it, vi } from 'vitest';
import { GUILD_ID } from '../../convex/commands';
import { decisionsFor } from '../../convex/decisions';
import { agentStore } from '../../convex/stores';
import { createConvexBackend } from './harness';

const request: DecisionRequest = {
  input: 'running late',
  questions: [{ type: 'predicate', name: 'late', instructions: 'Is this a delay?' }],
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function setup(paused = false) {
  vi.useFakeTimers();
  vi.stubEnv('OPENAI_API_KEY', 'test');
  const send = vi.fn(async () => Response.json({ model: 'fake', answers: [] }));
  vi.stubGlobal('fetch', send);
  const t = await createConvexBackend();
  const key = usageKey('decision', Date.now());
  await t.run((ctx) =>
    agentStore(ctx).setConfig(
      GUILD_ID,
      { paused, guildMonthlyDecisions: 1 },
      Date.now(),
      'officer',
    ),
  );
  const ask = () => t.action(async (ctx) => decisionsFor(ctx, 'test')!.ask(request));
  const usage = () => t.run((ctx) => agentStore(ctx).getUsage(GUILD_ID, key));
  const runs = () => t.run((ctx) => agentStore(ctx).listRuns(GUILD_ID));
  const alerts = () => t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
  return { send, ask, usage, runs, alerts };
}

it('admits just one concurrent request for the last call and schedules one budget alert', async () => {
  const { send, ask, usage, runs, alerts } = await setup();
  const results = await Promise.allSettled([ask(), ask()]);
  expect(send).toHaveBeenCalledTimes(1);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find((r) => r.status === 'rejected')?.reason).toBeInstanceOf(DecisionRefused);
  expect(await usage()).toBe(1);
  expect(await runs()).toMatchObject([{ kind: 'decision', status: 'answered' }]);
  expect(await alerts()).toMatchObject([
    { name: 'decisions:budgetAlert', args: [{ alert: 'used-up', used: 1, cap: 1 }] },
  ]);
});

it('uses no budget while paused', async () => {
  const { send, ask, usage, runs, alerts } = await setup(true);
  await expect(ask()).rejects.toThrow('paused');
  expect(send).not.toHaveBeenCalled();
  expect(await usage()).toBe(0);
  expect(await runs()).toEqual([]);
  expect(await alerts()).toEqual([]);
});

it('counts a failed call once and reserves its place before sending', async () => {
  const { send, ask, usage, runs } = await setup();
  let usedAtSend: number | undefined;
  send.mockImplementationOnce(async () => {
    usedAtSend = await usage();
    throw new Error('offline');
  });
  await expect(ask()).rejects.toThrow('offline');
  expect(usedAtSend).toBe(1);
  expect(await usage()).toBe(1);
  expect(await runs()).toMatchObject([{ status: 'failed', error: 'offline' }]);
});
