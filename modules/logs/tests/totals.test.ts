import { describe, expect, it } from 'vitest';
import type { LogReport } from '../src/contract';
import { keepTotals } from '../src/domain/keep-totals';
import { reportTotals } from '../src/domain/totals';

const fight = (n: number, bossId: string, kill: boolean) => ({
  fight: n,
  encounterId: n,
  name: bossId,
  raidId: 'barrow-deeps',
  bossId,
  kill,
  left: 0,
  killers: [],
  parses: [],
  startAt: n,
  endAt: n + 1,
  players: [0, 1],
});
const report: LogReport = {
  code: 'abcd1234',
  title: 'Barrow Deeps',
  startAt: 0,
  endAt: 9,
  players: [
    { name: 'Oswyn Vale', class: 'warrior' },
    { name: 'Tamsin Reed', class: 'hunter' },
  ],
  fights: [fight(1, 'ravus-and-darlissa', false), fight(2, 'ravus-and-darlissa', true)],
};

const table = (...rows: [string, number][]) => ({
  data: { entries: rows.map(([name, total]) => ({ name, total })) },
});
const death = (name: string, fightId: number, timestamp: number) => ({
  name,
  fight: fightId,
  timestamp,
});
const aura = (name: string, ...bands: [number, number][]) => ({
  name,
  bands: bands.map(([startTime, endTime]) => ({ startTime, endTime })),
});
const MAIN = {
  masterData: {
    actors: [
      { id: 7, name: 'Oswyn Vale', type: 'Player' },
      { id: 8, name: 'Tamsin Reed', type: 'Player' },
      { id: 9, name: 'Cat', type: 'Pet', petOwner: 8 },
    ],
  },
  damage: table(['Oswyn Vale', 900], ['Tamsin Reed', 500]),
  bossDamage: table(['Oswyn Vale', 600]),
  healing: table(),
  damageTaken: table(['Oswyn Vale', 70]),
  deaths: {
    data: {
      entries: [
        death('Oswyn Vale', 1, 40),
        death('Somebody', 1, 10),
        death('Somebody', 1, 20),
        death('Somebody', 1, 30),
        death('Tamsin Reed', 2, 50),
      ],
    },
  },
  casts: table(['Oswyn Vale', 44]),
  potions: table(['Oswyn Vale', 3]),
  healingPotions: table(['Oswyn Vale', 2]),
  healthstones: table(['Oswyn Vale', 1]),
  bombs: table(['Oswyn Vale', 4]),
  dispels: { data: [{ type: 'dispel', sourceID: 7 }] },
  interrupts: {
    data: [
      { type: 'interrupt', sourceID: 9 },
      { type: 'cast', sourceID: 9 },
    ],
  },
  avoidable: table(['Tamsin Reed', 12]),
  dealt: table(['Oswyn Vale', 5]),
  dealtCharmed: table(['Oswyn Vale', 6]),
  taken: table(),
  takenCharmed: table(['Tamsin Reed', 11]),
};
const BUFFS = {
  b7: {
    data: {
      auras: [
        aura('Well Fed', [0, 10]),
        aura('Well Fed', [5, 20]),
        aura('Mighty Rage', [10, 12]),
        aura('Flask of the Titans', [20, 30]),
        aura('Blessing of Kings', [0, 30]),
      ],
    },
  },
  b8: { data: { auras: [] } },
};

describe('what each raider did', () => {
  it('adds up a raid’s boss fights', async () => {
    const asked: string[] = [];
    const ask = async (query: string) => {
      asked.push(query);
      return { reportData: { report: query.includes('b7:') ? BUFFS : MAIN } };
    };
    const [raid, ...more] = await reportTotals(ask, report);
    expect(more).toEqual([]);
    expect(asked).toHaveLength(2);
    expect(raid).toEqual({
      raidId: 'barrow-deeps',
      raiders: [
        {
          player: 0,
          bossDamage: 600,
          addDamage: 300,
          healing: 0,
          damageTaken: 70,
          avoidable: 0,
          casts: 44,
          potions: 5,
          healingItems: 3,
          bombs: 4,
          // Two lasting buffs, five potions, a healthstone, and four bombs.
          consumables: 12,
          consumablesAtOnce: 2,
          deaths: 1,
          earlyDeaths: 0,
          dispels: 1,
          interrupts: 0,
          dealtToRaiders: 11,
          takenFromRaiders: 0,
        },
        expect.objectContaining({
          player: 1,
          addDamage: 500,
          avoidable: 12,
          consumablesAtOnce: 0,
          deaths: 1,
          earlyDeaths: 1,
          interrupts: 1,
          takenFromRaiders: 11,
        }),
      ],
    });
  });

  it('asks about raiders hitting each other only where there’s mind control', async () => {
    const asked: string[] = [];
    const ask = async (query: string) => {
      asked.push(query);
      const { dealt: _d, dealtCharmed: _dc, taken: _t, takenCharmed: _tc, ...rest } = MAIN;
      return { reportData: { report: query.includes('b7:') ? BUFFS : rest } };
    };
    const calm = { ...report, fights: [fight(1, 'somewhere', true)] };
    const [raid] = await reportTotals(ask, calm);
    expect(asked[0]).not.toContain('dealt:');
    expect(raid?.raiders[0]).toMatchObject({ dealtToRaiders: null, takenFromRaiders: null });
  });

  it('keeps totals when the same report comes again without them', () => {
    const totals = [{ raidId: 'barrow-deeps', raiders: [] }];
    expect(keepTotals(report, { endAt: 9, totals }).totals).toBe(totals);
    expect(keepTotals(report, { endAt: 8, totals }).totals).toBeUndefined();
    expect(keepTotals(report, undefined).totals).toBeUndefined();
  });
});
