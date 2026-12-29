import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { internal } from '../../convex/_generated/api';
import { GUILD_ID, runCommandAs } from '../../convex/commands';
import { pollsStore } from '../../convex/stores';
import { createConvexBackend } from './harness';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('VINTAGE_CONFIRM_SECRET', 'test-only');
  vi.stubEnv('DISCORD_BOT_TOKEN', 'test-only');
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function setup() {
  const calls: string[] = [];
  const t = await createConvexBackend({
    onComponentCall: ({ module, fn }) => calls.push(`${module}.${fn}`),
  });
  const poll = await t.run((ctx) =>
    pollsStore(ctx).insertPoll({
      guildId: GUILD_ID,
      question: 'Which raid night?',
      description: null,
      options: [
        { id: 'wed', label: 'Wednesday', emoji: null, value: null },
        { id: 'thu', label: 'Thursday', emoji: null, value: null },
      ],
      method: 'single',
      maxChoices: null,
      eligibleTier: 'member',
      anonymous: false,
      resultsVisible: 'live',
      quorum: null,
      status: 'open',
      opensAt: null,
      closesAt: null,
      createdBy: 'officer',
      closedBy: null,
      createdAt: 1000,
      closedAt: null,
      tags: ['raid-night'],
      configVersion: 1,
      results: null,
    }),
  );
  calls.length = 0;
  const jobs = () => t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
  return { t, poll, calls, jobs };
}

it('checks only deadlines with no idle refresh jobs', async () => {
  const { t, calls, jobs } = await setup();
  await t.mutation(internal.polls.runSweep, {});
  const queued = await jobs();
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(calls).toHaveLength(4);
  expect(queued).toHaveLength(0);
});

it.each([200, 400])(
  'retries a failed Discord edit once within five minutes (retry returns %i)',
  async (status) => {
    const { t, poll, jobs } = await setup();
    const pollId = poll.id;
    await t.mutation(internal.pollPosts.recordPost, {
      pollId,
      channelId: '123',
      messageId: '456',
      renderedKey: 'old',
    });
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response('failed', { status: 400 }))
      .mockImplementation(async () => new Response('{}', { status }));
    expect(await t.action(internal.pollPosts.refresh, { pollId })).toHaveProperty('failed');
    const queued = await jobs();
    expect(queued).toHaveLength(1);
    expect(queued[0]?.scheduledTime).toBeLessThanOrEqual(Date.now() + 300000);
    await t.finishAllScheduledFunctions(vi.runAllTimers, 4);
    expect(fetch).toHaveBeenCalledTimes(2);
    const card = await t.query(internal.pollPosts.card, { pollId });
    expect(card?.posts[0]?.renderedKey).toBe(status === 200 ? card?.key : 'old');
  },
);

it('reconciles the idle poll once on the hourly run', async () => {
  const { t, calls, jobs } = await setup();
  await t.mutation(internal.polls.runSweep, { full: true });
  expect((await jobs()).map((j) => j.name)).toEqual(['pollPosts:refresh']);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(calls).toHaveLength(10);
});

it.each(['web', 'mcp'] as const)(
  'refreshes after a %s vote, change, retraction and edit',
  async (surface) => {
    const { t, poll, jobs } = await setup();
    const caller = { surface, guildId: GUILD_ID, tier: 'officer' as const, memberId: 'officer' };
    const pollId = poll.id;
    const run = (name: string, input = {}) =>
      t.run((ctx) => runCommandAs(ctx, caller, name, { pollId, ...input }));
    for (const choices of [['wed'], ['thu']])
      expect(await run('vote-cast', { choices })).toMatchObject({ success: true });
    expect(await run('vote-retract')).toMatchObject({ success: true });
    expect(await run('vote-retract')).toMatchObject({ data: { retracted: false } });
    expect(await run('poll-update', { question: 'Which night?' })).toMatchObject({ success: true });
    expect((await jobs()).map((j) => j.args)).toEqual(Array(4).fill([{ pollId }]));
  },
);

it('refreshes once when a draft opens on the hour and again when it closes', async () => {
  const { t, poll, jobs } = await setup();
  await t.run((ctx) =>
    pollsStore(ctx).updatePoll(GUILD_ID, poll.id, {
      status: 'draft',
      opensAt: Date.now(),
      closesAt: Date.now() + 1000,
    }),
  );
  expect(await t.mutation(internal.polls.runSweep, { full: true })).toMatchObject({
    opened: [poll.id],
  });
  expect(await jobs()).toHaveLength(1);
  vi.setSystemTime(Date.now() + 5 * 60_000);
  expect(await t.mutation(internal.polls.runSweep, {})).toMatchObject({ closed: [poll.id] });
  expect(await jobs()).toHaveLength(2);
});

const officer = {
  guildId: GUILD_ID,
  surface: 'web',
  tier: 'officer',
  memberId: 'officer',
} as const;

it('refreshes transitions from a manual sweep', async () => {
  const { t, poll, jobs } = await setup();
  await t.run((ctx) => pollsStore(ctx).updatePoll(GUILD_ID, poll.id, { closesAt: Date.now() }));
  expect(await t.run((ctx) => runCommandAs(ctx, officer, 'poll-sweep', {}))).toMatchObject({
    data: { closed: [poll.id] },
  });
  expect(await jobs()).toMatchObject([{ name: 'pollPosts:refresh', args: [{ pollId: poll.id }] }]);
});

it('leaves Discord vote refreshes to the button handler', async () => {
  const { t, poll, jobs } = await setup();
  const result = await t.run((ctx) =>
    runCommandAs(ctx, { ...officer, surface: 'discord' }, 'vote-cast', {
      pollId: poll.id,
      choices: ['wed'],
    }),
  );
  expect(result.success).toBe(true);
  expect(await jobs()).toHaveLength(0);
});

async function draftSurvey(t: Awaited<ReturnType<typeof createConvexBackend>>) {
  const draft = await t.run((ctx) =>
    runCommandAs(ctx, officer, 'survey-create', {
      title: 'Feedback',
      questions: [{ prompt: 'Comments?', kind: 'text' }],
      open: false,
    }),
  );
  expect(draft.success).toBe(true);
  return (draft.data as { id: string }).id;
}

it('queues one survey refresh when opening on the hour and another when closing', async () => {
  const { t, jobs } = await setup();
  const surveyId = await draftSurvey(t);
  await t.run((ctx) =>
    pollsStore(ctx).updateSurvey(GUILD_ID, surveyId, {
      opensAt: Date.now(),
      closesAt: Date.now() + 1000,
    }),
  );
  expect(await t.mutation(internal.polls.runSweep, { full: true })).toMatchObject({
    surveysOpened: [surveyId],
  });
  vi.setSystemTime(Date.now() + 5 * 60_000);
  expect(await t.mutation(internal.polls.runSweep, {})).toMatchObject({
    surveysClosed: [surveyId],
  });
  expect(
    (await jobs()).filter((j) => j.name === 'pollPosts:refreshSurvey').map((j) => j.args),
  ).toEqual([[{ surveyId }], [{ surveyId }]]);
});

it('refreshes a survey invite on open and stops after one failed retry', async () => {
  const { t, jobs } = await setup();
  const surveyId = await draftSurvey(t);
  await t.mutation(internal.pollPosts.recordSurveyPost, {
    surveyId,
    channelId: '123',
    messageId: '456',
    renderedKey: 'old',
  });
  vi.mocked(fetch).mockImplementation(async () => new Response('failed', { status: 400 }));
  expect(
    await t.run((ctx) => runCommandAs(ctx, officer, 'survey-open', { surveyId })),
  ).toMatchObject({ success: true });
  expect(await jobs()).toMatchObject([{ name: 'pollPosts:refreshSurvey', args: [{ surveyId }] }]);
  await t.finishAllScheduledFunctions(vi.runAllTimers, 4);
  expect(fetch).toHaveBeenCalledTimes(2);
});
