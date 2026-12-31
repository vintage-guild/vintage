// Example guild for development: who is in it and what is on the calendar. Everything here is
// seeded through real commands (seed.ts), so the shapes are the commands' inputs, not records.
import type { GuildRank } from '@vintage/identity/contract';
import type { Role, WowClass } from '@vintage/wow-data';

export const FIXTURE_GUILD_ID = 'guild-fixtures';

/**
 * The fixture world's clock: Mon 26 Oct 2026, 12:00 New York, the week the poll opens. The raids
 * and the poll below are dated after it, and the host's commands run on it, so seeding never
 * fails because those dates have passed in real time.
 */
export const FIXTURE_NOW = Date.parse('2026-10-26T12:00:00-04:00');

/** Discord role ids for the example guild, one per rank, mirroring the real rank roles. */
export const ROLE_IDS: Record<Exclude<GuildRank, 'friend'>, string> = {
  officer: '300000000000000001',
  'raid-leader': '300000000000000002',
  raider: '300000000000000003',
  'ono-raider': '300000000000000007',
  'flex-raider': '300000000000000004',
  recruit: '300000000000000005',
  member: '300000000000000006',
};

export interface FixtureMember {
  /** Discord display name. */
  name: string;
  /** The character's in-game name when it differs (Forever names have a last name). */
  character?: string;
  class: WowClass;
  spec: string;
  role: Role;
  rank: Exclude<GuildRank, 'friend'>;
  /** Also holds the OnO raider role: raids as OnO, keeps the rank's permissions. */
  raidsAsOno?: boolean;
}

/** The time zone in the signed-in fixture member's profile (who that is: persona.ts). */
export const FIXTURE_TIMEZONE = 'America/New_York';

export const MEMBERS: readonly FixtureMember[] = [
  { name: 'Stridulent', class: 'warrior', spec: 'protection', role: 'tank', rank: 'officer' },
  {
    name: 'Aeryn',
    class: 'priest',
    spec: 'holy',
    role: 'healer',
    rank: 'officer',
    raidsAsOno: true,
  },
  { name: 'Garrick', class: 'paladin', spec: 'holy', role: 'healer', rank: 'raid-leader' },
  { name: 'Morwenna', class: 'mage', spec: 'frost', role: 'ranged', rank: 'raider' },
  { name: 'Kaelthir', class: 'rogue', spec: 'combat', role: 'melee', rank: 'raider' },
  { name: 'Brannoch', class: 'warrior', spec: 'fury', role: 'melee', rank: 'raider' },
  { name: 'Ysolde', class: 'warlock', spec: 'affliction', role: 'ranged', rank: 'raider' },
  { name: 'Tamsin', class: 'hunter', spec: 'marksmanship', role: 'ranged', rank: 'raider' },
  { name: 'Nimue', class: 'priest', spec: 'shadow', role: 'ranged', rank: 'raider' },
  { name: 'Oswyn', class: 'shaman', spec: 'enhancement', role: 'melee', rank: 'raider' },
  { name: 'Fenwick', class: 'druid', spec: 'feral-tank', role: 'tank', rank: 'raider' },
  { name: 'Isolde', class: 'mage', spec: 'fire', role: 'ranged', rank: 'raider' },
  { name: 'Rhoswen', class: 'priest', spec: 'discipline', role: 'healer', rank: 'raider' },
  { name: 'Caddoc', class: 'warrior', spec: 'arms', role: 'melee', rank: 'raider' },
  { name: 'Elowen', class: 'hunter', spec: 'survival', role: 'ranged', rank: 'raider' },
  { name: 'Jorund', class: 'paladin', spec: 'protection', role: 'tank', rank: 'raider' },
  { name: 'Thessaly', class: 'shaman', spec: 'restoration', role: 'healer', rank: 'raider' },
  {
    name: 'Bloodfen',
    character: 'Bloodfen Il',
    class: 'warrior',
    spec: 'protection',
    role: 'tank',
    rank: 'flex-raider',
  },
  { name: 'Maelis', class: 'warlock', spec: 'destruction', role: 'ranged', rank: 'ono-raider' },
  { name: 'Peregrin', class: 'rogue', spec: 'subtlety', role: 'melee', rank: 'flex-raider' },
  { name: 'Sable', class: 'druid', spec: 'balance', role: 'ranged', rank: 'flex-raider' },
  { name: 'Ulfric', class: 'warrior', spec: 'fury', role: 'melee', rank: 'ono-raider' },
  { name: 'Vashti', class: 'mage', spec: 'arcane', role: 'ranged', rank: 'flex-raider' },
  { name: 'Wendeline', class: 'priest', spec: 'holy', role: 'healer', rank: 'recruit' },
  { name: 'Alaric', class: 'rogue', spec: 'assassination', role: 'melee', rank: 'recruit' },
  { name: 'Beatrix', class: 'hunter', spec: 'beast-mastery', role: 'ranged', rank: 'recruit' },
  { name: 'Corvin', class: 'warlock', spec: 'demonology', role: 'ranged', rank: 'recruit' },
  { name: 'Delphine', class: 'druid', spec: 'restoration', role: 'healer', rank: 'recruit' },
  { name: 'Eadric', class: 'paladin', spec: 'retribution', role: 'melee', rank: 'recruit' },
  { name: 'Faelan', class: 'shaman', spec: 'elemental', role: 'ranged', rank: 'recruit' },
  { name: 'Gwendolyn', class: 'mage', spec: 'frost', role: 'ranged', rank: 'member' },
  { name: 'Hadrian', class: 'warrior', spec: 'protection', role: 'tank', rank: 'member' },
  { name: 'Ingrid', class: 'priest', spec: 'shadow', role: 'ranged', rank: 'member' },
];

export interface FixtureRaid {
  name: string;
  instance: string;
  size: 10 | 20 | 40;
  /** ISO 8601 with offset; raid nights are 8 pm Eastern. */
  startsAt: string;
  /** What to bring and when to be on; blank lines split paragraphs. */
  notes?: string;
  /**
   * Members going (accepted) and tentative, by name. Everyone else has not answered.
   * Only recruits and above can answer (`signup-set` is a recruit command), so the
   * three `member`-rank people never appear here.
   */
  going: readonly string[];
  tentative: readonly string[];
}

const raiders = MEMBERS.filter((m) => m.rank !== 'member');

/** Discord channel ids for the example guild, for the coordinator's posts. */
export const CHANNELS = {
  signups: '400000000000000001',
  ops: '400000000000000002',
  news: '400000000000000003',
} as const;

/** The example poll, created by a raid leader for raiders and up (`poll-create`). */
export const POLL = {
  createdBy: 'Garrick',
  question: 'Off-night dungeons: Sunday or Monday?',
  description: 'For attunement runs and the recruits’ Deadmines nights.',
  options: ['Sunday', 'Monday', 'Either'] as const,
  /** Who votes, and for which option (by index). The signed-in member has not voted yet. */
  votes: [
    ['Stridulent', 0],
    ['Aeryn', 0],
    ['Garrick', 1],
    ['Morwenna', 0],
    ['Kaelthir', 1],
    ['Brannoch', 0],
    ['Ysolde', 2],
    ['Tamsin', 0],
    ['Nimue', 1],
    ['Oswyn', 0],
    ['Fenwick', 0],
    ['Isolde', 1],
    ['Rhoswen', 0],
    ['Caddoc', 2],
    ['Elowen', 1],
    ['Jorund', 0],
    ['Thessaly', 0],
    ['Maelis', 1],
    ['Peregrin', 0],
    ['Sable', 1],
  ] as const satisfies readonly (readonly [string, number])[],
  /** ISO 8601; the Friday after the poll opens. */
  closesAt: '2026-10-30T23:00:00-04:00',
};

/** A fixture poll beyond the main one: created, voted on, and closed when `closed`. */
export interface FixturePoll {
  createdBy: string;
  question: string;
  options: readonly string[];
  method: 'single' | 'multi' | 'ranked';
  eligibleTier: 'member' | 'recruit' | 'raider' | 'leader' | 'officer';
  anonymous?: boolean;
  resultsVisible?: 'live' | 'after-close' | 'officers';
  closed: boolean;
  /** Who votes, and their choices by option index (in order, for ranked). */
  votes: readonly (readonly [string, readonly number[]])[];
}

/**
 * The other polls the fixtures hold, so the polls page and the quarters show every state: a
 * closed result everyone may see, an officers-only vote whose result only officers see, and an
 * open ranked poll (voted on the website, since Discord links here for ranked).
 */
export const MORE_POLLS: readonly FixturePoll[] = [
  {
    createdBy: 'Garrick',
    question: 'Loot method for Molten Core?',
    options: ['Soft reserve', 'Loot council', 'Open roll'],
    method: 'single',
    eligibleTier: 'raider',
    closed: true,
    votes: [
      ['Stridulent', [0]],
      ['Aeryn', [0]],
      ['Morwenna', [1]],
      ['Kaelthir', [0]],
      ['Brannoch', [2]],
      ['Ysolde', [0]],
    ],
  },
  {
    createdBy: 'Stridulent',
    question: 'Promote Kaelthir to raider?',
    options: ['Yes', 'Not yet'],
    method: 'single',
    eligibleTier: 'officer',
    anonymous: true,
    resultsVisible: 'officers',
    closed: true,
    votes: [
      ['Stridulent', [0]],
      ['Aeryn', [0]],
    ],
  },
  {
    createdBy: 'Garrick',
    question: 'Rank the next attunement runs',
    options: ['Onyxia key', 'Molten Core', 'Blackwing Lair', 'Zul’Gurub'],
    method: 'ranked',
    eligibleTier: 'raider',
    closed: false,
    votes: [
      ['Stridulent', [0, 1]],
      ['Morwenna', [1, 0, 3]],
      ['Kaelthir', [0, 3]],
    ],
  },
];

export const RAIDS: readonly FixtureRaid[] = [
  {
    name: 'Launch night',
    instance: 'Azeroth',
    size: 40,
    startsAt: '2026-11-04T20:00:00-05:00',
    notes: 'Flasks and a stack of fire resistance potions.\n\nOn at 7:45 for buffs; we pull at 8.',
    going: raiders.slice(0, 26).map((m) => m.name),
    tentative: raiders.slice(26, 30).map((m) => m.name),
  },
  {
    name: 'Deadmines, two groups',
    instance: 'The Deadmines',
    size: 10,
    startsAt: '2026-11-06T20:00:00-05:00',
    going: MEMBERS.filter((m) => m.rank === 'recruit').map((m) => m.name),
    tentative: [],
  },
  {
    name: 'Barrow Deeps, first pull',
    instance: 'Barrow Deeps',
    size: 10,
    startsAt: '2026-12-09T20:00:00-05:00',
    going: MEMBERS.filter((m) => m.rank === 'raider' || m.rank === 'officer').map((m) => m.name),
    tentative: [],
  },
];

/**
 * Two open applications for the quarters' Applications tab (`application-submit`). The applicants
 * are Discord accounts that are not guild members yet, so no dev persona has applied: `?as=member`
 * still sees an empty form.
 */
export const APPLICANTS = [
  {
    applicantName: 'Thessaly',
    discordId: '300000000000000001',
    characterName: 'Thessaly',
    wowClass: 'mage',
    spec: 'Frost',
    role: 'raider',
    about: 'Mage main since vanilla, back for Forever with two friends from my old guild.',
    experience: 'Cleared Molten Core through Naxxramas 10 in 2019 Classic; raided Sunwell in TBC.',
    availability: 'Wednesday and Thursday, 8 to 11 Eastern',
  },
  {
    applicantName: 'Oswin',
    discordId: '300000000000000002',
    characterName: 'Oswin',
    wowClass: 'paladin',
    spec: 'Holy',
    role: 'flex-raider',
    about: 'Healer with a young kid, so I can make most raids but not every week.',
    experience: 'Molten Core and Onyxia on a pug alt; this would be my first raiding guild.',
    availability: 'Thursdays, sometimes Wednesday',
  },
] as const;
