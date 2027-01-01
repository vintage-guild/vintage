import { LAUNCH_RAIDS } from '@vintage/progress/contract';
import { makeCaller, testRegistry } from '@vintage/testing';
import { describe, expect, it } from 'vitest';
import { createLogsApi, logsCommands } from '../src/commands';
import { bossOf } from '../src/domain/encounters';
import type { LogsDeps } from '../src/store';
import { createMemoryLogsDeps } from '../src/testing';

const START = Date.UTC(2026, 11, 30, 2);
const RAW = {
  code: 'aB3dE5fG7hJ9kL1m',
  title: 'Hyjal',
  startTime: START,
  endTime: START + 9_000_000,
  masterData: {
    actors: [
      { id: 4, name: 'Oswyn Vale', subType: 'Warrior' },
      { id: 9, name: 'Tamsin Reed', subType: 'Druid' },
      { id: 12, name: 'Left Early', subType: 'Unknown' },
    ],
  },
  fights: [
    {
      id: 1,
      encounterID: 0,
      name: 'Stone Giant',
      kill: null,
      startTime: 1,
      endTime: 2,
      friendlyPlayers: [12],
    },
    {
      id: 2,
      encounterID: 3341,
      name: 'Priestess of the Eclipse',
      kill: false,
      fightPercentage: 31.26,
      startTime: 100_000,
      endTime: 200_000,
      friendlyPlayers: [4, 9],
    },
    {
      id: 3,
      encounterID: 3341,
      name: 'Priestess of the Eclipse',
      kill: true,
      fightPercentage: 0.01,
      startTime: 300_000,
      endTime: 400_000,
      friendlyPlayers: [9, 4, 77],
    },
    {
      id: 4,
      encounterID: 53349,
      name: 'The Wild King',
      kill: true,
      inProgress: true,
      startTime: 500_000,
      endTime: 600_000,
      friendlyPlayers: [4],
    },
    {
      id: 5,
      encounterID: 3502,
      name: 'Hyjal Summit',
      kill: true,
      completeRaid: true,
      startTime: 0,
      endTime: 600_000,
      friendlyPlayers: [4],
    },
  ],
  rankings: {
    data: [
      {
        fightID: 3,
        roles: {
          healers: {
            name: 'Healers',
            characters: [{ name: 'Tamsin Reed', spec: 'Restoration', rankPercent: 98.7 }],
          },
          dps: {
            name: 'DPS',
            characters: [
              { name: 'Oswyn Vale', spec: 'Fury', rankPercent: null },
              { name: 'Someone Else', spec: 'Fury', rankPercent: 50 },
            ],
          },
        },
      },
    ],
  },
  deaths: {
    data: {
      entries: [
        { fight: 2, timestamp: 90_000, killingBlow: { name: 'Starfall' } },
        { fight: 2, timestamp: 50_000, killingBlow: { name: 'Moonfire' } },
        { fight: 2, timestamp: 60_000 },
        { fight: 2, timestamp: 95_000, killingBlow: { name: 'Too late' } },
      ],
    },
  },
};

function fakeSite(answers: Record<string, () => Response>, flavor?: 'forever' | 'retail') {
  const asked: { url: string; init: RequestInit }[] = [];
  const api = createLogsApi({
    clientId: 'id',
    clientSecret: 'shh',
    guildId: 1234,
    flavor,
    fetch: async (url, init) => {
      asked.push({ url, init });
      return answers[new URL(url).pathname]!();
    },
  });
  return { api, asked };
}
const token = () => Response.json({ access_token: 't', expires_in: 3600 });

describe('the Warcraft Logs client', () => {
  it('reads boss fights and who was in them, and signs in once', async () => {
    const { api, asked } = fakeSite({
      '/oauth/token': token,
      '/api/v2/client': () => Response.json({ data: { reportData: { report: RAW } } }),
    });
    const report = await api.report(RAW.code);
    await api.report(RAW.code);
    expect(asked.map((a) => a.url)).toEqual([
      'https://forever.warcraftlogs.com/oauth/token',
      'https://classic.warcraftlogs.com/api/v2/client',
      'https://classic.warcraftlogs.com/api/v2/client',
    ]);
    expect(report?.players).toEqual([
      { name: 'Oswyn Vale', class: 'warrior' },
      { name: 'Tamsin Reed', class: 'druid' },
    ]);
    expect(report?.fights).toMatchObject([
      {
        bossId: 'anara-chillwind',
        kill: false,
        left: 31.26,
        killers: ['Moonfire', 'Starfall'],
        startAt: START + 100_000,
        players: [0, 1],
      },
      {
        bossId: 'anara-chillwind',
        kill: true,
        killers: [],
        endAt: START + 400_000,
        parses: [{ player: 1, spec: 'Restoration', percent: 98 }],
        players: [1, 0],
      },
    ]);
  });

  it('keeps retail sign-in and report queries on the retail site', async () => {
    const { api, asked } = fakeSite(
      {
        '/oauth/token': token,
        '/api/v2/client': () => Response.json({ data: { reportData: { reports: { data: [] } } } }),
      },
      'retail',
    );
    await api.list({ from: 1, to: 2 });
    expect(asked.map((a) => a.url)).toEqual([
      'https://www.warcraftlogs.com/oauth/token',
      'https://www.warcraftlogs.com/api/v2/client',
    ]);
  });

  it('reads a report whose deaths or parses aren’t what it expects', async () => {
    const { api } = fakeSite({
      '/oauth/token': token,
      '/api/v2/client': () =>
        Response.json({
          data: { reportData: { report: { ...RAW, deaths: { data: 'soon' }, rankings: [] } } },
        }),
    });
    expect((await api.report(RAW.code))?.fights[0]).toMatchObject({ left: 31.26, killers: [] });
  });

  it('says what went wrong without repeating the secret', async () => {
    const refused = fakeSite({ '/oauth/token': () => new Response('shh', { status: 401 }) });
    await expect(refused.api.list({ from: 1, to: 2 })).rejects.toThrow(/401 to \/oauth\/token/);
    await expect(refused.api.list({ from: 1, to: 2 })).rejects.not.toThrow(/shh/);
    const broken = fakeSite({
      '/oauth/token': token,
      '/api/v2/client': () => Response.json({ errors: [{ message: 'No such guild' }] }),
    });
    await expect(broken.api.list({ from: 1, to: 2 })).rejects.toThrow('No such guild');
  });

  it('knows every launch boss by id', () => {
    const ids = [
      1084,
      ...Array.from({ length: 13 }, (_, i) => 3337 + i),
      ...Array.from({ length: 9 }, (_, i) => 3483 + i),
    ];
    const found = ids.map((encounterId) => bossOf({ encounterId, name: '' }));
    const all = LAUNCH_RAIDS.flatMap((r) => r.bosses.map((b) => `${r.id}/${b.id}`)).sort();
    expect(found.map((b) => `${b.raidId}/${b.bossId}`).sort()).toEqual(all);
    // Its second listing of a raid, a boss known only by name, and one nobody knows.
    expect(bossOf({ encounterId: 251084, name: '' }).bossId).toBe('onyxia');
    expect(bossOf({ encounterId: 99, name: 'Amethrax' }).bossId).toBe('amethrax');
    expect(bossOf({ encounterId: 99, name: 'Hogger' })).toEqual({ raidId: null, bossId: null });
  });
});

describe('logs commands', () => {
  const registry = testRegistry<LogsDeps>([...logsCommands]);
  const report = (code: string, startAt: number) => ({
    code,
    title: 'Hyjal',
    startAt,
    endAt: startAt + 60_000,
    players: [{ name: 'Oswyn Vale', class: 'warrior' }],
    fights: [
      {
        fight: 3,
        encounterId: 3349,
        name: 'The Wild King',
        raidId: 'hyjal-summit',
        bossId: 'the-wild-king',
        kill: true,
        left: null,
        killers: [],
        parses: [],
        startAt,
        endAt: startAt + 50_000,
        players: [0],
      },
    ],
  });
  const system = makeCaller('officer', { surface: 'system' });

  it('stores reports, replaces one sent again, and keeps the first kill', async () => {
    const deps = createMemoryLogsDeps();
    const send = (reports: unknown[]) =>
      registry.execute({ name: 'log-report-record', input: { reports }, caller: system }, deps);
    const later = report('aaaaaaaa', START + 86_400_000);
    expect((await send([later, { ...later, code: 'no' }])).data).toMatchObject({
      recorded: ['aaaaaaaa'],
      refused: [{ code: 'no' }],
    });
    await send([report('bbbbbbbb', START), later]);
    expect(await deps.logs.listFirstKills(system.guildId)).toEqual([
      { raidId: 'hyjal-summit', bossId: 'the-wild-king', killedAt: START + 50_000 },
    ]);
    const listed = await registry.execute(
      {
        name: 'log-report-list',
        input: { from: START, to: START + 172_800_000 },
        caller: makeCaller('leader'),
      },
      deps,
    );
    expect(listed.data).toMatchObject([
      {
        code: 'aaaaaaaa',
        url: 'https://forever.warcraftlogs.com/reports/aaaaaaaa',
        killed: 1,
        wipes: 0,
        players: 1,
      },
      { code: 'bbbbbbbb' },
    ]);
  });

  it('takes reports only from the sync, and lists them only for leaders', async () => {
    const run = (name: string, tier: 'officer' | 'raider', input: object) =>
      registry.execute({ name, input, caller: makeCaller(tier) }, createMemoryLogsDeps());
    expect((await run('log-report-record', 'officer', { reports: [] })).success).toBe(false);
    expect((await run('log-report-list', 'raider', {})).success).toBe(false);
  });
});
