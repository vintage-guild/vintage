import { DiscordRestError, type MessageData } from '@vintage/discord-kit';
import { DEFAULT_TIMINGS, type RaidEvent, type Signup } from '@vintage/raids/contract';
import { beforeEach, describe, expect, it } from 'vitest';
import { WEEK_POST_EVENT_ID } from '../src/contract';
import { renderMySignups, renderWeekPost } from '../src/domain/week-post';
import type { TickEvent, TickMember, TickPorts, TickState } from '../src/store';
import {
  createFakeDiscord,
  createFakePolls,
  createFakeRaids,
  createMemoryCoordinatorStore,
  createStateSource,
  tickStore,
} from '../src/testing';
import { runTick } from '../src/tick';

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const G = 'guild-test';
const SIGNUPS = '100000000000000001';
const SERVER = '100000000000000009';
/** Wed 2 Dec 2026, 20:00 New York. */
const WED = Date.UTC(2026, 11, 3, 1);
const NOW = WED - 2 * DAY;
const at = (ms: number) => `<t:${Math.floor(ms / 1000)}:F>`;

const raid = (id: string, overrides: Partial<RaidEvent> = {}): RaidEvent => ({
  id,
  guildId: G,
  scheduleId: null,
  name: 'Raid night',
  instance: 'Molten Core',
  kind: 'raid',
  access: 'guild',
  size: 40,
  startsAt: WED,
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
  signedUpAt: NOW,
  updatedAt: NOW,
  updatedBy: null,
  roster: 'pending',
  group: null,
  queued: false,
  promotedAt: null,
  ...overrides,
});

const MEMBERS: TickMember[] = ['aeryn', 'bram', 'cade'].map((id, i) => ({
  memberId: id,
  discordId: `2000000000000000${10 + i}`,
  displayName: id,
  rank: 'raider',
  dmOptOut: false,
}));

const tickOf = (event: RaidEvent, signups: Signup[] = []): TickEvent => ({
  event,
  timings: DEFAULT_TIMINGS,
  signups,
});

const description = (message: MessageData) => message.embeds?.[0]?.description ?? '';

describe('renderWeekPost', () => {
  const wed = raid('wed');
  const thu = raid('thu', { startsAt: WED + DAY, instance: 'Blackwing Lair', status: 'locked' });
  const sat = raid('sat', {
    startsAt: WED + 3 * DAY,
    kind: 'dungeon',
    name: 'Cathedral run',
    instance: 'Scarlet Monastery',
    size: 5,
  });
  const late = raid('later', { startsAt: WED + 9 * DAY });
  const sun = raid('sun', {
    startsAt: WED + 4 * DAY,
    instance: 'Onyxia’s Lair',
    status: 'cancelled',
  });
  const state = (over: Partial<TickState> = {}): TickState => ({
    guildId: G,
    config: {} as TickState['config'],
    members: MEMBERS,
    events: [
      tickOf(wed, [
        signup('wed', 'aeryn'),
        signup('wed', 'bram', { status: 'late', lateMinutes: 15 }),
        signup('wed', 'cade', { status: 'tentative' }),
      ]),
      tickOf(thu),
      tickOf(sat, [signup('sat', 'aeryn')]),
      tickOf(late),
    ],
    cancelled: [tickOf(sun)],
    actions: [
      {
        id: 'a1',
        guildId: G,
        eventId: 'wed',
        rule: 'post',
        target: SIGNUPS,
        status: 'sent',
        discordMessageId: 'msg-wed',
        detail: null,
        renderHash: null,
        claimedAt: NOW,
        finishedAt: NOW,
      },
    ],
    ...over,
  });

  it('lists the next 7 days soonest first, with counts and a link to each card', () => {
    const message = renderWeekPost(state(), NOW, { discordGuildId: SERVER, siteUrl: null });
    expect(message.embeds?.[0]?.title).toBe('This week’s raids');
    expect(description(message).split('\n\n')).toEqual([
      `**${at(WED)}** · Raid night · Molten Core\n-# 2/40 going · 1 tentative · [Signup card](https://discord.com/channels/${SERVER}/${SIGNUPS}/msg-wed)`,
      `**${at(WED + DAY)}** · Raid night · Blackwing Lair\n-# 0/40 going · signups locked`,
      `**${at(WED + 3 * DAY)}** · Dungeon · Cathedral run · Scarlet Monastery\n-# 1/5 going`,
      `~~${at(WED + 4 * DAY)} · Raid night · Onyxia’s Lair~~\n-# Cancelled`,
    ]);
  });

  it('has only the My signups button, and links to the site before a card is up', () => {
    const message = renderWeekPost(state(), NOW, {
      discordGuildId: null,
      siteUrl: 'https://v.gg/',
    });
    expect(description(message)).toContain('[Signup card](https://v.gg)');
    expect(JSON.stringify(message.components)).toContain('"custom_id":"my-signups"');
    expect(JSON.stringify(message.components)).not.toContain('signup:');
    expect(message.allowed_mentions).toEqual({ parse: [] });
  });

  it('says so when the week has no raids', () => {
    expect(description(renderWeekPost(state({ events: [], cancelled: [] }), NOW))).toBe(
      'No raids in the next 7 days.',
    );
  });
});

describe('renderMySignups', () => {
  const event = (startsAt: number, instance: string) => ({
    name: 'Raid night',
    instance,
    size: 40,
    startsAt,
    kind: 'raid' as const,
  });

  it('shows each answer, an absence, and a link where they have not answered', () => {
    expect(
      renderMySignups([
        {
          event: event(WED + DAY, 'Blackwing Lair'),
          status: null,
          characterName: null,
          lateMinutes: null,
          away: false,
          link: 'https://discord.com/x',
        },
        {
          event: event(WED, 'Molten Core'),
          status: 'late',
          characterName: 'Bloodfen',
          lateMinutes: 15,
          away: false,
          link: null,
        },
        {
          event: event(WED + 2 * DAY, 'Zul’Gurub'),
          status: null,
          characterName: null,
          lateMinutes: null,
          away: true,
          link: null,
        },
      ]).split('\n'),
    ).toEqual([
      '**Your signups for the next 7 days**',
      `${at(WED)} · Raid night · Molten Core · Late 15 min · Bloodfen`,
      `${at(WED + DAY)} · Raid night · Blackwing Lair · [Not answered](https://discord.com/x)`,
      `${at(WED + 2 * DAY)} · Raid night · Zul’Gurub · Absent`,
    ]);
    expect(renderMySignups([])).toBe('No raids in the next 7 days.');
  });
});

describe('runTick: the week post', () => {
  let store: ReturnType<typeof createMemoryCoordinatorStore>;
  let discord: ReturnType<typeof createFakeDiscord>;
  let ports: TickPorts;
  let signups: Signup[];
  let later: RaidEvent[];
  const tick = (now = NOW) => runTick(ports, G, now);
  const weekPosts = () =>
    discord.sent.filter((m) => m.message.embeds?.[0]?.title === 'This week’s raids');

  beforeEach(async () => {
    store = createMemoryCoordinatorStore();
    discord = createFakeDiscord();
    signups = [];
    later = [];
    ports = {
      // As production: a tick reads actions from its state, never lists them.
      store: tickStore(store),
      raids: createFakeRaids(),
      discord,
      polls: createFakePolls(),
      source: createStateSource(
        () => ({
          guildId: G,
          events: [tickOf(raid('wed'), signups), ...later.map((e) => tickOf(e))],
          members: MEMBERS,
        }),
        store,
      ),
    };
    await store.setConfig(G, { signupChannelId: SIGNUPS, weekPost: true }, 0);
  });

  it('is off until an officer turns it on', async () => {
    await store.setConfig(G, { weekPost: false }, 0);
    await tick();
    expect(weekPosts()).toEqual([]);
  });

  it('posts once, then edits only when what it shows changes', async () => {
    await tick();
    await tick();
    expect(weekPosts().map((m) => m.kind)).toEqual(['post']);
    signups = [signup('wed', 'aeryn')];
    await tick();
    const [post, edit] = weekPosts();
    expect(edit?.kind).toBe('edit');
    expect(edit?.messageId).toBe(post?.messageId);
    expect(description(edit!.message)).toContain('1/40 going');
    await tick();
    expect(weekPosts()).toHaveLength(2);
    const [logged] = await store.listActions(G, { eventIds: [WEEK_POST_EVENT_ID] });
    expect(logged).toMatchObject({ rule: 'week-post', target: SIGNUPS, status: 'sent' });
  });

  it('moves back to the bottom when the bot posts a signup card below it', async () => {
    await tick();
    const [first] = weekPosts();
    later = [raid('fri', { startsAt: WED + 2 * DAY, instance: 'Zul’Gurub' })];
    await tick(NOW + 60_000);
    const after = discord.sent.slice(discord.sent.indexOf(first!) + 1);
    const isWeek = (m: (typeof after)[number]) =>
      m.message.embeds?.[0]?.title === 'This week’s raids';
    const moved = after.findIndex(isWeek);
    expect(after.slice(0, moved).some((m) => m.kind === 'post' && m.to === SIGNUPS)).toBe(true);
    expect(after.slice(moved).map((m) => m.kind)).toEqual(['post', 'remove']);
    expect(after[moved + 1]?.messageId).toBe(first?.messageId);
    const logged = await store.listActions(G, { eventIds: [WEEK_POST_EVENT_ID] });
    expect(logged.find((a) => a.rule === 'week-post')?.discordMessageId).toBe(
      after[moved]?.messageId,
    );
    expect(logged.find((a) => a.rule === 'week-post-move')).toMatchObject({ status: 'sent' });
    const sentSoFar = discord.sent.length;
    await tick(NOW + 120_000);
    expect(discord.sent).toHaveLength(sentSoFar);
  });

  it('moves once per card when two ticks overlap', async () => {
    await tick();
    later = [raid('fri', { startsAt: WED + 2 * DAY })];
    await Promise.all([tick(NOW + 60_000), tick(NOW + 60_000)]);
    expect(weekPosts().filter((m) => m.kind === 'post')).toHaveLength(2);
    expect(discord.sent.filter((m) => m.kind === 'remove')).toHaveLength(1);
  });

  it('posts again if someone deleted it in Discord', async () => {
    await tick();
    discord.edit = async () => {
      throw new DiscordRestError('PATCH', '/channels/x/messages/y', 404, {
        code: 10008,
        message: 'Unknown Message',
      });
    };
    signups = [signup('wed', 'aeryn')];
    const report = await tick();
    expect(report.outcomes).toContainEqual(
      expect.objectContaining({ rule: 'week-post', status: 'failed' }),
    );
    await tick();
    expect(weekPosts().filter((m) => m.kind === 'post')).toHaveLength(2);
  });
});
