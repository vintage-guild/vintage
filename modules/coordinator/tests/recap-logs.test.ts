import type { LogFight, LogReport } from '@vintage/logs/contract';
import { describe, expect, it } from 'vitest';
import { type LogRun, matchLogs } from '../src/domain/recap-logs';

const START = Date.UTC(2026, 11, 30, 2);
const MIN = 60_000;
const SIZES = { 'hyjal-summit': 13, 'barrow-deeps': 9, 'onyxias-lair': 1 };

type Try = [bossId: string, minute: number, kill?: boolean, raidId?: string];
const report = (code: string, names: string[], tries: Try[], lateMs = 0): LogReport => ({
  code,
  title: code,
  startAt: START,
  endAt: START + 200 * MIN,
  players: names.map((name) => ({ name, class: 'mage' })),
  fights: tries.map(
    ([bossId, minute, kill = true, raidId = 'hyjal-summit']): LogFight => ({
      fight: 1,
      encounterId: bossId.length,
      name: bossId,
      raidId,
      bossId,
      kill,
      left: null,
      killers: [],
      parses: [],
      startAt: START + minute * MIN + lateMs,
      endAt: START + (minute + 3) * MIN + lateMs,
      players: names.map((_, i) => i),
    }),
  ),
});
const run = (eventId: string, memberIds: string[], over: Partial<LogRun> = {}): LogRun => ({
  eventId,
  subRaid: null,
  extra: null,
  raidIds: ['hyjal-summit'],
  from: START - 60 * MIN,
  to: START + 360 * MIN,
  memberIds: new Set(memberIds),
  ...over,
});
/** Every character is their own member here. */
const match = (runs: LogRun[], reports: LogReport[]) =>
  matchLogs(runs, reports, (name) => name, SIZES);

describe('matching logs to raids', () => {
  it('counts kills, wipes, and time, and names the team', () => {
    const main = run('main', ['a', 'b']);
    const found = match(
      [main],
      [
        report(
          'r1',
          ['a', 'b', 'c'],
          [
            ['bandalar', 5, false],
            ['bandalar', 10],
            ['nythus', 60],
          ],
        ),
      ],
    ).get(main);
    expect(found).toMatchObject({
      code: 'r1',
      bosses: {
        killed: 2,
        total: 13,
        wipes: 1,
        firstPullAt: START + 5 * MIN,
        lastEndAt: START + 63 * MIN,
      },
    });
    expect(found?.team.map((p) => p.name)).toEqual(['a', 'b', 'c']);
  });

  it('counts a raid two people logged once, and keeps what only one of them saw', () => {
    const main = run('main', ['a']);
    const found = match(
      [main],
      [
        report(
          'early',
          ['a', 'b', 'c'],
          [
            ['bandalar', 5, false],
            ['bandalar', 10],
          ],
        ),
        report(
          'full',
          ['a', 'b', 'd'],
          [
            ['bandalar', 10],
            ['kathris', 30],
            ['nythus', 60],
          ],
          2_000,
        ),
      ],
    ).get(main);
    expect(found).toMatchObject({ code: 'full', bosses: { killed: 3, wipes: 1 } });
    expect(found?.team).toHaveLength(4);
  });

  it('tells two groups in one place apart by who was there', () => {
    const main = run('main', ['a', 'b']);
    const ono = run('ono', ['x', 'y']);
    const found = match(
      [ono, main],
      [
        report('m', ['a', 'b', 'c'], [['nythus', 5]]),
        report('o', ['x', 'y', 'z'], [['kathris', 5]]),
      ],
    );
    expect(found.get(main)?.code).toBe('m');
    expect(found.get(ono)?.code).toBe('o');
  });

  it('never gives a raid another group’s log, or one log to two raids', () => {
    const main = run('main', ['a', 'b']);
    const ono = run('ono', ['x', 'y']);
    const nobody = run('open', []);
    const found = match([ono, nobody, main], [report('m', ['a', 'b', 'c'], [['nythus', 5]])]);
    expect([...found.keys()]).toEqual([main]);
  });

  it('splits one report over the raids of the night', () => {
    const barrow = { raidIds: ['barrow-deeps'] };
    const ony = run('night', ['a', 'x'], { raidIds: ['onyxias-lair'] });
    const one = run('night', ['a', 'b'], { ...barrow, subRaid: 1 });
    const two = run('night', ['x', 'y'], { ...barrow, subRaid: 2 });
    const found = match(
      [ony, one, two],
      [
        report(
          'm',
          ['a', 'b'],
          [
            ['onyxia', 1, true, 'onyxias-lair'],
            ['khalith', 30, true, 'barrow-deeps'],
          ],
        ),
        report('o', ['x', 'y'], [['amethrax', 30, true, 'barrow-deeps']]),
      ],
    );
    expect(found.get(ony)?.bosses).toMatchObject({ killed: 1, total: 1 });
    expect(found.get(one)?.kills.map((k) => k.bossId)).toEqual(['khalith']);
    expect(found.get(two)?.kills.map((k) => k.bossId)).toEqual(['amethrax']);
  });

  it('finds a stop that wasn’t planned, once, and only with the same people', () => {
    const barrow = run('bd', ['a', 'b'], { raidIds: ['barrow-deeps'] });
    const stop = { raidIds: ['onyxias-lair'], extra: 'Onyxia’s Lair' };
    const extra = run('bd', ['a', 'b'], stop);
    const other = run('ono', ['x', 'y'], stop);
    const onyxia = report('m', ['a', 'b', 'c'], [['onyxia', 1, true, 'onyxias-lair']]);
    expect([...match([other, barrow, extra], [onyxia]).keys()]).toEqual([extra]);
    // A raid that planned it comes first.
    const planned = run('ony', ['a'], { raidIds: ['onyxias-lair'] });
    expect([...match([extra, planned], [onyxia]).keys()]).toEqual([planned]);
    expect(match([run('open', [], stop)], [onyxia]).size).toBe(0);
  });

  it('leaves out another night and another raid', () => {
    const main = run('main', []);
    expect(
      match(
        [main],
        [
          report('later', ['a'], [['nythus', 500]]),
          report('bd', ['a'], [['khalith', 5, true, 'barrow-deeps']]),
        ],
      ).size,
    ).toBe(0);
  });
});
