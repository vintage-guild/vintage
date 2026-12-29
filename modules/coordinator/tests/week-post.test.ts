import { DiscordRestError, type MessageData } from '@vintage/discord-kit';
import { DEFAULT_TIMINGS, type RaidEvent, type Signup } from '@vintage/raids/contract';
import { beforeEach, describe, expect, it } from 'vitest';
import { WEEK_POST_EVENT_ID } from '../src/contract';
import { EMOJI_IDS } from '../src/domain/emoji-ids';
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
  const later = raid('later', { startsAt: WED + 20 * DAY, instance: 'Zul’Gurub' });
  // Not listed: no signup card yet, already started, or cancelled.
  const noCard = raid('nocard', { startsAt: WED + 2 * DAY, instance: 'Ruins of Ahn’Qiraj' });
  const started = raid('started', { startsAt: NOW - HOUR, instance: 'Onyxia’s Lair' });
  const sun = raid('sun', {
    startsAt: WED + 4 * DAY,
    instance: 'Onyxia’s Lair',
    status: 'cancelled',
  });
  const card = (eventId: string) => ({
    id: `post-${eventId}`,
    guildId: G,
    eventId,
    rule: 'post',
    target: SIGNUPS,
    status: 'sent' as const,
    discordMessageId: `msg-${eventId}`,
    detail: null,
    renderHash: null,
    claimedAt: NOW,
    finishedAt: NOW,
  });
  const state = (over: Partial<TickState> = {}): TickState => ({
    guildId: G,
    config: {} as TickState['config'],
    members: MEMBERS,
    events: [
      tickOf(later),
      tickOf(wed, [
        signup('wed', 'aeryn'),
        signup('wed', 'bram', { status: 'late', lateMinutes: 15 }),
        signup('wed', 'cade', { status: 'tentative' }),
      ]),
      tickOf(thu),
      tickOf(sat, [signup('sat', 'aeryn')]),
      tickOf(noCard),
      tickOf(started),
    ],
    cancelled: [tickOf(sun)],
    actions: ['wed', 'thu', 'sat', 'later', 'started', 'sun'].map(card),
    ...over,
  });
  const link = (id: string) => `https://discord.com/channels/${SERVER}/${SIGNUPS}/msg-${id}`;

  it('lists every raid with its card up, soonest first, however far out', () => {
    const message = renderWeekPost(state(), NOW, { discordGuildId: SERVER, siteUrl: null });
    expect(message.embeds?.[0]?.title).toBe('Upcoming raids');
    expect(description(message).split('\n\n')).toEqual([
      `**${at(WED)}** · Raid night · Molten Core\n-# 2/40 going · 1 tentative · [Signup card](${link('wed')})`,
      `**${at(WED + DAY)}** · Raid night · Blackwing Lair\n-# 0/40 going · signups locked · [Signup card](${link('thu')})`,
      `**${at(WED + 3 * DAY)}** · Dungeon · Cathedral run · Scarlet Monastery\n-# 1/5 going · [Signup card](${link('sat')})`,
      `**${at(WED + 20 * DAY)}** · Raid night · Zul’Gurub\n-# 0/40 going · [Signup card](${link('later')})`,
    ]);
  });

  it('leaves out cancelled raids, ones already started, and ones with no card yet', () => {
    const text = description(
      renderWeekPost(state(), NOW, { discordGuildId: SERVER, siteUrl: null }),
    );
    expect(text).not.toContain('Onyxia');
    expect(text).not.toContain('Cancelled');
    expect(text).not.toContain('Ruins of Ahn’Qiraj');
    // A cancelled raid still in the live list (not yet moved to `cancelled`) stays out too.
    const gone = state({ events: [tickOf({ ...wed, status: 'cancelled' })] });
    expect(description(renderWeekPost(gone, NOW))).toBe('No upcoming raids.');
  });

  it('has only the My signups button, and links to the site without a Discord server', () => {
    const message = renderWeekPost(state(), NOW, {
      discordGuildId: null,
      siteUrl: 'https://v.gg/',
    });
    expect(description(message)).toContain('[Signup card](https://v.gg)');
    expect(JSON.stringify(message.components)).toContain('"custom_id":"my-signups"');
    expect(JSON.stringify(message.components)).not.toContain('signup:');
    expect(message.allowed_mentions).toEqual({ parse: [] });
  });

  it('says so when no raid is coming up', () => {
    expect(description(renderWeekPost(state({ events: [], cancelled: [] }), NOW))).toBe(
      'No upcoming raids.',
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

  const icon = (name: string) => `<:${name}:${EMOJI_IDS[name]}>`;
  const description = (data: MessageData) => data.embeds?.[0]?.description ?? '';

  it('puts each answer on top with its status icon, and links each raid to its card', () => {
    const data = renderMySignups([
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
        link: 'https://discord.com/m',
      },
      {
        event: event(WED + 2 * DAY, 'Zul’Gurub'),
        status: null,
        characterName: null,
        lateMinutes: null,
        away: true,
        link: null,
      },
    ]);
    expect(data.embeds?.[0]?.title).toBe('Your upcoming signups');
    expect(description(data).split('\n\n')).toEqual([
      `${icon('status_late')} **Late 15 min** · [Molten Core](https://discord.com/m) · Bloodfen\n${at(WED)} · Raid night`,
      `${icon('status_queued')} **Not answered** · [Blackwing Lair](https://discord.com/x)\n${at(WED + DAY)} · Raid night`,
      `${icon('status_out')} **Absent** · Zul’Gurub\n${at(WED + 2 * DAY)} · Raid night`,
    ]);
    expect(renderMySignups([]).content).toBe('No upcoming raids.');
  });

  it('keeps the event kind with the time, and puts an event with no instance on top', () => {
    const rows = [
      {
        event: {
          name: 'Cathedral run',
          instance: 'Scarlet Monastery',
          size: 5,
          startsAt: WED,
          kind: 'dungeon' as const,
        },
        status: 'accepted' as const,
        characterName: 'Bloodfen',
        lateMinutes: null,
        away: false,
        link: 'https://discord.com/d',
      },
      {
        event: {
          name: 'Westfall levelling',
          instance: '',
          size: 0,
          startsAt: WED + DAY,
          kind: 'other' as const,
        },
        status: null,
        characterName: null,
        lateMinutes: null,
        away: false,
        link: 'https://discord.com/o',
      },
    ];
    expect(description(renderMySignups(rows)).split('\n\n')).toEqual([
      `${icon('status_going')} **Going** · [Scarlet Monastery](https://discord.com/d) · Bloodfen\n${at(WED)} · Dungeon · Cathedral run`,
      `${icon('status_queued')} **Not answered** · [Event · Westfall levelling](https://discord.com/o)\n${at(WED + DAY)}`,
    ]);
  });

  it('gives every answer its own icon', () => {
    const statuses = ['accepted', 'tentative', 'bench', 'declined'] as const;
    const lines = description(
      renderMySignups(
        statuses.map((status, i) => ({
          event: event(WED + i * DAY, 'Molten Core'),
          status,
          characterName: null,
          lateMinutes: null,
          away: false,
          link: null,
        })),
      ),
    )
      .split('\n\n')
      .map((b) => b.split('\n')[0]);
    expect(lines).toEqual([
      `${icon('status_going')} **Going** · Molten Core`,
      `${icon('status_tentative')} **Tentative** · Molten Core`,
      `${icon('status_standby')} **Standby** · Molten Core`,
      `${icon('status_out')} **Absent** · Molten Core`,
    ]);
  });

  it('stops at the embed limit and says how many more there are', () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({
      event: event(WED + i * DAY, 'Molten Core'),
      status: null,
      characterName: null,
      lateMinutes: null,
      away: false,
      link: `https://discord.com/channels/${'1'.repeat(18)}/${'2'.repeat(18)}/${'3'.repeat(18)}`,
    }));
    const text = description(renderMySignups(rows));
    expect(text.length).toBeLessThanOrEqual(4096);
    const blocks = text.split('\n\n');
    expect(blocks.at(-1)).toBe(`+${40 - (blocks.length - 1)} more`);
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
    discord.sent.filter((m) => m.message.embeds?.[0]?.title === 'Upcoming raids');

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
    const isWeek = (m: (typeof after)[number]) => m.message.embeds?.[0]?.title === 'Upcoming raids';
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

  it('keeps updating after the same signup card is reposted twice', async () => {
    signups = [signup('wed', 'aeryn')];
    await tick();
    const card = (await store.listActions(G, { eventIds: ['wed'] })).find(
      (a) => a.rule === 'post',
    )!;
    for (const at of [NOW + 600_000, NOW + 1_200_000]) {
      await store.completeAction(G, card.id, { status: 'failed', detail: 'repost requested' }, at);
      await tick(at);
    }
    signups.push(signup('wed', 'bram'));
    await tick(NOW + 1_800_000);
    expect(description(weekPosts().at(-1)!.message)).toContain('2/40 going');
    expect(weekPosts().map((m) => m.kind)).toEqual(['post', 'post', 'post', 'edit']);
  });

  it('edits changed content in place when the move is already claimed', async () => {
    await tick();
    const claim = ports.store.claimAction;
    ports.store.claimAction = async (key, now, staleMs) =>
      key.rule === 'week-post-move' ? null : claim(key, now, staleMs);
    later = [raid('fri', { startsAt: WED + 2 * DAY, instance: 'Zul’Gurub' })];
    await tick(NOW + 60_000);
    expect(weekPosts().map((m) => m.kind)).toEqual(['post', 'edit']);
    expect(description(weekPosts()[1]!.message)).toContain('Zul’Gurub');
  });

  it.each(['edited', 'deleted'])(
    'keeps a competing replacement when the old post was %s',
    async (outcome) => {
      await tick();
      const [week] = await store.listActions(G, { eventIds: [WEEK_POST_EVENT_ID] });
      const claim = ports.store.claimAction;
      ports.store.claimAction = async (key, now, staleMs) =>
        key.rule === 'week-post-move' ? null : claim(key, now, staleMs);
      discord.edit = async () => {
        await store.completeAction(
          G,
          week!.id,
          { status: 'sent', discordMessageId: 'replacement', renderHash: 'other-content' },
          NOW + 60_000,
        );
        if (outcome === 'edited') return;
        throw new DiscordRestError('PATCH', '/channels/x/messages/y', 404, {
          code: 10008,
          message: 'Unknown Message',
        });
      };
      later = [raid('fri', { startsAt: WED + 2 * DAY })];
      await tick(NOW + 60_000);
      expect(await store.listActions(G, { eventIds: [WEEK_POST_EVENT_ID] })).toMatchObject([
        { status: 'sent', discordMessageId: 'replacement', renderHash: 'other-content' },
      ]);
    },
  );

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
