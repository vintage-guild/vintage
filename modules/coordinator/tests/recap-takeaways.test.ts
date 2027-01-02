import type { LogParse, LogReport } from '@vintage/logs/contract';
import { describe, expect, it } from 'vitest';
import { type LogRun, matchLogs } from '../src/domain/recap-logs';
import { takeawaysFrom } from '../src/domain/recap-takeaways';

const MIN = 60_000;
const WEEK = 7 * 24 * 60 * MIN;
const START = Date.UTC(2026, 11, 30, 2);

type Try = [bossId: string, minute: number, seconds: number, left?: number, ...killers: string[]];
const report = (code: string, startAt: number, names: string[], tries: Try[]): LogReport => ({
  code,
  title: code,
  startAt,
  endAt: startAt + 200 * MIN,
  players: names.map((name) => ({ name, class: null })),
  fights: tries.map(([bossId, minute, seconds, left, ...killers], i) => ({
    fight: i + 1,
    encounterId: i,
    name: `log ${bossId}`,
    raidId: 'hyjal-summit',
    bossId,
    kill: left === undefined,
    left: left ?? 0,
    killers,
    parses: [],
    startAt: startAt + minute * MIN,
    endAt: startAt + minute * MIN + seconds * 1000,
    players: names.map((_, p) => p),
  })),
});
const run: LogRun = {
  eventId: 'main',
  subRaid: null,
  extra: null,
  raidIds: ['hyjal-summit'],
  from: START - 60 * MIN,
  to: START + 360 * MIN,
  memberIds: new Set(['a']),
};
const TEAM = ['a', 'b', 'c', 'd'];

function read(reports: LogReport[], of: LogRun = run, earlier: LogParse[] = []) {
  const night = matchLogs([of], reports, (name) => name, {}).get(of)!.night;
  return takeawaysFrom(of, night, {
    reports,
    earlier,
    bossName: (_raid, id) => (id === 'nythus' ? 'Nythus' : undefined),
    url: (code, fight) => `${code}/${fight}`,
    whoIs: (name) => ({ name, class: null, memberId: null, discordId: null, displayName: null }),
  });
}
const lessons = (reports: LogReport[], of?: LogRun) =>
  read(reports, of).lessons.map((l) => [l.boss, l.text]);

const tonight = report('now', START, TEAM, [
  ['bandalar', 0, 100],
  ['kathris', 10, 150],
  ['nythus', 20, 200, 30.9, 'Melee', 'Melee', 'Moonfire'],
  ['nythus', 30, 200, 0.4, 'Melee', 'Starfall'],
  ['nythus', 40, 200],
]);
const before = (names: string[]) =>
  report('then', START - WEEK, names, [
    ['bandalar', 0, 172],
    ['kathris', 10, 150, 5, 'Malady'],
    ['kathris', 20, 160],
    ['nythus', 30, 100, 60, 'Malady'],
  ]);

const ALONE = [
  { boss: 'log bandalar', ms: 100_000, lastMs: null },
  { boss: 'log kathris', ms: 150_000, lastMs: null },
  { boss: 'Nythus', ms: 200_000, lastMs: null },
];

describe('takeaways from a log', () => {
  it('celebrates what beat the same group’s last week', () => {
    const { highlights } = read([tonight, before(['a', 'b', 'x'])]);
    expect(highlights).toEqual({
      lines: [
        '2 of 2 bosses died faster than last week.',
        'Nythus went down after holding out last week.',
        'No wipes this time on log kathris.',
      ],
      times: [
        { boss: 'log bandalar', ms: 100_000, lastMs: 172_000 },
        { boss: 'log kathris', ms: 150_000, lastMs: 160_000 },
        { boss: 'Nythus', ms: 200_000, lastMs: null },
      ],
      parses: [],
    });
  });

  it('times every kill, the slower ones after the faster', () => {
    const then = report('then', START - WEEK, TEAM, [
      ['bandalar', 0, 90],
      ['kathris', 10, 160],
      ['nythus', 20, 185],
    ]);
    const { lines, times } = read([tonight, then]).highlights;
    expect(times.map((k) => [k.boss, k.ms - k.lastMs!])).toEqual([
      ['log kathris', -10_000],
      ['log bandalar', 10_000],
      ['Nythus', 15_000],
    ]);
    expect(lines).toEqual([]);
  });

  it('says what wiped it, against last week', () => {
    expect(lessons([tonight, before(TEAM)])).toEqual([
      [
        'Nythus',
        '2 wipes, up from 1 last week. The closest had under 1% left. ' +
          'Melee hits caused the most early deaths.',
      ],
    ]);
  });

  it('never compares it with another group', () => {
    const alone = [
      [
        'Nythus',
        '2 wipes. The closest had under 1% left. Melee hits caused the most early deaths.',
      ],
    ];
    const others = [tonight, before(['a', 'x', 'y', 'z'])];
    expect(lessons(others)).toEqual(alone);
    expect(read(others).highlights).toEqual({ lines: [], times: ALONE, parses: [] });
  });

  it('compares a half with the team it shares most with, on whichever night', () => {
    const night = (code: string, days: number, names: string[], seconds: number) =>
      report(code, START - days * 24 * 60 * MIN, names, [['bandalar', 0, seconds]]);
    // They share two people, and are still two nights.
    const teams = [
      night('mon', 8, ['a', 'b', 'x', 'y'], 50),
      night('wed', 6, ['a', 'b', 'c', 'x'], 130),
    ];
    for (const reports of [teams, [...teams].reverse()]) {
      const [first] = read([tonight, ...reports], { ...run, subRaid: 1 }).highlights.times;
      expect(first).toEqual({ boss: 'log bandalar', ms: 100_000, lastMs: 130_000 });
    }
  });

  it('gives each raider their highest new personal best', () => {
    const night = report('now', START, TEAM, [
      ['nythus', 0, 90],
      ['kathris', 10, 90],
    ]);
    const parse = (player: number, percent: number, spec = 'Fury') => ({ player, percent, spec });
    night.fights[0]!.parses = [parse(0, 98), parse(1, 80), parse(2, 60), parse(3, 99, 'Arms')];
    night.fights[1]!.parses = [parse(0, 90), parse(1, 88)];
    const was = (name: string, bossId: string, percent: number): LogParse => ({
      name,
      spec: 'Fury',
      raidId: 'hyjal-summit',
      bossId,
      percent,
    });
    const earlier = [
      was('a', 'nythus', 95),
      was('a', 'kathris', 70),
      was('b', 'nythus', 80), // The same again.
      was('c', 'nythus', 20), // Better, and still nothing to announce.
      was('d', 'nythus', 50), // In another spec.
    ];
    expect(read([night], run, earlier).highlights.parses).toEqual([
      expect.objectContaining({
        name: 'a',
        boss: 'Nythus',
        percent: 98,
        before: 95,
        url: 'now/1',
        others: [{ boss: 'kathris', percent: 90, before: 70, url: 'now/2' }],
      }),
    ]);
  });

  it('says a boss is still up, and names no ability for one death each', () => {
    const night = report('now', START, TEAM, [['nythus', 0, 90, 42, 'Melee', 'Moonfire']]);
    expect(lessons([night])).toEqual([['Nythus', '1 wipe. It had 42% left. Still up.']]);
  });

  it('has nothing to say about a clean first night', () => {
    const night = report('now', START, TEAM, [['nythus', 0, 90]]);
    expect(read([night])).toEqual({
      highlights: { lines: [], times: [{ boss: 'Nythus', ms: 90_000, lastMs: null }], parses: [] },
      lessons: [],
      standouts: [],
    });
  });

  it('keeps to the three bosses that took the most tries', () => {
    const wipes = ['a1', 'b1', 'c1', 'd1', 'd1'].map((id, i): Try => [id, i * 5, 60, 50]);
    expect(lessons([report('now', START, TEAM, wipes)]).map(([boss]) => boss)).toEqual([
      'log d1',
      'log c1',
      'log b1',
    ]);
  });
});
