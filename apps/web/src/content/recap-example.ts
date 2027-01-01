// Log results for the example recap (/recap/example), read by hand from the guild's Warcraft Logs
// page for the week of 2027-01-01. This repo is public, so there are no names: a raider is their
// place in the team the site answers with, used only while its classes are the same. Delete with the example.

export const EXAMPLE_WEEK = '2027-01-01';

export interface ExampleLog {
  /** The team's classes in order, when these places were counted. */
  classes: string[];
  bosses: { killed: number; total: number; wipes: number; firstPullAt: number; lastEndAt: number };
  lines: string[];
  faster: { boss: string; ms: number; lastMs: number }[];
  lessons: { boss: string; text: string; raidId: string; bossId: string }[];
  parses: { seat: number; bests: { boss: string; percent: number; before: number }[] }[];
}

export const EXAMPLE_LOGS: (ExampleLog & { place: string; half: string | null })[] = [
  {
    place: 'Hyjal Summit',
    half: null,
    classes: [
      'warrior',
      'mage',
      'druid',
      'warrior',
      'druid',
      'paladin',
      'warlock',
      'shaman',
      'shaman',
      'hunter',
      'paladin',
      'warlock',
      'priest',
      'hunter',
      'shaman',
      'rogue',
      'warrior',
      'priest',
      'paladin',
      'priest',
    ],
    bosses: {
      killed: 13,
      total: 13,
      wipes: 8,
      firstPullAt: 1798596242969,
      lastEndAt: 1798606081679,
    },
    lines: [
      '11 of 13 bosses died faster than last week.',
      'No wipes this time on Anara Chillwind or Elder Minderel.',
    ],
    faster: [
      {
        boss: 'Old Gloomlurker',
        ms: 123886,
        lastMs: 196025,
      },
      {
        boss: 'Elder Minderel',
        ms: 165913,
        lastMs: 215237,
      },
      {
        boss: 'Council of Thorns',
        ms: 235544,
        lastMs: 278093,
      },
      {
        boss: 'Kathris the Haunted',
        ms: 131269,
        lastMs: 148670,
      },
      {
        boss: 'Nythus the Dreambound',
        ms: 190324,
        lastMs: 207146,
      },
      {
        boss: 'Gharalis the Abyssal',
        ms: 142580,
        lastMs: 155965,
      },
      {
        boss: 'Tracker Stillwind',
        ms: 146397,
        lastMs: 157800,
      },
      {
        boss: 'Sylvestris Dusksong',
        ms: 177203,
        lastMs: 186731,
      },
      {
        boss: 'Ancient of Decay',
        ms: 102811,
        lastMs: 109349,
      },
      {
        boss: 'The Wild King',
        ms: 288008,
        lastMs: 292685,
      },
      {
        boss: 'Anara Chillwind',
        ms: 109220,
        lastMs: 110661,
      },
    ],
    lessons: [
      {
        boss: 'The Wild King',
        text: '3 wipes, up from none last week. The closest had 16% left. Chain Lightning caused the most early deaths.',
        raidId: 'hyjal-summit',
        bossId: 'the-wild-king',
      },
      {
        boss: 'Council of Thorns',
        text: '3 wipes, down from 5 last week. The closest had 11% left. Hurricane caused the most early deaths.',
        raidId: 'hyjal-summit',
        bossId: 'council-of-thorns',
      },
      {
        boss: 'Kathris the Haunted',
        text: '1 wipe, up from none last week. It had 2% left. Shadow Vent caused the most early deaths.',
        raidId: 'hyjal-summit',
        bossId: 'kathris',
      },
    ],
    parses: [
      {
        seat: 10,
        bests: [
          {
            boss: 'Kathris the Haunted',
            percent: 99,
            before: 73,
          },
          {
            boss: 'Elder Minderel',
            percent: 98,
            before: 59,
          },
          {
            boss: 'Tracker Stillwind',
            percent: 97,
            before: 77,
          },
          {
            boss: 'Anara Chillwind',
            percent: 95,
            before: 84,
          },
          {
            boss: 'Time-Lost Battalion',
            percent: 87,
            before: 68,
          },
          {
            boss: 'Council of Thorns',
            percent: 84,
            before: 72,
          },
          {
            boss: 'Gharalis the Abyssal',
            percent: 83,
            before: 70,
          },
          {
            boss: 'Nythus the Dreambound',
            percent: 79,
            before: 35,
          },
          {
            boss: 'Sylvestris Dusksong',
            percent: 78,
            before: 68,
          },
          {
            boss: 'Bandalar',
            percent: 75,
            before: 72,
          },
        ],
      },
      {
        seat: 14,
        bests: [
          {
            boss: 'Elder Minderel',
            percent: 99,
            before: 82,
          },
          {
            boss: 'Anara Chillwind',
            percent: 97,
            before: 95,
          },
          {
            boss: 'Tracker Stillwind',
            percent: 96,
            before: 90,
          },
          {
            boss: 'Old Gloomlurker',
            percent: 95,
            before: 86,
          },
          {
            boss: 'Sylvestris Dusksong',
            percent: 92,
            before: 77,
          },
          {
            boss: 'Kathris the Haunted',
            percent: 87,
            before: 83,
          },
        ],
      },
      {
        seat: 13,
        bests: [
          {
            boss: 'Kathris the Haunted',
            percent: 99,
            before: 94,
          },
          {
            boss: 'Elder Minderel',
            percent: 95,
            before: 75,
          },
          {
            boss: 'Time-Lost Battalion',
            percent: 95,
            before: 88,
          },
          {
            boss: 'Bandalar',
            percent: 90,
            before: 85,
          },
          {
            boss: 'Sylvestris Dusksong',
            percent: 89,
            before: 81,
          },
          {
            boss: 'Anara Chillwind',
            percent: 78,
            before: 73,
          },
        ],
      },
      {
        seat: 8,
        bests: [
          {
            boss: 'Elder Minderel',
            percent: 98,
            before: 72,
          },
          {
            boss: 'Kathris the Haunted',
            percent: 95,
            before: 65,
          },
          {
            boss: 'Old Gloomlurker',
            percent: 95,
            before: 88,
          },
          {
            boss: 'Time-Lost Battalion',
            percent: 93,
            before: 69,
          },
          {
            boss: 'Tracker Stillwind',
            percent: 90,
            before: 31,
          },
          {
            boss: 'Nythus the Dreambound',
            percent: 76,
            before: 32,
          },
        ],
      },
      {
        seat: 7,
        bests: [
          {
            boss: 'Anara Chillwind',
            percent: 98,
            before: 89,
          },
          {
            boss: 'Kathris the Haunted',
            percent: 97,
            before: 89,
          },
          {
            boss: 'Old Gloomlurker',
            percent: 96,
            before: 81,
          },
          {
            boss: 'Elder Minderel',
            percent: 95,
            before: 89,
          },
          {
            boss: 'Time-Lost Battalion',
            percent: 93,
            before: 91,
          },
          {
            boss: 'Nythus the Dreambound',
            percent: 92,
            before: 87,
          },
          {
            boss: 'Ancient of Decay',
            percent: 90,
            before: 88,
          },
          {
            boss: 'Sylvestris Dusksong',
            percent: 77,
            before: 68,
          },
        ],
      },
      {
        seat: 15,
        bests: [
          {
            boss: 'Kathris the Haunted',
            percent: 98,
            before: 94,
          },
          {
            boss: 'Anara Chillwind',
            percent: 90,
            before: 64,
          },
          {
            boss: 'Sylvestris Dusksong',
            percent: 85,
            before: 70,
          },
          {
            boss: 'Bandalar',
            percent: 84,
            before: 64,
          },
          {
            boss: 'Elder Minderel',
            percent: 83,
            before: 63,
          },
        ],
      },
      {
        seat: 16,
        bests: [
          {
            boss: 'Elder Minderel',
            percent: 98,
            before: 95,
          },
          {
            boss: 'Old Gloomlurker',
            percent: 95,
            before: 92,
          },
          {
            boss: 'Tracker Stillwind',
            percent: 85,
            before: 79,
          },
        ],
      },
      {
        seat: 3,
        bests: [
          {
            boss: 'Kathris the Haunted',
            percent: 97,
            before: 93,
          },
          {
            boss: 'Elder Minderel',
            percent: 96,
            before: 75,
          },
        ],
      },
      {
        seat: 9,
        bests: [
          {
            boss: 'Kathris the Haunted',
            percent: 95,
            before: 56,
          },
        ],
      },
      {
        seat: 2,
        bests: [
          {
            boss: 'Anara Chillwind',
            percent: 95,
            before: 80,
          },
          {
            boss: 'Gharalis the Abyssal',
            percent: 89,
            before: 83,
          },
          {
            boss: 'Sylvestris Dusksong',
            percent: 86,
            before: 84,
          },
          {
            boss: 'Time-Lost Battalion',
            percent: 84,
            before: 82,
          },
          {
            boss: 'Old Gloomlurker',
            percent: 83,
            before: 75,
          },
          {
            boss: 'Elder Minderel',
            percent: 78,
            before: 35,
          },
          {
            boss: 'Nythus the Dreambound',
            percent: 77,
            before: 58,
          },
        ],
      },
      {
        seat: 6,
        bests: [
          {
            boss: 'Elder Minderel',
            percent: 93,
            before: 71,
          },
          {
            boss: 'Old Gloomlurker',
            percent: 79,
            before: 73,
          },
          {
            boss: 'Tracker Stillwind',
            percent: 76,
            before: 74,
          },
        ],
      },
      {
        seat: 18,
        bests: [
          {
            boss: 'Elder Minderel',
            percent: 90,
            before: 51,
          },
          {
            boss: 'Sylvestris Dusksong',
            percent: 80,
            before: 72,
          },
        ],
      },
      {
        seat: 11,
        bests: [
          {
            boss: 'Elder Minderel',
            percent: 89,
            before: 80,
          },
          {
            boss: 'Kathris the Haunted',
            percent: 80,
            before: 73,
          },
          {
            boss: 'Nythus the Dreambound',
            percent: 77,
            before: 56,
          },
        ],
      },
      {
        seat: 19,
        bests: [
          {
            boss: 'Ancient of Decay',
            percent: 80,
            before: 60,
          },
          {
            boss: 'Anara Chillwind',
            percent: 80,
            before: 79,
          },
          {
            boss: 'Sylvestris Dusksong',
            percent: 79,
            before: 70,
          },
        ],
      },
      {
        seat: 12,
        bests: [
          {
            boss: 'Council of Thorns',
            percent: 77,
            before: 60,
          },
        ],
      },
      {
        seat: 0,
        bests: [
          {
            boss: 'Gharalis the Abyssal',
            percent: 76,
            before: 42,
          },
        ],
      },
      {
        seat: 1,
        bests: [
          {
            boss: 'Old Gloomlurker',
            percent: 76,
            before: 63,
          },
        ],
      },
    ],
  },
  {
    place: 'Barrow Deeps',
    half: 'Team 2',
    classes: [
      'warrior',
      'mage',
      'druid',
      'paladin',
      'warlock',
      'priest',
      'hunter',
      'shaman',
      'warrior',
      'priest',
    ],
    bosses: {
      killed: 8,
      total: 9,
      wipes: 6,
      firstPullAt: 1798684497486,
      lastEndAt: 1798692942497,
    },
    lines: [],
    faster: [],
    lessons: [
      {
        boss: 'Sonya Darkhallow',
        text: '3 wipes. The closest had 19% left. Fan of Knives caused the most early deaths.',
        raidId: 'barrow-deeps',
        bossId: 'sonya-darkhallow',
      },
      {
        boss: 'Umbrinoth',
        text: '2 wipes. The closest had 82% left. Infernal Slash caused the most early deaths. Still up.',
        raidId: 'barrow-deeps',
        bossId: 'umbrinoth',
      },
      {
        boss: 'Chillhowl',
        text: '1 wipe. It had 92% left. Melee hits caused the most early deaths.',
        raidId: 'barrow-deeps',
        bossId: 'chillhowl',
      },
    ],
    parses: [
      {
        seat: 4,
        bests: [
          {
            boss: 'Chillhowl',
            percent: 95,
            before: 94,
          },
        ],
      },
      {
        seat: 8,
        bests: [
          {
            boss: "Del'lynar Songwood",
            percent: 93,
            before: 57,
          },
          {
            boss: 'Elder Tangleclaw',
            percent: 91,
            before: 87,
          },
        ],
      },
      {
        seat: 7,
        bests: [
          {
            boss: 'Ravus and Darlissa',
            percent: 88,
            before: 75,
          },
          {
            boss: 'Well of Sorrow',
            percent: 86,
            before: 82,
          },
        ],
      },
      {
        seat: 3,
        bests: [
          {
            boss: "Del'lynar Songwood",
            percent: 87,
            before: 69,
          },
          {
            boss: 'Khalith the Dreadspinner',
            percent: 85,
            before: 79,
          },
          {
            boss: 'Elder Tangleclaw',
            percent: 84,
            before: 57,
          },
          {
            boss: 'Amethrax',
            percent: 81,
            before: 60,
          },
        ],
      },
      {
        seat: 2,
        bests: [
          {
            boss: "Del'lynar Songwood",
            percent: 86,
            before: 84,
          },
          {
            boss: 'Sonya Darkhallow',
            percent: 82,
            before: 47,
          },
        ],
      },
      {
        seat: 1,
        bests: [
          {
            boss: 'Chillhowl',
            percent: 82,
            before: 75,
          },
        ],
      },
    ],
  },
];

/** Both teams killed Onyxia together before they split up, which only the log knows. */
export const EXAMPLE_ONYXIA: ExampleLog = {
  classes: [
    'warrior',
    'mage',
    'druid',
    'warrior',
    'druid',
    'warlock',
    'shaman',
    'mage',
    'shaman',
    'hunter',
    'paladin',
    'warlock',
    'priest',
    'hunter',
    'shaman',
    'rogue',
    'warrior',
    'priest',
    'paladin',
    'priest',
  ],
  bosses: {
    killed: 1,
    total: 1,
    wipes: 0,
    firstPullAt: 1798682792341,
    lastEndAt: 1798683336269,
  },
  lines: [],
  faster: [],
  lessons: [],
  parses: [
    {
      seat: 0,
      bests: [
        {
          boss: 'Onyxia',
          percent: 76,
          before: 6,
        },
      ],
    },
  ],
};
/** What she dropped that week. */
export const EXAMPLE_ONYXIA_ITEMS = [279031, 279033];
