// Opt-out attendance (second-guild plan, workstream D): the expected ranks are in for every guild
// raid unless an absence or their own answer says they're out, nobody is chased, and the raid post
// shows the plan and who's out. Signup guilds (Vintage) keep the signup flow exactly.
import { DEFAULT_TIMINGS, type RaidEvent, type Signup } from '@vintage/raids/contract';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderSignupPost } from '../src/domain/card';
import { nonResponders } from '../src/domain/plan';
import { renderDigest } from '../src/domain/render';
import type { TickAway, TickEvent, TickMember, TickPorts } from '../src/store';
import {
  buttonLabels,
  createFakeDiscord,
  createFakePolls,
  createFakeRaids,
  createMemoryCoordinatorStore,
  createStateSource,
  messageText,
} from '../src/testing';
import { runTick } from '../src/tick';

const HOUR = 3600 * 1000;
const G = 'guild-test';
const SIGNUPS = '100000000000000001';
const OPS = '100000000000000002';
const START = Date.UTC(2026, 10, 12, 1);
const TIMINGS = { ...DEFAULT_TIMINGS, reminderHours: [72, 24] };

const member = (id: string, rank: TickMember['rank']): TickMember => ({
  memberId: id,
  discordId: `2000000000000000${id.length}${id.charCodeAt(0)}`,
  displayName: id,
  rank,
  dmOptOut: false,
});

const MEMBERS = [
  member('aeryn', 'raider'),
  member('bram', 'raider'),
  member('cade', 'raider'),
  member('dax', 'raider'), // no main character: the sync can't count them in
  member('pip', 'member'), // not an expected rank
];

const signup = (memberId: string, overrides: Partial<Signup> = {}): Signup => ({
  id: `signup-${memberId}`,
  guildId: G,
  eventId: 'raid-1',
  memberId,
  characterId: `char-${memberId}`,
  characterName: memberId.charAt(0).toUpperCase() + memberId.slice(1),
  class: 'mage',
  spec: 'frost',
  role: 'ranged',
  alsoRoles: [],
  status: 'accepted',
  lateMinutes: null,
  note: null,
  signedUpAt: START - 100 * HOUR,
  updatedAt: START - 100 * HOUR,
  updatedBy: null,
  roster: 'pending',
  group: null,
  queued: false,
  promotedAt: null,
  ...overrides,
});

describe('opt-out attendance', () => {
  let event: RaidEvent;
  let signups: Signup[];
  let away: TickAway[];
  let store: ReturnType<typeof createMemoryCoordinatorStore>;
  let discord: ReturnType<typeof createFakeDiscord>;
  let raids: ReturnType<typeof createFakeRaids>;
  let synced: string[][];
  let ports: TickPorts;

  const tick = (at: number) => runTick(ports, G, at);
  const rules = async () => (await store.listActions(G)).map((a) => `${a.rule}|${a.status}`);
  const card = () => discord.sent.filter((s) => s.to === SIGNUPS).at(-1)!.message;

  beforeEach(async () => {
    event = {
      id: 'raid-1',
      guildId: G,
      scheduleId: 'sched-1',
      name: 'Mythic night',
      instance: 'Molten Core',
      kind: 'raid',
      access: 'guild',
      size: 20,
      startsAt: START,
      durationMinutes: 180,
      status: 'open',
      roleTargets: null,
      lootMethodId: null,
      notes: null,
      rosterApprovedAt: null,
      rosterApprovedBy: null,
      configVersion: 1,
    };
    // Cade already said they're out on Discord.
    signups = [signup('cade', { status: 'declined', updatedBy: 'cade' })];
    away = [];
    synced = [];
    store = createMemoryCoordinatorStore();
    discord = createFakeDiscord();
    raids = createFakeRaids();
    // Like raids' signup-implicit-sync: anyone expected without an answer or an absence is in.
    raids.syncImplicit = async (_g, _eventId, memberIds) => {
      synced.push([...memberIds]);
      const awayIds = new Set(away.map((a) => a.memberId));
      const before = signups.length;
      // A leader's roster-remove keeps a member out of this raid (#508).
      const removed = new Set((event.removedMembers ?? []).map((r) => r.memberId));
      memberIds = memberIds.filter((id) => !removed.has(id));
      const expected = new Set(memberIds);
      signups = signups.filter(
        (s) => !s.implicit || (expected.has(s.memberId) && !awayIds.has(s.memberId)),
      );
      let changed = signups.length !== before;
      for (const id of memberIds) {
        if (id === 'dax' || awayIds.has(id) || signups.some((s) => s.memberId === id)) continue;
        signups.push(signup(id, { implicit: true }));
        changed = true;
      }
      return { changed };
    };
    const events = (): TickEvent[] => [
      {
        event,
        timings: TIMINGS,
        signups,
        away: away.filter((a) => !signups.some((s) => s.memberId === a.memberId)),
      },
    ];
    ports = {
      store,
      raids,
      discord,
      polls: createFakePolls(),
      source: createStateSource(() => ({ guildId: G, events: events(), members: MEMBERS }), store),
    };
    await store.setConfig(
      G,
      { signupChannelId: SIGNUPS, opsChannelId: OPS, dmReminders: true, attendance: 'opt-out' },
      0,
    );
  });

  it('counts the expected ranks in before planning, and the post shows who is in and out', async () => {
    await tick(START - 100 * HOUR);
    expect(synced).toEqual([['aeryn', 'bram', 'cade', 'dax']]);
    expect(signups.filter((s) => s.implicit).map((s) => s.memberId)).toEqual(['aeryn', 'bram']);
    const text = messageText(card());
    expect(text).toContain("Everyone's in unless they're out");
    expect(text).toContain('**2** in');
    expect(text).toContain('**1** out');
    expect(text).toContain('**Out** Cade');
    expect(text).not.toContain('Signups open');
    expect(buttonLabels(card())).toEqual(["I'm in", 'Late', 'Tentative', "I'm out", 'Manage']);
  });

  it('takes someone out when an absence lands after they were counted in', async () => {
    await tick(START - 100 * HOUR);
    away = [{ memberId: 'aeryn', displayName: 'aeryn', reason: 'work', summary: 'Nov 11' }];
    await tick(START - 99 * HOUR);
    expect(signups.map((s) => s.memberId).sort()).toEqual(['bram', 'cade']);
    const text = messageText(card());
    expect(text).toContain('**1** in');
    expect(text).toContain('**Out** aeryn · Cade');
  });

  it('sends no reminders or reminder DMs, and the digest has no Not answered', async () => {
    await tick(START - 100 * HOUR); // post
    await tick(START - 72 * HOUR);
    await tick(START - 24 * HOUR);
    await tick(START - 12 * HOUR); // digest
    const logged = await rules();
    expect(logged.filter((r) => /^(remind|dm)-/.test(r))).toEqual([]);
    expect(discord.sent.filter((s) => s.kind === 'dm')).toEqual([]);
    const digest = discord.sent.find(
      (s) => s.to === OPS && s.message.content?.includes('confirmed'),
    );
    expect(digest).toBeDefined();
    const content = digest!.message.content ?? '';
    expect(content).not.toContain('Not answered');
    expect(content).not.toContain('Everyone expected has answered');
    // Dax has no main, so the bot couldn't count them in: the officers hear it.
    expect(content).toContain('Not counted in, no main character (1): dax');
  });

  it('shows a member a leader removed as out, with the reason only in the digest (#508)', async () => {
    await tick(START - 100 * HOUR);
    // A leader's roster-remove: the signup goes and the raid keeps the mark.
    signups = signups.filter((s) => s.memberId !== 'aeryn');
    event = {
      ...event,
      removedMembers: [{ memberId: 'aeryn', by: 'rook', at: START - 99 * HOUR }],
    };
    await tick(START - 99 * HOUR);
    expect(signups.some((s) => s.memberId === 'aeryn')).toBe(false);
    const text = messageText(card());
    expect(text).toContain('**1** in');
    expect(text).toContain('**Out** aeryn · Cade');
    expect(text).not.toContain('removed by a leader');
    await tick(START - 12 * HOUR); // digest
    const content =
      discord.sent.find((s) => s.to === OPS && s.message.content?.includes('confirmed'))?.message
        .content ?? '';
    expect(content).toContain('aeryn (removed by a leader)');
    // Not "couldn't count in": the bot left them out on purpose.
    expect(content).toContain('Not counted in, no main character (1): dax');
  });

  it("ignores a removal mark once the guild takes signups again: they're just unanswered", async () => {
    await store.setConfig(
      G,
      { signupChannelId: SIGNUPS, opsChannelId: OPS, dmReminders: true, attendance: 'signup' },
      1,
    );
    event = {
      ...event,
      removedMembers: [{ memberId: 'aeryn', by: 'rook', at: START - 101 * HOUR }],
    };
    await tick(START - 100 * HOUR);
    expect(messageText(card())).not.toContain('aeryn');
    expect(
      nonResponders(await ports.source.load(G, START - 100 * HOUR), {
        event,
        timings: TIMINGS,
        signups,
      }).map((m) => m.memberId),
    ).toContain('aeryn');
  });

  it('leaves dungeons and open raids to sign-ups, without chasing anyone', async () => {
    event = { ...event, kind: 'dungeon', size: 5 };
    await tick(START - 100 * HOUR);
    expect(synced).toEqual([]);
    expect(buttonLabels(card())).toContain('Accept');
    await tick(START - 24 * HOUR);
    expect((await rules()).filter((r) => r.startsWith('remind-'))).toEqual([]);
    // Nobody was chased, so the digest doesn't claim everyone answered.
    await tick(START - 12 * HOUR);
    const digest = discord.sent.find(
      (s) => s.to === OPS && s.message.content?.includes('confirmed'),
    );
    expect(digest).toBeDefined();
    expect(digest!.message.content).not.toContain('Everyone expected has answered');
    expect(digest!.message.content).not.toContain('Not answered');
  });

  it('clears the rows it made once the guild switches back to signups', async () => {
    await tick(START - 100 * HOUR);
    expect(signups.filter((s) => s.implicit).map((s) => s.memberId)).toEqual(['aeryn', 'bram']);
    await store.setConfig(
      G,
      { signupChannelId: SIGNUPS, opsChannelId: OPS, dmReminders: true, attendance: 'signup' },
      1,
    );
    await tick(START - 99 * HOUR);
    expect(synced.at(-1)).toEqual([]);
    expect(signups.map((s) => s.memberId)).toEqual(['cade']);
    // With nothing implicit left, a signup guild's tick stops calling the sync.
    const calls = synced.length;
    await tick(START - 98 * HOUR);
    expect(synced.length).toBe(calls);
  });
});

describe('signup attendance (the default) is unchanged', () => {
  it('never syncs, and reminds and DMs non-responders', async () => {
    const store = createMemoryCoordinatorStore();
    const discord = createFakeDiscord();
    const raids = createFakeRaids();
    const event: RaidEvent = {
      id: 'raid-1',
      guildId: G,
      scheduleId: 'sched-1',
      name: 'MC nights',
      instance: 'Molten Core',
      kind: 'raid',
      access: 'guild',
      size: 20,
      startsAt: START,
      durationMinutes: 180,
      status: 'open',
      roleTargets: null,
      lootMethodId: null,
      notes: null,
      rosterApprovedAt: null,
      rosterApprovedBy: null,
      configVersion: 1,
    };
    const ports: TickPorts = {
      store,
      raids,
      discord,
      polls: createFakePolls(),
      source: createStateSource(
        () => ({
          guildId: G,
          events: [{ event, timings: TIMINGS, signups: [signup('aeryn')] }],
          members: MEMBERS,
        }),
        store,
      ),
    };
    await store.setConfig(G, { signupChannelId: SIGNUPS, opsChannelId: OPS }, 0);
    expect((await store.getConfig(G)).attendance).toBe('signup');
    await runTick(ports, G, START - 100 * HOUR);
    await runTick(ports, G, START - 24 * HOUR);
    expect(raids.calls.some((c) => c.startsWith('sync-implicit'))).toBe(false);
    const posted = discord.sent.find((s) => s.to === SIGNUPS)!.message;
    expect(messageText(posted)).toContain('Signups open');
    expect(buttonLabels(posted)).toEqual([
      'Accept',
      'Late',
      'Tentative',
      'Standby',
      'Absent',
      'Manage',
    ]);
    const actions = (await store.listActions(G)).map((a) => a.rule);
    expect(actions).toContain('remind-24h');
    expect(actions.filter((r) => r === 'dm-24h').length).toBeGreaterThan(0);
  });

  it('renders the same card for signup as with no attendance option', () => {
    const tickEvent: TickEvent = {
      event: {
        id: 'raid-1',
        guildId: G,
        scheduleId: null,
        name: 'MC nights',
        instance: 'Molten Core',
        kind: 'raid',
        access: 'guild',
        size: 20,
        startsAt: START,
        durationMinutes: 180,
        status: 'open',
        roleTargets: null,
        lootMethodId: null,
        notes: null,
        rosterApprovedAt: null,
        rosterApprovedBy: null,
        configVersion: 1,
      },
      timings: TIMINGS,
      signups: [signup('aeryn'), signup('cade', { status: 'declined' })],
    };
    expect(renderSignupPost(tickEvent, MEMBERS, { attendance: 'signup' })).toEqual(
      renderSignupPost(tickEvent, MEMBERS),
    );
    const waiting = [MEMBERS[1]!];
    expect(renderDigest(tickEvent, MEMBERS, waiting, null, { optOut: false })).toEqual(
      renderDigest(tickEvent, MEMBERS, waiting),
    );
  });

  it('only an opt-out guild has no non-responders', async () => {
    const state = {
      guildId: G,
      events: [],
      members: MEMBERS,
      actions: [],
    };
    const tickEvent = {
      event: { id: 'raid-1', kind: 'raid', access: 'guild', startsAt: START } as RaidEvent,
      timings: TIMINGS,
      signups: [],
    };
    const config = (await createMemoryCoordinatorStore().getConfig(G)) as Parameters<
      typeof nonResponders
    >[0]['config'];
    expect(nonResponders({ ...state, config }, tickEvent).map((m) => m.memberId)).toEqual([
      'aeryn',
      'bram',
      'cade',
      'dax',
    ]);
    expect(
      nonResponders({ ...state, config: { ...config, attendance: 'opt-out' } }, tickEvent),
    ).toEqual([]);
  });
});
