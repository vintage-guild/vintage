// Public surface of the site module. Other modules import only this file.
//
// The site module owns the website's editable copy: the recruiting band (the headline, the
// pitch, and how much the guild needs each class and role) and the guild profile (the hero's
// headline, pills and intro, the About page, the Discord invite, the contact address). Officers change them with
// `recruiting-set` and `guild-profile-set` from the officers' quarters, Discord, or an agent;
// everyone reads them with `recruiting-get` and `guild-profile-get`, so visitors see the same
// thing officers wrote.

import {
  CLASS_NAMES,
  DEFAULT_GAME_FLAVOR,
  type GameFlavor,
  ROLES,
  type Role,
  type WowClass,
} from '@vintage/wow-data';

/** How much the guild wants a class, most to least. `closed` still shows, as "not now". */
export const NEED_LEVELS = ['high', 'medium', 'low', 'closed'] as const;
export type NeedLevel = (typeof NEED_LEVELS)[number];

/** The raid role a line recruits for; `any` when the class is wanted in whatever it plays. */
export const NEED_ROLES = ['any', ...ROLES] as const;
export type NeedRole = Role | 'any';

/** One row of the recruiting band: a class, the role it's wanted for, and how much. */
export interface ClassNeed {
  wowClass: WowClass;
  /** A role the class can play, or `any`. Lines saved before roles existed read as `any`. */
  role: NeedRole;
  /**
   * The line's special notes, shown under "Special notes": free text such as "restoration" or
   * "can also off-tank", or empty. Named `specs` from when it only held specs; lines saved then
   * may say "any", which reads as no note (`needNote`).
   */
  specs: string;
  need: NeedLevel;
}

/** Limits `recruiting-set` enforces, here so every surface can show them. */
export const RECRUITING_LIMITS = {
  headline: 120,
  /** Room for the guiding principles in full, with a paragraph or two around them. */
  pitch: 2000,
  /** A line's special notes. */
  specs: 100,
  /** One line per class and role at most: each class's roles plus `any`. */
  needs: CLASS_NAMES.length * NEED_ROLES.length,
} as const;

/** A line's special note as shown: empty for none, and for "any", the old placeholder. */
export function needNote(specs: string | undefined | null): string {
  const note = (specs ?? '').trim();
  return note.toLowerCase() === 'any' ? '' : note;
}

/** High, medium, low, closed: the order the band lists needs in. */
export function byNeed<T extends { need: NeedLevel }>(needs: readonly T[]): T[] {
  const rank = (n: NeedLevel) => NEED_LEVELS.indexOf(n);
  return needs
    .map((n, i) => ({ n, i }))
    .sort((a, b) => rank(a.n.need) - rank(b.n.need) || a.i - b.i)
    .map(({ n }) => n);
}

/** What `recruiting-get` answers. */
export interface Recruiting {
  headline: string;
  pitch: string;
  /**
   * High first, then medium, low, and closed, whatever order they were saved in; within a
   * level, the order officers gave. One row per class and role at most.
   */
  needs: ClassNeed[];
  /**
   * Epoch ms of the last `recruiting-set`, or null while the band shows the starter text. Who
   * saved it is stored but not answered: this view is public.
   */
  updatedAt: number | null;
}

/**
 * The guild's guiding principles, in the GM's words, never reworded (TJ, 2026-11-27). They're
 * listed in the recruiting pitch on the Recruitment page and nowhere else (TJ, 2026-12-04).
 */
export const GUIDING_PRINCIPLES: readonly { name: string; text: string }[] = [
  {
    name: 'Show up.',
    text: "If you're on the raid roster, we built the night around you being there. Can't make it? Say so ahead of time.",
  },
  {
    name: 'Know your shit.',
    text: 'Rotation, cooldowns, your own buttons — sort that out before raid. The group is counting on your contributions, not carrying you.',
  },
  {
    name: "Don't be an asshole.",
    text: "Wipes happen, loot's going to piss someone off eventually, nobody needs to be a dick about either one.",
  },
  {
    name: 'Say something.',
    text: "Have a bad pull, bad rotation, you're burnt out, whatever — tell an officer. We'd rather hear it than watch you quietly check out.",
  },
  {
    name: 'Time is precious.',
    text: "We've got jobs. Some of us have kids. Plan and play in a way that's conscious of others' time.",
  },
  {
    name: 'Have fun.',
    text: "Don't let this game become another job. Laugh, share victories, kick some ass.",
  },
];

/** The principles as a markdown list, each name in bold. */
export const GUIDING_PRINCIPLES_MARKDOWN = GUIDING_PRINCIPLES.map(
  (p) => `- **${p.name}** ${p.text}`,
).join('\n');

/**
 * What the band says until an officer saves it: the copy the website shipped with before this
 * module existed, so the first deploy shows no change.
 */
export const STARTER_RECRUITING: Recruiting = {
  headline: 'Show up, know your class, kill bosses.',
  pitch: [
    'We go back to Vanilla, and we still play like it. What we want now is an efficient use of ' +
      'game time that clears all the content on an expeditious timeline, while we actually enjoy ' +
      'the community and the game along the way.',
    "We're taking like-minded players of any class. The table shows where we need people most.",
    '## Guiding principles',
    GUIDING_PRINCIPLES_MARKDOWN,
    'Just here to hang out? Join the Discord and say hi.',
  ].join('\n\n'),
  needs: [
    { wowClass: 'warrior', role: 'tank', specs: 'protection', need: 'high' },
    { wowClass: 'priest', role: 'healer', specs: 'holy · discipline', need: 'high' },
    { wowClass: 'shaman', role: 'healer', specs: 'restoration', need: 'high' },
    { wowClass: 'mage', role: 'ranged', specs: '', need: 'medium' },
    { wowClass: 'druid', role: 'healer', specs: 'restoration', need: 'medium' },
    { wowClass: 'druid', role: 'tank', specs: 'feral', need: 'medium' },
    { wowClass: 'warlock', role: 'ranged', specs: '', need: 'medium' },
    { wowClass: 'paladin', role: 'healer', specs: 'holy', need: 'medium' },
    { wowClass: 'hunter', role: 'ranged', specs: '', need: 'closed' },
    { wowClass: 'rogue', role: 'melee', specs: '', need: 'closed' },
  ],
  updatedAt: null,
};

/**
 * The starter band in a flavor: WoW: Forever's as it shipped, and on retail the same with
 * retail's spec names (the druid tank is Guardian, not Feral; #507).
 */
export function starterRecruiting(flavor: GameFlavor = DEFAULT_GAME_FLAVOR): Recruiting {
  if (flavor === 'forever') return STARTER_RECRUITING;
  return {
    ...STARTER_RECRUITING,
    needs: STARTER_RECRUITING.needs.map((n) =>
      n.wowClass === 'druid' && n.role === 'tank' ? { ...n, specs: 'guardian' } : n,
    ),
  };
}

/** One titled part of the About page. Paragraphs are separated by a blank line. */
export interface AboutSection {
  heading: string;
  body: string;
}

/**
 * The visitor hero's title, in two plain-text parts: `lead`, then `accent` in the accent color
 * ("Forming for" + "Forever."). Pages render each part as text, never as HTML, so a headline
 * can't inject markup; an empty `accent` leaves the whole title in the body color.
 */
export interface ProfileHeadline {
  lead: string;
  accent: string;
}

/** Limits `guild-profile-set` enforces, here so every surface can show them. */
export const PROFILE_LIMITS = {
  /** The hero title sets very large, so both parts stay short. */
  headlineLead: 60,
  headlineAccent: 40,
  pills: 6,
  pill: 32,
  intro: 400,
  aboutLead: 300,
  aboutSections: 6,
  heading: 60,
  body: 1500,
} as const;

/** A Discord invite: `https://discord.gg/<code>` or `https://discord.com/invite/<code>`. */
export const DISCORD_INVITE_PATTERN =
  /^https:\/\/(discord\.gg|discord\.com\/invite)\/[A-Za-z0-9-]+$/;

/** What `guild-profile-get` answers: the guild's own words on the public pages. */
export interface GuildProfile {
  /** The visitor hero's title. Profiles saved before it existed read as the starter headline. */
  headline: ProfileHeadline;
  /** Short facts under the hero for visitors: ruleset, raid nights, style. */
  pills: string[];
  /** The hero's paragraph for everyone. */
  intro: string;
  /**
   * Not shown anywhere: the About page dropped its opening line and the home page its About block.
   * Kept so `guild-profile-set` keeps its contract.
   */
  aboutLead: string;
  aboutSections: AboutSection[];
  /** The public Discord invite, or null: "Join the Discord" then points at recruiting. */
  discordInvite: string | null;
  /** Where to write about privacy or the terms, or null: the legal pages say to ask in Discord. */
  contactEmail: string | null;
  /** Epoch ms of the last `guild-profile-set`, or null while it shows the starter text. */
  updatedAt: number | null;
}

/**
 * What the site says until an officer saves the profile: the hero copy the site shipped with,
 * and an About page in the guild's own terms (who we are, raid schedule, loot).
 * The raid schedule is copy because `schedule-list` is members-only and the About page is public.
 */
export const STARTER_PROFILE: GuildProfile = {
  headline: { lead: 'Forming for', accent: 'Forever.' },
  pills: ['Normal ruleset', 'Tue + Wed · 8–11 pm CT', 'Semi-hardcore', 'Raiding since Vanilla'],
  intro:
    'We raid two nights a week, clear all the content on a good timeline, and keep the game ' +
    'from becoming another job.',
  aboutLead:
    'We go back to Vanilla. Somewhere in there we ran a Retail guild that cleared Cutting Edge ' +
    'every season from TBC through Shadowlands, and a Classic guild that speedran competitively ' +
    'from launch into Wrath.',
  aboutSections: [
    {
      heading: 'Who we are',
      body:
        'We go back to Vanilla. We ran a Retail guild that cleared Cutting Edge every season ' +
        'from TBC through Shadowlands, and a Classic guild that speedran competitively from ' +
        "launch into Wrath.\n\nWe can still play at that level. We don't want to live there " +
        'anymore — we want an efficient use of game time that clears all the content on an ' +
        'expeditious timeline, while we actually enjoy the community and the game along the way.',
    },
    {
      heading: 'Raid Schedule',
      body: 'Tuesday and Wednesday, 8 to 11 pm Central.',
    },
    {
      heading: 'Loot',
      body:
        "A BIS roll means an item is best in slot for your main spec, and it's the one you want in that slot for the rest of the raid tier. BIS rolls win over everything else, but you only get one win per slot each raid tier, so save it for the right item.\n\n" +
        "Officers import every roll and award after raid. Raiders can check them, and everyone's used BIS slots, in the [loot log](https://vintageguild.gg/loot).\n\n" +
        'Officers reserve the right to loot council specific items, especially legendaries, and anything to help balance loot distribution.\n\n' +
        '**How to roll**\n\n' +
        "We use the [Gargul](https://www.curseforge.com/wow/addons/gargul) addon to hand out loot. It's optional for raiders, but we recommend it because it makes rolling easier.\n\n" +
        '- **BIS:** `/roll 101`\n' +
        '- **Mainspec:** `/roll 100`\n' +
        '- **Offspec:** `/roll 99`\n\n' +
        'Any BIS roll beats any mainspec roll, and any mainspec roll beats any offspec roll.\n\n' +
        '**One BIS win per slot each raid tier**\n\n' +
        "- You win a helm with BIS. **You can't roll BIS on helms again this raid tier.**\n" +
        '- You roll BIS on a chest and lose. Your chest slot is still open, so you can roll BIS on the next one.\n' +
        '- Rings and trinkets get two BIS wins each.\n' +
        '- A two-hander uses both your main hand and off hand.\n\n' +
        '**Who can roll BIS**\n\n' +
        "- Trials can't roll BIS until their trial is complete.\n" +
        "- Flex raiders can't roll BIS unless they've raided with us in 2 of the last 4 weeks.",
    },
  ],
  discordInvite: null,
  contactEmail: null,
  updatedAt: null,
};

export const SITE_COMMANDS = [
  'recruiting-get',
  'recruiting-set',
  'guild-profile-get',
  'guild-profile-set',
  'guild-theme-get',
  'guild-theme-set',
] as const;
export type SiteCommandName = (typeof SITE_COMMANDS)[number];

export * from './theme';
