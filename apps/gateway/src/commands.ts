// The slash commands the gateway answers. The register script sends these definitions to
// Discord, and the interaction handler routes on the same names, so they cannot drift apart.
// apps/api imports this file too (`@vintage/gateway/commands`) to build Random's help pages in
// Convex, so it stays pure data: discord-kit, guild-kit's brand and pure libs only, no Node or
// Vercel imports. The names a member reads (the command itself, the bot's and guild's names in a
// few descriptions) come from a `GuildBrand`, and the class choices from the deployment's game:
// `RANDOM_COMMAND` is Vintage's, and the register script builds the deployment's own with
// `slashCommandsFor(brandFromEnv(process.env), flavor)`.
import { type ApplicationCommand, ApplicationCommandOptionType } from '@vintage/discord-kit';
import { featureOn } from '@vintage/features';
import { DEFAULT_BRAND, type GuildBrand } from '@vintage/guild-kit';
import {
  classLabel,
  DEFAULT_GAME_FLAVOR,
  DIFFICULTY_LABELS,
  flavorData,
  type GameFlavor,
  RAID_DIFFICULTIES,
} from '@vintage/wow-data';

const T = ApplicationCommandOptionType;

/** Whether Polls are on (`@vintage/features`). */
const POLLS_ON = featureOn('polls');

/**
 * `/vintage <group> help`: that group's help page. Convex renders it for the reader's rank from
 * these same definitions (apps/api/src/help.ts).
 */
const GROUP_HELP = {
  type: T.SUB_COMMAND,
  name: 'help',
  description: 'How these commands work, for your rank',
} as const;

/** `/vintage poll create`: Discord checks the option types and ranges; poll-create checks the rest. */
const POLL_GROUP = {
  type: T.SUB_COMMAND_GROUP,
  name: 'poll',
  description: 'Guild polls',
  options: [
    GROUP_HELP,
    {
      type: T.SUB_COMMAND,
      name: 'create',
      description: 'Post a poll in this channel',
      options: [
        {
          type: T.STRING,
          name: 'question',
          description: 'What are you asking?',
          required: true,
          max_length: 300,
        },
        {
          type: T.STRING,
          name: 'options',
          description: '2–25 answers, separated by ; (e.g. Tuesday; Thursday; Friday)',
          required: true,
          max_length: 1000,
        },
        {
          type: T.INTEGER,
          name: 'hours',
          description: 'How long it stays open (default 24)',
          min_value: 1,
          max_value: 768,
        },
        {
          type: T.STRING,
          name: 'method',
          description: 'How people answer (default: pick one)',
          choices: [
            { name: 'Pick one', value: 'single' },
            { name: 'Pick any', value: 'multi' },
            { name: 'Rank them (on the website)', value: 'ranked' },
          ],
        },
        {
          type: T.INTEGER,
          name: 'max_choices',
          description: 'Pick any: the most options one person may pick',
          min_value: 1,
          max_value: 25,
        },
        {
          type: T.STRING,
          name: 'audience',
          description: 'Who may vote (default: raiders and up)',
          choices: [
            { name: 'Raiders and up', value: 'raider' },
            { name: 'Recruits and up (raid leaders)', value: 'recruit' },
            { name: 'Members and up (raid leaders)', value: 'member' },
            { name: 'Raid leaders and officers', value: 'leader' },
            { name: 'Officers', value: 'officer' },
          ],
        },
        {
          type: T.BOOLEAN,
          name: 'anonymous',
          description: 'Hide who voted for what, from everyone',
        },
        {
          type: T.STRING,
          name: 'results',
          description: 'When results show (default: live)',
          choices: [
            { name: 'Live', value: 'live' },
            { name: 'When it closes', value: 'after-close' },
            { name: 'Officers only', value: 'officers' },
          ],
        },
      ],
    },
  ],
};

const EVENT_NAME = {
  type: T.STRING,
  name: 'name',
  description: 'The event’s name, e.g. Onyxia run or Westfall levelling',
  max_length: 60,
};

const DIFFICULTY_CHOICES = RAID_DIFFICULTIES.map((d) => ({
  name: DIFFICULTY_LABELS[d],
  value: d,
}));
/**
 * The optional options both event subcommands share. Instance and size are optional here only
 * because kind `other` may leave them out (an open levelling group): raid-create and
 * raid-night-poll still require them for the other kinds, and the reply says so. Retail adds
 * Mythic+ to `kind`, plus `difficulty` (raids) and `keystone` (Mythic+).
 */
function eventExtras(flavor: GameFlavor) {
  const retail = flavor === 'retail';
  return [
    {
      type: T.STRING,
      name: 'instance',
      description:
        'Where, e.g. Onyxia’s Lair (needed except for kind other: Westfall, levels 10–20)',
      max_length: 60,
    },
    {
      // Not a fixed choice: the command checks it per kind (Forever: raid 10/20/40; retail: raid
      // 10–30 / Mythic 20; dungeon/M+ 5; BG 10/15/40; other 1–40 or none for open).
      type: T.INTEGER,
      name: 'size',
      description: retail
        ? 'Players: raid 10–30 (Mythic 20), dungeon/M+ 5, BG 10/15/40; other 1–40, or none for open'
        : 'Players: raid 10/20/40, dungeon 5, BG 10/15/40; other 1–40, or none for open',
      min_value: 1,
      max_value: 40,
    },
    {
      type: T.STRING,
      name: 'kind',
      description: 'What kind of event (default raid)',
      choices: [
        { name: 'Raid', value: 'raid' },
        { name: 'Dungeon', value: 'dungeon' },
        ...(retail ? [{ name: 'Mythic+', value: 'mythic-plus' }] : []),
        { name: 'Battleground', value: 'battleground' },
        { name: 'Other', value: 'other' },
      ],
    },
    ...(retail
      ? [
          {
            type: T.STRING,
            name: 'difficulty',
            description: 'Raid difficulty (raids only)',
            choices: DIFFICULTY_CHOICES,
          },
          {
            type: T.INTEGER,
            name: 'keystone',
            description: 'Mythic+ keystone level (+2 to +40)',
            min_value: 2,
            max_value: 40,
          },
        ]
      : []),
    ...(['tanks', 'healers', 'melee', 'ranged'] as const).map((name) => ({
      type: T.INTEGER,
      name,
      description: `How many ${name} (default: the kind’s usual comp)`,
      min_value: 0,
      max_value: 40,
    })),
    {
      type: T.BOOLEAN,
      name: 'open',
      description: 'Open to pugs (Friends and Members can sign up)',
    },
    {
      type: T.NUMBER,
      name: 'hours',
      description: 'How long it runs, in hours (default 3)',
      min_value: 0.5,
      max_value: 8,
    },
  ];
}

/**
 * `/vintage event create`, `/vintage event pick-night` (#151; `/vintage raid` until then), and
 * `/vintage event check-export`: raid-create, raid-night-poll, and raid-export-check, run as the raid
 * leader who asked, for a raid, dungeon,
 * battleground, or other event. Times are typed in the guild's clock (`2026-11-10 20:00`, or
 * `2026-11-10 8pm`) and echoed back as Discord timestamps, so mistakes show at once.
 */
function eventGroup(flavor: GameFlavor) {
  const extras = eventExtras(flavor);
  const options = [
    GROUP_HELP,
    {
      type: T.SUB_COMMAND,
      name: 'create',
      // Every option is optional: without a name or a start the New event form opens
      // (apps/api/src/discord-event-form.ts), prefilled with whatever was typed.
      description: 'Make a one-off event, open for signups (leave out name or start for a form)',
      options: [
        EVENT_NAME,
        {
          type: T.STRING,
          name: 'start',
          description: 'When, in the guild’s clock: 2026-11-10 20:00 (or 8pm)',
          max_length: 40,
        },
        ...extras,
      ],
    },
    ...(POLLS_ON
      ? [
          {
            type: T.SUB_COMMAND,
            name: 'pick-night',
            // Every option is optional: without a name or times the Pick-night form opens
            // (apps/api/src/discord-pick-night-form.ts), prefilled with whatever was typed.
            description:
              'Let people vote on a start time; the winner becomes the event (leave out name or times for a form)',
            options: [
              EVENT_NAME,
              {
                type: T.STRING,
                name: 'times',
                description:
                  '2–10 start times, separated by ; (2026-11-10 20:00; 2026-11-12 20:00)',
                max_length: 400,
              },
              ...extras,
              {
                type: T.INTEGER,
                name: 'vote_hours',
                description: 'How long voting stays open (default 24)',
                min_value: 1,
                max_value: 168,
              },
              {
                type: T.INTEGER,
                name: 'quorum',
                description: 'Fewest ballots for the result to count',
                min_value: 1,
                max_value: 40,
              },
            ],
          },
        ]
      : []),
    {
      type: T.SUB_COMMAND,
      name: 'check-export',
      description:
        'Read a raid export from the Vintage addon and match it to the raid (records nothing)',
      options: [
        {
          type: T.STRING,
          name: 'export',
          description: 'The export string from the addon, starting with !VIN:',
          required: true,
          // Discord's most for a string option; a 40-player night with 40 drops is about 3,000.
          max_length: 6000,
        },
        {
          type: T.STRING,
          name: 'event',
          description: 'The raid to check it against, when the export doesn’t name one',
          max_length: 100,
          autocomplete: true,
        },
      ],
    },
  ];
  return {
    type: T.SUB_COMMAND_GROUP,
    name: 'event',
    description: 'Raids, dungeons, battlegrounds, and other events (raid leaders and officers)',
    options,
  };
}

const EVENT_GROUP = eventGroup(DEFAULT_GAME_FLAVOR);

/** One of the guild's schedules, suggested as the leader types (autocomplete). */
const SCHEDULE_PICK = {
  type: T.STRING,
  name: 'schedule',
  description: 'Pick a schedule from the suggestions',
  required: true,
  max_length: 100,
  autocomplete: true,
};

/**
 * `/vintage schedule …` (raid-scheduling.plan.md §2): create, list, edit, and delete recurring
 * raid schedules from Discord. Create and edit use a 2-stage modal + preview
 * form; delete previews (what it would cancel) with a Yes/No confirm, like the Manage button's
 * Cancel event.
 */
const SCHEDULE_GROUP = {
  type: T.SUB_COMMAND_GROUP,
  name: 'schedule',
  description: 'Recurring raid schedules (raid leaders and officers)',
  options: [
    GROUP_HELP,
    {
      type: T.SUB_COMMAND,
      name: 'create',
      description: 'Set up a recurring raid schedule (opens a form)',
    },
    {
      type: T.SUB_COMMAND,
      name: 'list',
      description: 'Show every schedule, its nights, time, and next raid',
    },
    {
      type: T.SUB_COMMAND,
      name: 'edit',
      description: 'Edit a schedule’s nights, time, size, or comp (opens a form)',
      options: [SCHEDULE_PICK],
    },
    {
      type: T.SUB_COMMAND,
      name: 'delete',
      description: 'Delete a schedule for good; cancels its upcoming raids',
      options: [
        SCHEDULE_PICK,
        {
          type: T.BOOLEAN,
          name: 'delete_past_raids',
          description: 'Also delete its past raids, instead of keeping them for history',
        },
      ],
    },
  ],
};

/**
 * The class choices for a flavor's game: 9 for WoW: Forever, 13 for retail (Discord allows 25).
 * Registered per deployment, so a Forever guild never offers a death knight.
 */
export const classChoices = (flavor: GameFlavor) =>
  flavorData(flavor).classNames.map((c) => ({ name: classLabel(c), value: c }));

/**
 * Supported professions for a flavor's game: 12 for WoW: Forever, 14 for retail (Discord allows 25).
 * Registered per deployment so the dropdown matches the game's professions (#491).
 */
export const professionChoices = (flavor: GameFlavor) => {
  const { primary, secondary } = flavorData(flavor).professions;
  return [...primary, ...secondary]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ name, value: name }));
};

/** One of the member's own characters, suggested as they type (autocomplete, #149). */
const ownCharacterOption = (flavor: GameFlavor) => ({
  type: T.STRING,
  name: 'name',
  description: 'One of your characters',
  required: true,
  // Retail autocomplete values carry `Name-Realm` (up to 61 chars), or a character id.
  max_length: flavor === 'retail' ? 64 : 25,
  autocomplete: true,
});

/** Retail-only realm option for `character add`. */
const CHARACTER_ADD_REALM = {
  type: T.STRING,
  name: 'realm',
  description: 'Its realm, e.g. Area 52 (default: the guild’s realm)',
  max_length: 48,
};

/** Retail-only realm option to disambiguate same-named characters on `main` / `remove`. */
const CHARACTER_PICK_REALM = {
  type: T.STRING,
  name: 'realm',
  description: 'Its realm, when you have more than one character with that name',
  max_length: 48,
};

/**
 * `/vintage character …` (#149): character-add, character-list, character-update and
 * character-remove, run as the member. `spec` and `name` are autocompleted in Convex (spec by
 * the chosen class, names from the member's own characters); the commands still check what's
 * typed, since a member can ignore the suggestions. On retail, `add`, `main`, and `remove` also
 * carry an optional `realm` option.
 */
const characterGroup = (flavor: GameFlavor) => {
  const retail = flavor === 'retail';
  const ownCharacter = ownCharacterOption(flavor);
  const pickOptions = retail ? [ownCharacter, CHARACTER_PICK_REALM] : [ownCharacter];
  return {
    type: T.SUB_COMMAND_GROUP,
    name: 'character',
    description: 'Your characters: add, list, set your main, remove',
    options: [
      GROUP_HELP,
      {
        type: T.SUB_COMMAND,
        name: 'add',
        description: 'Register one of your characters',
        options: [
          {
            type: T.STRING,
            name: 'name',
            description: retail
              ? 'The character’s name, e.g. Thrall'
              : 'The character’s name, e.g. Aeryn or Bloodfen Il',
            required: true,
            max_length: 25,
          },
          {
            type: T.STRING,
            name: 'class',
            description: 'Its class',
            required: true,
            choices: classChoices(flavor),
          },
          {
            type: T.STRING,
            name: 'spec',
            description: 'Its spec, e.g. restoration (suggested for the class)',
            required: true,
            max_length: 40,
            autocomplete: true,
          },
          ...(retail ? [CHARACTER_ADD_REALM] : []),
          {
            type: T.STRING,
            name: 'role',
            description: 'Main raid role (default: guessed from the spec)',
            choices: [
              { name: 'Tank', value: 'tank' },
              { name: 'Healer', value: 'healer' },
              { name: 'Melee DPS', value: 'melee' },
              { name: 'Ranged DPS', value: 'ranged' },
            ],
          },
          {
            type: T.STRING,
            name: 'also',
            description:
              'Other roles it can play, e.g. "tank, melee" (only roles its class can play)',
            max_length: 40,
          },
          {
            type: T.BOOLEAN,
            name: 'main',
            description: 'Make it your main (your first character always is)',
          },
        ],
      },
      {
        type: T.SUB_COMMAND,
        name: 'list',
        description: 'Your characters, main first',
      },
      {
        type: T.SUB_COMMAND,
        name: 'main',
        description: 'Make one of your characters your main',
        options: pickOptions,
      },
      {
        type: T.SUB_COMMAND,
        name: 'remove',
        description: 'Remove one of your characters (asks you to confirm)',
        options: pickOptions,
      },
    ],
  };
};

/**
 * `/vintage absence …` (absences.plan.md §5): date-range absences and weekly absent/late nights.
 */
const ABSENCE_GROUP = {
  type: T.SUB_COMMAND_GROUP,
  name: 'absence',
  description: 'Mark yourself absent for a stretch of days or set weekly nights',
  options: [
    GROUP_HELP,
    {
      type: T.SUB_COMMAND,
      name: 'add',
      description: 'Mark yourself absent for one or more days (leave out from for a form)',
      options: [
        {
          type: T.STRING,
          name: 'from',
          description: 'First day out, YYYY-MM-DD (in the guild’s clock)',
          max_length: 10,
        },
        {
          type: T.STRING,
          name: 'to',
          description: 'Last day out, YYYY-MM-DD (default: same as from)',
          max_length: 10,
        },
        {
          type: T.STRING,
          name: 'reason',
          description: 'Optional reason (officers and raid leaders only)',
          max_length: 200,
        },
        {
          type: T.USER,
          name: 'member',
          description: 'Mark another guild member absent (raid leaders and officers)',
        },
      ],
    },
    {
      type: T.SUB_COMMAND,
      name: 'weekly',
      description: 'Set weekly absent or late raid nights (opens a form)',
    },
    {
      type: T.SUB_COMMAND,
      name: 'list',
      description: 'Show your active absences and weekly nights',
    },
    {
      type: T.SUB_COMMAND,
      name: 'remove',
      description: 'Remove one of your active absences',
      options: [
        {
          type: T.STRING,
          name: 'absence',
          description: 'The absence to remove',
          required: true,
          max_length: 100,
          autocomplete: true,
        },
      ],
    },
  ],
};

/** `/vintage ask`: a question for the guild agent (#18); the answer arrives privately. */
const ASK = {
  type: T.SUB_COMMAND,
  name: 'ask',
  description: 'Ask Random about raids, signups, the roster, polls, or recruiting',
  options: [
    {
      type: T.STRING,
      name: 'question',
      description: 'Your question, in plain words',
      required: true,
      max_length: 2000,
    },
  ],
};

/** `/vintage apply`: the short answers here, the long ones in a modal (#135). */
const apply = (flavor: GameFlavor) => ({
  type: T.SUB_COMMAND,
  name: 'apply',
  description: 'Apply to raid with Vintage',
  options: [
    {
      type: T.STRING,
      name: 'character',
      description: 'Your character name',
      required: true,
      max_length: 12,
    },
    {
      type: T.STRING,
      name: 'class',
      description: 'Your class',
      required: true,
      choices: classChoices(flavor),
    },
    {
      type: T.STRING,
      name: 'spec',
      description: 'Your spec, e.g. restoration',
      required: true,
      max_length: 40,
    },
    {
      type: T.STRING,
      name: 'role',
      description: 'Core raider, or flex when there is room',
      choices: [
        { name: 'Raider', value: 'raider' },
        { name: 'Flex raider', value: 'flex-raider' },
      ],
    },
  ],
});

/** `/vintage recruiting`: the open needs; leaders and officers post it to the channel. */
const RECRUITING = {
  type: T.SUB_COMMAND,
  name: 'recruiting',
  description: 'Show who Vintage is recruiting',
};

/** `/vintage recipe-finder`: public channel lookup of guild recipe makers by profession (#491). */
const recipeFinder = (flavor: GameFlavor) => ({
  type: T.SUB_COMMAND,
  name: 'recipe-finder',
  description: 'Find guild members who can craft one or more recipes for a profession',
  options: [
    {
      type: T.STRING,
      name: 'profession',
      description: 'Choose a profession',
      required: true,
      choices: professionChoices(flavor),
    },
    {
      type: T.STRING,
      name: 'recipes',
      description: 'One or more recipe names, separated by commas (autocomplete up to 100 chars)',
      required: true,
      max_length: 400,
      autocomplete: true,
    },
  ],
});

/** `/vintage roster audit`: compare Discord roles against the synced in-game guild roster (#353). */
const ROSTER_GROUP = {
  type: T.SUB_COMMAND_GROUP,
  name: 'roster',
  description: 'Guild roster audits',
  options: [
    GROUP_HELP,
    {
      type: T.SUB_COMMAND,
      name: 'audit',
      description: 'Compare Discord roles against the in-game guild roster (officers)',
      options: [
        {
          type: T.STRING,
          name: 'section',
          description: 'What to show (default: mismatches and summary counts)',
          choices: [
            { name: 'Summary & mismatches', value: 'mismatches' },
            { name: 'Unlinked / missing', value: 'unlinked' },
            { name: 'Left Discord, still in-game', value: 'departed' },
            { name: 'Everything', value: 'all' },
          ],
        },
      ],
    },
  ],
};

/**
 * `/vintage help`: what Random does, for the reader's rank, or one topic's page. The topic values
 * match HELP_TOPICS in apps/api/src/help-topics.ts; a test there checks they stay the same.
 */
const HELP = {
  type: T.SUB_COMMAND,
  name: 'help',
  description: 'What Random can do for you, and how',
  options: [
    {
      type: T.STRING,
      name: 'topic',
      description: 'One topic in detail',
      choices: [
        { name: 'Events', value: 'events' },
        { name: 'Schedules', value: 'schedules' },
        { name: 'Raid exports', value: 'exports' },
        { name: 'Signups', value: 'signups' },
        { name: 'Absences', value: 'absences' },
        { name: 'Characters', value: 'characters' },
        ...(POLLS_ON ? [{ name: 'Polls', value: 'polls' }] : []),
        { name: 'Ask Random', value: 'ask' },
        { name: 'Recruiting', value: 'recruiting' },
        { name: 'Recipes', value: 'recipes' },
        { name: 'Roster', value: 'roster' },
      ],
    },
  ],
};

/**
 * With Polls off (`@vintage/features`), `/vintage poll` and `/vintage event pick-night` aren't
 * registered, so Discord doesn't offer them.
 */
const CHARACTER_GROUP = characterGroup(DEFAULT_GAME_FLAVOR);
const APPLY = apply(DEFAULT_GAME_FLAVOR);
const RECIPE_FINDER = recipeFinder(DEFAULT_GAME_FLAVOR);

/** The names a member reads in the command definitions. */
export type SlashBrand = Pick<GuildBrand, 'guildName' | 'botName' | 'slashCommand'>;

/**
 * The bot's slash command for a deployment: its name, the descriptions that name the bot or guild,
 * and the classes and event options for its game.
 */
export function slashCommandFor(
  brand: SlashBrand = DEFAULT_BRAND,
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
) {
  const { guildName, botName } = brand;
  return {
    name: brand.slashCommand,
    description: `${guildName} guild tools`,
    contexts: [0],
    options: [
      {
        type: T.SUB_COMMAND,
        name: 'ping',
        description: `Check that ${botName} is answering`,
      },
      {
        ...HELP,
        description: `What ${botName} can do for you, and how`,
        options: HELP.options.map((o) => ({
          ...o,
          choices: o.choices.map((c) => (c.value === 'ask' ? { ...c, name: `Ask ${botName}` } : c)),
        })),
      },
      ...(POLLS_ON ? [POLL_GROUP] : []),
      eventGroup(flavor),
      SCHEDULE_GROUP,
      characterGroup(flavor),
      ABSENCE_GROUP,
      ROSTER_GROUP,
      {
        ...ASK,
        description: `Ask ${botName} about raids, signups, the roster, polls, or recruiting`,
      },
      { ...apply(flavor), description: `Apply to raid with ${guildName}` },
      { ...RECRUITING, description: `Show who ${guildName} is recruiting` },
      recipeFinder(flavor),
    ],
  } satisfies ApplicationCommand;
}

/** Vintage's command (the default brand): the shape help and tests read. */
export const RANDOM_COMMAND = slashCommandFor(DEFAULT_BRAND);

/** Subcommands and groups whose work runs in Convex; the gateway forwards them. */
export const FORWARDED_GROUPS: ReadonlySet<string> = new Set([
  HELP.name,
  POLL_GROUP.name,
  EVENT_GROUP.name,
  SCHEDULE_GROUP.name,
  CHARACTER_GROUP.name,
  ABSENCE_GROUP.name,
  ROSTER_GROUP.name,
  ASK.name,
  APPLY.name,
  RECRUITING.name,
  RECIPE_FINDER.name,
]);

/**
 * Groups and subcommands whose autocomplete interactions the gateway forwards to Convex:
 * `/vintage character` (spec and name, #149), `/vintage event check-export` (the raid),
 * `/vintage schedule` (schedules), `/vintage absence remove`, and `/vintage recipe-finder` (#491).
 */
export const AUTOCOMPLETED_GROUPS: ReadonlySet<string> = new Set([
  CHARACTER_GROUP.name,
  EVENT_GROUP.name,
  SCHEDULE_GROUP.name,
  ABSENCE_GROUP.name,
  RECIPE_FINDER.name,
]);

/** Vintage's `/vintage` for a flavor's game: that game's classes in `character add` and `apply`. */
export function randomCommandFor(flavor: GameFlavor): typeof RANDOM_COMMAND {
  return slashCommandFor(DEFAULT_BRAND, flavor);
}

/** Every command to register, for a flavor's game. */
export const commandsFor = (flavor: GameFlavor): readonly ApplicationCommand[] => [
  randomCommandFor(flavor),
];

export const COMMANDS: readonly ApplicationCommand[] = [RANDOM_COMMAND];

/** Every command the register script sends, for one deployment's brand and game. */
export const slashCommandsFor = (
  brand: SlashBrand,
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
): readonly ApplicationCommand[] => [slashCommandFor(brand, flavor)];
