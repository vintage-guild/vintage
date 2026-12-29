import { decodeRaidImport } from '@vintage/bridge-format';
import { createFakeDecisions } from '@vintage/decisions/testing';
import { DiscordRestError, type MessageData } from '@vintage/discord-kit';
import { DEFAULT_TIMINGS, type RaidEvent, type Signup } from '@vintage/raids/contract';
import { beforeEach, describe, expect, it } from 'vitest';
import type { TickEvent, TickMember, TickPorts } from '../src/store';
import {
  buttonLabels,
  createFakeDiscord,
  createFakePolls,
  createFakeRaids,
  createMemoryCoordinatorStore,
  createStateSource,
  messageText,
} from '../src/testing';
import { runTick, sendTestDms } from '../src/tick';

const HOUR = 3600 * 1000;
const G = 'guild-test';
const SIGNUPS = '100000000000000001';
const OPS = '100000000000000002';
const START = Date.UTC(2026, 10, 12, 1); // Wed 11 Nov 2026 20:00 EST
/** A schedule with two reminders, so the overtake and tidy rules have something to work on. */
const TWO_REMINDERS = { ...DEFAULT_TIMINGS, reminderHours: [72, 24] };

const member = (id: string, rank: TickMember['rank'], dmOptOut = false): TickMember => ({
  memberId: id,
  discordId: `20000000000000000${id.length}${id.charCodeAt(0)}`,
  displayName: id,
  rank,
  dmOptOut,
});

const MEMBERS = [
  member('aeryn', 'raider'),
  member('bram', 'flex-raider'),
  member('cade', 'raider', true),
  member('pip', 'member'), // not expected to answer
];

const signup = (memberId: string, overrides: Partial<Signup> = {}): Signup => ({
  id: `signup-${memberId}`,
  guildId: G,
  eventId: 'raid-1',
  memberId,
  characterId: `char-${memberId}`,
  characterName: memberId.charAt(0).toUpperCase() + memberId.slice(1),
  class: 'warrior',
  spec: 'protection',
  role: 'tank',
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

/** Every button custom id in a message, wherever its action row sits. */
function customIds(message: MessageData): string[] {
  const ids: string[] = [];
  const walk = (components: unknown[]) => {
    for (const c of components as { custom_id?: string; components?: unknown[] }[]) {
      if (c.custom_id) ids.push(c.custom_id);
      if (c.components) walk(c.components);
    }
  };
  walk(message.components ?? []);
  return ids;
}

describe('runTick', () => {
  let event: RaidEvent;
  let signups: Signup[];
  let store: ReturnType<typeof createMemoryCoordinatorStore>;
  let discord: ReturnType<typeof createFakeDiscord>;
  let raids: ReturnType<typeof createFakeRaids>;
  let ports: TickPorts;
  let timings: TickEvent['timings'];

  const tick = (at: number) => runTick(ports, G, at);
  const sentKinds = () => discord.sent.map((s) => `${s.kind}:${s.to}`);
  const statuses = async () =>
    Object.fromEntries(
      (await store.listActions(G)).map((a) => [`${a.rule}|${a.target}`, a.status]),
    );

  beforeEach(async () => {
    event = {
      id: 'raid-1',
      guildId: G,
      scheduleId: 'sched-1',
      name: 'MC nights',
      instance: 'Molten Core',
      kind: 'raid',
      access: 'guild',
      size: 10,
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
    signups = [signup('aeryn')];
    timings = TWO_REMINDERS;
    store = createMemoryCoordinatorStore();
    discord = createFakeDiscord();
    raids = createFakeRaids();
    const events = (): TickEvent[] => [{ event, timings, signups }];
    ports = {
      store,
      raids,
      discord,
      polls: createFakePolls(),
      source: createStateSource(() => ({ guildId: G, events: events(), members: MEMBERS }), store),
    };
    await store.setConfig(G, { signupChannelId: SIGNUPS, opsChannelId: OPS }, 0);
  });

  it('does nothing while paused or unconfigured', async () => {
    await store.setConfig(G, { paused: true }, 0);
    expect(await tick(START - 100 * HOUR)).toEqual({ skipped: 'paused', outcomes: [] });
    await store.setConfig(G, { paused: false, signupChannelId: null }, 0);
    expect((await tick(START - 100 * HOUR)).skipped).toBe('no signup channel configured');
    expect(discord.sent).toEqual([]);
  });

  it('materializes, then posts the signup message once with answer buttons', async () => {
    await tick(START - 100 * HOUR);
    await tick(START - 99 * HOUR);
    expect(raids.calls).toEqual(['materialize', 'materialize']);
    expect(sentKinds()).toEqual([`post:${SIGNUPS}`]);
    const [post] = discord.sent;
    expect(post!.message.flags).toBeUndefined();
    expect(post!.message.embeds?.[0]?.title).toBe('MC nights · Molten Core');
    expect(customIds(post!.message)).toEqual([
      'signup:raid-1:accepted',
      'signup:raid-1:late',
      'signup:raid-1:tentative',
      'signup:raid-1:bench',
      'signup:raid-1:declined',
    ]); // no Roster and no site URL: an empty card hides no one, and no Manage link
  });

  it('edits the post only when signups change', async () => {
    await tick(START - 100 * HOUR);
    await tick(START - 99 * HOUR);
    expect(discord.sent.filter((s) => s.kind === 'edit')).toHaveLength(0);
    signups = [...signups, signup('bram', { class: 'priest', spec: 'holy', role: 'healer' })];
    await tick(START - 98 * HOUR);
    const edits = discord.sent.filter((s) => s.kind === 'edit');
    expect(edits).toHaveLength(1);
    expect(edits[0]!.messageId).toBe(discord.sent[0]!.messageId);
    await tick(START - 97 * HOUR);
    expect(discord.sent.filter((s) => s.kind === 'edit')).toHaveLength(1);
  });

  it("tells the ops channel once when a seated player's own spec change unseats them (#412)", async () => {
    await tick(START - 100 * HOUR); // the signup post goes up first
    const at = START - 99 * HOUR;
    signups = [
      signup('aeryn', {
        class: 'shaman',
        spec: 'elemental',
        role: 'ranged',
        specUnseat: { at, from: 'enhancement', to: 'elemental', group: 2 },
      }),
    ];
    await tick(START - 98 * HOUR);
    await tick(START - 97 * HOUR);
    const notices = discord.sent.filter((s) => s.to === OPS && s.kind === 'post');
    expect(notices).toHaveLength(1);
    expect(notices[0]!.message.content).toContain(
      '**Aeryn** changed their spec from Enhancement to Elemental for **MC nights**',
    );
    expect(notices[0]!.message.content).toContain('is off the roster (was in Group 2)');
    expect((await statuses())[`spec-unseat-signup-aeryn-${at}|${OPS}`]).toBe('sent');

    // A later change is told again.
    const later = START - 96 * HOUR;
    signups = [
      { ...signups[0]!, specUnseat: { at: later, from: 'elemental', to: 'enhancement', group: 1 } },
    ];
    await tick(START - 95 * HOUR);
    expect(discord.sent.filter((s) => s.to === OPS && s.kind === 'post')).toHaveLength(2);
  });

  it('tells the signup channel once a raid is converted to another type (#418), no pings', async () => {
    await tick(START - 100 * HOUR); // the signup post goes up first
    const at = START - 99 * HOUR;
    event = {
      ...event,
      instance: 'Barrow Deeps',
      size: 10,
      raidTypeId: 'barrow-deeps',
      raidTypeChange: {
        at,
        by: 'm-leader',
        raidTypeId: 'barrow-deeps',
        name: 'Barrow Deeps',
        size: 10,
        raidsCount: 1,
      },
    };
    await tick(START - 98 * HOUR);
    const notices = discord.sent.filter((s) => s.to === SIGNUPS && s.kind === 'post');
    // One notice, after the post itself (and its edit for the instance/size change).
    const noticeMsgs = notices.filter((s) => s.message.content?.includes('is now'));
    expect(noticeMsgs).toHaveLength(1);
    expect(noticeMsgs[0]!.message.content).toBe('**MC nights** is now Barrow Deeps, 10-player.');
    expect(noticeMsgs[0]!.message.allowed_mentions).toEqual({ parse: [] });
    expect((await statuses())[`raid-type-changed-raid-1-${at}|${SIGNUPS}`]).toBe('sent');

    // Running again doesn't repeat the notice.
    await tick(START - 97 * HOUR);
    expect(
      discord.sent.filter((s) => s.to === SIGNUPS && s.message.content?.includes('is now')),
    ).toHaveLength(1);

    // A split is worded as a split.
    const later = START - 96 * HOUR;
    event = {
      ...event,
      raidTypeChange: {
        at: later,
        by: 'm-leader',
        raidTypeId: 'barrow-deeps',
        name: 'Barrow Deeps',
        size: 10,
        raidsCount: 2,
      },
    };
    await tick(START - 95 * HOUR);
    const splitNotice = discord.sent.find(
      (s) => s.to === SIGNUPS && s.message.content?.includes('split into'),
    );
    expect(splitNotice?.message.content).toBe(
      '**MC nights** is split into 2 × Barrow Deeps, 10-player.',
    );
  });

  it('edits the post when the raid notes change', async () => {
    await tick(START - 100 * HOUR);
    event = { ...event, notes: 'Fire resist and flasks.' };
    await tick(START - 99 * HOUR);
    const edits = discord.sent.filter((s) => s.kind === 'edit');
    expect(edits).toHaveLength(1);
    expect(edits[0]!.messageId).toBe(discord.sent[0]!.messageId);
    expect(JSON.stringify(edits[0])).toContain('> Fire resist and flasks.');
  });

  it('reminds only at 24h on the default timings', async () => {
    timings = DEFAULT_TIMINGS;
    const reminders = async () =>
      Object.entries(await statuses()).filter(([key]) => key.startsWith('remind-'));
    await tick(START - 100 * HOUR); // post
    await tick(START - 72 * HOUR);
    expect(await reminders()).toEqual([]);
    await tick(START - 24 * HOUR);
    expect(await reminders()).toEqual([[`remind-24h|${SIGNUPS}`, 'sent']]);
  });

  it('reminds, DMs, and tells the leads again when a raid is rescheduled later', async () => {
    timings = DEFAULT_TIMINGS;
    await store.setConfig(G, { dmReminders: true }, 0);
    await tick(START - 100 * HOUR); // post
    await tick(START - 12 * HOUR); // reminder, DM, digest
    await tick(START - 2 * HOUR); // unapproved at lock: the leads are told
    const NEW = START + 7 * 24 * HOUR;
    event = { ...event, startsAt: NEW };
    await tick(START - HOUR);
    const keys = async () =>
      Object.entries(await statuses())
        .filter(([key, status]) => /^(remind|dm|digest|approval)/.test(key) && status === 'sent')
        .map(([key]) => key)
        .sort();
    const before = [
      `approval-hold|${OPS}`,
      'dm-24h|bram',
      `digest|${OPS}`,
      `remind-24h|${SIGNUPS}`,
    ].sort();
    expect(await keys()).toEqual(before);

    await tick(NEW - 12 * HOUR);
    await tick(NEW - 2 * HOUR);
    await tick(NEW - HOUR);
    expect(await keys()).toEqual(
      [
        ...before,
        `approval-hold@${NEW}|${OPS}`,
        `dm-24h@${NEW}|bram`,
        `digest@${NEW}|${OPS}`,
        `remind-24h@${NEW}|${SIGNUPS}`,
      ].sort(),
    );
    // Each date's reminder comes down at its own lock time.
    expect(
      (await store.listActions(G)).filter((a) => a.rule === 'tidy-reminder' && a.status === 'sent'),
    ).toHaveLength(2);
  });

  it('keeps what went out when a raid moves earlier', async () => {
    timings = DEFAULT_TIMINGS;
    await tick(START - 100 * HOUR);
    await tick(START - 20 * HOUR);
    event = { ...event, startsAt: START - 4 * HOUR };
    await tick(START - 19 * HOUR);
    expect(
      (await store.listActions(G)).filter((a) => a.rule.startsWith('remind-')).map((a) => a.rule),
    ).toEqual(['remind-24h']);
  });

  it('pings only expected non-responders at 72h, and never twice', async () => {
    await tick(START - 100 * HOUR); // post
    await tick(START - 72 * HOUR);
    await tick(START - 71 * HOUR);
    const reminders = discord.sent.filter(
      (s) => s.kind === 'post' && s.message.content?.includes('Still waiting'),
    );
    expect(reminders).toHaveLength(1);
    const pinged = reminders[0]!.message.allowed_mentions?.users;
    // Bram and Cade are raiders without a signup; Pip is a member (not expected); Aeryn answered.
    expect(pinged).toEqual([
      member('bram', 'flex-raider').discordId,
      member('cade', 'raider').discordId,
    ]);
    expect((await statuses())[`remind-72h|${SIGNUPS}`]).toBe('sent');
  });

  it('logs who a reminder pinged and in which channel', async () => {
    discord.channelNames.set(SIGNUPS, 'raid-signups');
    await tick(START - 100 * HOUR);
    await tick(START - 72 * HOUR);
    const logged = (await store.listActions(G)).find((a) => a.rule === 'remind-72h');
    expect(logged?.detail).toBe(
      'Pinged bram and cade in #raid-signups, as a reply to the signup post.',
    );
  });

  it('sends the reminder as a reply to the signup post', async () => {
    await tick(START - 100 * HOUR);
    await tick(START - 72 * HOUR);
    const post = discord.sent.find((s) => s.to === SIGNUPS && s.kind === 'post');
    const [reminder] = discord.sent.filter((s) => s.message.content?.includes('Still waiting'));
    expect(reminder?.message.message_reference).toEqual({
      message_id: post?.messageId,
      channel_id: SIGNUPS,
      fail_if_not_exists: false,
    });
    expect(reminder?.message.allowed_mentions?.replied_user).toBe(false);
  });

  it('deletes each reminder once a newer one is out, and the last once signups close', async () => {
    await tick(START - 100 * HOUR);
    await tick(START - 72 * HOUR);
    await tick(START - 24 * HOUR);
    const [first, second] = discord.sent.filter((s) =>
      s.message.content?.includes('Still waiting'),
    );
    expect(discord.sent.some((s) => s.kind === 'remove')).toBe(false); // the 24h one just went out
    await tick(START - 23 * HOUR);
    expect(discord.sent.filter((s) => s.kind === 'remove').map((s) => s.messageId)).toEqual([
      first?.messageId,
    ]);
    await tick(START - 2 * HOUR);
    expect(discord.sent.filter((s) => s.kind === 'remove').map((s) => s.messageId)).toEqual([
      first?.messageId,
      second?.messageId,
    ]);
    await tick(START - 1 * HOUR);
    expect(discord.sent.filter((s) => s.kind === 'remove')).toHaveLength(2); // never twice
    const notes = (await store.listActions(G))
      .filter((a) => a.rule === 'tidy-reminder')
      .map((a) => [a.status, a.detail]);
    expect(notes).toEqual(
      expect.arrayContaining([
        ['sent', 'Deleted the 72h reminder because the 24h one went out.'],
        ['sent', 'Deleted the 24h reminder because signups closed.'],
      ]),
    );
  });

  it('logs a reminder someone already deleted as skipped', async () => {
    discord.remove = async () => {
      throw new DiscordRestError('DELETE', '/channels/x/messages/y', 404, {
        code: 10008,
        message: 'Unknown Message',
      });
    };
    await tick(START - 100 * HOUR);
    await tick(START - 72 * HOUR);
    await tick(START - 2 * HOUR);
    const tidy = (await store.listActions(G)).find((a) => a.rule === 'tidy-reminder');
    expect(tidy).toMatchObject({ status: 'skipped', detail: 'it was already deleted in Discord' });
  });

  it('logs the signup channel in words when Discord won’t name it', async () => {
    discord.channel = async () => {
      throw new Error('Missing Access');
    };
    await tick(START - 100 * HOUR);
    await tick(START - 72 * HOUR);
    const logged = (await store.listActions(G)).find((a) => a.rule === 'remind-72h');
    expect(logged?.status).toBe('sent');
    expect(logged?.detail).toBe(
      'Pinged bram and cade in the signup channel, as a reply to the signup post.',
    );
  });

  it('at 24h also DMs non-responders who allow DMs, and at 12h posts the officer digest', async () => {
    await tick(START - 100 * HOUR);
    await tick(START - 72 * HOUR);
    await tick(START - 24 * HOUR);
    const dms = discord.sent.filter((s) => s.kind === 'dm');
    expect(dms.map((d) => d.to)).toEqual([member('bram', 'flex-raider').discordId]); // Cade opted out
    await tick(START - 12 * HOUR);
    const digest = discord.sent.find(
      (s) => s.to === OPS && s.message.content?.includes('confirmed'),
    );
    expect(digest?.message.content).toMatch(/1\/10 confirmed/);
    expect(digest?.message.content).toMatch(/Not answered \(2\): bram, cade/);
  });

  it('links the DM straight to the signup post', async () => {
    const DISCORD_GUILD = '600000000000000001';
    ports = { ...ports, links: { discordGuildId: DISCORD_GUILD, siteUrl: null } };
    await tick(START - 100 * HOUR);
    await tick(START - 24 * HOUR);
    const post = discord.sent.find((s) => s.to === SIGNUPS && s.kind !== 'edit');
    const [dm] = discord.sent.filter((s) => s.kind === 'dm');
    expect(dm?.message.content).toContain(
      `https://discord.com/channels/${DISCORD_GUILD}/${SIGNUPS}/${post?.messageId}`,
    );
  });

  it('links the DM to the signup post through its channel when no server is configured', async () => {
    const DISCORD_GUILD = '600000000000000002';
    discord.guildId = DISCORD_GUILD;
    await tick(START - 100 * HOUR);
    await tick(START - 24 * HOUR);
    const post = discord.sent.find((s) => s.to === SIGNUPS && s.kind === 'post');
    const [dm] = discord.sent.filter((s) => s.kind === 'dm');
    expect(dm?.message.content).toContain(
      `https://discord.com/channels/${DISCORD_GUILD}/${SIGNUPS}/${post?.messageId}`,
    );
    const logged = (await store.listActions(G)).find((a) => a.rule === 'dm-24h');
    expect(logged?.detail).toBe('Sent to bram with a link to the signup post.');
  });

  it('sends the test DMs: marked as a test, buttons off, linked, and logged on the raid', async () => {
    discord.guildId = '600000000000000002';
    await tick(START - 100 * HOUR);
    // cade turned DMs off and has no signup; the test goes anyway, since they asked for it.
    const outcomes = await sendTestDms(ports, G, 'cade', START - 90 * HOUR);
    expect(outcomes.map((o) => [o.rule, o.status])).toEqual([
      ['test-dm', 'sent'],
      ['test-tentative-check', 'sent'],
    ]);
    const post = discord.sent.find((s) => s.to === SIGNUPS && s.kind === 'post');
    const [reminder, check] = discord.sent.filter((s) => s.kind === 'dm');
    expect(reminder?.to).toBe(MEMBERS[2]?.discordId);
    expect(reminder?.message.content).toMatch(/^-# Test from the Bot tab\nHi cade, /);
    expect(reminder?.message.content).toContain(
      `https://discord.com/channels/600000000000000002/${SIGNUPS}/${post?.messageId}`,
    );
    expect(check?.message.content).toMatch(
      /^-# Test from the Bot tab\nHi cade, you're Tentative on cade/,
    );
    const buttons = (check?.message.components ?? []).flatMap(
      (row) => (row as { components: { disabled?: boolean }[] }).components,
    );
    expect(buttons).toHaveLength(3);
    expect(buttons.every((b) => b.disabled)).toBe(true);
    const logged = (await store.listActions(G))
      .filter((a) => a.rule.startsWith('test-'))
      .map((a) => [a.eventId, a.rule, a.status, a.detail]);
    expect(logged).toEqual(
      expect.arrayContaining([
        ['raid-1', 'test-dm', 'sent', 'Sent to cade with a link to the signup post.'],
        ['raid-1', 'test-tentative-check', 'sent', 'Sent to cade.'],
      ]),
    );
    // Each press is new; and the raid's own reminders aren't touched by it.
    await sendTestDms(ports, G, 'cade', START - 89 * HOUR);
    expect(discord.sent.filter((s) => s.kind === 'dm')).toHaveLength(4);
    await tick(START - 24 * HOUR);
    expect(
      discord.sent.filter((s) => s.kind === 'dm' && s.to === MEMBERS[1]?.discordId),
    ).toHaveLength(1);
  });

  it('skips survey reminder DM once on Discord 50007 and still retries other errors', async () => {
    await store.setConfig(G, { dmReminders: true }, 0);
    ports.source = createStateSource(() => ({ guildId: G, events: [], members: MEMBERS }), store);
    ports.surveys = {
      createFeedback: async () => {
        throw new Error('unexpected feedback survey');
      },
      listOpen: async () => [
        {
          survey: {
            id: 'survey-1',
            guildId: G,
            title: 'Feedback',
            description: null,
            questions: [],
            eligibleTier: 'member',
            anonymous: true,
            resultsVisible: 'after-close',
            status: 'open',
            opensAt: START,
            closesAt: START + HOUR,
            createdBy: 'officer',
            closedBy: null,
            createdAt: START,
            closedAt: null,
            tags: [],
            configVersion: 1,
            results: null,
          },
          respondedMemberIds: ['pip'],
        },
      ],
    };
    const attempts: string[] = [];
    discord.dm = async (id) => {
      attempts.push(id);
      if (id === MEMBERS[0]?.discordId) {
        throw new DiscordRestError('POST', '/channels/x/messages', 403, {
          code: 50007,
          message: 'Cannot send messages to this user',
        });
      }
      throw new DiscordRestError('POST', '/channels/x/messages', 500, { message: 'Server error' });
    };
    for (const minutes of [0, 5, 10]) await tick(START + minutes * 60_000);
    const blocked = (await store.listActions(G)).filter(
      (a) => a.rule === 'survey-dm' && a.target === 'aeryn',
    );
    expect
      .soft(blocked)
      .toMatchObject([{ status: 'skipped', detail: 'member does not accept DMs' }]);
    expect(attempts).toEqual([MEMBERS[0]?.discordId, ...Array(3).fill(MEMBERS[1]?.discordId)]);
  });

  it('logs a test DM Discord refused, and does nothing for someone not on the rolls', async () => {
    discord.dm = async () => {
      throw new DiscordRestError('POST', '/channels/x/messages', 403, {
        code: 50007,
        message: 'Cannot send messages to this user',
      });
    };
    expect(await sendTestDms(ports, G, 'nobody', START - 90 * HOUR)).toEqual([]);
    const outcomes = await sendTestDms(ports, G, 'aeryn', START - 90 * HOUR);
    expect(outcomes.map((o) => [o.rule, o.status, o.detail])).toEqual([
      ['test-dm', 'skipped', 'member does not accept DMs'],
      ['test-tentative-check', 'skipped', 'member does not accept DMs'],
    ]);
  });

  it('logs a DM that could not link the signup post', async () => {
    await tick(START - 100 * HOUR);
    await tick(START - 24 * HOUR);
    const logged = (await store.listActions(G)).find((a) => a.rule === 'dm-24h');
    expect(logged?.detail).toBe('Sent to bram without a link to the signup post.');
  });

  it('DMs nobody when no non-responder has a dmRanks rank', async () => {
    await store.setConfig(G, { dmRanks: ['officer'] }, 0);
    await tick(START - 100 * HOUR);
    await tick(START - 24 * HOUR);
    expect(discord.sent.filter((s) => s.kind === 'dm')).toEqual([]);
  });

  it('DMs only the non-responders whose rank is in dmRanks', async () => {
    await store.setConfig(G, { dmRanks: ['officer', 'flex-raider'] }, 0);
    await tick(START - 100 * HOUR);
    await tick(START - 24 * HOUR);
    expect(discord.sent.filter((s) => s.kind === 'dm').map((d) => d.to)).toEqual([
      member('bram', 'flex-raider').discordId,
    ]);
  });

  it('skips DMs when they are turned off', async () => {
    await store.setConfig(G, { dmReminders: false }, 0);
    await tick(START - 100 * HOUR);
    await tick(START - 24 * HOUR);
    expect(discord.sent.filter((s) => s.kind === 'dm')).toEqual([]);
  });

  it('sends only the latest reminder when several came due at once', async () => {
    await tick(START - 30 * HOUR); // post: the raid was created late
    await tick(START - 20 * HOUR); // both 72h and 24h are due
    const s = await statuses();
    expect(s[`remind-72h|${SIGNUPS}`]).toBe('skipped');
    expect(s[`remind-24h|${SIGNUPS}`]).toBe('sent');
    expect(discord.sent.filter((m) => m.message.content?.includes('Still waiting'))).toHaveLength(
      1,
    );
  });

  it('logs a reminder as skipped when everyone answered', async () => {
    signups = ['aeryn', 'bram', 'cade'].map((m) => signup(m));
    await tick(START - 100 * HOUR);
    await tick(START - 72 * HOUR);
    expect((await statuses())[`remind-72h|${SIGNUPS}`]).toBe('skipped');
    expect(discord.sent.filter((m) => m.message.content?.includes('Still waiting'))).toEqual([]);
  });

  it('holds a raid at T-2h until a leader approves, then locks and posts the roster and import string', async () => {
    signups = [
      signup('aeryn', { roster: 'rostered', group: 1 }),
      signup('bram', {
        class: 'priest',
        spec: 'holy',
        role: 'healer',
        roster: 'rostered',
        group: 1,
      }),
      signup('cade', { status: 'tentative' }),
    ];
    await tick(START - 100 * HOUR);
    await tick(START - 2 * HOUR);

    // Unapproved at lock time: signups stay open, nothing final goes out, the leads are asked once.
    const finals = () =>
      discord.sent.filter(
        (s) => s.to === SIGNUPS && messageText(s.message).includes('Final roster'),
      );
    expect(finals()).toEqual([]);
    expect(discord.sent.filter((s) => s.message.content?.includes('Addon import'))).toEqual([]);
    const holds = () =>
      discord.sent.filter(
        (s) => s.to === OPS && s.message.content?.includes('without an approved roster'),
      );
    expect(holds()).toHaveLength(1);
    expect(holds()[0]!.message.content).toContain('Approve and post');
    await tick(START - 1.75 * HOUR);
    expect(holds()).toHaveLength(1);

    // A raid leader approves, which locks it (roster-approve): the next tick posts.
    event = {
      ...event,
      status: 'locked',
      rosterApprovedAt: START - 1.5 * HOUR,
      rosterApprovedBy: 'rook',
    };
    await tick(START - 1.5 * HOUR);
    const final = discord.sent.find(
      (s) => s.to === SIGNUPS && messageText(s.message).includes('Final roster'),
    );
    expect(messageText(final!.message)).toMatch(/Final roster · MC nights[\s\S]*2\/10/);
    expect(finals()).toHaveLength(1);

    const imported = discord.sent.find(
      (s) => s.to === OPS && s.message.content?.includes('Addon import'),
    );
    expect(imported!.message.files?.map((f) => f.name)).toEqual(['addon-import.txt']);
    const decoded = decodeRaidImport(imported!.message.files![0]!.text);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.value.roster.map((r) => r.characterId)).toEqual(['char-aeryn', 'char-bram']);
      expect(decoded.value.groups).toEqual([
        { group: 1, characterIds: ['char-aeryn', 'char-bram'] },
      ]);
    }

    // Running it again changes nothing (apart from refreshing the now-locked post).
    const before = discord.sent.filter((s) => s.kind !== 'edit').length;
    await tick(START - 1 * HOUR);
    expect(holds()).toHaveLength(1);
    expect(discord.sent.filter((s) => s.kind !== 'edit').length).toBe(before);
  });

  it('never locks anything on a timer', async () => {
    event = { ...event, rosterApprovedAt: START - 10 * HOUR, rosterApprovedBy: 'rook' };
    await tick(START - 100 * HOUR);
    await tick(START - 2 * HOUR);
    await tick(START - HOUR);
    const rules = (await store.listActions(G)).map((a) => a.rule);
    expect(rules.some((r) => r === 'lock' || r.startsWith('lock@'))).toBe(false);
    expect(event.status).toBe('open');
  });

  it('stops once the raid has started', async () => {
    await tick(START + HOUR);
    expect(discord.sent).toEqual([]);
  });

  it('two overlapping ticks never send the same action twice', async () => {
    await Promise.all([tick(START - 100 * HOUR), tick(START - 100 * HOUR)]);
    expect(discord.sent.filter((s) => s.kind === 'post')).toHaveLength(1);
  });

  it('records a failure, reports it to officers once, and retries next tick', async () => {
    await tick(START - 100 * HOUR); // post works
    const realPost = discord.post;
    discord.post = async (channelId, message) => {
      if (channelId === SIGNUPS) throw new Error('Discord down');
      return realPost(channelId, message);
    };
    const report = await tick(START - 72 * HOUR);
    expect(report.outcomes.find((o) => o.rule === 'remind-72h')).toMatchObject({
      status: 'failed',
    });
    expect((await statuses())[`remind-72h|${SIGNUPS}`]).toBe('failed');

    await tick(START - 71 * HOUR); // still failing: retried, but not reported again
    const reports = discord.sent.filter(
      (m) => m.to === OPS && m.message.content?.includes('could not'),
    );
    expect(reports).toHaveLength(1);
    expect(reports[0]!.message.content).toMatch(/remind-72h.*Discord down/);

    discord.post = realPost;
    await tick(START - 70 * HOUR);
    expect((await statuses())[`remind-72h|${SIGNUPS}`]).toBe('sent');
  });

  it('skips a DM to someone who does not accept DMs', async () => {
    await tick(START - 100 * HOUR);
    const original = discord.dm;
    discord.dm = async () => {
      throw new DiscordRestError('POST', '/channels/x/messages', 403, {
        code: 50007,
        message: 'Cannot send messages to this user',
      });
    };
    await tick(START - 24 * HOUR);
    discord.dm = original;
    expect((await statuses())[`dm-24h|bram`]).toBe('skipped');
  });

  it('routes open raids to openSignupChannelId with no reminders, and routes digests to leadsChannelId at digestHours', async () => {
    const OPEN_CH = '100000000000000099';
    const LEADS_CH = '100000000000000088';
    await store.setConfig(G, { openSignupChannelId: OPEN_CH, leadsChannelId: LEADS_CH }, 0);
    event = { ...event, access: 'open' };

    await tick(START - 100 * HOUR); // post goes to openSignupChannelId
    expect(discord.sent[0]?.to).toBe(OPEN_CH);

    await tick(START - 72 * HOUR); // no reminder for open raids
    await tick(START - 24 * HOUR); // no reminder or DM for open raids
    expect(discord.sent.filter((s) => s.kind === 'dm')).toEqual([]);
    expect(discord.sent.filter((s) => s.message.content?.includes('Still waiting'))).toEqual([]);

    await tick(START - 12 * HOUR); // digest goes to leadsChannelId at digestHours (12h)
    const digest = discord.sent.find(
      (s) => s.to === LEADS_CH && s.message.content?.includes('confirmed'),
    );
    expect(digest).toBeDefined();
  });

  it('shows 4 role columns with spec icons, late minutes, inline tentative reasons, and standby', async () => {
    signups = [
      signup('aeryn'),
      signup('bram', {
        class: 'priest',
        spec: 'holy',
        role: 'healer',
        status: 'late',
        lateMinutes: 15,
      }),
      signup('cade', { status: 'tentative', note: 'maybe' }),
      signup('pip', { class: 'mage', spec: 'frost', role: 'ranged', status: 'bench' }),
    ];
    await tick(START - 100 * HOUR);
    const message = discord.sent[0]!.message;
    const text = messageText(message);
    expect(text).toMatch(/<:head_tank:\d+> Tanks 1\/2\n<:spec_warrior_protection:\d+> Aeryn/);
    expect(text).toMatch(
      /<:head_healer:\d+> Healers 1\/3\n<:spec_priest_holy:\d+> Bram <:status_late:\d+> 15m/,
    );
    expect(text).toMatch(/Melee 0\n—/);
    expect(text).toMatch(/Ranged 0\n—/);
    const em = String.fromCharCode(0x2003);
    expect(text).toContain(`**1** going${em}<:status_late:`);
    expect(text).toContain(`**1** late${em}<:status_tentative:`);
    expect(text).toMatch(/\n-# <:info_open:\d+> Signups open · 10-person raid\n/);
    expect(text).toMatch(/\*\*Standby\*\* <:spec_mage_frost:\d+> Pip/);
    expect(text).toMatch(/\*\*Tentative\*\* <:spec_warrior_protection:\d+> Cade(?! \(maybe\))/);
    expect(text).not.toContain('(maybe)');
    expect(buttonLabels(message)).toEqual(['Accept', 'Late', 'Tentative', 'Standby', 'Absent']);
  });

  it('posts T-12h party draft to leads, and the final roster once a leader approves', async () => {
    await tick(START - 100 * HOUR);
    await tick(START - 12 * HOUR);
    const draft = discord.sent.find(
      (s) => s.to === OPS && s.message.embeds?.[0]?.title?.startsWith('Party draft'),
    );
    expect(draft).toBeDefined();
    // Leader approves the roster (approval never locks the raid): the final roster goes to SIGNUPS.
    event = {
      ...event,
      status: 'locked',
      rosterApprovedAt: START - 10 * HOUR,
      rosterApprovedBy: 'rook',
    };
    await tick(START - 10 * HOUR);
    const finals = () =>
      discord.sent.filter(
        (s) => s.kind === 'post' && s.message.embeds?.[0]?.title?.startsWith('Final roster ·'),
      );
    expect(finals()).toHaveLength(1);
    expect(finals()[0]!.to).toBe(SIGNUPS);
    // The roster due time (T-2h) posts no second roster.
    await tick(START - 2 * HOUR);
    expect(finals()).toHaveLength(1);
  });

  it('posts the import string as text where the bot may not attach files', async () => {
    event = {
      ...event,
      status: 'locked',
      rosterApprovedAt: START - 10 * HOUR,
      rosterApprovedBy: 'rook',
    };
    signups = [signup('aeryn', { roster: 'rostered', group: 1 })];
    const post = discord.post;
    discord.post = async (channelId, message) => {
      if (message.files) {
        throw new DiscordRestError('POST', `/channels/${channelId}/messages`, 403, {
          code: 50013,
          message: 'Missing Permissions',
        });
      }
      return post(channelId, message);
    };
    await tick(START - 100 * HOUR);
    await tick(START - 2 * HOUR);
    const imports = discord.sent.filter((s) => s.message.content?.includes('Addon import'));
    expect(imports).toHaveLength(1);
    const encoded = imports[0]!.message.content!.split('```\n')[1]!.split('\n```')[0]!;
    expect(decodeRaidImport(encoded).ok).toBe(true);
    expect((await statuses())[`import-string|${OPS}`]).toBe('sent');
  });

  it('posts a separate addon import string per sub-raid after lock, each naming its leader (#418)', async () => {
    event = {
      ...event,
      size: 20,
      subRaidCount: 2,
      subRaidLeaders: [{ subRaid: 1, memberId: 'aeryn' }],
      status: 'locked',
      rosterApprovedAt: START - 10 * HOUR,
      rosterApprovedBy: 'rook',
    };
    signups = Array.from({ length: 20 }, (_, i) =>
      signup(`p${i}`, { roster: 'rostered', group: Math.floor(i / 5) + 1 }),
    );
    await tick(START - 100 * HOUR);
    await tick(START - 2 * HOUR); // roster due

    const imports = discord.sent.filter(
      (s) => s.to === OPS && s.message.content?.includes('Addon import'),
    );
    expect(imports).toHaveLength(2);
    expect(imports.some((s) => s.message.content?.includes('Raid 1 of 2'))).toBe(true);
    expect(imports.some((s) => s.message.content?.includes('Raid 2 of 2'))).toBe(true);
    expect(imports.map((s) => s.message.files?.[0]?.name).sort()).toEqual([
      'addon-import-raid-1.txt',
      'addon-import-raid-2.txt',
    ]);
    expect((await statuses())[`import-string-1|${OPS}`]).toBe('sent');
    expect((await statuses())[`import-string-2|${OPS}`]).toBe('sent');

    // The party post's groups are headed with each sub-raid's leader, renumbered from 1.
    const partyPost = discord.sent.find(
      (s) => s.to === SIGNUPS && s.message.embeds?.[0]?.title?.includes('roster'),
    );
    expect(messageText(partyPost!.message)).toContain('Raid 1 of 2 · Leader: aeryn');
    expect(messageText(partyPost!.message)).toContain('Raid 2 of 2');

    // Running again doesn't repeat either import string.
    await tick(START - 1 * HOUR);
    expect(
      discord.sent.filter((s) => s.to === OPS && s.message.content?.includes('Addon import')),
    ).toHaveLength(2);
  });

  it('names the split raid on a night of several raids, and imports the whole night too', async () => {
    event = {
      ...event,
      instance: "Onyxia's Lair, then Barrow Deeps ×2",
      size: 20,
      subRaidCount: 2,
      parts: [
        { raidTypeId: 'onyxias-lair', name: "Onyxia's Lair", size: 40, groups: 1 },
        { raidTypeId: 'barrow-deeps', name: 'Barrow Deeps', size: 10, groups: 2 },
      ],
      status: 'locked',
      rosterApprovedAt: START - 10 * HOUR,
      rosterApprovedBy: 'rook',
    };
    signups = Array.from({ length: 20 }, (_, i) =>
      signup(`p${i}`, { roster: 'rostered', group: Math.floor(i / 5) + 1 }),
    );
    await tick(START - 100 * HOUR);
    await tick(START - 2 * HOUR); // roster due

    const imports = discord.sent
      .filter((s) => s.to === OPS && s.message.content?.includes('Addon import'))
      .map((s) => s.message.content ?? '');
    expect(imports).toHaveLength(3);
    expect(imports.some((c) => c.includes('Barrow Deeps 1 of 2'))).toBe(true);
    expect(imports.some((c) => c.includes('Barrow Deeps 2 of 2'))).toBe(true);
    expect(imports.some((c) => c.includes('(20 characters)'))).toBe(true);

    const partyPost = discord.sent.find(
      (s) => s.to === SIGNUPS && s.message.embeds?.[0]?.title?.includes('roster'),
    );
    expect(messageText(partyPost!.message)).toContain('Barrow Deeps 1 of 2');
    // The signup post's title carries the night's raids in order.
    expect(
      discord.sent.some((s) =>
        s.message.embeds?.[0]?.title?.endsWith("Onyxia's Lair, then Barrow Deeps ×2"),
      ),
    ).toBe(true);
  });

  describe('rosterChannelId', () => {
    const ROSTERS = '100000000000000007';
    const rosterPosts = () =>
      discord.sent
        .filter((s) => s.kind === 'post' && s.message.embeds?.[0]?.title?.includes('roster'))
        .map((s) => s.to);
    const seat = (group: number) => {
      signups = [signup('aeryn', { roster: 'rostered', group })];
    };
    const approve = () => {
      event = { ...event, rosterApprovedAt: START - 10 * HOUR, rosterApprovedBy: 'rook' };
    };

    it('takes the approved roster and its edits, and leaves the signup post alone', async () => {
      await store.setConfig(G, { rosterChannelId: ROSTERS }, 0);
      seat(1);
      await tick(START - 100 * HOUR);
      expect(sentKinds()).toEqual([`post:${SIGNUPS}`]);
      approve();
      await tick(START - 9 * HOUR);
      expect(rosterPosts()).toEqual([ROSTERS]);
      seat(2);
      await tick(START - 8 * HOUR);
      expect(rosterPosts()).toEqual([ROSTERS]);
      expect(discord.sent.some((s) => s.kind === 'edit' && s.to === ROSTERS)).toBe(true);
    });

    it('set after a roster is up, keeps editing that post instead of posting a second', async () => {
      seat(1);
      await tick(START - 100 * HOUR); // the signup post goes first
      approve();
      await tick(START - 9 * HOUR);
      expect(rosterPosts()).toEqual([SIGNUPS]);
      await store.setConfig(G, { rosterChannelId: ROSTERS }, 0);
      seat(2);
      await tick(START - 8 * HOUR);
      expect(rosterPosts()).toEqual([SIGNUPS]);
      expect(discord.sent.some((s) => s.to === ROSTERS)).toBe(false);
    });

    it('leaves an open raid’s roster in the open signup channel', async () => {
      const OPEN_CH = '100000000000000008';
      await store.setConfig(G, { rosterChannelId: ROSTERS, openSignupChannelId: OPEN_CH }, 0);
      event = { ...event, access: 'open' };
      seat(1);
      await tick(START - 100 * HOUR); // the signup post goes first
      approve();
      await tick(START - 9 * HOUR);
      expect(rosterPosts()).toEqual([OPEN_CH]);
    });
  });

  it('reposts a card deleted in Discord and removes the old message on repost', async () => {
    await tick(START - 100 * HOUR);
    const first = discord.sent[0]!;
    signups = [signup('bram', { class: 'priest', spec: 'holy', role: 'healer' })];
    discord.edit = async () => {
      throw new DiscordRestError('PATCH', '/channels/x/messages/y', 404, {
        code: 10008,
        message: 'Unknown Message',
      });
    };
    await tick(START - 99 * HOUR); // the edit fails: the post is marked for reposting
    await tick(START - 98 * HOUR); // a fresh card goes out and the old message is removed
    expect(discord.sent.filter((m) => m.kind === 'post' && m.to === SIGNUPS)).toHaveLength(2);
    expect(discord.sent.find((m) => m.kind === 'remove')?.messageId).toBe(first.messageId);
  });

  it('lists late, tentative, and bench reasons in the officer digest', async () => {
    signups = [
      signup('aeryn'),
      signup('bram', { status: 'late', note: 'after work' }),
      signup('cade', { status: 'bench', note: 'happy to sit' }),
    ];
    await tick(START - 100 * HOUR);
    await tick(START - 12 * HOUR);
    const digest = discord.sent.find(
      (m) => m.to === OPS && m.message.content?.includes('confirmed'),
    )!;
    expect(digest.message.content).toMatch(/Tanks \d · Healers \d · DPS \d/);
    expect(digest.message.content).toMatch(/Late \(1\): Bram \(after work\)/);
    expect(digest.message.content).toMatch(/Bench \(1\): Cade \(happy to sit\)/);
  });

  it('lifts notes that need an officer and swap offers when the notes are labeled', async () => {
    signups = [
      signup('aeryn', { note: 'can I bring my alt Kol instead?' }),
      signup('bram', { status: 'late', note: 'after work' }),
      signup('cade', { note: 'happy to go heals if short' }),
    ];
    ports.decisions = createFakeDecisions({
      kind_0: { choice: 'swap', confidence: 0.95 },
      officer_0: { predicate: 0.9 },
      kind_1: { choice: 'late', confidence: 0.99 },
      officer_1: { predicate: 0 },
      kind_2: { choice: 'swap', confidence: 0.9 },
      officer_2: { predicate: 0.05 },
    });
    await tick(START - 100 * HOUR);
    await tick(START - 12 * HOUR);
    const digest = discord.sent.find(
      (m) => m.to === OPS && m.message.content?.includes('confirmed'),
    )!;
    expect(digest.message.content).toMatch(
      /\*\*Needs an officer\*\* \(1\): Aeryn \(can I bring my alt Kol instead\?\)/,
    );
    expect(digest.message.content).toMatch(
      /Offers to swap \(1\): Cade \(happy to go heals if short\)/,
    );
    expect(digest.message.content).toMatch(/Late \(1\): Bram \(after work\)/);
  });

  it('posts the weekly roster check once a week when turned on, worded or not', async () => {
    const assessments = () =>
      discord.sent.filter(
        (m) => m.to === OPS && m.message.content?.includes('Weekly roster check'),
      );
    // START - 100h is Saturday 7 Nov: this week's slot (Mon 2 Nov 16:00 UTC) has passed.
    await tick(START - 100 * HOUR);
    expect(assessments()).toEqual([]); // off by default
    await store.setConfig(G, { weeklyAssessment: true }, 0);
    ports.recruiting = {
      needs: async () => [{ wowClass: 'priest', role: 'healer', specs: 'holy', need: 'medium' }],
    };
    ports.wording = { write: async () => null };
    await tick(START - 99 * HOUR);
    await tick(START - 98 * HOUR);
    expect(assessments()).toHaveLength(1);
    expect(assessments()[0]?.message.content).toMatch(
      /Recruiting now: Priest healer \(holy\) medium/,
    );
    const ids = JSON.stringify(assessments()[0]?.message.components ?? []);
    expect(ids).toContain('recruit:hi:priest:healer');
    // A new week, worded this time.
    ports.wording = { write: async () => 'Healers are thin.' };
    signups = [];
    event = { ...event, startsAt: START + 7 * 24 * HOUR };
    await tick(START + 5 * 24 * HOUR);
    expect(assessments()).toHaveLength(2);
    expect(assessments()[1]?.message.content).toBe('**Weekly roster check**\nHealers are thin.');
  });

  it('prints notes raw, as before, when labeling fails', async () => {
    signups = [signup('aeryn'), signup('bram', { status: 'late', note: 'after work' })];
    const fake = createFakeDecisions();
    fake.failNext();
    ports.decisions = fake;
    await tick(START - 100 * HOUR);
    await tick(START - 12 * HOUR);
    const digest = discord.sent.find(
      (m) => m.to === OPS && m.message.content?.includes('confirmed'),
    )!;
    expect(digest.message.content).toMatch(/Late \(1\): Bram \(after work\)/);
    expect(digest.message.content).not.toMatch(/Needs an officer|Offers to swap/);
    expect(fake.requests).toHaveLength(1);
  });

  it('does not send queue auto-promotion notices (seats are the leaders call)', async () => {
    await tick(START - 100 * HOUR);
    signups = [signup('bram', { promotedAt: START - 99 * HOUR })];
    await tick(START - 99 * HOUR);
    const notices = discord.sent.filter((m) => m.message.content?.includes('a spot opened up'));
    expect(notices).toHaveLength(0);
  });

  it('passes siteUrl to signup posts and party drafts for Raid page and quarters buttons (#320)', async () => {
    ports = {
      ...ports,
      links: { discordGuildId: '600000000000000001', siteUrl: 'https://vintageguild.gg/' },
    };
    await tick(START - 100 * HOUR);
    await tick(START - 99 * HOUR); // repeat tick: render hash matches, no spurious edit
    expect(discord.sent.filter((s) => s.kind === 'edit')).toHaveLength(0);
    const post = discord.sent.find((s) => s.kind === 'post' && s.to === SIGNUPS)!;
    expect(JSON.stringify(post.message.components)).toContain(
      'https://vintageguild.gg/raids/raid-1',
    );
    expect(buttonLabels(post.message)).toContain('Raid page');

    await tick(START - 12 * HOUR);
    const draft = discord.sent.find(
      (s) => s.to === OPS && s.message.embeds?.[0]?.title?.startsWith('Party draft'),
    )!;
    expect(JSON.stringify(draft.message.components)).toContain(
      'https://vintageguild.gg/officers/events',
    );
    expect(buttonLabels(draft.message)).toContain('Edit on the website');
  });

  it('catches materialize failure, alerts ops, and still posts and locks existing raids (#262)', async () => {
    const alerts: { key: string; step: string; error: string }[] = [];
    ports.opsAlert = {
      report: async (f) => {
        alerts.push({ key: f.key, step: f.step, error: f.error });
      },
    };
    raids.materialize = async () => {
      throw new Error('schedule-materialize failed: bad recurrence');
    };

    const report = await tick(START - 100 * HOUR);
    expect(report.outcomes).toContainEqual(
      expect.objectContaining({
        rule: 'schedule-materialize',
        status: 'failed',
        detail: 'schedule-materialize failed: bad recurrence',
      }),
    );
    expect(alerts).toContainEqual({
      key: 'coordinator:schedule-materialize',
      step: 'schedule-materialize',
      error: 'schedule-materialize failed: bad recurrence',
    });
    // Existing raid still posted even though materialize threw.
    expect(discord.sent.find((s) => s.kind === 'post' && s.to === SIGNUPS)).toBeDefined();
  });

  it('alerts ops when raid-night creation or post refresh fails (#262)', async () => {
    const alerts: { key: string; step: string; subject?: string; error: string }[] = [];
    ports.opsAlert = {
      report: async (f) => {
        alerts.push({ key: f.key, step: f.step, subject: f.subject, error: f.error });
      },
    };

    // 1. raid-night creation failure (raid-create throws).
    const fakePolls = createFakePolls();
    ports.polls = fakePolls;
    const poll = {
      id: 'poll-1',
      guildId: G,
      question: 'When?',
      description: null,
      options: [{ id: 'o1', label: 'Wed', emoji: null, value: String(START) }],
      method: 'single' as const,
      maxChoices: null,
      eligibleTier: 'raider' as const,
      anonymous: false,
      resultsVisible: 'live' as const,
      quorum: null,
      status: 'closed' as const,
      opensAt: null,
      closesAt: START - 101 * HOUR,
      createdBy: 'm1',
      closedBy: 'system',
      createdAt: 0,
      closedAt: START - 101 * HOUR,
      tags: ['raid-night'],
      configVersion: 1,
      results: {
        method: 'single' as const,
        ballots: 5,
        quorumMet: true,
        options: [],
        winners: ['o1'],
        rounds: null,
      },
    };
    fakePolls.polls.set(poll.id, poll);
    await store.insertRaidNight({
      guildId: G,
      pollId: 'poll-1',
      name: 'BWL night',
      instance: 'Blackwing Lair',
      kind: 'raid',
      access: 'guild',
      size: 40,
      roleTargets: null,
      durationMinutes: 180,
      createdBy: 'm1',
      createdAt: 0,
      outcome: 'pending',
      raidEventId: null,
      detail: null,
    });
    raids.createForRaidNight = async () => {
      throw new Error('raid-create failed: invalid size');
    };

    await tick(START - 100 * HOUR); // posts raid-1, fails raid-night
    expect(alerts).toContainEqual(
      expect.objectContaining({
        key: 'coordinator:raid-night:poll-1',
        step: 'raid-night',
        subject: '**BWL night**',
        error: 'raid-create failed: invalid size',
      }),
    );

    // 2. refresh failure (non-10008).
    signups = [...signups, signup('bram', { class: 'priest', spec: 'holy', role: 'healer' })];
    discord.edit = async () => {
      throw new Error('Discord 502');
    };
    await tick(START - 2 * HOUR); // tries the refresh; it fails and reports to opsAlert
    expect(alerts).toContainEqual(
      expect.objectContaining({
        key: 'coordinator:refresh:raid-1',
        step: 'refresh',
        subject: 'MC nights',
        error: 'Discord 502',
      }),
    );
  });

  it('catches source.load failure and reports it to ops instead of throwing (#262)', async () => {
    const alerts: { key: string; step: string; error: string }[] = [];
    ports.opsAlert = {
      report: async (f) => {
        alerts.push({ key: f.key, step: f.step, error: f.error });
      },
    };
    ports.source = {
      load: async () => {
        throw new Error('Convex query timeout');
      },
    };

    const report = await tick(START - 100 * HOUR);
    expect(report.outcomes).toContainEqual(
      expect.objectContaining({
        rule: 'source-load',
        status: 'failed',
        detail: 'Convex query timeout',
      }),
    );
    expect(alerts).toContainEqual({
      key: 'coordinator:source-load',
      step: 'source-load',
      error: 'Convex query timeout',
    });
  });

  it('posts an approved raid’s final roster when Going is at cap with voluntary Standby (#345)', async () => {
    const LEADS_CH = '100000000000000088';
    await store.setConfig(G, { leadsChannelId: LEADS_CH }, 0);
    event = {
      ...event,
      size: 2,
      roleTargets: { tank: 1, healer: 1, melee: 0, ranged: 0 },
      status: 'locked',
      rosterApprovedAt: START - 3 * HOUR,
      rosterApprovedBy: 'rook',
    };
    signups = [
      signup('aeryn', { role: 'tank', status: 'accepted' }),
      signup('cade', { class: 'priest', spec: 'holy', role: 'healer', status: 'accepted' }),
      signup('bram', { class: 'rogue', spec: 'combat', role: 'melee', status: 'bench' }),
    ];

    await tick(START - 100 * HOUR);
    await tick(START - 2 * HOUR);

    const finalPost = discord.sent.find(
      (s) =>
        s.kind === 'post' && s.to === SIGNUPS && messageText(s.message).includes('Final roster'),
    );
    expect(finalPost).toBeDefined();
    expect(messageText(finalPost!.message)).toContain('2/2');
    expect(finalPost!.message.allowed_mentions?.users).toEqual([
      member('bram', 'flex-raider').discordId,
    ]);
    // No over-cap hold notice sent.
    expect(
      discord.sent.filter(
        (s) => s.to === LEADS_CH && s.message.content?.includes('held so no one is sat'),
      ),
    ).toHaveLength(0);
  });

  it('holds an over-cap raid open at T-2h, asks leads with the recommendation, and posts after approval (#345)', async () => {
    const LEADS_CH = '100000000000000088';
    await store.setConfig(G, { leadsChannelId: LEADS_CH }, 0);
    ports = {
      ...ports,
      links: { discordGuildId: '600000000000000001', siteUrl: 'https://vintageguild.gg' },
    };
    event = { ...event, size: 2, roleTargets: { tank: 1, healer: 1, melee: 0, ranged: 0 } };
    // 3 accepted (over cap of 2) + 1 voluntary bench: pip (member rank) is recommended to sit.
    signups = [
      signup('aeryn', { role: 'tank', status: 'accepted' }),
      signup('cade', { class: 'priest', spec: 'holy', role: 'healer', status: 'accepted' }),
      signup('pip', { class: 'mage', spec: 'frost', role: 'ranged', status: 'accepted' }),
      signup('bram', { class: 'rogue', spec: 'combat', role: 'melee', status: 'bench' }),
    ];

    await tick(START - 100 * HOUR);
    await tick(START - 12 * HOUR);
    const draft = discord.sent.find(
      (s) =>
        s.kind === 'post' &&
        s.to === LEADS_CH &&
        s.message.embeds?.[0]?.title?.startsWith('Party draft'),
    );
    expect(draft).toBeDefined();
    expect(messageText(draft!.message)).toContain('Recommended to sit (1)');
    expect(messageText(draft!.message)).toContain('Pip');
    expect(messageText(draft!.message)).toContain('Standby (1)');
    expect(messageText(draft!.message)).toContain('Bram');

    // At T-2h: signups stay open, public final-roster is HELD, Standby is NOT pinged.
    await tick(START - 2 * HOUR);
    expect(event.status).toBe('open');
    const publicFinalsBefore = discord.sent.filter(
      (s) => s.to === SIGNUPS && messageText(s.message).includes('Final roster'),
    );
    expect(publicFinalsBefore).toHaveLength(0);
    // Neither unapproved-notice ("posted the 4-column final roster") nor import-string went out yet.
    expect(
      discord.sent.filter((s) => s.message.content?.includes('4-column final roster')),
    ).toHaveLength(0);
    expect(discord.sent.filter((s) => s.message.content?.includes('Addon import'))).toHaveLength(0);

    // The draft keeps its buttons and still says it's waiting; the leads get one approval notice.
    expect(buttonLabels(draft!.message)).toEqual(['Approve and post', 'Edit on the website']);
    // Posting the draft saved it as the website board's starting point, once (#416).
    expect(raids.calls.filter((c) => c === 'draft:raid-1')).toHaveLength(1);
    expect(
      discord.sent.some(
        (s) =>
          s.kind === 'edit' &&
          s.messageId === draft!.messageId &&
          messageText(s.message).includes('Signups locked'),
      ),
    ).toBe(false);
    const approvalNotice = discord.sent.find(
      (s) =>
        s.kind === 'post' &&
        s.to === LEADS_CH &&
        s.message.content?.includes('without an approved roster'),
    );
    expect(approvalNotice).toBeDefined();
    expect(approvalNotice!.message.content).toContain('Recommended to sit: **Pip**');

    // A second tick while still unapproved does not duplicate notices or post publicly.
    const countBeforeRepeat = discord.sent.filter((s) => s.kind === 'post').length;
    await tick(START - 1.5 * HOUR);
    expect(discord.sent.filter((s) => s.kind === 'post')).toHaveLength(countBeforeRepeat);

    // Officer approves (materializes 2 rostered, 2 benched): next tick posts locked roster immediately.
    signups = [
      signup('aeryn', { role: 'tank', status: 'accepted', roster: 'rostered', group: 1 }),
      signup('cade', {
        class: 'priest',
        spec: 'holy',
        role: 'healer',
        status: 'accepted',
        roster: 'rostered',
        group: 1,
      }),
      signup('pip', {
        class: 'mage',
        spec: 'frost',
        role: 'ranged',
        status: 'accepted',
        roster: 'benched',
        group: null,
      }),
      signup('bram', {
        class: 'rogue',
        spec: 'combat',
        role: 'melee',
        status: 'bench',
        roster: 'benched',
        group: null,
      }),
    ];
    event = {
      ...event,
      status: 'locked',
      rosterApprovedAt: START - 1 * HOUR,
      rosterApprovedBy: 'rook',
    };
    await tick(START - 1 * HOUR);

    const postedFinal = discord.sent.find(
      (s) =>
        s.kind === 'post' &&
        s.to === SIGNUPS &&
        s.message.embeds?.[0]?.title?.startsWith('Final roster ·'),
    );
    expect(postedFinal).toBeDefined();
    expect(postedFinal!.message.allowed_mentions?.users).toEqual([
      member('pip', 'member').discordId,
      member('bram', 'flex-raider').discordId,
    ]);
    expect(
      discord.sent.find((s) => s.to === LEADS_CH && s.message.content?.includes('Addon import')),
    ).toBeDefined();
  });

  it('creates an officer party draft at the roster due time when an over-cap non-raid has no prior draft, and posts final-roster after approval (#345)', async () => {
    const LEADS_CH = '100000000000000088';
    await store.setConfig(G, { leadsChannelId: LEADS_CH }, 0);
    event = {
      ...event,
      kind: 'other',
      size: 2,
      roleTargets: { tank: 1, healer: 1, dps: 0 },
    };
    signups = [
      signup('aeryn', { role: 'tank', status: 'accepted' }),
      signup('cade', { class: 'priest', spec: 'holy', role: 'healer', status: 'accepted' }),
      signup('pip', { class: 'mage', spec: 'frost', role: 'ranged', status: 'accepted' }),
    ];

    await tick(START - 100 * HOUR);
    await tick(START - 2 * HOUR);

    // Only raids lock: this event's signups stay open.
    expect(event.status).toBe('open');
    expect(
      discord.sent.filter(
        (s) => s.to === SIGNUPS && messageText(s.message).includes('Final roster'),
      ),
    ).toHaveLength(0);
    const lockDraft = discord.sent.find(
      (s) =>
        s.kind === 'post' &&
        s.to === LEADS_CH &&
        s.message.embeds?.[0]?.title?.startsWith('Party draft'),
    );
    expect(lockDraft).toBeDefined();
    expect(buttonLabels(lockDraft!.message)).toContain('Approve and post');

    // Approve (2 rostered, 1 benched): next tick posts final-roster to SIGNUPS.
    signups = [
      { ...signups[0]!, roster: 'rostered', group: 1 },
      { ...signups[1]!, roster: 'rostered', group: 1 },
      { ...signups[2]!, roster: 'benched', group: null },
    ];
    event = { ...event, rosterApprovedAt: START - 1 * HOUR, rosterApprovedBy: 'rook' };
    await tick(START - 1 * HOUR);

    const finalPost = discord.sent.find(
      (s) =>
        s.kind === 'post' && s.to === SIGNUPS && messageText(s.message).includes('Final roster'),
    );
    expect(finalPost).toBeDefined();
  });

  it('never posts or promotes an overcommitted roster, and posts once seated <= size (#345)', async () => {
    const LEADS_CH = '100000000000000088';
    await store.setConfig(G, { leadsChannelId: LEADS_CH }, 0);
    // Approved raid shrunk from 10 to 2 with 3 players explicitly rostered.
    event = {
      ...event,
      size: 2,
      roleTargets: { tank: 1, healer: 1, melee: 0, ranged: 0 },
      status: 'locked',
      rosterApprovedAt: START - 20 * HOUR,
      rosterApprovedBy: 'rook',
    };
    signups = [
      signup('aeryn', { role: 'tank', roster: 'rostered', group: 1 }),
      signup('cade', {
        class: 'priest',
        spec: 'holy',
        role: 'healer',
        roster: 'rostered',
        group: 1,
      }),
      signup('pip', {
        class: 'mage',
        spec: 'frost',
        role: 'ranged',
        roster: 'rostered',
        group: 2,
      }),
    ];

    await tick(START - 100 * HOUR);
    // Overcommitted even before lock: party-post is NOT posted publicly.
    expect(
      discord.sent.filter(
        (s) => s.to === SIGNUPS && s.message.embeds?.[0]?.title?.startsWith('Parties ·'),
      ),
    ).toHaveLength(0);

    // At the T-2h roster due time: holds the public roster and alerts leads once.
    await tick(START - 2 * HOUR);
    expect(
      discord.sent.filter(
        (s) => s.to === SIGNUPS && messageText(s.message).includes('Final roster'),
      ),
    ).toHaveLength(0);
    const overNotice = discord.sent.find(
      (s) => s.to === LEADS_CH && s.message.content?.includes('3 seated** for **2 seats'),
    );
    expect(overNotice).toBeDefined();

    // Officer benches Pip (now 2 seated <= 2): next tick posts locked Final roster immediately.
    signups = [signups[0]!, signups[1]!, { ...signups[2]!, roster: 'benched', group: null }];
    await tick(START - 1 * HOUR);
    const postedFinal = discord.sent.find(
      (s) =>
        s.kind === 'post' &&
        s.to === SIGNUPS &&
        s.message.embeds?.[0]?.title?.startsWith('Final roster ·'),
    );
    expect(postedFinal).toBeDefined();
    expect(messageText(postedFinal!.message)).toContain('2/2');
  });
});
