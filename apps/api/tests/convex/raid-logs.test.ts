// The Warcraft Logs sync over convex-test with a faked site: what it reads, stores, and skips.
import { createMemoryLogsStore } from '@vintage/logs/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { internal } from '../../convex/_generated/api';
import { logsStore } from '../../convex/stores';
import { createConvexBackend, GUILD_A, GUILD_B } from './harness';

const HOUR = 3_600_000;
const START = Date.now() - 48 * HOUR;
const report = (code: string, startAt: number) => ({
  code,
  title: 'Hyjal',
  startAt,
  endAt: startAt + HOUR,
  players: [{ name: 'Oswyn Vale', class: 'shaman' as const }],
  fights: [
    {
      fight: 1,
      encounterId: 3348,
      name: 'Nythus',
      raidId: 'hyjal-summit',
      bossId: 'nythus',
      kill: true,
      left: 0,
      killers: [],
      parses: [{ player: 0, spec: 'Enhancement', percent: 90 }],
      startAt,
      endAt: startAt + 60_000,
      players: [0],
    },
  ],
});

const NONE = { data: { entries: [] } };
const TOTALS = {
  masterData: { actors: [{ id: 3, name: 'Oswyn Vale', type: 'Player' }] },
  ...Object.fromEntries(
    [
      'damage',
      'bossDamage',
      'healing',
      'damageTaken',
      'deaths',
      'casts',
      'potions',
      'healingPotions',
      'healthstones',
      'bombs',
      'avoidable',
    ].map((name) => [name, NONE]),
  ),
  dispels: { data: [] },
  interrupts: { data: [] },
};

/** The hour's points, a raider's buffs, or everything else about them. */
function totalsAnswer(query: string, page: { points: number; totals: unknown }): Response | null {
  if (query.includes('rateLimitData')) {
    const rateLimitData = { limitPerHour: 1000, pointsSpentThisHour: page.points };
    return Response.json({ data: { rateLimitData } });
  }
  const buffs = query.includes('b3:');
  if (!buffs && !query.includes('bossDamage:')) return null;
  const report = buffs ? { b3: { data: { auras: [] } } } : page.totals;
  return Response.json({ data: { reportData: { report } } });
}

/** One report on the page, still growing between runs. */
function fakeSite() {
  const page: {
    endTime: number;
    status: number;
    ranked: boolean;
    points: number;
    totals: unknown;
  } = { endTime: START + HOUR, status: 200, ranked: true, points: 10, totals: TOTALS };
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/oauth/token')) {
      asked.push('token');
      return Response.json({ access_token: 't', expires_in: 3600 });
    }
    const { query } = JSON.parse(String(init.body)) as { query: string };
    const totals = totalsAnswer(query, page);
    if (totals) {
      if (!query.includes('rateLimitData')) asked.push('totals');
      return totals;
    }
    const listing = query.includes('reports(');
    asked.push(listing ? 'list' : 'report');
    const times = { startTime: START, endTime: page.endTime };
    if (listing) {
      return Response.json({
        data: { reportData: { reports: { data: [{ code: 'abcd1234', ...times }] } } },
      });
    }
    if (page.status !== 200) return new Response('', { status: page.status });
    return Response.json({
      data: {
        reportData: {
          report: {
            code: 'abcd1234',
            title: 'Hyjal',
            ...times,
            masterData: { actors: [{ id: 3, name: 'Oswyn Vale', subType: 'Shaman' }] },
            rankings: {
              data: page.ranked
                ? [
                    {
                      fightID: 1,
                      roles: {
                        dps: {
                          characters: [
                            { name: 'Oswyn Vale', spec: 'Enhancement', rankPercent: 90 },
                          ],
                        },
                      },
                    },
                  ]
                : [],
            },
            fights: [
              {
                id: 1,
                encounterID: 3348,
                name: 'Nythus',
                kill: true,
                startTime: 0,
                endTime: 60_000,
                friendlyPlayers: [3],
              },
            ],
          },
        },
      },
    });
  });
  return { page, asked };
}

function configure() {
  vi.stubEnv('VINTAGE_CONFIRM_SECRET', 'logs-confirm-secret');
  vi.stubEnv('WARCRAFTLOGS_CLIENT_ID', 'id');
  vi.stubEnv('WARCRAFTLOGS_CLIENT_SECRET', 'test-secret');
  vi.stubEnv('WARCRAFTLOGS_GUILD_ID', '1234');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('raid logs', () => {
  it('stores the same in Convex as in memory, one guild at a time', async () => {
    const t = await createConvexBackend();
    const memory = createMemoryLogsStore();
    const reports = [report('later123', START + HOUR), report('first123', START)];
    await memory.putReports(GUILD_A, reports);
    await t.run((ctx) => logsStore(ctx).putReports(GUILD_A, reports));
    await t.run((ctx) => logsStore(ctx).putReports(GUILD_A, [reports[0]!]));
    const range = { from: START, to: START + 3 * HOUR };
    const read = (guild: string) => t.run((ctx) => logsStore(ctx).listReports(guild, range));
    expect(await read(GUILD_A)).toEqual(await memory.listReports(GUILD_A, range));
    expect(await read(GUILD_B)).toEqual([]);
    for (const before of [START, START + HOUR, START + 3 * HOUR]) {
      const names = ['Oswyn Vale', 'Nobody'];
      const best = await memory.listBestParses(GUILD_A, names, before);
      expect(await t.run((ctx) => logsStore(ctx).listBestParses(GUILD_A, names, before))).toEqual(
        best,
      );
      expect(best).toHaveLength(before === START ? 0 : 1);
    }
    expect(await t.run((ctx) => logsStore(ctx).listFirstKills(GUILD_A))).toEqual(
      await memory.listFirstKills(GUILD_A),
    );
  });

  it('does nothing until it’s set up', async () => {
    const { asked } = fakeSite();
    vi.stubEnv('WARCRAFTLOGS_CLIENT_ID', '');
    const t = await createConvexBackend();
    await t.action(internal.raidLogs.sync, {});
    expect(asked).toEqual([]);
  });

  it('reads a report again until it has parses', async () => {
    const { page, asked } = fakeSite();
    configure();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const t = await createConvexBackend();
    page.ranked = false;
    await t.action(internal.raidLogs.sync, {});
    page.ranked = true;
    await t.action(internal.raidLogs.sync, {});
    await t.action(internal.raidLogs.sync, {});
    expect(asked.filter((a) => a === 'report')).toHaveLength(2);
  });

  it('keeps a report whose totals can’t be read, and reads them later', async () => {
    const { page, asked } = fakeSite();
    configure();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = await createConvexBackend();
    const known = async () =>
      (await t.query(internal.raidLogs.known, { from: START, to: Date.now() })).data;
    page.totals = { soon: true };
    await t.action(internal.raidLogs.sync, {});
    expect(errors.mock.calls.flat().join()).toContain('no totals for abcd1234');
    expect(await known()).toMatchObject([{ killed: 1, totaled: false }]);
    // Too few points left this hour, so it doesn't ask.
    page.totals = TOTALS;
    page.points = 900;
    await t.action(internal.raidLogs.sync, {});
    expect(asked.filter((a) => a === 'totals')).toHaveLength(1);
    page.points = 10;
    await t.action(internal.raidLogs.sync, {});
    expect(await known()).toMatchObject([{ killed: 1, totaled: true }]);
    await t.action(internal.raidLogs.sync, {});
    expect(asked.filter((a) => a === 'report')).toHaveLength(3);
  });

  it('reads the newest reports first', async () => {
    configure();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const read: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (url.endsWith('/oauth/token')) return Response.json({ access_token: 't', expires_in: 60 });
      const { query, variables } = JSON.parse(String(init.body));
      if (query.includes('reports(')) {
        const data = [0, 1, 2].map((n) => ({
          code: `report0${n}`,
          startTime: START + n * HOUR,
          endTime: START + (n + 1) * HOUR,
        }));
        return Response.json({ data: { reportData: { reports: { data } } } });
      }
      read.push(variables.code);
      return Response.json({ data: { reportData: { report: null } } });
    });
    const t = await createConvexBackend();
    await t.action(internal.raidLogs.sync, {});
    expect(read).toEqual(['report02', 'report01', 'report00']);
  });

  it('reads a new report once, and again when it grew', async () => {
    const { page, asked } = fakeSite();
    configure();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = await createConvexBackend();
    const reads = () => asked.filter((a) => a === 'report').length;
    page.status = 500;
    await t.action(internal.raidLogs.sync, {});
    expect(errors.mock.calls.flat().join()).toContain('500');
    page.status = 200;
    await t.action(internal.raidLogs.sync, {});
    await t.action(internal.raidLogs.sync, {});
    expect(reads()).toBe(2);
    page.endTime += HOUR;
    await t.action(internal.raidLogs.sync, {});
    expect(reads()).toBe(3);
    const known = await t.query(internal.raidLogs.known, { from: START, to: Date.now() });
    expect(known.data).toMatchObject([{ code: 'abcd1234', killed: 1, endAt: page.endTime }]);
  });
});
