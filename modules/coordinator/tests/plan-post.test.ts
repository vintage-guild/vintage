import { DiscordRestError, type MessageData } from '@vintage/discord-kit';
import { DEFAULT_BRAND, type GuildBrand } from '@vintage/guild-kit';
import { DEFAULT_TIMINGS, type RaidEvent, type Signup } from '@vintage/raids/contract';
import { fixedClock, makeCaller, testRegistry } from '@vintage/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { coordinatorCommands } from '../src/commands';
import { type CoordinatorConfig, defaultConfig, PLAN_POST_EVENT_ID } from '../src/contract';
import {
  addDays,
  livePlanWeek,
  type PlanClock,
  planWeek,
  planWeekOf,
  renderPlanPost,
  resolvePlanWeek,
} from '../src/domain/plan-post';
import type { CoordinatorDeps, TickEvent, TickMember, TickPorts } from '../src/store';
import {
  createFakeDiscord,
  createFakePolls,
  createFakeRaids,
  createMemoryCoordinatorDeps,
  createMemoryCoordinatorStore,
  createStateSource,
  tickStore,
} from '../src/testing';
import { runTick } from '../src/tick';

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const G = 'guild-test';
const SIGNUPS = '100000000000000001';
const PLANS = '100000000000000002';
const LA = 'America/Los_Angeles';
const CLOCK: PlanClock = { day: 'wed', time: '18:00', zone: LA };
/** Wed 16 Dec 2026, 18:00 Pacific (PST, UTC-8): the week's post time. */
const POST = Date.UTC(2026, 11, 17, 2);
/** Fri 18 Dec and Sun 20 Dec 2026, 19:00 Pacific. */
const FRI = Date.UTC(2026, 11, 19, 3);
const SUN = Date.UTC(2026, 11, 21, 3);

const raid = (id: string, overrides: Partial<RaidEvent> = {}): RaidEvent => ({
  id,
  guildId: G,
  scheduleId: null,
  name: 'Raid night',
  instance: 'Molten Core',
  kind: 'raid',
  access: 'guild',
  size: 20,
  startsAt: FRI,
  durationMinutes: 180,
  status: 'open',
  roleTargets: null,
  lootMethodId: null,
  notes: null,
  rosterApprovedAt: null,
  rosterApprovedBy: null,
  configVersion: 1,
  ...overrides,
});

const signup = (eventId: string, memberId: string, overrides: Partial<Signup> = {}): Signup => ({
  id: `signup-${eventId}-${memberId}`,
  guildId: G,
  eventId,
  memberId,
  characterId: `char-${memberId}`,
  characterName: memberId,
  class: 'warrior',
  spec: 'fury',
  role: 'melee',
  alsoRoles: [],
  status: 'accepted',
  lateMinutes: null,
  note: null,
  signedUpAt: POST - DAY,
  updatedAt: POST - DAY,
  updatedBy: null,
  roster: 'pending',
  group: null,
  queued: false,
  promotedAt: null,
  ...overrides,
});

const MEMBERS: TickMember[] = ['aeryn', 'bram', 'cade', 'dax'].map((id, i) => ({
  memberId: id,
  discordId: `2000000000000000${10 + i}`,
  displayName: id,
  rank: 'raider',
  dmOptOut: false,
}));

const tickOf = (event: RaidEvent, signups: Signup[] = [], away: TickEvent['away'] = []) => ({
  event,
  timings: DEFAULT_TIMINGS,
  signups,
  away,
});

/** The week's raids: Friday (one out by answer, one by absence), Sunday, and some not listed. */
const weekEvents = (): TickEvent[] => [
  tickOf(
    raid('fri'),
    [
      signup('fri', 'aeryn', { implicit: true }),
      signup('fri', 'bram', { status: 'declined' }),
      signup('fri', 'cade', { implicit: true }),
    ],
    [{ memberId: 'dax', displayName: 'dax', reason: 'travel', summary: 'Dec 18' }],
  ),
  tickOf(raid('sun', { startsAt: SUN, instance: 'Blackwing Lair' }), [
    signup('sun', 'aeryn', { implicit: true }),
  ]),
  // Not listed: a dungeon, an open raid, a raid after the next post, and a cancelled one.
  tickOf(raid('dng', { kind: 'dungeon', name: 'Cathedral run', size: 5, startsAt: SUN + HOUR })),
  tickOf(raid('pug', { access: 'open', startsAt: SUN + 2 * HOUR })),
  tickOf(raid('later', { startsAt: POST + 7 * DAY + HOUR })),
  tickOf(raid('gone', { status: 'cancelled', startsAt: SUN + 3 * HOUR })),
];

const fields = (message: MessageData) => message.embeds?.[0]?.fields ?? [];
const description = (message: MessageData) => message.embeds?.[0]?.description ?? '';

describe('the plan week', () => {
  it('names a week by its post day on or before any date in it', () => {
    expect(planWeekOf('2026-12-16', 'wed')).toBe('2026-12-16');
    expect(planWeekOf('2026-12-18', 'wed')).toBe('2026-12-16');
    expect(planWeekOf('2026-12-22', 'wed')).toBe('2026-12-16');
    expect(planWeekOf('2026-12-23', 'wed')).toBe('2026-12-23');
    expect(planWeekOf('2027-01-01', 'sun')).toBe('2026-12-27');
    expect(addDays('2026-12-30', 7)).toBe('2027-01-06');
  });

  it('runs from the post time in the guild zone to the next one, across a DST change', () => {
    expect(planWeek('2026-12-18', CLOCK)).toEqual({
      week: '2026-12-16',
      startsAt: POST,
      endsAt: POST + 7 * DAY,
    });
    // US clocks spring forward on Sun 14 Mar 2027: 18:00 stays 18:00, so the week is an hour short.
    const march = planWeek('2027-03-10', CLOCK);
    expect(march.startsAt).toBe(Date.UTC(2027, 2, 11, 2));
    expect(march.endsAt).toBe(Date.UTC(2027, 2, 18, 1));
  });

  it('keeps last week live until the post time, and this week from it', () => {
    expect(livePlanWeek(POST - MIN, CLOCK).week).toBe('2026-12-09');
    expect(livePlanWeek(POST, CLOCK).week).toBe('2026-12-16');
    expect(livePlanWeek(POST + 6 * DAY, CLOCK).week).toBe('2026-12-16');
  });

  it('reads this, next, or a date as the week a command means', () => {
    // On the post day before the post goes out, "this" is the post about to go out.
    expect(resolvePlanWeek('this', POST - 2 * HOUR, CLOCK).week).toBe('2026-12-16');
    // The day before, it's last week's.
    expect(resolvePlanWeek('this', POST - DAY, CLOCK).week).toBe('2026-12-09');
    expect(resolvePlanWeek('next', POST - DAY, CLOCK).week).toBe('2026-12-16');
    expect(resolvePlanWeek('2026-12-20', POST - DAY, CLOCK).week).toBe('2026-12-16');
  });
});

describe('renderPlanPost', () => {
  const state = (attendance: CoordinatorConfig['attendance'] = 'opt-out') => ({
    config: { ...defaultConfig(G), attendance },
    events: weekEvents(),
    members: MEMBERS,
    actions: [],
  });
  const week = planWeek('2026-12-16', CLOCK);
  const plan = {
    guildId: G,
    week: '2026-12-16',
    text: 'Friday: progress on boss 4. @everyone be on time.',
    updatedBy: 'officer-1',
    updatedAt: POST - DAY,
  };

  it("leads with the officers' plan, then who's out of each guild raid left in the week", () => {
    const message = renderPlanPost({ week, plan, state: state(), now: POST });
    expect(message.embeds?.[0]?.title).toBe('Plan for the week of Dec 16');
    expect(description(message)).toBe(plan.text);
    expect(fields(message).map((f) => f.name)).toEqual([
      'Raid night · Molten Core',
      'Raid night · Blackwing Lair',
    ]);
    const [fri, sun] = fields(message);
    expect(fri?.value).toBe(`<t:${FRI / 1000}:F>\n-# 2/20 in · 2 out\n**Out** bram, dax`);
    expect(sun?.value).toBe(`<t:${SUN / 1000}:F>\n-# 1/20 in · 0 out\nNobody's out`);
    // The plan is posted as written and never pings.
    expect(message.allowed_mentions).toEqual({ parse: [] });
    expect(message.components).toBeUndefined();
  });

  it('says going in a signup guild', () => {
    const [fri] = fields(renderPlanPost({ week, plan, state: state('signup'), now: POST }));
    expect(fri?.value).toContain('-# 2/20 going · 2 out');
  });

  it('says when the officers have no plan yet, and drops raids once they start', () => {
    const message = renderPlanPost({ week, plan: null, state: state(), now: FRI + MIN });
    expect(description(message)).toBe('-# No plan from the officers yet.');
    expect(fields(message).map((f) => f.name)).toEqual(['Raid night · Blackwing Lair']);
    const done = renderPlanPost({ week, plan: null, state: state(), now: SUN + MIN });
    expect(description(done)).toBe(
      '-# No plan from the officers yet.\n\n-# No guild raids left this week.',
    );
    expect(fields(done)).toEqual([]);
  });

  it('links each raid to its post, and fits a long plan and long out lists in one embed', () => {
    const many: TickMember[] = Array.from({ length: 60 }, (_, i) => ({
      memberId: `m${i}`,
      discordId: `3000000000000000${i}`,
      displayName: `Longcharactername${i}`,
      rank: 'raider',
      dmOptOut: false,
    }));
    const events = Array.from({ length: 4 }, (_, d) =>
      tickOf(
        raid(`r${d}`, { startsAt: FRI + d * HOUR }),
        many.map((m) =>
          signup(`r${d}`, m.memberId, { status: 'declined', characterName: m.displayName }),
        ),
      ),
    );
    const post = {
      id: 'post-r0',
      guildId: G,
      eventId: 'r0',
      rule: 'post',
      target: SIGNUPS,
      status: 'sent' as const,
      discordMessageId: 'msg-r0',
      detail: null,
      renderHash: null,
      claimedAt: POST,
      finishedAt: POST,
    };
    const message = renderPlanPost({
      week,
      plan: { ...plan, text: 'x'.repeat(2000) },
      state: { ...state(), events, members: many, actions: [post] },
      now: POST,
      links: { discordGuildId: '100000000000000009', siteUrl: null },
    });
    const [first] = fields(message);
    expect(first?.value).toContain(
      '[Raid post](https://discord.com/channels/100000000000000009/100000000000000001/msg-r0)',
    );
    expect(first?.value).toMatch(/\+\d+ more$/);
    const embed = message.embeds?.[0];
    const total =
      (embed?.title?.length ?? 0) +
      (embed?.description?.length ?? 0) +
      fields(message).reduce((n, f) => n + f.name.length + f.value.length, 0);
    expect(total).toBeLessThanOrEqual(6000);
    for (const f of fields(message)) expect(f.value.length).toBeLessThanOrEqual(1024);
  });
});

describe('the weekly plan post tick', () => {
  let store: ReturnType<typeof createMemoryCoordinatorStore>;
  let discord: ReturnType<typeof createFakeDiscord>;
  let events: TickEvent[];
  let ports: TickPorts;

  beforeEach(async () => {
    store = createMemoryCoordinatorStore();
    discord = createFakeDiscord();
    events = weekEvents();
    ports = {
      store: tickStore(store),
      source: createStateSource(() => ({ guildId: G, events, members: MEMBERS }), store),
      raids: createFakeRaids(),
      discord,
      polls: createFakePolls(),
      timeZone: LA,
    };
    await store.setConfig(G, { signupChannelId: SIGNUPS, attendance: 'opt-out' }, 0);
  });

  const planPosts = () =>
    discord.sent.filter((s) => s.message.embeds?.[0]?.title?.startsWith('Plan for the week'));

  it("is off by default, so a guild that hasn't turned it on (Vintage) sees nothing", async () => {
    await store.setConfig(G, { attendance: 'signup' }, 0);
    await store.setWeeklyPlan(G, '2026-12-16', 'A plan', null, 0);
    await runTick(ports, G, POST + HOUR);
    expect(planPosts()).toEqual([]);
    expect(await store.listActions(G, { eventIds: [PLAN_POST_EVENT_ID] })).toEqual([]);
  });

  it('posts once at the post time, never twice, and edits when the plan or who is out changes', async () => {
    await store.setConfig(G, { planPost: true, planPostChannelId: PLANS }, 0);
    await runTick(ports, G, POST - MIN);
    // Turned on mid-week, it posts the live week (last week's, before this post time) at once.
    const before = planPosts();
    expect(before).toHaveLength(1);
    expect(before[0]?.message.embeds?.[0]?.title).toBe('Plan for the week of Dec 9');

    discord.sent.length = 0;
    await runTick(ports, G, POST);
    await runTick(ports, G, POST + 5 * MIN);
    expect(planPosts()).toEqual([
      expect.objectContaining({ kind: 'post', to: PLANS, messageId: expect.any(String) }),
    ]);
    const [posted] = planPosts();
    expect(description(posted?.message ?? {})).toBe('-# No plan from the officers yet.');
    expect(await store.listActions(G, { eventIds: [PLAN_POST_EVENT_ID] })).toContainEqual(
      expect.objectContaining({
        rule: 'plan-post-2026-12-16',
        target: PLANS,
        status: 'sent',
        detail: 'no plan saved yet',
      }),
    );

    // The officers save the plan: the same message is edited, once.
    await store.setWeeklyPlan(G, '2026-12-16', 'Friday: boss 4.', 'officer-1', POST + HOUR);
    await runTick(ports, G, POST + HOUR);
    await runTick(ports, G, POST + HOUR + 5 * MIN);
    // Someone posts an absence for Sunday: edited again.
    events = events.map((t) =>
      t.event.id === 'sun'
        ? {
            ...t,
            away: [{ memberId: 'cade', displayName: 'cade', reason: null, summary: 'Dec 20' }],
          }
        : t,
    );
    await runTick(ports, G, POST + 2 * HOUR);
    const edits = planPosts().filter((s) => s.kind === 'edit');
    expect(edits.map((s) => s.messageId)).toEqual([posted?.messageId, posted?.messageId]);
    expect(description(edits[0]?.message ?? {})).toBe('Friday: boss 4.');
    expect(fields(edits[1]?.message ?? {})[1]?.value).toContain('**Out** cade');
    expect(planPosts().filter((s) => s.kind === 'post')).toHaveLength(1);
  });

  it('posts a new message for the next week at its post time, in the signup channel by default', async () => {
    await store.setConfig(G, { planPost: true }, 0);
    await runTick(ports, G, POST);
    await runTick(ports, G, POST + 7 * DAY - MIN);
    await runTick(ports, G, POST + 7 * DAY);
    const posts = planPosts().filter((s) => s.kind === 'post');
    expect(posts.map((s) => [s.to, s.message.embeds?.[0]?.title])).toEqual([
      [SIGNUPS, 'Plan for the week of Dec 16'],
      [SIGNUPS, 'Plan for the week of Dec 23'],
    ]);
  });

  it('posts at the time in its own zone when the config names one', async () => {
    await store.setConfig(G, { planPost: true, planPostTimeZone: 'America/New_York' }, 0);
    // 18:00 New York is 15:00 Pacific, three hours before the Pacific post time.
    await runTick(ports, G, POST - 3 * HOUR + MIN);
    expect(planPosts().at(-1)?.message.embeds?.[0]?.title).toBe('Plan for the week of Dec 16');
  });

  it('posts it again when it was deleted in Discord', async () => {
    await store.setConfig(G, { planPost: true }, 0);
    await runTick(ports, G, POST);
    events = events.slice(1);
    discord.failWith = new DiscordRestError('PATCH', '/messages', 404, {
      code: 10008,
      message: 'Unknown Message',
    });
    const report = await runTick(ports, G, POST + HOUR);
    expect(report.outcomes).toContainEqual(
      expect.objectContaining({ rule: 'plan-post-2026-12-16', status: 'failed' }),
    );
    discord.failWith = null;
    discord.sent.length = 0;
    await runTick(ports, G, POST + 2 * HOUR);
    expect(planPosts().map((s) => s.kind)).toEqual(['post']);
  });

  it('posts nothing while paused or with nowhere to post', async () => {
    await store.setConfig(G, { planPost: true, paused: true }, 0);
    await runTick(ports, G, POST);
    await store.setConfig(G, { paused: false, signupChannelId: null }, 0);
    await runTick(ports, G, POST);
    expect(planPosts()).toEqual([]);
  });
});

describe('the plan commands', () => {
  const clock = fixedClock(POST - DAY);
  const brand: GuildBrand = { ...DEFAULT_BRAND, defaultTimeZone: LA };
  const registry = testRegistry<CoordinatorDeps>([...coordinatorCommands], clock, brand);
  const officer = makeCaller('officer', { memberId: 'officer-1' });
  const leader = makeCaller('leader');
  let deps: ReturnType<typeof createMemoryCoordinatorDeps>;
  const run = (name: string, input: unknown, caller = officer) =>
    registry.execute({ name, input, caller }, deps);

  beforeEach(async () => {
    deps = createMemoryCoordinatorDeps(() => ({
      guildId: G,
      events: weekEvents(),
      members: MEMBERS,
    }));
    await deps.coordinator.setConfig(G, { signupChannelId: SIGNUPS, attendance: 'opt-out' }, 0);
  });

  it("saves the week's plan for officers only, and says when the post is off", async () => {
    expect(await run('coordinator-plan-set', { text: 'Plan', week: 'next' }, leader)).toMatchObject(
      {
        error: { code: 'COMMAND_NOT_FOUND' },
      },
    );
    expect(
      await run('coordinator-plan-set', { text: '  Friday: boss 4.  ', week: 'next' }),
    ).toMatchObject({
      success: true,
      reasoning: expect.stringMatching(/week of Dec 16; the weekly plan post is off/),
      data: {
        week: '2026-12-16',
        postsAt: POST,
        plan: { week: '2026-12-16', text: 'Friday: boss 4.', updatedBy: 'officer-1' },
      },
    });
    expect(deps.ticks).toEqual([]);
  });

  it('refuses a week that is over, text that is too long, and a bad date', async () => {
    expect(await run('coordinator-plan-set', { text: 'Old', week: '2026-12-01' })).toMatchObject({
      error: { code: 'WEEK_PASSED' },
    });
    expect(
      await run('coordinator-plan-set', { text: 'x'.repeat(2001), week: 'next' }),
    ).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    expect(await run('coordinator-plan-set', { text: 'x', week: '2026-02-30' })).toMatchObject({
      error: { code: 'VALIDATION_ERROR' },
    });
  });

  it('runs a tick at once when the week is live, and clears a plan with null', async () => {
    await deps.coordinator.setConfig(G, { planPost: true }, 0);
    await run('coordinator-plan-set', { text: 'Next week', week: 'next' });
    expect(deps.ticks).toEqual([]);
    expect(await run('coordinator-plan-set', { text: 'This week', week: 'this' })).toMatchObject({
      reasoning: expect.stringMatching(/week of Dec 9; the post updates/),
    });
    expect(deps.ticks).toEqual([G]);
    expect(await run('coordinator-plan-set', { text: null, week: 'next' })).toMatchObject({
      success: true,
      data: { plan: null },
    });
    expect(await deps.coordinator.listWeeklyPlans(G)).toEqual([
      expect.objectContaining({ week: '2026-12-09', text: 'This week' }),
    ]);
  });

  it('previews the post without sending it', async () => {
    await deps.coordinator.setConfig(G, { planPost: true }, 0);
    await run('coordinator-plan-set', { text: 'Friday: boss 4.', week: 'next' });
    expect(
      await run('coordinator-plan-preview', { week: 'next' }, makeCaller('member')),
    ).toMatchObject({
      error: { code: 'COMMAND_NOT_FOUND' },
    });
    const preview = await run('coordinator-plan-preview', { week: 'next' }, leader);
    expect(preview).toMatchObject({
      success: true,
      reasoning: expect.stringMatching(/isn't up yet/),
      data: {
        week: '2026-12-16',
        postsAt: POST,
        planPost: true,
        channelId: SIGNUPS,
        posted: null,
        plan: { text: 'Friday: boss 4.' },
        raids: [
          { eventId: 'fri', startsAt: FRI, out: ['bram', 'dax'] },
          { eventId: 'sun', startsAt: SUN, out: [] },
        ],
      },
    });
    const message = (preview as { data: { message: MessageData } }).data.message;
    expect(description(message)).toBe('Friday: boss 4.');
    expect(deps.ticks).toEqual([]);
  });

  it('takes the plan post settings, checking the time and zone', async () => {
    expect(
      await run('coordinator-config-set', {
        planPost: true,
        planPostDay: 'wed',
        planPostTime: '19:30',
        planPostTimeZone: LA,
        planPostChannelId: PLANS,
      }),
    ).toMatchObject({
      success: true,
      data: {
        planPost: true,
        planPostDay: 'wed',
        planPostTime: '19:30',
        planPostTimeZone: LA,
        planPostChannelId: PLANS,
      },
    });
    for (const bad of [
      { planPostTime: '7pm' },
      { planPostTime: '24:00' },
      { planPostTimeZone: 'Mars/Olympus' },
      { planPostDay: 'wednesday' },
    ]) {
      expect(await run('coordinator-config-set', bad)).toMatchObject({
        error: { code: 'VALIDATION_ERROR' },
      });
    }
  });
});
