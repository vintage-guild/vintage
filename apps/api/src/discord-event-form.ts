// The New event form (`/vintage event create` with no name or start). Pure over the same ports as
// discord-events.ts, so Convex (convex/discord.ts) and the JTBD host run the same flow:
//   /vintage event create (bare)   → stage 1 modal `evform:new`: name, kind (radio), where, a date
//                                   (the next 25 days in the guild's clock) and a time (half-hour
//                                   steps, starting on the guild's usual raid time). Options typed
//                                   so far prefill it; size, counts, length, and open ride in its
//                                   custom id (`evform:new:<size>:<t>:<h>:<m>:<r>:<hours>:<open>`).
//   modal  evform:new             → a private preview of the draft, with Set up event, Edit
//                                   details, Open to pugs toggle, Cancel, and a Length select
//   button evform:next            → stage 2 modal `evform:kind:<kind>`, built for the kind: a size
//                                   (radio for the kind's sizes, none for a dungeon's one size, a
//                                   box for Event where empty is open), and the tank, healer,
//                                   melee, and ranged counts (no tanks for battlegrounds)
//   modal  evform:kind:<kind>     → the preview again, with Post event, Edit details, Edit size
//                                   and comp, Open to pugs toggle, Cancel, and the Length select
//   button evform:access          → toggles Open to pugs on the preview
//   select evform:hours           → changes Length (0.5h–8h) on the preview
//   select evform:difficulty      → changes Difficulty (retail raids only) on the preview
//   button evform:edit            → stage 1 again, prefilled
//   button evform:edit-kind       → stage 2 again, prefilled
//   button evform:post            → raid-create as the member, then a tick (afterChange); the
//                                   preview becomes the "Made **X** …" line
//   button evform:cancel          → "Cancelled, nothing was made."
//
// No draft is stored. It rides in the preview's embed footer as base64url JSON (`v4.…`), and
// Discord sends that message back with every click and with a modal opened from it. The draft is
// read as untrusted: a strict schema caps each field at what the form lets a member pick or type,
// the member who opened the form must be the one clicking, and every step re-reads the guild
// clock, re-checks the tier, and re-validates the whole draft against raid-create's own input
// schema. Post event runs raid-create through the registry, which checks the Raid Leader tier and
// every rule again; the preview's checks only say early what the command would refuse. Older `v1.`
// through `v3.` drafts get a "start again" line instead of an error.
import {
  actionRow,
  ButtonStyle,
  button,
  type Embed,
  embed,
  type Interaction,
  type InteractionResponse,
  InteractionType,
  interactionUser,
  type Label,
  label,
  labelledTextInput,
  type MessageData,
  modal,
  modalSelections,
  modalValues,
  radioGroup,
  reply,
  type SelectOption,
  stringSelect,
  subcommandPath,
  updateMessage,
} from '@vintage/discord-kit';
import { type Caller, tierAllows } from '@vintage/guild-kit';
import { raidsCommands, wallClock } from '@vintage/raids/commands';
import {
  AKind,
  defaultRoleTargets,
  EVENT_KINDS,
  type EventKind,
  hasSplitDpsTargets,
  instanceOptional,
  KEYSTONE_LEVEL_MAX,
  KEYSTONE_LEVEL_MIN,
  KIND_LABELS,
  kindNoun,
  kindSizes,
  kindsFor,
  MAX_EVENT_SIZE,
  RAID_ACCESS,
  type RaidAccess,
  type RaidEvent,
  type RoleTargets,
  sizeFits,
  sizeLabel,
  sizesText,
  totalRoleTargets,
} from '@vintage/raids/contract';
import {
  DIFFICULTY_LABELS,
  isRaidDifficulty,
  RAID_DIFFICULTIES,
  type RaidDifficulty,
} from '@vintage/wow-data';
import { raidDifficultySchema } from '@vintage/wow-data/schemas';
import { z } from 'zod';
import {
  commandOptions,
  discordCaller,
  ephemeral,
  failureText,
  type OptionValues,
  slashCommand,
} from './discord-common';
import {
  DEFAULT_RAID_HOURS,
  EVENT_GROUP,
  type EventPorts,
  type GuildClock,
  guildClock,
  guildTimeZone,
  madeText,
  NEEDS_LEADER,
  parseLocalTime,
  rolesText,
  roleTargetsFrom,
  when,
} from './discord-events';
import { gameFlavor } from './game-flavor';

/** Every custom id the form uses starts with this. */
export const FORM_PREFIX = 'evform';
export const FORM_IDS = {
  details: `${FORM_PREFIX}:new`,
  kind: `${FORM_PREFIX}:kind`,
  next: `${FORM_PREFIX}:next`,
  edit: `${FORM_PREFIX}:edit`,
  editKind: `${FORM_PREFIX}:edit-kind`,
  access: `${FORM_PREFIX}:access`,
  hours: `${FORM_PREFIX}:hours`,
  difficulty: `${FORM_PREFIX}:difficulty`,
  post: `${FORM_PREFIX}:post`,
  cancel: `${FORM_PREFIX}:cancel`,
} as const;

export const POST_LABEL = 'Post event';
export const SET_UP_LABEL = 'Set up event';
export const CANCELLED = 'Cancelled, nothing was made.';
export const OLD_DRAFT = () =>
  `That draft is from an older version; run \`/${slashCommand()} event create\` again. Nothing was made.`;
/** Before the draft in the footer, so a reader finds it and nothing else. */
const DRAFT_TAG = 'v4.';

/** How many days the date picker offers, today first (Discord shows at most 25 options). */
export const DATE_DAYS = 25;
const MAX_OPTIONS = 25;

/** The most each box takes; the draft schema caps each field at the same, so it holds no more. */
const MAX = { name: 60, where: 60, hours: 4, count: 2 } as const;

const COUNTS = ['tanks', 'healers', 'melee', 'ranged'] as const;
type Count = (typeof COUNTS)[number];
const COUNT_LABELS: Record<Count, string> = {
  tanks: 'Tanks',
  healers: 'Healers',
  melee: 'Melee',
  ranged: 'Ranged',
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A day that exists: `2026-02-30` has the shape but isn't one. */
const isRealDate = (iso: string) => {
  const at = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === iso;
};

/**
 * What the member picked and typed so far, exactly as given: every step reads it again, so a
 * field the member gets wrong stays visible (and fixable) instead of being dropped.
 */
const draftSchema = z
  .object({
    /** The Discord user who opened the form; only they may go on with it. */
    user: z.string().min(1).max(32),
    name: z.string().max(MAX.name),
    kind: z.enum(EVENT_KINDS),
    /** Guild raid or open to pugs (Friends and Members can sign up). */
    access: z.enum(RAID_ACCESS),
    where: z.string().max(MAX.where),
    /** The day, in the guild's clock: `2026-11-04`. */
    date: z.string().regex(ISO_DATE).refine(isRealDate),
    /** The start, in the guild's clock: `20:00`. */
    time: z.string().regex(HH_MM),
    hours: z.string().max(MAX.hours),
    /** Empty: the kind's usual size, or open for Event. */
    size: z.string().max(MAX.count),
    /** Empty: the kind's usual count for the size (melee/ranged blank keeps combined DPS). */
    tanks: z.string().max(MAX.count),
    healers: z.string().max(MAX.count),
    melee: z.string().max(MAX.count),
    ranged: z.string().max(MAX.count),
    /** A retail raid's difficulty, or empty for none. */
    difficulty: z.union([raidDifficultySchema, z.literal('')]),
    /** A Mythic+ run's keystone level as typed, or empty for none. */
    keystone: z.string().max(MAX.count),
    /** 1 until the size and comp step has been submitted. */
    step: z.union([z.literal(1), z.literal(2)]),
  })
  .strict();
export type Draft = z.infer<typeof draftSchema>;

// ── The draft in the message ─────────────────────────────────────────────────────────────────

const toBase64Url = (text: string) => {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromBase64Url = (text: string) => {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
};

export const encodeDraft = (draft: Draft) => `${DRAFT_TAG}${toBase64Url(JSON.stringify(draft))}`;

/** The draft a footer carries, or null when it carries none or anything that isn't one. */
export function decodeDraft(footer: string | undefined): Draft | null {
  const match = /(?:^|\s)v4\.([A-Za-z0-9_-]{1,1500})$/.exec(footer ?? '');
  if (!match) return null;
  try {
    const parsed = draftSchema.safeParse(JSON.parse(fromBase64Url(match[1]!)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** A footer from an earlier version (`v1.`–`v3.`): a preview posted before the schema changed. */
export const isOldDraft = (footer: string | undefined) =>
  /(?:^|\s)v[123]\.[A-Za-z0-9_-]{1,1500}$/.test(footer ?? '');

const footerOf = (interaction: Interaction) => interaction.message?.embeds?.[0]?.footer?.text;

/** The draft on the message a click or modal came from. */
const draftOf = (interaction: Interaction) => decodeDraft(footerOf(interaction));

// ── Dates and times in the guild's clock ─────────────────────────────────────────────────────

const DAY = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  weekday: 'short',
  month: 'short',
  day: 'numeric',
});
const DAY_WITH_YEAR = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

const utcDay = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** "Tue, Nov 4" (with the year when it isn't `year`). */
export const dayText = (iso: string, year?: number) => {
  const at = utcDay(iso);
  return (year === undefined || at.getUTCFullYear() === year ? DAY : DAY_WITH_YEAR).format(at);
};

/** "8:00 PM" for `20:00`. */
export const timeText = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

/** "New York" for `America/New_York`: the city a zone is named for. */
export const zoneCity = (zone: string) => zone.split('/').pop()!.replace(/_/g, ' ');

/** Today and the days after it in the guild's clock, as ISO dates. */
function windowDates(zone: string, now: number): string[] {
  const today = wallClock(now, zone);
  return Array.from({ length: DATE_DAYS }, (_, i) =>
    new Date(Date.UTC(today.year, today.month - 1, today.day + i)).toISOString().slice(0, 10),
  );
}

/**
 * The date picker: the next 25 days in the guild's clock, "Today" and "Tomorrow" first. A
 * picked date outside them (a `start:` typed weeks ahead, or a draft gone stale) leads the list,
 * picked, so it isn't lost; the window gives up its last day to keep 25.
 */
export function dateOptions(zone: string, now: number, picked?: string): SelectOption[] {
  const days = windowDates(zone, now);
  const year = utcDay(days[0]!).getUTCFullYear();
  const shown: SelectOption[] = days.map((iso, i) => ({
    label: i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : dayText(iso),
    value: iso,
    ...(i < 2 ? { description: dayText(iso) } : {}),
    ...(iso === picked ? { default: true } : {}),
  }));
  if (!picked || days.includes(picked) || !isRealDate(picked)) return shown;
  const outside = { label: dayText(picked, year), value: picked, default: true };
  return [
    { ...outside, description: 'Outside the next 25 days' },
    ...shown.slice(0, MAX_OPTIONS - 1),
  ];
}

const hhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Every half hour from noon to 11:30 PM: when guild events start. */
const TIME_GRID = Array.from({ length: 24 }, (_, i) => hhmm(12 * 60 + i * 30));

/**
 * The time picker: half-hour steps from 12:00 PM to 11:30 PM, picked on `picked` or else the
 * guild's usual time. Either one off that grid is added in its place, and the earliest steps
 * give way to keep 25.
 */
export function timeOptions(usual: string, picked?: string): SelectOption[] {
  const chosen = picked && HH_MM.test(picked) ? picked : usual;
  const extras = [...new Set([usual, chosen])].filter(
    (t) => HH_MM.test(t) && !TIME_GRID.includes(t),
  );
  const grid = TIME_GRID.slice(Math.max(0, TIME_GRID.length + extras.length - MAX_OPTIONS));
  return [...grid, ...extras].sort().map((t) => ({
    label: timeText(t),
    value: t,
    ...(t === usual ? { description: 'The guild’s usual start' } : {}),
    ...(t === chosen ? { default: true } : {}),
  }));
}

/** A typed `start:` as the date and time the pickers hold; empty when it can't be read. */
function pickedFrom(start: string, zone: string): Pick<Draft, 'date' | 'time'> | null {
  const at = parseLocalTime(start, zone);
  if (at === null) return null;
  const w = wallClock(at, zone);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${w.year}-${pad(w.month)}-${pad(w.day)}`,
    time: `${pad(w.hour)}:${pad(w.minute)}`,
  };
}

// ── Reading the draft ────────────────────────────────────────────────────────────────────────

/** The size picked when none was: 40 on Forever, 20 on retail raids, else the kind's first. */
export function usualSize(
  kind: EventKind,
  difficulty: RaidDifficulty | null = null,
): number | null {
  if (kind === 'other') return null;
  const flavor = gameFlavor();
  if (sizeFits(kind, 40, flavor, difficulty)) return 40;
  if (kind === 'raid' && sizeFits(kind, 20, flavor, difficulty)) return 20;
  return kindSizes(kind, flavor, difficulty)[0]!;
}

const isWhole = (s: string) => /^\d{1,2}$/.test(s);

/** The raid's difficulty when it applies (retail raids only); null otherwise. */
export function difficultyOf(draft: Pick<Draft, 'kind' | 'difficulty'>): RaidDifficulty | null {
  return gameFlavor() === 'retail' && draft.kind === 'raid' && isRaidDifficulty(draft.difficulty)
    ? draft.difficulty
    : null;
}

/** The Mythic+ keystone level as typed: null when empty/other kind, NaN when unreadable. */
export function keystoneOf(draft: Pick<Draft, 'kind' | 'keystone'>): number | null {
  if (gameFlavor() !== 'retail' || draft.kind !== 'mythic-plus') return null;
  const typed = draft.keystone.trim();
  if (!typed) return null;
  return isWhole(typed) ? Number(typed) : Number.NaN;
}

/** The size the draft says: null is open (Event only), NaN is something unreadable. */
export function sizeOf(draft: Pick<Draft, 'kind' | 'size' | 'difficulty'>): number | null {
  const typed = draft.size.trim();
  if (!typed) return usualSize(draft.kind, difficultyOf(draft));
  return isWhole(typed) ? Number(typed) : Number.NaN;
}

/** The counts typed, as the slash command's options (numbers, or left out). */
function countValues(draft: Draft, size: number | null): OptionValues {
  const values: OptionValues = {};
  if (size !== null) values.size = size;
  for (const c of COUNTS) {
    const typed = draft[c].trim();
    if (isWhole(typed)) values[c] = Number(typed);
  }
  return values;
}

/** The targets the event would play to: the counts typed, filled in from the kind's usual comp. */
function targetsOfDraft(draft: Draft, size: number | null): RoleTargets {
  const diff = difficultyOf(draft);
  const usual = defaultRoleTargets(draft.kind, size, gameFlavor(), diff);
  return roleTargetsFrom(countValues(draft, size), draft.kind, diff) ?? usual;
}

const sameTargets = (a: RoleTargets, b: RoleTargets) => {
  if (a.tank !== b.tank || a.healer !== b.healer) return false;
  if (hasSplitDpsTargets(a) && hasSplitDpsTargets(b)) {
    return a.melee === b.melee && a.ranged === b.ranged;
  }
  return !hasSplitDpsTargets(a) && !hasSplitDpsTargets(b) && a.dps === b.dps;
};

/** Length in hours: "3", "2.5", "3h". Empty is the usual 3. */
function minutesOf(draft: Pick<Draft, 'hours'>): number | null {
  const typed = draft.hours.trim().toLowerCase().replace(/\s*h$/, '');
  if (!typed) return DEFAULT_RAID_HOURS * 60;
  if (!/^\d+(\.\d+)?$/.test(typed)) return null;
  const minutes = Math.round(Number(typed) * 60);
  return minutes >= 30 && minutes <= 8 * 60 ? minutes : null;
}

/** Half-hour lengths from 30 minutes to 8 hours (16 options, well under Discord's 25-option cap). */
const HOURS_GRID = Array.from({ length: 16 }, (_, i) => (i + 1) * 30);

const hoursValue = (minutes: number) => String(Number((minutes / 60).toFixed(2)));

const hoursText = (minutes: number) => {
  const hours = Number((minutes / 60).toFixed(2));
  return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
};

/**
 * The length picker on the preview: half-hour steps from 0.5h to 8h, picked on the draft's
 * length (default 3h). An off-grid valid length typed via slash option is kept in order.
 */
export function hoursOptions(picked?: string): SelectOption[] {
  const minutes = minutesOf({ hours: picked ?? '' }) ?? DEFAULT_RAID_HOURS * 60;
  const steps = HOURS_GRID.includes(minutes)
    ? HOURS_GRID
    : [...HOURS_GRID, minutes].sort((a, b) => a - b);
  return steps.map((m) => ({
    label: `Length: ${hoursText(m)}`,
    value: hoursValue(m),
    ...(m === minutes ? { default: true } : {}),
  }));
}

/** The difficulty picker on the preview for retail raids (None + the four retail difficulties). */
export function difficultyOptions(picked?: string): SelectOption[] {
  const current = isRaidDifficulty(picked) ? picked : '';
  return [
    { label: 'Difficulty: None', value: 'none', ...(current === '' ? { default: true } : {}) },
    ...RAID_DIFFICULTIES.map((d) => ({
      label: `Difficulty: ${DIFFICULTY_LABELS[d]}`,
      value: d,
      ...(current === d ? { default: true } : {}),
    })),
  ];
}

const RAID_CREATE = raidsCommands.find((c) => c.name === 'raid-create')!;

export interface DraftCheck {
  /** What to fix before posting, in the site form's words; empty when it's ready. */
  problems: string[];
  /** raid-create's input, when nothing is wrong. */
  input: Record<string, unknown> | null;
  startsAt: number | null;
  size: number | null;
  targets: RoleTargets;
  countsTyped: boolean;
  minutes: number | null;
}

/** Stage 1's problems: name, where, and when; and the length, now asked in stage 2. */
function detailsProblems(
  draft: Draft,
  startsAt: number | null,
  minutes: number | null,
  zone: string,
  now: number,
) {
  const problems: string[] = [];
  if (!draft.name.trim()) problems.push(`Give the ${kindNoun(draft.kind)} a name.`);
  if (!draft.where.trim() && !instanceOptional(draft.kind)) {
    problems.push('Say where it runs, like Onyxia’s Lair.');
  }
  if (startsAt === null) {
    // The pickers only offer real days and times, so this is the hour daylight saving skips.
    problems.push(
      `${timeText(draft.time)} on ${dayText(draft.date)} doesn’t exist in the guild’s clock ` +
        `(${zone}): daylight saving skips it. Pick another time.`,
    );
  } else if (startsAt <= now) {
    problems.push('That time has already passed. Pick a future one.');
  }
  if (minutes === null) problems.push('Length is half an hour to 8 hours, like 3 or 2.5.');
  return problems;
}

/** Stage 2's problems: a size the kind takes, keystone bounds, whole counts, and counts that fit. */
export function compProblems(
  draft: Pick<Draft, 'kind' | Count>,
  size: number | null,
  targets: RoleTargets,
  difficulty: RaidDifficulty | null,
  keystone: number | null,
) {
  const problems: string[] = [];
  if (Number.isNaN(size) || !sizeFits(draft.kind, size, gameFlavor(), difficulty)) {
    problems.push(
      draft.kind === 'other'
        ? `An event is 1 to ${MAX_EVENT_SIZE} players, or leave the size empty for an open one.`
        : `${difficulty ? `A ${DIFFICULTY_LABELS[difficulty]} raid` : AKind(draft.kind)} is ${sizesText(draft.kind, gameFlavor(), difficulty)} players.`,
    );
  }
  if (
    keystone !== null &&
    (Number.isNaN(keystone) || keystone < KEYSTONE_LEVEL_MIN || keystone > KEYSTONE_LEVEL_MAX)
  ) {
    problems.push(
      `Keystone level is a whole number from ${KEYSTONE_LEVEL_MIN} to ${KEYSTONE_LEVEL_MAX}.`,
    );
  }
  if (COUNTS.some((c) => draft[c].trim() && !isWhole(draft[c].trim()))) {
    problems.push('Tank, healer, melee, and ranged counts are whole numbers, 0 or more.');
  }
  if (size !== null && !Number.isNaN(size) && totalRoleTargets(targets) > size) {
    problems.push(`The counts add up to more than ${size} players.`);
  }
  return problems;
}

/** raid-create's own schema on the input, as one problem line; null when it parses. */
function schemaProblem(input: Record<string, unknown>, kind: EventKind): string | null {
  const parsed = RAID_CREATE.input.safeParse(input);
  if (parsed.success) return null;
  const first = parsed.error.issues[0];
  const where = first?.path?.length ? `${first.path.join('.')}: ` : '';
  return `That ${kindNoun(kind)} isn’t valid. ${where}${first?.message ?? ''}`.trim();
}

/**
 * Everything raid-create would refuse, said early. The date and time join into one instant with
 * the same guild-clock parsing the typed `start:` uses, so a time daylight saving skips is
 * refused. The kind rules, sizes, and counts come from the same contract helpers the command
 * uses, and a draft that passes them is parsed with raid-create's own input schema, so the
 * preview can't approve what the schema won't.
 */
export function checkDraft(draft: Draft, zone: string, now: number): DraftCheck {
  const startsAt = parseLocalTime(`${draft.date} ${draft.time}`, zone);
  const minutes = minutesOf(draft);
  const difficulty = difficultyOf(draft);
  const typedKeystone = keystoneOf(draft);
  const keystone = typedKeystone === null || Number.isNaN(typedKeystone) ? null : typedKeystone;
  const typedSize = sizeOf(draft);
  const size = Number.isNaN(typedSize) ? null : typedSize;
  const targets = targetsOfDraft(draft, size);
  const countsTyped = !sameTargets(
    targets,
    defaultRoleTargets(draft.kind, size, gameFlavor(), difficulty),
  );
  const base = { startsAt, size, targets, minutes, countsTyped };
  const problems = [
    ...detailsProblems(draft, startsAt, minutes, zone, now),
    ...compProblems(draft, typedSize, targets, difficulty, typedKeystone),
  ];
  if (problems.length > 0) return { ...base, problems, input: null };
  const input = {
    name: draft.name.trim(),
    instance: draft.where.trim(),
    kind: draft.kind,
    ...(draft.access === 'open' ? { access: 'open' as const } : {}),
    size,
    startsAt,
    durationMinutes: minutes,
    ...(difficulty ? { difficulty } : {}),
    ...(keystone !== null ? { keystoneLevel: keystone } : {}),
    ...(countsTyped ? { roleTargets: targets } : {}),
  };
  const refused = schemaProblem(input, draft.kind);
  return refused ? { ...base, problems: [refused], input: null } : { ...base, problems, input };
}

// ── The two forms ────────────────────────────────────────────────────────────────────────────

/** Read per call: the raid line follows the game (src/game-flavor.ts). */
const kindDescriptions = (): Record<EventKind, string> => ({
  raid: `${sizesText('raid', gameFlavor())} players`,
  dungeon: '5 players',
  battleground: '10, 15 or 40 players, no tanks',
  other: 'Any size or open; where is optional',
  'mythic-plus': '5 players, a keystone run',
});

const value = (text: string | undefined) => (text ? { value: text } : {});

/**
 * Stage 1: the name, kind, where, and when (a date and a time in the guild's clock). Submit
 * shows the draft. Five fields, Discord's most for a modal, so the length is asked in stage 2.
 */
export function detailsForm(
  draft: Partial<Draft>,
  clock: GuildClock,
  now: number,
  customId: string = FORM_IDS.details,
): InteractionResponse {
  const kind = draft.kind ?? 'raid';
  const kinds = kindsFor(gameFlavor()).map((k) => ({
    label: KIND_LABELS[k],
    value: k,
    description: kindDescriptions()[k],
    ...(k === kind ? { default: true } : {}),
  }));
  return modal(
    customId,
    'New event',
    label(
      'Name',
      labelledTextInput('name', {
        required: true,
        max_length: MAX.name,
        placeholder: 'Raid night',
        ...value(draft.name),
      }),
      'Submit to set up the event.',
    ),
    label('Kind', radioGroup('kind', kinds)),
    label(
      'Where',
      labelledTextInput('where', {
        required: false,
        max_length: MAX.where,
        placeholder: 'Onyxia’s Lair',
        ...value(draft.where),
      }),
      'Needed except for Event (Westfall, levels 10–20)',
    ),
    label(
      'Date',
      stringSelect('date', dateOptions(clock.zone, now, draft.date), { placeholder: 'Pick a day' }),
      `Further ahead? Type it: /${slashCommand()} event create start:`,
    ),
    label(
      `Time (${zoneCity(clock.zone)})`.slice(0, 45),
      stringSelect('time', timeOptions(clock.time, draft.time)),
      `In the guild’s clock (${clock.zone})`.slice(0, 100),
    ),
  );
}

const HINT_STAGE_2 = 'Submit to preview, then Post event.';

/** A kind with one size (dungeon, Mythic+, or a Mythic raid) asks for none: the title says it. */
export const onlySize = (kind: EventKind, difficulty: RaidDifficulty | null = null) =>
  kind !== 'other' && kindSizes(kind, gameFlavor(), difficulty).length === 1
    ? kindSizes(kind, gameFlavor(), difficulty)[0]!
    : null;

/**
 * The counts the stage 2 form shows: tanks and healers default to the usual comp, while melee and
 * ranged stay blank until set so legacy/default comps keep DPS combined (#323). A fixed-size
 * kind (such as a Mythic raid locked to 20 players) uses that size even if the draft still holds
 * an older flex size from before the difficulty changed.
 */
function shownCounts(draft: Draft): Record<Count, string> {
  const size = onlySize(draft.kind, difficultyOf(draft)) ?? sizeOf(draft);
  const targets = targetsOfDraft(draft, Number.isInteger(size) ? size : null);
  const split = hasSplitDpsTargets(targets);
  return {
    tanks: draft.tanks.trim() || String(targets.tank),
    healers: draft.healers.trim() || String(targets.healer),
    melee: draft.melee.trim() || (split ? String(targets.melee) : ''),
    ranged: draft.ranged.trim() || (split ? String(targets.ranged) : ''),
  };
}

/** The note on the first count: what leaving the counts alone does. */
function countsHint(draft: Draft): string {
  if (draft.kind === 'other') {
    return 'Optional: leave them empty and the card lists everyone in one column.';
  }
  // Usual counts follow the size; counts the member set stay as set, whatever size is picked.
  return COUNTS.some((c) => draft[c].trim())
    ? 'Set by you: they stay as they are, so change them to fit a new size.'
    : 'Left as they are, they follow the size you pick.';
}

/** Which counts the kind asks for: battlegrounds have no tanks. */
const countsFor = (kind: EventKind): readonly Count[] =>
  kind === 'battleground' ? ['healers', 'melee', 'ranged'] : COUNTS;

/** The size field for the kind: a box for Event, radio for 2-10 sizes, else a select. */
export function sizeField(
  draft: Pick<Draft, 'kind' | 'size' | 'difficulty'>,
  hint = HINT_STAGE_2,
): Label | null {
  const { kind } = draft;
  if (kind === 'other') {
    return label(
      'Size',
      labelledTextInput('size', {
        required: false,
        max_length: MAX.count,
        placeholder: 'Empty for open: no cap, no queue',
        ...value(draft.size.trim()),
      }),
      hint,
    );
  }
  const diff = difficultyOf(draft);
  if (onlySize(kind, diff) !== null) return null;
  const size = sizeOf(draft);
  const options = kindSizes(kind, gameFlavor(), diff).map((n) => ({
    label: `${n} players`,
    value: String(n),
    ...(n === size ? { default: true } : {}),
  }));
  return label(
    'Size',
    options.length <= 10 ? radioGroup('size', options) : stringSelect('size', options),
    hint,
  );
}

/** The keystone level input for Mythic+ runs (fits slot 1 since Mythic+ is always 5 players). */
export function keystoneField(
  draft: Pick<Draft, 'kind' | 'keystone'>,
  hint = HINT_STAGE_2,
): Label | null {
  if (draft.kind !== 'mythic-plus') return null;
  return label(
    'Keystone level',
    labelledTextInput('keystone', {
      required: false,
      max_length: MAX.count,
      placeholder: `Optional, ${KEYSTONE_LEVEL_MIN}–${KEYSTONE_LEVEL_MAX} (e.g. 12)`,
      ...value(draft.keystone.trim()),
    }),
    hint,
  );
}

/**
 * Stage 2, built for the kind: its sizes (a box for Event, where empty is open; none for a
 * dungeon's one size; a keystone level input for Mythic+) and the tank, healer, melee, and ranged
 * counts (5 fields for raid/other/mythic-plus, 4 for dungeon/battleground). Length and retail raid
 * difficulty live on the preview's action rows (#323, #514).
 */
export function kindForm(draft: Draft): InteractionResponse {
  const { kind } = draft;
  const diff = difficultyOf(draft);
  const size = sizeField(draft);
  const keystone = keystoneField(draft);
  const lead = size ?? keystone;
  const single = onlySize(kind, diff);
  const shown = shownCounts(draft);
  const asked = countsFor(kind);
  const counts = asked.map((c, i) => {
    const isSplit = c === 'melee' || c === 'ranged';
    const prefill = kind === 'other' && !draft[c].trim() ? '' : shown[c];
    const hint =
      i === 0 ? countsHint(draft) : !lead && i === asked.length - 1 ? HINT_STAGE_2 : undefined;
    return label(
      COUNT_LABELS[c],
      labelledTextInput(c, {
        required: false,
        max_length: MAX.count,
        placeholder: kind === 'other' ? '0' : isSplit ? 'Optional (split DPS)' : shown[c],
        ...value(prefill),
      }),
      hint,
    );
  });
  const title = `${KIND_LABELS[kind]} details${single ? ` (${single} players)` : ''}`;
  const fields = lead ? [lead, ...counts] : counts;
  return modal(`${FORM_IDS.kind}:${kind}`, title, ...fields);
}

/**
 * The stage 2 answers on top of the draft. Counts all left as the form showed them keep what the
 * draft had, so usual counts follow the size picked here (20 instead of 40 brings the 20-player
 * comp, not 40's numbers). Change any one and all of them are taken as shown, so nothing the
 * member saw is quietly refilled.
 */
export function readKindForm(draft: Draft, interaction: Interaction): Draft {
  const text = modalValues(interaction);
  const picked = modalSelections(interaction);
  const shown = shownCounts(draft);
  const size =
    draft.kind === 'other'
      ? (text.size ?? '')
      : onlySize(draft.kind, difficultyOf(draft)) !== null
        ? ''
        : (picked.size?.[0] ?? '');
  const next: Draft = {
    ...draft,
    size: size.trim().slice(0, MAX.count),
    keystone: draft.kind === 'mythic-plus' ? (text.keystone ?? '').trim().slice(0, MAX.count) : '',
    step: 2,
  };
  const asked = countsFor(draft.kind);
  const typed = (c: Count) => (text[c] ?? '').trim().slice(0, MAX.count);
  // Event shows empty boxes for counts it has none of, so empty is "as shown" there too.
  const asShown = (c: Count) => typed(c) === shown[c] || (!typed(c) && !draft[c].trim());
  const touched = asked.some((c) => !asShown(c));
  for (const c of COUNTS) {
    if (!asked.includes(c)) next[c] = '';
    else next[c] = touched ? typed(c) : draft[c];
  }
  return next;
}

/** The preview embed field for retail raid difficulty or Mythic+ keystone, or none. */
export function retailPreviewField(
  kind: EventKind,
  difficulty: RaidDifficulty | null,
  rawKeystone: string,
  keystone: number | null,
): { name: string; value: string; inline: boolean }[] {
  if (gameFlavor() !== 'retail') return [];
  if (kind === 'raid') {
    return [
      {
        name: 'Difficulty',
        value: difficulty ? DIFFICULTY_LABELS[difficulty] : 'None',
        inline: true,
      },
    ];
  }
  if (kind !== 'mythic-plus') return [];
  const typed = rawKeystone.trim();
  const value = !typed
    ? 'None'
    : keystone !== null && Number.isInteger(keystone)
      ? `+${keystone}`
      : typed;
  return [{ name: 'Keystone', value, inline: true }];
}

/** Reads the Difficulty select on a preview, ignoring it outside retail raids. */
export function pickedDifficulty(
  kind: EventKind,
  current: Draft['difficulty'],
  rawValue: string | undefined,
): Draft['difficulty'] {
  if (gameFlavor() !== 'retail' || kind !== 'raid') return '';
  const raw = (rawValue ?? '').trim();
  if (raw === 'none') return '';
  return isRaidDifficulty(raw) ? raw : current;
}

/** The size, comp, difficulty, and keystone carried across stage 1 submit. */
function carriedStage2(
  kind: string | undefined,
  earlier: Draft | null,
  extras: Pick<Draft, 'size' | 'difficulty' | 'keystone' | Count>,
) {
  if (earlier && earlier.kind === kind) {
    return {
      size: earlier.size,
      tanks: earlier.tanks,
      healers: earlier.healers,
      melee: earlier.melee,
      ranged: earlier.ranged,
      difficulty: earlier.difficulty,
      keystone: earlier.keystone,
      step: earlier.step,
    };
  }
  const initial = !earlier;
  return {
    size: extras.size,
    tanks: extras.tanks,
    healers: extras.healers,
    melee: extras.melee,
    ranged: extras.ranged,
    difficulty: initial && kind === 'raid' && gameFlavor() === 'retail' ? extras.difficulty : '',
    keystone: initial && kind === 'mythic-plus' ? extras.keystone : '',
    step: 1 as const,
  };
}

/**
 * The stage 1 answers, on top of the earlier draft when there is one. `old` when the modal is
 * the typed-date form from before the pickers (opened before a deploy, submitted after).
 */
function readDetailsForm(
  interaction: Interaction,
  user: string,
  earlier: Draft | null,
  extras: Pick<Draft, 'size' | 'hours' | 'access' | 'difficulty' | 'keystone' | Count>,
): Draft | 'old' | null {
  const text = modalValues(interaction);
  const picked = modalSelections(interaction);
  if (!picked.date && !picked.time && text.start !== undefined) return 'old';
  const kind = picked.kind?.[0];
  const parsed = draftSchema.safeParse({
    user,
    name: (text.name ?? '').trim(),
    kind,
    access: earlier ? earlier.access : extras.access,
    where: (text.where ?? '').trim(),
    date: picked.date?.[0],
    time: picked.time?.[0],
    hours: earlier ? earlier.hours : extras.hours,
    ...carriedStage2(kind, earlier, extras),
  });
  return parsed.success ? parsed.data : null;
}

// ── The preview ──────────────────────────────────────────────────────────────────────────────

const accessButton = (access: RaidAccess) =>
  button(
    FORM_IDS.access,
    access === 'open' ? 'Open to pugs: On' : 'Open to pugs: Off',
    access === 'open' ? ButtonStyle.PRIMARY : ButtonStyle.SECONDARY,
  );

function previewSizeText(kind: EventKind, size: number | null): string {
  if (size !== null) return sizeLabel(kind, size);
  return kind === 'other' ? 'Open: no cap, no queue' : 'Not set';
}

function previewDescription(stage2: boolean, hasProblems: boolean): string {
  if (!stage2) return '**Set up event** next for its size and comp.';
  return hasProblems
    ? 'Fix what’s below, then **Post event**.'
    : 'Check it, then **Post event**. Its signup card goes up in the signup channel.';
}

function previewButtons(draft: Draft, hasProblems: boolean) {
  const toggle = accessButton(draft.access);
  if (draft.step === 2) {
    return [
      button(FORM_IDS.post, POST_LABEL, ButtonStyle.SUCCESS, { disabled: hasProblems }),
      button(FORM_IDS.edit, 'Edit details'),
      button(FORM_IDS.editKind, 'Edit size and comp'),
      toggle,
      button(FORM_IDS.cancel, 'Cancel'),
    ];
  }
  return [
    button(FORM_IDS.next, SET_UP_LABEL, ButtonStyle.PRIMARY),
    button(FORM_IDS.edit, 'Edit details'),
    toggle,
    button(FORM_IDS.cancel, 'Cancel'),
  ];
}

/** The draft as a private message: what it would make, what's wrong, and the next buttons. */
export function previewMessage(
  draft: Draft,
  zone: string,
  now: number,
  refusal?: string,
): MessageData {
  const check = checkDraft(draft, zone, now);
  const problems = refusal ? [...check.problems, refusal] : check.problems;
  const retailRaid = gameFlavor() === 'retail' && draft.kind === 'raid';
  const roles = `${rolesText(check.targets)}${check.countsTyped ? '' : ' (the usual comp)'}`;
  const fields = [
    { name: 'Kind', value: KIND_LABELS[draft.kind], inline: true },
    { name: 'Where', value: draft.where.trim() || 'Anywhere', inline: true },
    ...retailPreviewField(draft.kind, difficultyOf(draft), draft.keystone, keystoneOf(draft)),
    {
      name: 'Starts',
      value: check.startsAt === null ? 'Pick another time' : when(check.startsAt),
      inline: false,
    },
    { name: 'Size', value: previewSizeText(draft.kind, check.size), inline: true },
    {
      name: 'Length',
      value: check.minutes === null ? 'Not readable yet' : hoursText(check.minutes),
      inline: true,
    },
    {
      name: 'Access',
      value: draft.access === 'open' ? 'Open to pugs' : 'Guild only',
      inline: true,
    },
    { name: 'Roles', value: roles, inline: false },
    ...(problems.length
      ? [{ name: 'Fix before posting', value: problems.map((p) => `• ${p}`).join('\n') }]
      : []),
  ];
  const card: Embed = embed({
    title: draft.name.trim() || `New ${kindNoun(draft.kind)}`,
    description: previewDescription(draft.step === 2, problems.length > 0),
    fields,
    footer: { text: `Only you can see this draft. ${encodeDraft(draft)}` },
  });
  return {
    embeds: [card],
    components: [
      actionRow(...previewButtons(draft, problems.length > 0)),
      actionRow(stringSelect(FORM_IDS.hours, hoursOptions(draft.hours), { placeholder: 'Length' })),
      ...(retailRaid
        ? [
            actionRow(
              stringSelect(FORM_IDS.difficulty, difficultyOptions(draft.difficulty), {
                placeholder: 'Difficulty',
              }),
            ),
          ]
        : []),
    ],
    allowed_mentions: { parse: [] },
  };
}

// ── Routing ──────────────────────────────────────────────────────────────────────────────────

const isCreate = (interaction: Interaction) => {
  const [group, sub] = subcommandPath(interaction);
  return interaction.data?.name === slashCommand() && group === EVENT_GROUP && sub === 'create';
};

/** A bare (or partly typed) `/vintage event create`: no name or no start, so the form opens. */
function opensForm(interaction: Interaction): boolean {
  if (interaction.type !== InteractionType.APPLICATION_COMMAND || !isCreate(interaction)) {
    return false;
  }
  const values = commandOptions(interaction);
  return !String(values.name ?? '').trim() || !String(values.start ?? '').trim();
}

const formId = (interaction: Interaction) => {
  const id = interaction.data?.custom_id ?? '';
  return id.startsWith(`${FORM_PREFIX}:`) && id.length <= 100 ? id : null;
};

/** Is this one of the form's steps? */
export function isEventFormInteraction(interaction: Interaction): boolean {
  if (opensForm(interaction)) return true;
  return (
    (interaction.type === InteractionType.MESSAGE_COMPONENT ||
      interaction.type === InteractionType.MODAL_SUBMIT) &&
    formId(interaction) !== null
  );
}

/**
 * Size, counts, length, open flag, and optional retail difficulty/keystone typed as slash options,
 * carried in the stage 1 custom id until it comes back:
 * `evform:new:<size>:<tanks>:<healers>:<melee>:<ranged>:<hours>:<open>[:<difficulty>:<keystone>]`.
 */
const EXTRAS_SHAPE =
  /^evform:new(?::(\d{0,2}):(\d{0,2}):(\d{0,2}):(\d{0,2}):(\d{0,2}):([\d.]{0,4}):(1?)(?::([a-z]{0,6}):(\d{0,2}))?)?$/;

function extrasId(values: OptionValues): string {
  const part = (v: unknown) =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 100 ? String(v) : '';
  const hours =
    typeof values.hours === 'number' && values.hours > 0
      ? String(values.hours).slice(0, MAX.hours)
      : '';
  const open = values.open === true ? '1' : '';
  const difficulty = isRaidDifficulty(values.difficulty) ? values.difficulty : '';
  const keystone = part(values.keystone);
  const parts = [values.size, values.tanks, values.healers, values.melee, values.ranged].map(part);
  const retailSuffix = difficulty || keystone ? `:${difficulty}:${keystone}` : '';
  return [...parts, hours, open, difficulty, keystone].some(Boolean)
    ? `${FORM_IDS.details}:${parts.join(':')}:${hours}:${open}${retailSuffix}`
    : FORM_IDS.details;
}

function draftFromOptions(values: OptionValues, zone: string): Partial<Draft> {
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const kind = (EVENT_KINDS as readonly unknown[]).includes(values.kind)
    ? (values.kind as EventKind)
    : 'raid';
  // A typed start the pickers can hold is picked; one they can't read is left for the member.
  const picked = pickedFrom(text(values.start, 100), zone);
  return {
    name: text(values.name, MAX.name),
    kind,
    where: text(values.instance, MAX.where),
    ...(picked ?? {}),
  };
}

const NOT_YOURS = () =>
  `That form belongs to someone else. Start your own with \`/${slashCommand()} event create\`.`;
const EXPIRED = () =>
  `I can’t read that form any more. Start again with \`/${slashCommand()} event create\`; nothing was made.`;

const done = (content: string) =>
  updateMessage({ content, embeds: [], components: [], allowed_mentions: { parse: [] } });

/**
 * A step of the New event form, or null when the interaction isn't one. Every step checks the
 * server and the member (discordCaller) and the Raid Leader tier before anything else.
 */
export async function handleEventFormInteraction(
  interaction: Interaction,
  ports: EventPorts,
): Promise<InteractionResponse | null> {
  if (!isEventFormInteraction(interaction)) return null;
  const who = await discordCaller(interaction, ports, 'raids');
  if ('refusal' in who) return who.refusal;
  const { caller } = who;
  const user = interactionUser(interaction)?.id ?? '';
  const component = interaction.type === InteractionType.MESSAGE_COMPONENT;
  if (!tierAllows(caller.tier, 'leader')) {
    return component ? done(NEEDS_LEADER) : ephemeral(NEEDS_LEADER);
  }

  if (interaction.type === InteractionType.APPLICATION_COMMAND) {
    const values = commandOptions(interaction);
    const clock = await guildClock(ports, caller);
    return detailsForm(draftFromOptions(values, clock.zone), clock, ports.now(), extrasId(values));
  }

  const id = formId(interaction)!;
  // A preview from before the pickers: say so, rather than "can't read that form".
  if (id !== FORM_IDS.cancel && isOldDraft(footerOf(interaction))) return done(OLD_DRAFT());
  const earlier = draftOf(interaction);
  if (earlier && earlier.user !== user) return ephemeral(NOT_YOURS());

  const step = { interaction, ports, caller, user, id, earlier };
  return interaction.type === InteractionType.MODAL_SUBMIT ? submitted(step) : clicked(step);
}

interface Step {
  interaction: Interaction;
  ports: EventPorts;
  caller: Caller;
  /** The Discord user acting. */
  user: string;
  id: string;
  /** The draft on the message the step came from, already checked to be this user's. */
  earlier: Draft | null;
}

function parseExtrasId(id: string) {
  const extras = EXTRAS_SHAPE.exec(id);
  if (!extras) return null;
  const [
    ,
    size = '',
    tanks = '',
    healers = '',
    melee = '',
    ranged = '',
    hours = '',
    open = '',
    rawDifficulty = '',
    keystone = '',
  ] = extras;
  return {
    size,
    tanks,
    healers,
    melee,
    ranged,
    hours,
    access: open === '1' ? ('open' as const) : ('guild' as const),
    difficulty: isRaidDifficulty(rawDifficulty) ? rawDifficulty : ('' as const),
    keystone,
  };
}

/** A form came back: stage 1 (new or edited) or stage 2. Either way, the preview. */
async function submitted({ interaction, ports, caller, user, id, earlier }: Step) {
  const zone = await guildTimeZone(ports, caller);
  if (id === FORM_IDS.details || id.startsWith(`${FORM_IDS.details}:`)) {
    const extras = parseExtrasId(id);
    if (!extras) return ephemeral(OLD_DRAFT());
    const draft = readDetailsForm(interaction, user, earlier, extras);
    if (draft === 'old') return ephemeral(OLD_DRAFT());
    if (!draft) return ephemeral(EXPIRED());
    const preview = previewMessage(draft, zone, ports.now());
    // From Edit details the preview is there to update; from the slash command it's new.
    return earlier ? updateMessage(preview) : reply(preview, { ephemeral: true });
  }
  if (!id.startsWith(`${FORM_IDS.kind}:`) || !earlier) return ephemeral(EXPIRED());
  // The form was built for the draft's kind; one for another kind doesn't fit it.
  const kind = id.slice(`${FORM_IDS.kind}:`.length);
  const draft = kind === earlier.kind ? readKindForm(earlier, interaction) : earlier;
  return updateMessage(previewMessage(draft, zone, ports.now()));
}

async function refreshPreview(ports: EventPorts, caller: Caller, next: Draft) {
  return updateMessage(previewMessage(next, await guildTimeZone(ports, caller), ports.now()));
}

/** A button or select on the preview. */
async function clicked({ interaction, ports, caller, id, earlier }: Step) {
  if (id === FORM_IDS.cancel) return done(CANCELLED);
  if (!earlier) return done(EXPIRED());
  if (id === FORM_IDS.next || id === FORM_IDS.editKind) return kindForm(earlier);
  if (id === FORM_IDS.edit) {
    return detailsForm(earlier, await guildClock(ports, caller), ports.now());
  }
  if (id === FORM_IDS.access) {
    return refreshPreview(ports, caller, {
      ...earlier,
      access: earlier.access === 'open' ? 'guild' : 'open',
    });
  }
  if (id === FORM_IDS.hours) {
    const hours = (interaction.data?.values?.[0] ?? '').trim().slice(0, MAX.hours);
    return refreshPreview(ports, caller, { ...earlier, hours: hours || earlier.hours });
  }
  if (id === FORM_IDS.difficulty) {
    const difficulty = pickedDifficulty(
      earlier.kind,
      earlier.difficulty,
      interaction.data?.values?.[0],
    );
    return refreshPreview(ports, caller, { ...earlier, difficulty });
  }
  if (id === FORM_IDS.post) return post(ports, caller, earlier);
  return null;
}

/** Post event: raid-create as the member, exactly as the slash command runs it. */
async function post(ports: EventPorts, caller: Caller, draft: Draft) {
  const zone = await guildTimeZone(ports, caller);
  const now = ports.now();
  const check = checkDraft(draft, zone, now);
  if (draft.step !== 2 || !check.input || check.startsAt === null) {
    return updateMessage(previewMessage(draft, zone, now));
  }
  // The same draft clicked twice (or a click Discord sent again) makes one event, not two.
  const twin = await ports.run(caller, 'raid-list', {
    from: check.startsAt,
    to: check.startsAt + 1,
  });
  const existing = twin.success
    ? ((twin.data as { event: RaidEvent }[] | undefined) ?? [])
        .map((row) => row.event)
        .find(
          (e) =>
            e.startsAt === check.startsAt && e.name === check.input?.name && e.kind === draft.kind,
        )
    : undefined;
  if (existing) return done(`**${existing.name}** is already made for ${when(existing.startsAt)}.`);
  const result = await ports.run(caller, 'raid-create', check.input);
  if (!result.success) {
    const why = failureText(result, NEEDS_LEADER, `That ${kindNoun(draft.kind)} isn't valid.`);
    return updateMessage(previewMessage(draft, zone, now, why));
  }
  await ports.afterChange();
  return done(madeText(result.data as RaidEvent));
}
