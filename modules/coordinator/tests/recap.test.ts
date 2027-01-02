import {
  DiscordRestError,
  type LayoutComponent,
  LayoutType,
  layoutText,
  type MessageData,
} from '@vintage/discord-kit';
import type {
  RaidAttendance,
  RaidEvent,
  RaidGroup,
  RaidRecord,
  Signup,
} from '@vintage/raids/contract';
import { fixedClock, makeCaller, testRegistry } from '@vintage/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { coordinatorCommands } from '../src/commands';
import { recapApprovedRule, recapDraftRule, recapPostRule } from '../src/contract';
import type { PlanClock } from '../src/domain/plan-post';
import { loadRecap, openRecapWeek, recapDates, recapWeeks } from '../src/domain/recap';
import { recapCard, recapCardVersion } from '../src/domain/recap-card';
import { renderRecap, renderRecapDraft } from '../src/domain/recap-post';
import type {
  CoordinatorDeps,
  RecapFirstKill,
  RecapLogs,
  RecapReads,
  TickPorts,
} from '../src/store';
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

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const G = 'guild-test';
const SIGNUPS = '100000000000000001';
const NEWS = '100000000000000002';
const LEADS = '100000000000000003';
const CLOCK: PlanClock = { day: 'fri', time: '09:00', zone: 'America/Chicago' };
/** Fri 1 Jan 2027, 9:00 Central (CST, UTC-6). */
const POST = Date.UTC(2027, 0, 1, 15);
const FROM = POST - 7 * DAY;
/** Tue 29 Dec 2026, 19:00 Central. */
const TUE = Date.UTC(2026, 11, 30, 1);
const SAT = TUE - 3 * DAY;
const WEEK = { week: '2027-01-01' };

const raid = (id: string, over: Partial<RaidEvent> = {}): RaidEvent => ({
  id,
  guildId: G,
  scheduleId: 'main',
  name: 'Raid night',
  instance: 'Hyjal Summit',
  kind: 'raid',
  access: 'guild',
  size: 20,
  startsAt: TUE,
  durationMinutes: 180,
  status: 'completed',
  roleTargets: null,
  lootMethodId: null,
  notes: null,
  rosterApprovedAt: null,
  rosterApprovedBy: null,
  configVersion: 1,
  ...over,
});

const record = (eventId: string, over: Partial<RaidRecord> = {}): RaidRecord => ({
  id: `rec-${eventId}-${over.subRaid ?? 0}`,
  guildId: G,
  eventId,
  exportKey: 'k',
  exporter: 'Oswyn',
  exportedAt: TUE,
  addonVersion: '1',
  snapshots: 3,
  attended: 20,
  drops: 0,
  recordedAt: TUE,
  recordedBy: 'm1',
  bosses: {
    killed: 11,
    total: 13,
    wipes: 9,
    firstPullAt: TUE,
    lastEndAt: TUE + 185 * 60_000,
  },
  ...over,
});

const came = (
  eventId: string,
  memberId: string,
  subRaid: number | null = null,
): RaidAttendance => ({
  id: `att-${eventId}-${memberId}`,
  guildId: G,
  eventId,
  name: memberId,
  class: null,
  characterId: null,
  memberId,
  snapshots: 3,
  labels: [],
  firstSeenAt: TUE,
  lastSeenAt: TUE,
  subRaid,
});

const group = (id: string, name: string, over: Partial<RaidGroup> = {}): RaidGroup => ({
  id,
  guildId: G,
  name,
  ono: false,
  scheduleIds: ['main'],
  coreMemberIds: [],
  createdBy: 'm1',
  createdAt: 0,
  updatedAt: 0,
  ...over,
});

type Award = Awaited<ReturnType<RecapReads['awards']>>[number];
const award = (winner: string | null, itemName: string, over: Partial<Award> = {}): Award => ({
  awardedAt: TUE + HOUR,
  itemId: 1,
  itemName,
  winner,
  rollType: 'bis',
  removed: false,
  ...over,
});

interface World {
  events: RaidEvent[];
  records: RaidRecord[];
  attendance: RaidAttendance[];
  groups: RaidGroup[];
  awards: Award[];
  kills: RecapFirstKill[];
  logs?: RecapLogs;
  /** Members signed up for every raid. */
  signedUp?: string[];
  /** The group each of them is in. */
  drawn?: Record<string, number>;
}

const readsOf = (world: () => World): RecapReads => ({
  raids: {
    listEvents: async (_g, { from = 0, to = Number.POSITIVE_INFINITY }) =>
      world().events.filter((e) => e.startsAt >= from && e.startsAt <= to),
    listRecords: async (_g, id) => world().records.filter((r) => r.eventId === id),
    listAttendance: async (_g, id) => world().attendance.filter((a) => a.eventId === id),
    listRaidGroups: async () => world().groups,
    listSignups: async () =>
      (world().signedUp ?? []).map(
        (memberId) =>
          ({
            memberId,
            characterName: memberId,
            class: 'mage',
            status: 'accepted',
            group: world().drawn?.[memberId] ?? null,
          }) as Signup,
      ),
  },
  logs: async () =>
    world().logs ?? {
      reports: [],
      firstKills: [],
      raids: [],
      url: (c) => c,
      bestParses: async () => [],
    },
  members: async () => [
    { id: 'm1', rank: 'raider', discordId: '11', displayName: 'Oz' },
    { id: 'm-ono', rank: 'ono-raider', discordId: '22', displayName: 'Tam' },
    { id: 't1', rank: 'raider', discordId: '33', displayName: 'Tank' },
  ],
  characters: async () => [
    { name: 'Oswyn Vale', class: 'shaman', memberId: 'm1' },
    { name: 'Tamsin Reed', class: 'hunter', memberId: 'm-ono' },
  ],
  awards: async () => world().awards,
  firstKills: async () => world().kills,
  items: async (_g, ids) =>
    ids.map((itemId) => ({
      itemId,
      name: null,
      quality: 'epic',
      iconUrl: `https://wow.zamimg.com/images/wow/icons/large/i${itemId}.jpg`,
      boss: 'Nythus',
      slot: itemId === 2 ? 'two-hand' : 'finger',
    })),
});

const first = (bossId: string, boss: string, killedAt: number): RecapFirstKill => ({
  raidId: 'hyjal-summit',
  raid: 'Hyjal Summit',
  bossId,
  boss,
  killedAt,
});

/** A main raid night, a split night, and an OnO night. */
const week = (): World => ({
  events: [
    raid('main'),
    raid('split', {
      instance: 'Barrow Deeps',
      startsAt: TUE + DAY - 2 * HOUR,
      durationMinutes: 60,
      subRaidCount: 2,
    }),
    raid('ono', { scheduleId: 'sat', name: 'OnO night', startsAt: SAT }),
  ],
  records: [
    record('main'),
    record('split', { subRaid: 1 }),
    record('split', { subRaid: 2 }),
    record('ono'),
  ],
  attendance: [came('main', 't1'), came('split', 't2', 1), came('split', 't1', 2)],
  groups: [
    group('g', 'Main raid'),
    group('g1', 'Group 1', { coreMemberIds: ['t1'] }),
    group('g2', 'Group 2', { coreMemberIds: ['t2'] }),
    group('go', 'OnO', { scheduleIds: ['sat'], ono: true }),
  ],
  awards: [
    award('Oswyn-Vale', 'Emberforged Greathelm'),
    award('Oswyn Vale', 'Band of Dusk'),
    award('Tamsin Reed', 'Thornwood Staff', { awardedAt: SAT + HOUR }),
    award('Oswyn Vale', 'Off-spec Cloak', { rollType: 'os' }),
    award('Oswyn Vale', 'Mistaken Ring', { removed: true }),
    award(null, 'Dust'),
    award('Tamsin Reed', 'Loot', { awardedAt: TUE + DAY, rollType: 'ms' }),
  ],
  kills: [
    first('nythus', 'Nythus', TUE + HOUR),
    first('anara-chillwind', 'Anara', SAT + HOUR),
    first('bandalar', 'Bandalar', FROM - HOUR),
  ],
});

const layoutOf = (message: MessageData | undefined) =>
  (message?.components ?? []) as LayoutComponent[];
const wordsOf = (message: MessageData | undefined) => layoutText(layoutOf(message));
const every = (parts: readonly LayoutComponent[]): LayoutComponent[] =>
  parts.flatMap((p) =>
    ['components' in p ? every(p.components as LayoutComponent[]) : [], p].flat(),
  );
const buttons = (message: MessageData | undefined) =>
  every(layoutOf(message)).flatMap((c) =>
    'label' in c && typeof c.label === 'string' ? [c.label] : [],
  );
/** The pictures in a message: art, then thumbnails. */
const pictures = (message: MessageData | undefined) =>
  every(layoutOf(message)).flatMap((c) => {
    if (c.type === LayoutType.MEDIA_GALLERY) return c.items.map((i) => i.media.url);
    return c.type === LayoutType.SECTION && 'media' in c.accessory ? [c.accessory.media.url] : [];
  });

describe('the recap’s week', () => {
  it('covers the seven days before Friday at 9 Central', () => {
    const { last, next } = recapWeeks(POST - HOUR, CLOCK);
    expect(next).toMatchObject({ week: '2027-01-01', from: FROM, postsAt: POST });
    expect(last.week).toBe('2026-12-25');
    expect(recapWeeks(POST, CLOCK).last.week).toBe('2027-01-01');
    expect(recapDates(next)).toBe('Dec 25 to Jan 1');
    expect(recapDates({ week: '2026-12-31' })).toBe('Dec 24 to 31');
    expect(recapDates({ week: '2027-01-07' })).toBe('Dec 31 to Jan 7');
  });
});

describe('loadRecap', () => {
  const load = (world: World, now = POST) =>
    loadRecap(
      readsOf(() => world),
      G,
      { from: FROM, to: POST },
      now,
    );

  it('lists an OnO Raider’s loot with the main raid when they won it there', async () => {
    const world = week();
    world.attendance.push(came('main', 'm-ono'));
    world.awards = [
      award('Tamsin Reed', 'Ring'),
      award('Tamsin Reed', 'Staff', { awardedAt: SAT + HOUR }),
    ];
    expect((await load(world)).bis.map((w) => [w.run?.eventId, w.ono])).toEqual([
      ['ono', true],
      ['main', false],
    ]);
    // Nobody to list it under in a week OnO didn't raid.
    world.events = world.events.filter((e) => e.id !== 'ono');
    expect((await load(world)).bis.map((w) => w.ono)).toEqual([false, false]);
  });

  it('leaves out a night with its loot', async () => {
    const world = week();
    world.awards.push(award(null, 'Shard', { awardedAt: SAT + HOUR }));
    const all = await load(world);
    const data = await loadRecap(
      { ...readsOf(() => world), leftOut: new Set(['ono']) },
      G,
      { from: FROM, to: POST },
      POST,
    );
    expect(data.raids).toEqual(all.raids.filter((r) => r.eventId !== 'ono'));
    expect(all.bis.map((w) => w.run?.eventId)).toContain('ono');
    expect(data.bis).toEqual(all.bis.filter((w) => w.run?.eventId !== 'ono'));
    expect(data.disenchanted).toEqual(all.disenchanted.filter((d) => d.eventId !== 'ono'));
    expect(data.disenchanted.length).toBeLessThan(all.disenchanted.length);
  });

  it('counts disenchanted items by the night they dropped', async () => {
    const world = week();
    world.awards = [
      award(null, 'Dust'),
      award(null, 'Shard', { awardedAt: SAT + HOUR }),
      award(null, 'Mistake', { removed: true }),
    ];
    expect((await load(world)).disenchanted).toEqual([
      { eventId: 'ono', ono: true },
      { eventId: 'main', ono: false },
    ]);
  });

  it('posts a linked title over a picture of the week’s totals', async () => {
    const data = await load(week());
    const card = recapCard(WEEK, data);
    expect(card).toMatchObject({
      dates: 'Dec 25 to Jan 1',
      stats: [
        { value: 44, label: 'bosses down' },
        { value: 2, label: 'first kills' },
        { value: 3, label: 'BIS wins' },
      ],
    });
    expect(card.raids.map((r) => [r.place, r.half, r.killed, r.total])).toEqual(
      data.raids.map((r) => [r.place, r.group?.name, 11, 13]),
    );
    // Anyone can open the picture.
    expect(JSON.stringify(card)).not.toMatch(/Oswyn|Tamsin|t1/);

    const message = renderRecap(WEEK, data, 'https://v.test/');
    expect(wordsOf(message)).toBe(
      '## [Weekly Raid Recap, Dec 25 to Jan 1](https://v.test/recaps/2027-01-01)',
    );
    expect(pictures(message)).toEqual([
      `https://v.test/recaps/2027-01-01/card.png?v=${recapCardVersion(card)}`,
    ]);
    expect(message.allowed_mentions).toEqual({ parse: [] });
    expect(wordsOf(renderRecap(WEEK, data))).toBe(
      '## Weekly Raid Recap, Dec 25 to Jan 1\n44 bosses down, 2 first kills, 3 BIS wins',
    );
  });

  it('keeps four totals, and counts every personal best and faster kill', async () => {
    const data = await load(week());
    const [raid] = data.raids;
    const best = { boss: 'Nythus', percent: 90, before: 80, url: 'https://logs.test/a' };
    const who = { memberId: null, name: 'A', class: null, discordId: null, displayName: null };
    const busy = {
      ...raid!,
      highlights: {
        lines: [],
        times: [
          { boss: 'Nythus', ms: 60_000, lastMs: 90_000 },
          { boss: 'Anara', ms: 90_000, lastMs: 60_000 },
        ],
        parses: [{ ...who, ...best, others: [best, best] }],
      },
    };
    const totals = (firstKills: typeof data.firstKills) =>
      recapCard(WEEK, { ...data, raids: [busy], firstKills }).stats.map(
        (s) => `${s.value} ${s.label}`,
      );
    expect(totals([])).toEqual([
      '11 bosses down',
      '1 faster kill',
      '3 personal bests',
      '3 BIS wins',
    ]);
    expect(totals(data.firstKills)).toEqual([
      '11 bosses down',
      '2 first kills',
      '3 personal bests',
      '3 BIS wins',
    ]);
    expect(recapCard(WEEK, { ...data, raids: [busy] }).raids[0]?.half).toBeNull();
  });

  it('draws a week from a day before it posts, and only on a real post day', () => {
    const open = (week: string, now: number) => openRecapWeek(week, now, CLOCK)?.week ?? null;
    expect(open('2027-01-01', POST - DAY - HOUR)).toBeNull();
    expect(open('2027-01-01', POST - DAY)).toBe('2027-01-01');
    expect(open('2027-01-01', POST + 30 * DAY)).toBe('2027-01-01');
    for (const week of ['2026-12-31', '2027-03-05', 'nope']) expect(open(week, POST)).toBeNull();
  });

  it('fills in a raid nobody exported from its log', async () => {
    const world = week();
    world.records = world.records.filter((r) => r.eventId !== 'main');
    world.attendance = world.attendance.filter((a) => a.eventId !== 'main');
    world.signedUp = ['m1'];
    world.awards.push(award('Oswyn Vale', 'Early Ring', { awardedAt: TUE + 2 * 60_000 }));
    world.kills = [first('bandalar', 'Bandalar', FROM - HOUR)];
    const fight = (bossId: string, minute: number, kill = true) => ({
      fight: minute,
      encounterId: minute,
      name: bossId,
      raidId: 'hyjal-summit',
      bossId,
      kill,
      left: kill ? 0 : 12.4,
      killers: kill ? [] : ['Moonfire', 'Moonfire', 'Melee'],
      parses: kill ? [{ player: 0, spec: 'Enhancement', percent: 98 }] : [],
      startAt: TUE + minute * 60_000,
      endAt: TUE + (minute + 5) * 60_000,
      players: [0, 1],
    });
    const nythus = first('nythus', 'Nythus', TUE + 35 * 60_000);
    world.logs = {
      reports: [
        {
          code: 'abc',
          title: 'Hyjal',
          startAt: TUE,
          endAt: TUE + HOUR,
          players: [
            { name: 'Oswyn Vale', class: 'shaman' },
            { name: 'Pick Up', class: 'mage' },
          ],
          fights: [
            { ...fight('onyxia', 1), raidId: 'onyxias-lair' },
            fight('bandalar', 5),
            fight('nythus', 20, false),
            fight('nythus', 30),
          ],
        },
      ],
      // The ledger already has Bandalar, and nobody's raid this week killed Kathris.
      firstKills: [
        nythus,
        first('bandalar', 'Bandalar', TUE + 10 * 60_000),
        first('kathris', 'Kathris', TUE + 50 * 60_000),
      ],
      raids: [
        {
          id: 'hyjal-summit',
          name: 'Hyjal Summit',
          bosses: Array.from({ length: 13 }, (_, i) => ({ id: `b${i}`, name: 'Someone' })),
        },
        { id: 'onyxias-lair', name: 'Onyxia’s Lair', bosses: [{ id: 'onyxia', name: 'Onyxia' }] },
      ],
      url: (code) => `https://logs.test/${code}`,
      bestParses: async (names, before) => {
        expect([names, before]).toEqual([['Oswyn Vale'], FROM]);
        const parse = { name: 'Oswyn Vale', spec: 'Enhancement', raidId: 'hyjal-summit' };
        return [{ ...parse, bossId: 'nythus', percent: 95 }];
      },
    };
    const data = await load(world);
    expect(data.raids.find((r) => r.eventId === 'main')).toMatchObject({
      group: { name: 'Main raid' },
      bosses: { killed: 2, total: 13, wipes: 1 },
      logUrl: 'https://logs.test/abc',
      team: [
        { name: 'Oswyn Vale', discordId: '11' },
        { name: 'Pick Up', class: 'mage', discordId: null },
      ],
    });
    // Not on the event, and still the same night's; what was won during it is filed there.
    expect(data.raids.find((r) => r.place === 'Onyxia’s Lair')).toMatchObject({
      name: 'Onyxia’s Lair',
      bosses: { killed: 1, total: 1, wipes: 0 },
    });
    expect(data.bis.map((w) => [w.itemName, w.run?.place])).toContainEqual([
      'Emberforged Greathelm',
      'Hyjal Summit',
    ]);
    expect(data.bis.map((w) => [w.itemName, w.run?.place])).toContainEqual([
      'Early Ring',
      'Onyxia’s Lair',
    ]);
    expect(data.firstKills.map((k) => k.boss)).toEqual(['Nythus']);
    expect(data.missing.map((m) => m.eventId)).not.toContain('main');
    const main = data.raids.find((r) => r.eventId === 'main');
    expect(main?.highlights.parses).toMatchObject([
      { name: 'Oswyn Vale', boss: 'nythus', percent: 98, before: 95 },
    ]);
    expect(main?.lessons).toMatchObject([
      {
        boss: 'nythus',
        text: '1 wipe. It had 12% left. Moonfire caused the most early deaths.',
      },
    ]);
  });

  it('keeps an officer’s export over the log', async () => {
    const world = week();
    world.logs = {
      reports: [
        {
          code: 'abc',
          title: '',
          startAt: TUE,
          endAt: TUE + HOUR,
          players: [{ name: 'Tank', class: null }],
          fights: [
            {
              fight: 1,
              encounterId: 1,
              name: 'Nythus',
              raidId: 'hyjal-summit',
              bossId: 'nythus',
              kill: true,
              left: 0,
              killers: [],
              parses: [],
              startAt: TUE,
              endAt: TUE + 60_000,
              players: [0],
            },
          ],
        },
      ],
      firstKills: [],
      raids: [],
      url: (c) => c,
      bestParses: async () => [],
    };
    const main = (await load(world)).raids.find((r) => r.eventId === 'main');
    expect(main).toMatchObject({ bosses: { killed: 11, wipes: 9 }, logUrl: null });
    expect(main?.team.map((p) => p.name)).toEqual(['t1']);
  });

  it('knows someone the site has by first name only', async () => {
    const world = week();
    world.awards = [award('Tank Fullname', 'Ring'), award('Oswyn Other', 'Band')];
    const reads = readsOf(() => world);
    const data = await loadRecap(
      {
        ...reads,
        characters: async () => [
          { name: 'Tank', class: 'warrior', memberId: 't1' },
          { name: 'Oswyn Vale', class: 'shaman', memberId: 'm1' },
        ],
      },
      G,
      { from: FROM, to: POST },
      POST,
    );
    expect(data.bis.map((w) => w.discordId)).toEqual(['33', null]);
  });

  it('files loot by its boss’s raid, and with the other half when its winner wasn’t in the logged one', async () => {
    const world = week();
    world.records = [record('split', { subRaid: 1 })];
    world.attendance = [{ ...came('split', 't1', 1), name: 'Tamsin Reed' }];
    world.logs = {
      reports: [],
      firstKills: [],
      raids: [
        { id: 'barrow-deeps', name: 'Barrow Deeps', bosses: [{ id: 'nythus', name: 'Nythus' }] },
      ],
      url: (c) => c,
      bestParses: async () => [],
    };
    const awardedAt = TUE + DAY - 2 * HOUR + 60_000;
    world.awards = [
      award('Tamsin Reed', 'Ring', { awardedAt }),
      award('Oswyn Vale', 'Band', { awardedAt }),
    ];
    const runs = async () => (await load(world)).bis.map((w) => w.run?.subRaid ?? null);
    expect(await runs()).toEqual([1, 2]);
    world.logs.raids = [
      { id: 'hyjal-summit', name: 'Hyjal Summit', bosses: [{ id: 'nythus', name: 'Nythus' }] },
    ];
    expect(await runs()).toEqual([null, null]);
  });

  it('shows a raid nobody logged, and puts Hyjal first', async () => {
    const world = week();
    world.groups = [];
    world.kills = [];
    world.records = [];
    world.attendance = [];
    world.events = [
      raid('monday', { instance: 'Barrow Deeps', startsAt: TUE - DAY }),
      raid('hyjal'),
      raid('quiet', { instance: 'Barrow Deeps', startsAt: TUE + DAY }),
    ];
    world.signedUp = ['a', 'b'];
    world.awards = [
      award('a', 'Monday Ring', { awardedAt: TUE - DAY + HOUR }),
      award('stranger', 'Hyjal Ring'),
    ];
    const data = await load(world);
    // No loot and no log: that night may not have happened.
    expect(data.raids.map((r) => [r.place, r.unlogged, r.team.map((p) => p.name)])).toEqual([
      ['Hyjal Summit', true, ['a', 'b']],
      ['Barrow Deeps', true, ['a', 'b']],
    ]);
    expect(data.bis.map((w) => w.run?.eventId)).toEqual(['monday', 'hyjal']);
  });

  it('keeps two teams in one raid apart, even when nobody logged one', async () => {
    const world = week();
    world.groups = [];
    world.events = world.events.map((e) => (e.id === 'split' ? { ...e, size: 10 } : e));
    world.records = [record('main'), record('split', { subRaid: 2 })];
    world.attendance = [came('main', 'a'), came('split', 'b', 2), came('split', 'swapped', 2)];
    world.signedUp = ['a', 'b', 'swapped'];
    world.drawn = { a: 1, swapped: 2, b: 3 };
    const awardedAt = TUE + DAY - HOUR;
    world.awards = [
      award('b', 'Second Ring', { awardedAt }),
      award('a', 'First Ring', { awardedAt }),
      award('stranger', 'Stray Ring', { awardedAt }),
      award('a', 'Monday Ring', { awardedAt: FROM + HOUR }),
    ];
    world.kills = [];
    const data = await load(world);
    const halves = data.raids.filter((r) => r.eventId === 'split');
    expect(halves.map((r) => [r.half, r.unlogged, r.team.map((p) => p.name)])).toEqual([
      ['Team 1', true, ['a']],
      ['Team 2', false, ['b', 'swapped']],
    ]);
    expect(data.missing.find((m) => m.eventId === 'split')?.exports).toEqual(['Raid 1 of 2']);
    expect(data.bis.map((w) => [w.itemName, w.run?.subRaid ?? null])).toEqual(
      expect.arrayContaining([
        ['First Ring', 1],
        ['Stray Ring', 1],
        ['Second Ring', 2],
        ['Monday Ring', null],
      ]),
    );
    expect(recapCard(WEEK, data).raids.filter((r) => r.place === 'Barrow Deeps')).toMatchObject([
      { half: 'Team 1', killed: null },
      { half: 'Team 2', killed: 11, total: 13 },
    ]);
  });

  it('finds the winner’s team when their signup has a shorter name', async () => {
    const world = week();
    world.events = world.events.filter((e) => e.id === 'split').map((e) => ({ ...e, size: 10 }));
    world.records = [];
    world.attendance = [];
    world.signedUp = ['m1', 'm2'];
    world.drawn = { m1: 1, m2: 2 };
    world.awards = [award('Oswyn Vale', 'Ring', { awardedAt: TUE + DAY - HOUR })];
    const reads = readsOf(() => world);
    const { bis } = await loadRecap(
      {
        ...reads,
        characters: async () => [{ name: 'Oswyn', class: null, memberId: 'm2' }],
      },
      G,
      { from: FROM, to: POST },
      POST,
    );
    expect(bis.map((w) => w.run?.subRaid)).toEqual([2]);
  });

  it('waits for the night to be over before it lists a team nobody logged', async () => {
    const world = week();
    world.records = [record('split', { subRaid: 2 })];
    const halves = async (now: number) =>
      (await load(world, now)).raids.filter((r) => r.eventId === 'split').map((r) => r.half);
    expect(await halves(TUE + DAY - 2 * HOUR)).toEqual(['Team 2']);
    expect(await halves(POST)).toEqual(['Team 1', 'Team 2']);
    // Nothing says the raid happened at all.
    world.records = [];
    world.awards = [];
    expect(await halves(POST)).toEqual([]);
  });

  it('puts weapons first', async () => {
    const world = week();
    world.awards = [award('Oswyn Vale', 'Ring'), award('Oswyn Vale', 'Greataxe', { itemId: 2 })];
    expect((await load(world)).bis.map((w) => w.itemName)).toEqual(['Greataxe', 'Ring']);
  });

  it('pings nobody from the draft', async () => {
    const { next } = recapWeeks(POST - HOUR, CLOCK);
    const status = { channelId: NEWS, needsApproval: true, approvedBy: null, posted: false };
    const draft = renderRecapDraft(next, await load(week()), status, 'https://v.test');
    expect(wordsOf(draft)).toContain('Weekly Raid Recap, Dec 25 to Jan 1');
    expect(pictures(draft)).toHaveLength(1);
    expect(draft.allowed_mentions).toEqual({ parse: [] });
    expect(buttons(draft)).toEqual(['Approve', 'Open on the website']);
    expect(JSON.stringify(draft)).toContain('"url":"https://v.test/recaps/2027-01-01"');
  });

  it('ties loot and first kills to the half its people were in', async () => {
    const world = week();
    world.awards = [award('t1', 'Ring', { awardedAt: TUE + DAY - HOUR })];
    world.kills = [
      { ...first('chillhowl', 'Chillhowl', TUE + DAY - HOUR), raidId: 'barrow-deeps' },
    ];
    const data = await load(world);
    expect(data.bis[0]?.run).toEqual({ eventId: 'split', subRaid: 2, place: 'Barrow Deeps' });
    // Both halves were in Barrow Deeps, so whose kill it was isn't known.
    expect(data.firstKills[0]).toMatchObject({ run: null, ono: false });
  });

  it('names a half by number until it has a group', async () => {
    const data = await load({ ...week(), groups: [] });
    expect(data.raids.map((r) => r.half)).toEqual([null, null, 'Team 1', 'Team 2']);
    expect(recapCard(WEEK, data).raids.map((r) => r.half)).toEqual([
      null,
      null,
      'Team 1',
      'Team 2',
    ]);
  });

  it('leaves out cancelled raids, dungeons, and anything outside the week', async () => {
    const world = week();
    world.events = [
      raid('main', { status: 'cancelled' }),
      raid('split', { kind: 'dungeon' }),
      raid('ono', { startsAt: POST }),
    ];
    expect((await load(world)).raids).toEqual([]);
  });

  it('lists missing exports and Gargul loot, only once the raid is over', async () => {
    const world = week();
    world.records = [record('split', { subRaid: 1 }), record('ono')];
    world.awards = world.awards.filter((a) => a.awardedAt !== SAT + HOUR);
    const missing = (await load(world)).missing;
    expect(missing.map((m) => [m.eventId, m.exports, m.loot])).toEqual([
      ['ono', [], true],
      ['main', [''], false],
      ['split', ['Raid 2 of 2'], false],
    ]);
    expect((await load(world, SAT + HOUR)).missing).toEqual([]);
  });

  it('asks for no loot from a night with no kills', async () => {
    const world = week();
    const bosses = { ...record('ono').bosses!, killed: 0 };
    world.records = world.records.map((r) => (r.eventId === 'ono' ? { ...r, bosses } : r));
    world.awards = [];
    expect((await load(world)).missing.map((m) => m.eventId)).toEqual(['main', 'split']);
  });
});

describe('posting the recap', () => {
  let world: World;
  let store: ReturnType<typeof createMemoryCoordinatorStore>;
  let discord: ReturnType<typeof createFakeDiscord>;
  let ports: TickPorts;
  let deps: CoordinatorDeps;
  let reads: number;
  const registry = (at: number) =>
    testRegistry<CoordinatorDeps>([...coordinatorCommands], fixedClock(at));
  const officer = makeCaller('officer', { guildId: G, memberId: 'm1' });
  const run = (at: number, name: string, input: unknown = {}, caller = officer) =>
    registry(at).execute({ name, input, caller }, deps);
  const posts = (channel: string) =>
    discord.sent.filter((s) => s.kind === 'post' && s.to === channel).map((s) => s.message);
  const edits = (channel: string) =>
    discord.sent.filter((s) => s.kind === 'edit' && s.to === channel).map((s) => s.message);

  beforeEach(async () => {
    world = week();
    reads = 0;
    store = createMemoryCoordinatorStore();
    discord = createFakeDiscord();
    const source = createStateSource(
      () => ({
        guildId: G,
        events: [],
        members: [
          {
            memberId: 'm1',
            discordId: '1',
            displayName: 'Oswyn',
            rank: 'officer',
            dmOptOut: false,
          },
        ],
      }),
      store,
      (g, range, now) => {
        reads++;
        return loadRecap(
          readsOf(() => world),
          g,
          range,
          now,
        );
      },
    );
    ports = {
      store: tickStore(store),
      source,
      raids: createFakeRaids(store),
      discord,
      polls: createFakePolls(),
    };
    deps = {
      ...createMemoryCoordinatorDeps(() => ({ guildId: G, events: [], members: [] })),
      coordinator: store,
      tickSource: source,
    };
    await store.setConfig(
      G,
      { signupChannelId: SIGNUPS, leadsChannelId: LEADS, recapChannelId: NEWS, recapPost: true },
      0,
    );
  });

  it('drafts on Thursday, posts on Friday once approved, and never twice', async () => {
    await runTick(ports, G, POST - DAY - HOUR);
    expect(discord.sent).toEqual([]);

    await runTick(ports, G, POST - DAY);
    expect(posts(LEADS)).toHaveLength(1);
    expect(wordsOf(posts(LEADS)[0])).toContain('once an officer approves it');
    expect(buttons(posts(LEADS)[0])).toEqual(['Approve']);

    const approved = await run(POST - 2 * HOUR, 'coordinator-recap-approve');
    expect(approved.data).toMatchObject({ week: '2027-01-01', alreadyApproved: false });
    const again = await run(POST - 2 * HOUR, 'coordinator-recap-approve');
    expect(again.data).toMatchObject({ alreadyApproved: true });
    await runTick(ports, G, POST - HOUR);
    expect(posts(NEWS)).toEqual([]);
    expect(wordsOf(edits(LEADS).at(-1))).toContain('Approved by Oswyn.');
    expect(buttons(edits(LEADS).at(-1))).toEqual([]);

    await runTick(ports, G, POST);
    await runTick(ports, G, POST + HOUR);
    expect(posts(NEWS)).toHaveLength(1);
    expect(wordsOf(edits(LEADS).at(-1))).toContain(`Posted in <#${NEWS}>.`);
  });

  it('waits past the post time without approval, then goes out when it comes', async () => {
    await runTick(ports, G, POST + HOUR);
    expect(posts(NEWS)).toEqual([]);
    await run(POST + 2 * HOUR, 'coordinator-recap-approve', { week: '2027-01-01' });
    await runTick(ports, G, POST + 2 * HOUR);
    expect(posts(NEWS)).toHaveLength(1);
  });

  it('edits the post for a late export, then stops reading once it settles', async () => {
    await store.setConfig(G, { recapApproval: false }, 0);
    const late = world.records;
    world.records = [];
    await runTick(ports, G, POST);
    expect(wordsOf(posts(NEWS)[0])).toBe(
      '## Weekly Raid Recap, Dec 25 to Jan 1\n2 first kills, 3 BIS wins',
    );
    world.records = late;
    await runTick(ports, G, POST + HOUR);
    expect(wordsOf(edits(NEWS)[0])).toContain('44 bosses down');
    const before = reads;
    await runTick(ports, G, POST + 3 * DAY);
    expect(reads).toBe(before);
  });

  it('posts nothing for an empty week, with no channel, or while it is off', async () => {
    await store.setConfig(G, { recapApproval: false }, 0);
    world = { ...world, events: [], awards: [], kills: [] };
    await runTick(ports, G, POST);
    expect(posts(NEWS)).toEqual([]);
    expect(wordsOf(posts(LEADS)[0])).toContain('nothing will be posted');
    world = week();
    await store.setConfig(G, { recapChannelId: null }, 0);
    await runTick(ports, G, POST + HOUR);
    await store.setConfig(G, { recapChannelId: NEWS, recapPost: false }, 0);
    await runTick(ports, G, POST + HOUR);
    expect(posts(NEWS)).toEqual([]);
  });

  it('does not post last week’s recap when turned on days later', async () => {
    await store.setConfig(G, { recapApproval: false }, 0);
    await runTick(ports, G, POST + 3 * DAY);
    expect(discord.sent).toEqual([]);
  });

  it('posts again when the message was deleted in Discord', async () => {
    await store.setConfig(G, { recapApproval: false, leadsChannelId: null }, 0);
    await runTick(ports, G, POST);
    world.awards.push(award('Oswyn Vale', 'Late Ring'));
    discord.failWith = new DiscordRestError('PATCH', '/messages', 404, {
      code: 10008,
      message: 'Unknown Message',
    });
    await runTick(ports, G, POST + HOUR);
    discord.failWith = null;
    await runTick(ports, G, POST + 2 * HOUR);
    expect(posts(NEWS)).toHaveLength(2);
  });

  it('previews the next recap, and says when it can be approved', async () => {
    const early = await run(POST - 2 * DAY, 'coordinator-recap-preview');
    expect(early.data).toMatchObject({ week: '2027-01-01', canApprove: false, posted: null });
    const ready = await run(POST - HOUR, 'coordinator-recap-preview');
    expect(ready.data).toMatchObject({ canApprove: true, ungrouped: [], dates: 'Dec 25 to Jan 1' });
    await run(POST - HOUR, 'coordinator-recap-approve');
    const done = await run(POST - HOUR, 'coordinator-recap-preview');
    expect(done.data).toMatchObject({ canApprove: false, approved: { by: 'm1' } });
    expect((await run(POST, 'coordinator-recap-preview', { week: 'last' })).data).toMatchObject({
      week: '2027-01-01',
    });
    expect((await run(POST, 'coordinator-recap-preview', { week: '2026-01-01' })).error?.code).toBe(
      'RECAP_NOT_FOUND',
    );
  });

  it('opens a posted recap to the server, and the rest only to raiders and up', async () => {
    const as = (tier: 'friend' | 'recruit' | 'raider') =>
      makeCaller(tier, { guildId: G, memberId: 'm2' });
    const get = (at: number, tier: 'friend' | 'recruit' | 'raider', input = {}) =>
      run(at, 'coordinator-recap-get', input, as(tier));
    expect((await get(POST - HOUR, 'friend')).error?.code).toBe('RECAP_NOT_FOUND');
    expect((await get(POST - HOUR, 'friend', { week: '2027-01-01' })).error?.code).toBe(
      'RECAP_NOT_FOUND',
    );
    expect((await get(POST - HOUR, 'recruit')).error?.code).toBe('RECAP_NOT_FOUND');
    expect((await get(POST - HOUR, 'raider')).data).toMatchObject({
      week: '2027-01-01',
      posted: false,
    });
    // A link to a week that never posted keeps working, but only for a real post day.
    const old = { week: '2027-01-01' };
    expect((await get(POST + 30 * DAY, 'raider', old)).data).toMatchObject({ posted: false });
    expect((await get(POST + 30 * DAY, 'recruit', old)).error?.code).toBe('RECAP_NOT_FOUND');
    for (const week of ['2026-12-31', '2027-03-05']) {
      expect((await get(POST, 'raider', { week })).error?.code).toBe('RECAP_NOT_FOUND');
    }

    await store.setConfig(G, { recapApproval: false }, 0);
    await runTick(ports, G, POST);
    const { data } = await get(POST + 30 * DAY, 'recruit');
    expect(data).toMatchObject({ week: '2027-01-01', posted: true, others: [] });
    const page = data as { raids: { team: object[] }[] };
    expect(page.raids[1]?.team).toEqual([{ name: 't1', class: null }]);
    // Nobody's Discord id leaves with it, and a friend gets no attendance.
    expect(JSON.stringify(data)).not.toMatch(/discordId|displayName|memberId/);
    const friend = (await get(POST + HOUR, 'friend')).data as typeof page;
    expect(friend.raids.every((r) => r.team.length === 0)).toBe(true);
  });

  it('refuses an approval that is too early, too late, off, or not from an officer', async () => {
    const code = async (at: number, input = {}, caller = officer) =>
      (await run(at, 'coordinator-recap-approve', input, caller)).error?.code;
    expect(await code(POST - 2 * DAY)).toBe('RECAP_NOT_READY');
    expect(await code(POST + 3 * DAY, { week: 'last' })).toBe('RECAP_NOT_FOUND');
    const leader = makeCaller('leader', { guildId: G, memberId: 'm2' });
    expect(await code(POST - HOUR, {}, leader)).toBeDefined();
    await store.setConfig(G, { recapPost: false }, 0);
    expect(await code(POST - HOUR)).toBe('RECAP_OFF');
  });

  it('logs the draft, approval, and post under the week', async () => {
    await runTick(ports, G, POST - HOUR);
    await run(POST - HOUR, 'coordinator-recap-approve');
    await runTick(ports, G, POST);
    expect((await store.listActions(G)).map((a) => a.rule).sort()).toEqual(
      [recapApprovedRule, recapDraftRule, recapPostRule].map((r) => r('2027-01-01')).sort(),
    );
  });
});
