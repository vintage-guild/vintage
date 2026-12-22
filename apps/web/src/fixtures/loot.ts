// Example loot: two raid nights as Gargul's "Detailed (JSON)" export writes them, and two raiders'
// BIS lists. The second night has an award whose roll Gargul missed, for the officers' Loot tab.
import type { GearSlot } from '@vintage/loot-table';
import { MEMBERS } from './data';

const RANGE = { BIS: 101, MS: 100, OS: 99 } as const;
type Roll = readonly [player: string, type: keyof typeof RANGE, amount: number];
type Award = readonly [itemId: number, winner: string, rolls: readonly Roll[]];

const NIGHTS: readonly { startsAt: string; awards: readonly Award[] }[] = [
  {
    startsAt: '2026-12-09T20:40:00-05:00',
    awards: [
      [
        279036,
        'Oswyn',
        [
          ['Oswyn', 'BIS', 76],
          ['Brannoch', 'MS', 100],
        ],
      ],
      [
        279512,
        'Kaelthir',
        [
          ['Kaelthir', 'BIS', 54],
          ['Peregrin', 'MS', 91],
        ],
      ],
      [278992, 'Jorund', [['Jorund', 'BIS', 33]]],
      [
        280212,
        'Kaelthir',
        [
          ['Kaelthir', 'BIS', 82],
          ['Tamsin', 'BIS', 17],
        ],
      ],
      [279513, 'Kaelthir', [['Kaelthir', 'BIS', 60]]],
      [
        278932,
        'Bloodfen Il',
        [
          ['Bloodfen Il', 'BIS', 93],
          ['Caddoc', 'BIS', 41],
          ['Ulfric', 'MS', 88],
        ],
      ],
      [
        279031,
        'Isolde',
        [
          ['Isolde', 'BIS', 70],
          ['Morwenna', 'BIS', 65],
        ],
      ],
      [278961, 'Stridulent', [['Stridulent', 'MS', 45]]],
    ],
  },
  {
    startsAt: '2026-12-14T20:35:00-05:00',
    awards: [
      [
        278671,
        'Nimue',
        [
          ['Nimue', 'BIS', 47],
          ['Ysolde', 'MS', 12],
        ],
      ],
      [
        278615,
        'Ysolde',
        [
          ['Ysolde', 'BIS', 95],
          ['Maelis', 'MS', 80],
        ],
      ],
      [278659, 'Nimue', [['Nimue', 'OS', 61]]],
      [
        278670,
        'Kaelthir',
        [
          ['Kaelthir', 'BIS', 77],
          ['Peregrin', 'BIS', 23],
        ],
      ],
      [
        278975,
        'Bloodfen Il',
        [
          ['Bloodfen Il', 'BIS', 88],
          ['Fenwick', 'BIS', 71],
        ],
      ],
      [279033, 'Brannoch', []],
      [
        278918,
        'Elowen',
        [
          ['Elowen', 'MS', 58],
          ['Oswyn', 'MS', 20],
        ],
      ],
      [278961, '||de||', []],
    ],
  },
];

const classOf = (player: string) =>
  MEMBERS.find((m) => (m.character ?? m.name) === player)?.class.toUpperCase();

/** What an officer copies out of Gargul. */
export function gargulExport(): string {
  return JSON.stringify(
    NIGHTS.flatMap(({ startsAt, awards }, night) =>
      awards.map(([itemID, awardedTo, rolls], i) => {
        const timestamp = Date.parse(startsAt) / 1000 + i * 600;
        return {
          checksum: `fixture-${night}-${i}`,
          itemID,
          awardedTo,
          awardedBy: 'Stridulent',
          timestamp,
          OS: rolls[0]?.[1] === 'OS',
          Rolls: rolls.map(([player, classification, amount]) => ({
            player,
            class: classOf(player),
            classification,
            amount,
            min: 1,
            max: RANGE[classification],
            time: timestamp - 60,
          })),
        };
      }),
    ),
  );
}

type Picks = readonly { slot: GearSlot; itemId: number }[];

export const GEAR_LISTS: Readonly<Record<string, Picks>> = {
  Bloodfen: [
    { slot: 'legs', itemId: 278932 },
    { slot: 'feet', itemId: 278961 },
    { slot: 'finger-1', itemId: 280212 },
    { slot: 'trinket-2', itemId: 278975 },
    { slot: 'main-hand', itemId: 278985 },
    { slot: 'off-hand', itemId: 278992 },
    { slot: 'ranged', itemId: 228165 },
  ],
  Kaelthir: [
    { slot: 'finger-1', itemId: 279512 },
    { slot: 'finger-2', itemId: 280212 },
    { slot: 'main-hand', itemId: 279513 },
    { slot: 'off-hand', itemId: 278670 },
  ],
};
