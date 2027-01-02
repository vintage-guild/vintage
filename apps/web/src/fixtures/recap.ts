// Example raids for the weekly raid recap: a main raid night, a split night whose second half no
// group's regulars were in, and an OnO night. Written straight to the store, since raids can't be
// made in the past, and kept off the loot and progress pages.
import type { RecapReads } from '@vintage/coordinator/commands';
import {
  type LogFight,
  type LogRaiderTotals,
  type LogReport,
  logReportUrl,
} from '@vintage/logs/contract';
import type { RaidEvent, RaidGroup } from '@vintage/raids/contract';
import type { FixtureHost } from './host';

const at = (iso: string) => Date.parse(iso);

const icon = (name: string) => `https://wow.zamimg.com/images/wow/icons/large/${name}.jpg`;

/** Real drops, with the icons the loot log's lookup would have kept. */
const WINS = [
  ['Morwenna', 278304, 'Prism of Duality', 'ability_druid_eclipse', '2026-10-23T22:10:00-04:00'],
  [
    'Caddoc',
    278217,
    'Wyr’raendor, the Rotcleaver',
    'inv_axe_2h_raidhyjalc60_d_01',
    '2026-10-23T21:20:00-04:00',
  ],
  [
    'Kaelthir',
    278223,
    'Fang of the Forlorn',
    'inv_weapon_shortblade_54',
    '2026-10-23T22:35:00-04:00',
  ],
  ['Stridulent', 278394, 'Drake Root Pauldrons', 'inv_shoulder_15', '2026-10-23T23:00:00-04:00'],
  [
    'Ulfric',
    278322,
    'Bearclaw Bracers',
    'inv_bracer_plate_raidwarriorhyjalc60_d_01',
    '2026-10-24T22:00:00-04:00',
  ],
  ['Maelis', 278298, 'Skywarden Pendant', 'inv_jewelry_necklace_22', '2026-10-24T21:10:00-04:00'],
] as const;

export const RECAP_AWARDS: Awaited<ReturnType<RecapReads['awards']>> = WINS.map(
  ([winner, itemId, itemName, , when]) => ({
    awardedAt: at(when),
    itemId,
    itemName,
    winner,
    rollType: 'bis',
    removed: false,
  }),
);

/** Icons by item id, over what the loot store knows. */
export const RECAP_ICONS: ReadonlyMap<number, string> = new Map(
  WINS.map(([, itemId, , name]) => [itemId, icon(name)]),
);

const firstKill = (raidId: string, raid: string, bossId: string, boss: string, when: string) => ({
  raidId,
  raid,
  bossId,
  boss,
  killedAt: at(when),
});
export const RECAP_FIRST_KILLS = [
  firstKill(
    'hyjal-summit',
    'Hyjal Summit',
    'tracker-stillwind',
    'Tracker Stillwind',
    '2026-10-23T22:20:00-04:00',
  ),
  firstKill(
    'hyjal-summit',
    'Hyjal Summit',
    'nythus',
    'Nythus the Dreambound',
    '2026-10-23T22:55:00-04:00',
  ),
  firstKill(
    'hyjal-summit',
    'Hyjal Summit',
    'anara-chillwind',
    'Anara Chillwind',
    '2026-10-24T22:20:00-04:00',
  ),
];

const MAIN_TEAM = [
  'Stridulent',
  'Jorund',
  'Fenwick',
  'Garrick',
  'Rhoswen',
  'Thessaly',
  'Morwenna',
  'Kaelthir',
  'Brannoch',
  'Ysolde',
  'Tamsin',
  'Nimue',
  'Oswyn',
  'Isolde',
  'Caddoc',
  'Elowen',
  'Bloodfen',
  'Peregrin',
  'Sable',
  'Vashti',
];
const FIRST_HALF = [
  'Stridulent',
  'Garrick',
  'Rhoswen',
  'Kaelthir',
  'Morwenna',
  'Brannoch',
  'Ysolde',
  'Tamsin',
  'Caddoc',
  'Sable',
];
/** None of a group's regular tanks or healers, so an officer picks. */
const SECOND_HALF = [
  'Fenwick',
  'Bloodfen',
  'Oswyn',
  'Nimue',
  'Isolde',
  'Elowen',
  'Peregrin',
  'Vashti',
  'Wendeline',
  'Alaric',
];
const ONO_TEAM = [
  'Aeryn',
  'Ulfric',
  'Maelis',
  'Hadrian',
  'Delphine',
  'Beatrix',
  'Corvin',
  'Eadric',
  'Faelan',
  'Ingrid',
];

/** Raiders whose parses the example logs have, best first, with their best from before. */
const RECAP_PARSES = [
  ['Morwenna', 'Balance', 95],
  ['Kaelthir', 'Assassination', 71],
  ['Caddoc', 'Fury', 82],
] as const;

/** What a few raiders did far more of than the rest, by their place in the team. */
const BEST: Readonly<Record<number, Partial<LogRaiderTotals>>> = {
  0: { bossDamage: 2_910_000, casts: 2860 },
  1: { dispels: 64, healing: 1_840_000 },
  2: { addDamage: 880_000, bombs: 16 },
  3: { interrupts: 21, deaths: 1, earlyDeaths: 0 },
  4: { potions: 41, consumables: 52, dispels: 31 },
  5: { damageTaken: 2_200_000, dispels: 22 },
  6: { consumablesAtOnce: 11 },
};
const totalsOf = (_: string, player: number): LogRaiderTotals => ({
  player,
  bossDamage: 1_200_000 + (player % 5) * 90_000,
  addDamage: 240_000 + (player % 4) * 30_000,
  healing: 20_000,
  damageTaken: 310_000 + (player % 6) * 12_000,
  avoidable: 21_000 + (player % 7) * 2500,
  casts: 1500 + (player % 5) * 80,
  potions: 6 + (player % 4),
  healingItems: 2,
  bombs: player % 3,
  consumables: 14 + (player % 5),
  consumablesAtOnce: 5 + (player % 2),
  deaths: 4 + (player % 3),
  earlyDeaths: 1 + (player % 2),
  dispels: 0,
  interrupts: 0,
  dealtToRaiders: null,
  takenFromRaiders: null,
  ...BEST[player],
});

/** A main raid night's log: each try's boss, minutes long, percent left, and first deaths. */
type Try = [bossId: string, name: string, minutes: number, left?: number, ...killers: string[]];
const log = (code: string, startAt: number, tries: readonly Try[]): LogReport => ({
  code,
  title: 'Hyjal Summit',
  startAt,
  endAt: startAt + tries.length * 15 * 60_000,
  players: MAIN_TEAM.map((name) => ({ name, class: null })),
  fights: tries.map(
    ([bossId, name, minutes, left, ...killers], i): LogFight => ({
      fight: i + 1,
      encounterId: i + 1,
      name,
      raidId: 'hyjal-summit',
      bossId,
      kill: left === undefined,
      left: left ?? 0,
      killers,
      parses:
        left === undefined
          ? RECAP_PARSES.map(([name, spec], p) => ({
              player: MAIN_TEAM.indexOf(name),
              spec,
              percent: 99 - p * 5 - i,
            }))
          : [],
      startAt: startAt + i * 15 * 60_000,
      endAt: startAt + (i * 15 + minutes) * 60_000,
      players: MAIN_TEAM.map((_, p) => p),
    }),
  ),
  totals: [{ raidId: 'hyjal-summit', raiders: MAIN_TEAM.map(totalsOf) }],
});

/** This week's main raid and last week's, to compare. */
export const RECAP_LOGS: Awaited<ReturnType<NonNullable<RecapReads['logs']>>> = {
  reports: [
    log('example-last-week', at('2026-10-16T20:05:00-04:00'), [
      ['bandalar', 'Bandalar', 3],
      ['kathris', 'Kathris the Haunted', 3, 22, 'Malady'],
      ['kathris', 'Kathris the Haunted', 4.5],
      ['tracker-stillwind', 'Tracker Stillwind', 4, 35, 'Melee'],
    ]),
    log('example-this-week', at('2026-10-23T20:05:00-04:00'), [
      ['bandalar', 'Bandalar', 2.5],
      ['kathris', 'Kathris the Haunted', 3.25],
      ['tracker-stillwind', 'Tracker Stillwind', 3],
      ['nythus', 'Nythus the Dreambound', 4, 18.4, 'Phasic Rend', 'Phasic Rend', 'Melee'],
      ['nythus', 'Nythus the Dreambound', 5, 6.2, 'Phasic Rend', 'Detonate', 'Melee'],
      ['nythus', 'Nythus the Dreambound', 5],
    ]),
  ],
  firstKills: [],
  raids: [
    {
      id: 'hyjal-summit',
      name: 'Hyjal Summit',
      bosses: [
        { id: 'kathris', name: 'Kathris the Haunted' },
        { id: 'tracker-stillwind', name: 'Tracker Stillwind' },
      ],
    },
  ],
  // There's no such report, so the link goes to the site.
  url: (code, fight) => logReportUrl(code, undefined, fight),
  bestParses: async () =>
    RECAP_PARSES.flatMap(([name, spec, percent]) =>
      ['kathris', 'tracker-stillwind'].map((bossId) => ({
        name,
        spec,
        percent,
        raidId: 'hyjal-summit',
        bossId,
      })),
    ),
};

export async function seedRecap(host: FixtureHost, idOf: (name: string) => string): Promise<void> {
  const { raids } = host.deps;
  const [schedule] = await raids.listSchedules(host.guildId);
  const group = (fields: Pick<RaidGroup, 'name' | 'ono' | 'scheduleIds' | 'coreMemberIds'>) =>
    raids.insertRaidGroup({
      ...fields,
      guildId: host.guildId,
      createdBy: idOf('Stridulent'),
      createdAt: at('2026-10-01T12:00:00-04:00'),
      updatedAt: at('2026-10-01T12:00:00-04:00'),
    });
  const scheduleIds = schedule ? [schedule.id] : [];
  await group({ name: 'Main raid', ono: false, scheduleIds, coreMemberIds: [] });
  const cores = {
    'Group 1': ['Stridulent', 'Garrick', 'Rhoswen'],
    'Group 2': ['Jorund', 'Thessaly'],
  };
  for (const [name, core] of Object.entries(cores)) {
    await group({ name, ono: false, scheduleIds, coreMemberIds: core.map(idOf) });
  }
  await group({
    name: 'OnO',
    ono: true,
    scheduleIds: [],
    coreMemberIds: ['Aeryn', 'Ulfric'].map(idOf),
  });

  const night = async (
    fields: Pick<RaidEvent, 'name' | 'instance' | 'size' | 'scheduleId'> & {
      subRaidCount?: number;
    },
    startsAt: number,
    runs: { killed: number; total: number; wipes: number; minutes: number; came: string[] }[],
  ) => {
    const event = await raids.insertEvent({
      ...fields,
      guildId: host.guildId,
      kind: 'raid',
      access: 'guild',
      startsAt,
      durationMinutes: 180,
      status: 'completed',
      roleTargets: null,
      lootMethodId: null,
      notes: null,
      rosterApprovedAt: null,
      rosterApprovedBy: null,
      configVersion: 1,
    });
    for (const [i, { killed, total, wipes, minutes, came }] of runs.entries()) {
      const subRaid = fields.subRaidCount ? i + 1 : null;
      const row = { guildId: host.guildId, eventId: event.id, subRaid };
      const lastEndAt = startsAt + minutes * 60_000;
      await raids.putRecord(
        {
          ...row,
          exportKey: `recap-${event.id}-${i}`,
          exporter: 'Stridulent',
          exportedAt: lastEndAt,
          addonVersion: '1.0.0',
          snapshots: 4,
          attended: came.length,
          drops: 0,
          recordedAt: lastEndAt,
          recordedBy: idOf('Stridulent'),
          bosses: { killed, total, wipes, firstPullAt: startsAt, lastEndAt },
        },
        came.map((name) => ({
          name,
          class: null,
          characterId: null,
          memberId: idOf(name),
          subRaid,
          snapshots: 4,
          labels: [],
          firstSeenAt: startsAt,
          lastSeenAt: lastEndAt,
        })),
      );
    }
  };
  const main = { scheduleId: schedule?.id ?? null, name: 'Raid night' };
  await night({ ...main, instance: 'Hyjal Summit', size: 20 }, at('2026-10-23T20:00:00-04:00'), [
    { killed: 12, total: 13, wipes: 9, minutes: 185, came: MAIN_TEAM },
  ]);
  await night(
    { scheduleId: null, name: 'OnO night', instance: 'Hyjal Summit', size: 20 },
    at('2026-10-24T20:00:00-04:00'),
    [{ killed: 8, total: 13, wipes: 6, minutes: 170, came: ONO_TEAM }],
  );
  await night(
    { ...main, instance: 'Barrow Deeps', size: 20, subRaidCount: 2 },
    at('2026-10-25T20:00:00-04:00'),
    [
      { killed: 8, total: 8, wipes: 4, minutes: 115, came: FIRST_HALF },
      { killed: 8, total: 8, wipes: 2, minutes: 100, came: SECOND_HALF },
    ],
  );
}
