// Log results for the example recap (/recap/example), read by hand from the guild's Warcraft Logs
// page for the week of 2027-01-01. This repo is public, so there are no names: a raider is their
// place in the team the site answers with, used only while its classes are the same. Delete with the example.

export const EXAMPLE_WEEK = '2027-01-01';

export interface ExampleLog {
  /** The team's classes in order, when these places were counted. */
  classes: string[];
  bosses: { killed: number; total: number; wipes: number; firstPullAt: number; lastEndAt: number };
  /** Who stood out from the raid's average. The bar for each is in the recap's feature doc. */
  standouts: {
    title: string;
    icon: string;
    /** No seats when it's a count of the raid. */
    scores: { value: string; seats: number[] }[];
    detail: string;
  }[];
  lines: string[];
  times: { boss: string; ms: number; lastMs: number | null }[];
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
    standouts: [
      {
        title: 'Most damage to bosses',
        icon: 'inv_misc_head_dragon_01',
        scores: [{ value: '3.2m', seats: [15] }],
        detail: 'Average for the raid was 1.8m.',
      },
      {
        title: 'Most damage to adds',
        icon: 'ability_warrior_cleave',
        scores: [{ value: '955k', seats: [13] }],
        detail: 'Average for the raid was 373k.',
      },
      {
        title: 'Most dispels',
        icon: 'spell_holy_dispelmagic',
        scores: [{ value: '97', seats: [4] }],
        detail: 'Next were 66 and 62.',
      },
      {
        title: 'Most interrupts',
        icon: 'ability_kick',
        scores: [
          { value: '22', seats: [16] },
          { value: '21', seats: [15] },
        ],
        detail: 'Next were 3 and 3.',
      },
      {
        title: 'Most bombs',
        icon: 'inv_misc_bomb_08',
        scores: [{ value: '18', seats: [8] }],
        detail: 'Average for the raid was 4.',
      },
      {
        title: 'Button masher',
        icon: 'inv_misc_punchcards_red',
        scores: [{ value: '3,188', seats: [16] }],
        detail: 'Most casts. Average for the raid was 2,025.',
      },
      {
        title: 'Cockroach',
        icon: 'spell_shadow_carrionswarm',
        scores: [{ value: '5', seats: [2, 5, 9, 13, 17] }],
        detail: 'Fewest deaths. Average for the raid was 7.',
      },
      {
        title: 'Most potions and runes',
        icon: 'inv_potion_76',
        scores: [{ value: '54', seats: [7] }],
        detail: 'Average for the raid was 18.',
      },
    ],
    lines: [
      '11 of 13 bosses died faster than last week.',
      'No wipes this time on Anara Chillwind or Elder Minderel.',
    ],
    times: [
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
      {
        boss: 'Bandalar',
        ms: 133852,
        lastMs: 134109,
      },
      {
        boss: 'Time-Lost Battalion',
        ms: 176902,
        lastMs: 172908,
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
  // At most four of its ten raided with either of last week's teams, too few to compare times with.
  {
    place: 'Barrow Deeps',
    half: 'Team 1',
    classes: [
      'warrior',
      'druid',
      'warlock',
      'shaman',
      'mage',
      'shaman',
      'hunter',
      'rogue',
      'paladin',
      'priest',
    ],
    bosses: { killed: 7, total: 9, wipes: 4, firstPullAt: 1798686197805, lastEndAt: 1798692431515 },
    standouts: [
      {
        title: 'Most dispels',
        icon: 'spell_holy_dispelmagic',
        scores: [
          { value: '11', seats: [8] },
          { value: '10', seats: [9] },
        ],
        detail: 'Next was 2.',
      },
      {
        title: 'Most consumables used',
        icon: 'inv_potion_41',
        scores: [{ value: '33', seats: [5] }],
        detail: 'Average for the raid was 14.',
      },
      {
        title: 'Cockroach',
        icon: 'spell_shadow_carrionswarm',
        scores: [{ value: '1', seats: [9] }],
        detail: 'Fewest deaths. Average for the raid was 4.',
      },
      {
        title: 'Friendly fire',
        icon: 'spell_shadow_shadowworddominate',
        scores: [{ value: '18.1k', seats: [3] }],
        detail: 'Most damage to other raiders during mind control. Next were 16.0k and 14.5k.',
      },
      {
        title: 'Raid Piñata',
        icon: 'inv_misc_toy_10',
        scores: [{ value: '19.3k', seats: [6] }],
        detail:
          'Most damage taken from other raiders during mind control. Next were 18.8k and 14.1k.',
      },
      {
        title: 'Most potions and runes',
        icon: 'inv_potion_76',
        scores: [{ value: '18', seats: [5] }],
        detail: 'Average for the raid was 7.',
      },
      {
        title: 'No early deaths',
        icon: 'spell_holy_guardianspirit',
        scores: [{ value: '0', seats: [0, 6, 9] }],
        detail: 'Average for the raid was 2.',
      },
    ],
    lines: [],
    times: [
      { boss: "Del'lynar Songwood", ms: 177242, lastMs: null },
      { boss: 'Ravus and Darlissa', ms: 172799, lastMs: null },
      { boss: 'Sonya Darkhallow', ms: 319983, lastMs: null },
      { boss: 'Well of Sorrow', ms: 142469, lastMs: null },
      { boss: 'Khalith the Dreadspinner', ms: 163354, lastMs: null },
      { boss: 'Amethrax', ms: 157813, lastMs: null },
      { boss: 'Elder Tangleclaw', ms: 155967, lastMs: null },
    ],
    lessons: [
      {
        boss: 'Amethrax',
        text: '2 wipes. The closest had 9% left. Frost Aura and Geode Pulse caused the most early deaths.',
        raidId: 'barrow-deeps',
        bossId: 'amethrax',
      },
      {
        boss: "Del'lynar Songwood",
        text: '1 wipe. It had 84% left. Arcane Orb caused the most early deaths.',
        raidId: 'barrow-deeps',
        bossId: 'dellynar',
      },
      {
        boss: 'Sonya Darkhallow',
        text: '1 wipe. It had 71% left. Shadow Barrage caused the most early deaths.',
        raidId: 'barrow-deeps',
        bossId: 'sonya-darkhallow',
      },
    ],
    parses: [
      {
        seat: 3,
        bests: [
          { boss: 'Well of Sorrow', percent: 90, before: 88 },
          { boss: "Del'lynar Songwood", percent: 85, before: 82 },
        ],
      },
      {
        seat: 7,
        bests: [
          { boss: 'Elder Tangleclaw', percent: 83, before: 58 },
          { boss: 'Ravus and Darlissa', percent: 83, before: 80 },
          { boss: 'Khalith the Dreadspinner', percent: 75, before: 56 },
        ],
      },
      { seat: 0, bests: [{ boss: 'Ravus and Darlissa', percent: 80, before: 75 }] },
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
    standouts: [
      {
        title: 'Most dispels',
        icon: 'spell_holy_dispelmagic',
        scores: [{ value: '20', seats: [2] }],
        detail: 'Next were 8 and 6.',
      },
      {
        title: 'Button masher',
        icon: 'inv_misc_punchcards_red',
        scores: [{ value: '1,848', seats: [8] }],
        detail: 'Most casts. Average for the raid was 1,105.',
      },
      {
        title: 'Friendly fire',
        icon: 'spell_shadow_shadowworddominate',
        scores: [{ value: '18.5k', seats: [7] }],
        detail: 'Most damage to other raiders during mind control. Next were 15.0k and 13.6k.',
      },
      {
        title: 'Raid Piñata',
        icon: 'inv_misc_toy_10',
        scores: [{ value: '32.8k', seats: [4] }],
        detail:
          'Most damage taken from other raiders during mind control. Next were 19.4k and 5.7k.',
      },
      {
        title: 'Cockroach',
        icon: 'spell_shadow_carrionswarm',
        scores: [{ value: '3', seats: [6] }],
        detail: 'Fewest deaths. Average for the raid was 6.',
      },
      {
        title: 'Most consumables at once',
        icon: 'inv_potion_97',
        scores: [{ value: '10', seats: [7] }],
        detail: 'Average for the raid was 6.',
      },
      {
        title: 'Most consumables used',
        icon: 'inv_potion_41',
        scores: [{ value: '22', seats: [0] }],
        detail: 'Average for the raid was 14.',
      },
      {
        title: 'Most potions and runes',
        icon: 'inv_potion_76',
        scores: [{ value: '16', seats: [1] }],
        detail: 'Average for the raid was 8.',
      },
    ],
    lines: ['4 of 8 bosses died faster than last week.'],
    times: [
      {
        boss: 'Well of Sorrow',
        ms: 158336,
        lastMs: 171821,
      },
      {
        boss: 'Sonya Darkhallow',
        ms: 311295,
        lastMs: 322663,
      },
      {
        boss: "Del'lynar Songwood",
        ms: 159390,
        lastMs: 170338,
      },
      {
        boss: 'Chillhowl',
        ms: 102398,
        lastMs: 105162,
      },
      {
        boss: 'Amethrax',
        ms: 151121,
        lastMs: 147228,
      },
      {
        boss: 'Elder Tangleclaw',
        ms: 160084,
        lastMs: 154404,
      },
      {
        boss: 'Ravus and Darlissa',
        ms: 182308,
        lastMs: 171337,
      },
      {
        boss: 'Khalith the Dreadspinner',
        ms: 163269,
        lastMs: 148785,
      },
    ],
    lessons: [
      {
        boss: 'Sonya Darkhallow',
        text: '3 wipes, down from 4 last week. The closest had 19% left. Fan of Knives caused the most early deaths.',
        raidId: 'barrow-deeps',
        bossId: 'sonya-darkhallow',
      },
      {
        boss: 'Umbrinoth',
        text: '2 wipes, the same as last week. The closest had 82% left. Infernal Slash caused the most early deaths. Still up.',
        raidId: 'barrow-deeps',
        bossId: 'umbrinoth',
      },
      {
        boss: 'Chillhowl',
        text: '1 wipe, the same as last week. It had 92% left. Melee hits caused the most early deaths.',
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
  standouts: [
    {
      title: 'Most damage to bosses',
      icon: 'inv_misc_head_dragon_01',
      scores: [{ value: '396k', seats: [2] }],
      detail: 'Average for the raid was 148k.',
    },
    {
      title: 'Most healing',
      icon: 'spell_holy_flashheal',
      scores: [{ value: '195k', seats: [17] }],
      detail: 'Next were 179k and 153k.',
    },
    {
      title: 'Most damage tanked',
      icon: 'ability_warrior_defensivestance',
      scores: [{ value: '237k', seats: [16] }],
      detail: 'Next were 121k and 59k.',
    },
    {
      title: 'Button masher',
      icon: 'inv_misc_punchcards_red',
      scores: [{ value: '413', seats: [16] }],
      detail: 'Most casts. Average for the raid was 201.',
    },
    {
      title: 'Cockroach',
      icon: 'spell_shadow_carrionswarm',
      scores: [{ value: '20 of 27', seats: [] }],
      detail: 'Raiders who never died.',
    },
    {
      title: 'Most potions and runes',
      icon: 'inv_potion_76',
      scores: [{ value: '8', seats: [6] }],
      detail: 'Average for the raid was 2.',
    },
    {
      title: 'No avoidable hits or deaths',
      icon: 'spell_holy_divineintervention',
      scores: [{ value: '0', seats: [2, 11, 17] }],
      detail: 'Average for the raid was 4k damage.',
    },
    {
      title: 'Most consumables at once',
      icon: 'inv_potion_97',
      scores: [{ value: '8', seats: [5, 14] }],
      detail: 'Average for the raid was 4.',
    },
  ],
  lines: [],
  times: [
    {
      boss: 'Onyxia',
      ms: 543928,
      lastMs: 542840,
    },
  ],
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
/** The OnO Raiders who came too: their ids on the guild roster, where the site has their names. */
export const EXAMPLE_ONYXIA_GUESTS = [
  'j97bc4nqvp0s0ere28smtte19d8jj5x3',
  'j978bkrkc5chz8zf6gvwjv1wh98jk4kc',
  'j9730kje005eh53zdah7vb5c298jj7ng',
  'j97226ahmbbq6qn9a0jg9h9khd8jkn7f',
  'j972cgpkfvxxb59m4kxdtp2w918mkgt0',
  'j972wcgsph7nvh3yqmajg5fnn18mjg8p',
  'j97ap3mf7kr0zgshswzf987gh58jktsp',
];
/** What she dropped that week. */
export const EXAMPLE_ONYXIA_ITEMS = [279031, 279033];
