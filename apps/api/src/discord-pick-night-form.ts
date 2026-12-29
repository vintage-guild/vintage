// The Pick-night form (`/vintage event pick-night` with no name or times). Pure over the same
// ports as discord-events.ts and discord-event-form.ts, so Convex (convex/discord.ts) and the
// JTBD host run the same flow:
//   /vintage event pick-night (bare) → stage 1 modal `pnform:new`: name, kind (radio over
//                                      the guild’s kinds), where, voting length (1h–7d select), and
//                                      optional quorum. Options typed so far prefill it; size,
//                                      counts, length, open, difficulty, keystone and readable
//                                      `times:` ride in its custom id.
//   modal  pnform:new                → a private preview of the draft, with Set up event, Add
//                                      times, Edit details, Cancel, Open to pugs toggle, Length
//                                      select, and (once times exist) a Remove a time select.
//   button pnform:add-times          → times modal `pnform:times`: multi-select of 1..remaining
//                                      dates in the guild's clock + half-hour time select. Repeat
//                                      for different hours or same-day times, up to 10 total.
//   modal  pnform:times              → merges, deduplicates, and sorts candidate times on preview.
//   select pnform:remove-time        → removes one or more picked candidate times from preview.
//   button pnform:next               → stage 2 modal `pnform:kind:<kind>`, built for the kind:
//                                      size for variable groups, keystone for Mythic+, and role
//                                      counts. Mythic raids are fixed at 20 players.
//   modal  pnform:kind:<kind>        → preview with Post vote, Add times, Edit details, Edit size
//                                      and comp, Cancel, Open to pugs toggle, Length & Remove.
//   button pnform:access             → toggles Open to pugs on the preview.
//   select pnform:difficulty         → changes raid difficulty on the retail preview.
//   select pnform:hours              → changes Length (0.5h–8h) on the preview.
//   button pnform:edit               → stage 1 again, prefilled (keeps times on edit).
//   button pnform:edit-kind          → stage 2 again, prefilled.
//   button pnform:post               → raid-night-poll as the member; preview becomes the posted
//                                      confirmation line.
//   button pnform:cancel             → "Cancelled, nothing was made."
//
// No draft is stored. It rides in the preview's embed footer as base64url JSON (`p2.…`), read as
// untrusted: strict schema, owner check, leader tier check, featureOn('polls') check, and every
// step re-validates times (DST, past, before poll close, 2–10 distinct times) and the whole input
// against raid-night-poll's own schema.
import { coordinatorCommands } from '@vintage/coordinator/commands';
import { RAID_NIGHT_KINDS, RAID_NIGHT_TAG } from '@vintage/coordinator/contract';
import {
  actionRow,
  ButtonStyle,
  button,
  discordTimestamp,
  type Embed,
  embed,
  type Interaction,
  type InteractionResponse,
  InteractionType,
  interactionUser,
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
  TimestampStyle,
  updateMessage,
} from '@vintage/discord-kit';
import { featureOn } from '@vintage/features';
import { type Caller, tierAllows } from '@vintage/guild-kit';
import { wallClock } from '@vintage/raids/commands';
import {
  defaultRoleTargets,
  hasSplitDpsTargets,
  instanceOptional,
  KIND_LABELS,
  kindInFlavor,
  kindNoun,
  kindsFor,
  RAID_ACCESS,
  type RaidAccess,
  type RaidEvent,
  type RoleTargets,
  sizeLabel,
  sizesText,
} from '@vintage/raids/contract';
import { isRaidDifficulty } from '@vintage/wow-data';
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
  compProblems,
  dateOptions,
  dayText,
  difficultyOf,
  difficultyOptions,
  hoursOptions,
  keystoneField,
  keystoneOf,
  onlySize,
  pickedDifficulty,
  retailPreviewField,
  sizeField,
  sizeOf,
  timeOptions,
  timeText,
  zoneCity,
} from './discord-event-form';
import {
  DEFAULT_RAID_HOURS,
  DEFAULT_VOTE_HOURS,
  EVENT_GROUP,
  type EventPorts,
  type GuildClock,
  guildClock,
  guildTimeZone,
  NEEDS_LEADER,
  PICK_NIGHT_OFF,
  parseLocalTime,
  pickNightPostedText,
  rolesText,
  roleTargetsFrom,
  splitTimes,
  when,
} from './discord-events';
import { gameFlavor } from './game-flavor';

/** Every custom id the pick-night form uses starts with this. */
export const PN_FORM_PREFIX = 'pnform';
export const PN_FORM_IDS = {
  details: `${PN_FORM_PREFIX}:new`,
  times: `${PN_FORM_PREFIX}:times`,
  kind: `${PN_FORM_PREFIX}:kind`,
  next: `${PN_FORM_PREFIX}:next`,
  addTimes: `${PN_FORM_PREFIX}:add-times`,
  removeTime: `${PN_FORM_PREFIX}:remove-time`,
  edit: `${PN_FORM_PREFIX}:edit`,
  editKind: `${PN_FORM_PREFIX}:edit-kind`,
  access: `${PN_FORM_PREFIX}:access`,
  difficulty: `${PN_FORM_PREFIX}:difficulty`,
  hours: `${PN_FORM_PREFIX}:hours`,
  post: `${PN_FORM_PREFIX}:post`,
  cancel: `${PN_FORM_PREFIX}:cancel`,
} as const;

export const PN_POST_LABEL = 'Post vote';
export const PN_SET_UP_LABEL = 'Set up event';
export const PN_ADD_TIMES_LABEL = 'Add times';
export const PN_CANCELLED = 'Cancelled, nothing was made.';

/** Before the draft in the footer, distinct from evform (`v3.`) and schedform (`s1.`). */
const DRAFT_TAG = 'p2.';

export const MIN_TIMES = 2;
export const MAX_TIMES = 10;
const MIN_VOTE_HOURS = 1;
const MAX_VOTE_HOURS = 168;
const MIN_QUORUM = 1;
const MAX_QUORUM = 40;
const HOUR = 60 * 60 * 1000;

const MAX = { name: 60, where: 60, hours: 4, voteHours: 3, count: 2 } as const;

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
const SLOT_SHAPE = /^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$/;

/** A day that exists: `2026-02-30` has the shape but isn't one. */
const isRealDate = (iso: string) => {
  if (!ISO_DATE.test(iso)) return false;
  const at = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === iso;
};

/** A wall-clock candidate slot `YYYY-MM-DD HH:MM` on a real calendar day. */
const isRealSlot = (slot: string) => SLOT_SHAPE.test(slot) && isRealDate(slot.slice(0, 10));

const splitSlot = (slot: string): [string, string] => [slot.slice(0, 10), slot.slice(11, 16)];

/**
 * What the member picked and typed so far, exactly as given: every step reads it again, so a
 * field or time the member gets wrong stays visible (and fixable) instead of being dropped.
 */
export type PickNightKind = (typeof RAID_NIGHT_KINDS)[number];
const pickNightDraftSchema = z
  .object({
    /** The Discord user who opened the form; only they may go on with it. */
    user: z.string().min(1).max(32),
    name: z.string().max(MAX.name),
    kind: z.enum(RAID_NIGHT_KINDS).refine((k) => kindInFlavor(k, gameFlavor())),
    difficulty: z.union([raidDifficultySchema, z.literal('')]),
    keystone: z.string().max(MAX.count),
    /** Guild raid or open to pugs (Friends and Members can sign up). */
    access: z.enum(RAID_ACCESS),
    where: z.string().max(MAX.where),
    /** Voting length in hours (`1`–`168`); empty defaults to 24. */
    voteHours: z.string().max(MAX.voteHours),
    /** Fewest ballots for the result to count (`1`–`40`); empty means no quorum. */
    quorum: z.string().max(MAX.count),
    /** Candidate start times in the guild's clock (`YYYY-MM-DD HH:MM`), 0–10 entries. */
    times: z.array(z.string().refine(isRealSlot)).max(MAX_TIMES),
    /** Event length in hours (`0.5`–`8`); empty defaults to 3. */
    hours: z.string().max(MAX.hours),
    /** Empty: the kind's usual size, or open for Event. */
    size: z.string().max(MAX.count),
    /** Empty: the kind's usual count for the size (melee/ranged blank keeps combined DPS). */
    tanks: z.string().max(MAX.count),
    healers: z.string().max(MAX.count),
    melee: z.string().max(MAX.count),
    ranged: z.string().max(MAX.count),
    /** 1 until the size and comp step has been submitted. */
    step: z.union([z.literal(1), z.literal(2)]),
  })
  .strict();
export type PickNightDraft = z.infer<typeof pickNightDraftSchema>;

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

export const encodePickNightDraft = (draft: PickNightDraft) =>
  `${DRAFT_TAG}${toBase64Url(JSON.stringify(draft))}`;

/** The draft a footer carries, or null when it carries none or anything that isn't one. */
export function decodePickNightDraft(footer: string | undefined): PickNightDraft | null {
  const match = /(?:^|\s)p2\.([A-Za-z0-9_-]{1,1800})$/.exec(footer ?? '');
  if (!match) return null;
  try {
    const parsed = pickNightDraftSchema.safeParse(JSON.parse(fromBase64Url(match[1]!)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const footerOf = (interaction: Interaction) => interaction.message?.embeds?.[0]?.footer?.text;
const draftOf = (interaction: Interaction) => decodePickNightDraft(footerOf(interaction));

// ── Compact slot packing for prefilled `times:` on the slash command ─────────────────────────

/** 2000-01-01T00:00Z in whole minutes; 5 base36 chars hold 60,466,175 minutes (through year 2114). */
const EPOCH_2000_MIN = Date.UTC(2000, 0, 1) / 60_000;
const MAX_PACKED_MIN = 36 ** 5 - 1;

function packSlots(slots: readonly string[]): string {
  const out: string[] = [];
  for (const slot of slots.slice(0, MAX_TIMES)) {
    if (!isRealSlot(slot)) continue;
    const [iso, hhmm] = splitSlot(slot);
    const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
    const [h, mi] = hhmm.split(':').map(Number) as [number, number];
    const mins = Date.UTC(y, m - 1, d, h, mi) / 60_000 - EPOCH_2000_MIN;
    if (mins < 0 || mins > MAX_PACKED_MIN) continue;
    out.push(mins.toString(36).padStart(5, '0'));
  }
  return out.join('');
}

function unpackSlots(packed: string): string[] {
  if (!packed || packed.length % 5 !== 0 || packed.length > MAX_TIMES * 5) return [];
  const slots: string[] = [];
  for (let i = 0; i < packed.length; i += 5) {
    const mins = Number.parseInt(packed.slice(i, i + 5), 36);
    if (!Number.isInteger(mins) || mins < 0 || mins > MAX_PACKED_MIN) continue;
    const iso = new Date((EPOCH_2000_MIN + mins) * 60_000).toISOString();
    const slot = `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
    if (isRealSlot(slot)) slots.push(slot);
  }
  return [...new Set(slots)].sort().slice(0, MAX_TIMES);
}

/** Readable start times from a typed `times:` option, as sorted wall-clock slots. */
function slotsFromOption(text: string, zone: string): string[] {
  const slots: string[] = [];
  const pad = (n: number) => String(n).padStart(2, '0');
  for (const part of splitTimes(text)) {
    const at = parseLocalTime(part, zone);
    if (at === null) continue;
    const w = wallClock(at, zone);
    slots.push(`${w.year}-${pad(w.month)}-${pad(w.day)} ${pad(w.hour)}:${pad(w.minute)}`);
  }
  return [...new Set(slots)].sort().slice(0, MAX_TIMES);
}

// ── Reading the draft ────────────────────────────────────────────────────────────────────────

const isWhole = (s: string) => /^\d{1,2}$/.test(s);

function countValues(draft: PickNightDraft, size: number | null): OptionValues {
  const values: OptionValues = {};
  if (size !== null) values.size = size;
  for (const c of COUNTS) {
    const typed = draft[c].trim();
    if (isWhole(typed)) values[c] = Number(typed);
  }
  return values;
}

function targetsOfDraft(draft: PickNightDraft, size: number | null): RoleTargets {
  const usual = defaultRoleTargets(draft.kind, size, gameFlavor(), difficultyOf(draft));
  return roleTargetsFrom(countValues(draft, size), draft.kind, difficultyOf(draft)) ?? usual;
}

const sameTargets = (a: RoleTargets, b: RoleTargets) => {
  if (a.tank !== b.tank || a.healer !== b.healer) return false;
  if (hasSplitDpsTargets(a) && hasSplitDpsTargets(b)) {
    return a.melee === b.melee && a.ranged === b.ranged;
  }
  return !hasSplitDpsTargets(a) && !hasSplitDpsTargets(b) && a.dps === b.dps;
};

function minutesOf(draft: Pick<PickNightDraft, 'hours'>): number | null {
  const typed = draft.hours.trim().toLowerCase().replace(/\s*h$/, '');
  if (!typed) return DEFAULT_RAID_HOURS * 60;
  if (!/^\d+(\.\d+)?$/.test(typed)) return null;
  const minutes = Math.round(Number(typed) * 60);
  return minutes >= 30 && minutes <= 8 * 60 ? minutes : null;
}

const hoursText = (minutes: number) => {
  const hours = Number((minutes / 60).toFixed(2));
  return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
};

function voteHoursOf(draft: Pick<PickNightDraft, 'voteHours'>): number | null {
  const typed = draft.voteHours.trim();
  if (!typed) return DEFAULT_VOTE_HOURS;
  if (!/^\d{1,3}$/.test(typed)) return null;
  const n = Number(typed);
  return n >= MIN_VOTE_HOURS && n <= MAX_VOTE_HOURS ? n : null;
}

function quorumOf(draft: Pick<PickNightDraft, 'quorum'>): number | null | 'invalid' {
  const typed = draft.quorum.trim();
  if (!typed) return null;
  if (!/^\d{1,2}$/.test(typed)) return 'invalid';
  const n = Number(typed);
  return n >= MIN_QUORUM && n <= MAX_QUORUM ? n : 'invalid';
}

const VOTE_HOURS_GRID = [1, 2, 4, 6, 12, 24, 36, 48, 72, 96, 120, 168] as const;

export function voteHoursLabel(hours: number): string {
  if (hours === 1) return '1 hour';
  if (hours === 48) return '48 hours (2 days)';
  if (hours === 72) return '72 hours (3 days)';
  if (hours > 72 && hours % 24 === 0) return `${hours / 24} days`;
  return `${hours} hours`;
}

/**
 * The voting duration picker in Stage 1: common windows from 1 hour to 7 days, defaulted to
 * `picked` (or 24 hours). Any valid custom `vote_hours:` typed on the slash command stays in order.
 */
export function voteHoursOptions(picked?: string): SelectOption[] {
  const hours = voteHoursOf({ voteHours: picked ?? '' }) ?? DEFAULT_VOTE_HOURS;
  const steps: number[] = (VOTE_HOURS_GRID as readonly number[]).includes(hours)
    ? [...VOTE_HOURS_GRID]
    : [...VOTE_HOURS_GRID, hours].sort((a, b) => a - b);
  return steps.map((h) => ({
    label: voteHoursLabel(h),
    value: String(h),
    ...(h === DEFAULT_VOTE_HOURS ? { description: 'Default' } : {}),
    ...(h === hours ? { default: true } : {}),
  }));
}

const RAID_NIGHT_POLL = coordinatorCommands.find((c) => c.name === 'raid-night-poll')!;

export interface ResolvedSlot {
  slot: string;
  date: string;
  time: string;
  at: number | null;
}

export interface PickNightDraftCheck {
  /** What to fix before posting; empty when ready. */
  problems: string[];
  /** raid-night-poll's input, when nothing is wrong. */
  input: Record<string, unknown> | null;
  resolvedSlots: ResolvedSlot[];
  startTimes: number[];
  voteHours: number | null;
  closesAt: number | null;
  quorum: number | null;
  size: number | null;
  targets: RoleTargets;
  countsTyped: boolean;
  minutes: number | null;
}

function detailsProblems(
  draft: PickNightDraft,
  voteHours: number | null,
  quorum: number | null | 'invalid',
  minutes: number | null,
): string[] {
  const problems: string[] = [];
  if (!draft.name.trim()) problems.push(`Give the ${kindNoun(draft.kind)} a name.`);
  if (!draft.where.trim() && !instanceOptional(draft.kind)) {
    problems.push('Say where it runs, like Onyxia’s Lair.');
  }
  if (voteHours === null) {
    problems.push(`Voting length is ${MIN_VOTE_HOURS} to ${MAX_VOTE_HOURS} hours (up to 7 days).`);
  }
  if (quorum === 'invalid') {
    problems.push(
      `Quorum is a whole number from ${MIN_QUORUM} to ${MAX_QUORUM}, or leave it empty.`,
    );
  }
  if (minutes === null) problems.push('Length is half an hour to 8 hours, like 3 or 2.5.');
  return problems;
}

function summarizeTimeIssue(
  items: readonly string[],
  one: (item: string) => string,
  many: (count: number, first: string) => string,
): string[] {
  if (items.length === 0) return [];
  return [items.length === 1 ? one(items[0]!) : many(items.length, items[0]!)];
}

function classifySlots(
  resolvedSlots: readonly ResolvedSlot[],
  closesAt: number | null,
  now: number,
) {
  const skipped: string[] = [];
  const passed: string[] = [];
  const tooSoon: string[] = [];
  const seenMinutes = new Set<number>();
  let duplicateMinute = false;
  for (const { date, time, at } of resolvedSlots) {
    const labelText = `${timeText(time)} on ${dayText(date)}`;
    if (at === null) skipped.push(labelText);
    else if (at <= now) passed.push(labelText);
    else if (closesAt !== null && at <= closesAt) tooSoon.push(labelText);
    else {
      const minuteBucket = Math.floor(at / 60_000);
      if (seenMinutes.has(minuteBucket)) duplicateMinute = true;
      seenMinutes.add(minuteBucket);
    }
  }
  return { skipped, passed, tooSoon, duplicateMinute };
}

function timeProblems(
  resolvedSlots: readonly ResolvedSlot[],
  voteHours: number | null,
  closesAt: number | null,
  zone: string,
  now: number,
): string[] {
  if (resolvedSlots.length === 0) {
    return [`Add ${MIN_TIMES} to ${MAX_TIMES} start times to vote on.`];
  }
  const { skipped, passed, tooSoon, duplicateMinute } = classifySlots(resolvedSlots, closesAt, now);
  return [
    ...(resolvedSlots.length > MAX_TIMES ? [`Pick at most ${MAX_TIMES} start times.`] : []),
    ...summarizeTimeIssue(
      skipped,
      (s) =>
        `${s} doesn’t exist in the guild’s clock (${zone}): daylight saving skips it. ` +
        'Remove it and pick another time.',
      (n, first) =>
        `${n} times don’t exist in the guild’s clock (${zone}, e.g. ${first}): ` +
        'daylight saving skips them. Remove them and pick other times.',
    ),
    ...summarizeTimeIssue(
      passed,
      (s) => `${s} has already passed. Remove it and pick a future time.`,
      (n, first) =>
        `${n} times have already passed (e.g. ${first}). Remove them and pick future times.`,
    ),
    ...summarizeTimeIssue(
      tooSoon,
      (s) =>
        `${s} is before voting closes (${voteHours}h from now). Shorten voting or remove that time.`,
      (n, first) =>
        `${n} times are before voting closes (${voteHours}h from now, e.g. ${first}). ` +
        'Shorten voting or remove them.',
    ),
    ...(duplicateMinute ? ['Two start times fall in the same minute. Remove the duplicate.'] : []),
    ...(resolvedSlots.length < MIN_TIMES
      ? [`Add at least one more start time (${MIN_TIMES} to ${MAX_TIMES} total).`]
      : []),
  ];
}

function schemaProblem(input: Record<string, unknown>, kind: PickNightKind): string | null {
  const parsed = RAID_NIGHT_POLL.input.safeParse(input);
  if (parsed.success) return null;
  const first = parsed.error.issues[0];
  const where = first?.path?.length ? `${first.path.join('.')}: ` : '';
  return `That ${kindNoun(kind)} vote isn’t valid. ${where}${first?.message ?? ''}`.trim();
}

/**
 * Everything raid-night-poll would refuse, said early. Every slot is parsed in the guild's clock
 * (catching DST skips, past times, times before poll close, and duplicates), kind/size/counts use
 * the shared raids contract, and a draft that passes them is parsed against raid-night-poll's own
 * input schema.
 */
export function checkPickNightDraft(
  draft: PickNightDraft,
  zone: string,
  now: number,
): PickNightDraftCheck {
  const voteHours = voteHoursOf(draft);
  const closesAt = voteHours === null ? null : now + voteHours * HOUR;
  const quorumRaw = quorumOf(draft);
  const quorum = quorumRaw === 'invalid' ? null : quorumRaw;
  const minutes = minutesOf(draft);
  const difficulty = difficultyOf(draft);
  const keystone = keystoneOf(draft);
  const typedSize = sizeOf(draft);
  const size = Number.isNaN(typedSize) ? null : typedSize;
  const targets = targetsOfDraft(draft, size);
  const countsTyped = !sameTargets(
    targets,
    defaultRoleTargets(draft.kind, size, gameFlavor(), difficultyOf(draft)),
  );
  const resolvedSlots: ResolvedSlot[] = draft.times.map((slot) => {
    const [date, time] = splitSlot(slot);
    return { slot, date, time, at: parseLocalTime(slot, zone) };
  });
  const startTimes = resolvedSlots
    .map((s) => s.at)
    .filter((t): t is number => t !== null)
    .sort((a, b) => a - b);
  const base = {
    resolvedSlots,
    startTimes,
    voteHours,
    closesAt,
    quorum,
    size,
    targets,
    countsTyped,
    minutes,
  };
  const problems = [
    ...detailsProblems(draft, voteHours, quorumRaw, minutes),
    ...timeProblems(resolvedSlots, voteHours, closesAt, zone, now),
    ...compProblems(draft, typedSize, targets, difficulty, keystone),
  ];
  if (problems.length > 0 || closesAt === null || minutes === null) {
    return { ...base, problems, input: null };
  }
  const input = {
    name: draft.name.trim(),
    instance: draft.where.trim(),
    kind: draft.kind,
    ...(difficulty ? { difficulty } : {}),
    ...(keystone !== null ? { keystoneLevel: keystone } : {}),
    ...(draft.access === 'open' ? { access: 'open' as const } : {}),
    size,
    ...(countsTyped ? { roleTargets: targets } : {}),
    durationMinutes: minutes,
    startTimes,
    closesAt,
    timeZone: zone,
    ...(quorum !== null ? { quorum } : {}),
  };
  const refused = schemaProblem(input, draft.kind);
  return refused ? { ...base, problems: [refused], input: null } : { ...base, problems, input };
}

// ── The modals ───────────────────────────────────────────────────────────────────────────────

const kindDescriptions = (): Record<PickNightKind, string> => ({
  raid: `${sizesText('raid', gameFlavor())} players`,
  dungeon: '5 players',
  'mythic-plus': '5 players, a keystone run',
  battleground: '10, 15 or 40 players, no tanks',
  other: 'Any size or open; where is optional',
});

const value = (text: string | undefined) => (text ? { value: text } : {});

/**
 * Stage 1: name, kind, where, voting length, and optional
 * quorum. Five fields, Discord's most for a modal.
 */
export function pickNightDetailsForm(
  draft: Partial<PickNightDraft>,
  customId: string = PN_FORM_IDS.details,
): InteractionResponse {
  const kind: PickNightKind = draft.kind ?? 'raid';
  const kinds = kindsFor(gameFlavor()).map((k) => ({
    label: KIND_LABELS[k],
    value: k,
    description: kindDescriptions()[k],
    ...(k === kind ? { default: true } : {}),
  }));
  return modal(
    customId,
    'Pick a night',
    label(
      'Name',
      labelledTextInput('name', {
        required: true,
        max_length: MAX.name,
        placeholder: 'Onyxia run',
        ...value(draft.name),
      }),
      'Submit to pick times and set up the event.',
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
      'Voting stays open',
      stringSelect('vote_hours', voteHoursOptions(draft.voteHours)),
      'How long people have to vote before the winner is picked',
    ),
    label(
      'Quorum',
      labelledTextInput('quorum', {
        required: false,
        max_length: MAX.count,
        placeholder: 'Optional: fewest ballots to count',
        ...value(draft.quorum),
      }),
      `Leave empty for no minimum (${MIN_QUORUM}–${MAX_QUORUM} ballots)`,
    ),
  );
}

/**
 * Times picker modal: pick one or more dates in the next 25 days combined with one start time
 * in the guild's clock. Repeat to mix different hours or add multiple times on the same day.
 */
export function pickNightTimesForm(
  draft: PickNightDraft,
  clock: GuildClock,
  now: number,
): InteractionResponse {
  const remaining = Math.max(1, MAX_TIMES - draft.times.length);
  const lastSlot = draft.times.at(-1);
  const lastTime = lastSlot ? splitSlot(lastSlot)[1] : undefined;
  return modal(
    PN_FORM_IDS.times,
    'Add times to vote on',
    label(
      'Dates',
      stringSelect('dates', dateOptions(clock.zone, now), {
        min_values: 1,
        max_values: remaining,
        placeholder: remaining === 1 ? 'Pick 1 day' : `Pick 1–${remaining} days`,
      }),
      `Up to ${remaining} more (${draft.times.length}/${MAX_TIMES} added). Repeat for other hours.`,
    ),
    label(
      `Time (${zoneCity(clock.zone)})`.slice(0, 45),
      stringSelect('time', timeOptions(clock.time, lastTime)),
      `In the guild’s clock (${clock.zone})`.slice(0, 100),
    ),
  );
}

const HINT_STAGE_2 = 'Submit to preview, then Post vote.';

function shownCounts(draft: PickNightDraft): Record<Count, string> {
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

function countsHint(draft: PickNightDraft): string {
  if (draft.kind === 'other') {
    return 'Optional: leave them empty and the card lists everyone in one column.';
  }
  return COUNTS.some((c) => draft[c].trim())
    ? 'Set by you: they stay as they are, so change them to fit a new size.'
    : 'Left as they are, they follow the size you pick.';
}

const countsFor = (kind: PickNightKind): readonly Count[] =>
  kind === 'battleground' ? ['healers', 'melee', 'ranged'] : COUNTS;

/**
 * Stage 2, built for the kind: its sizes and the tank, healer, melee, and ranged counts (5 fields
 * for flex raids, Mythic+ and other). Mythic+ asks for a keystone instead of size.
 */
export function pickNightKindForm(draft: PickNightDraft): InteractionResponse {
  const { kind } = draft;
  const size = sizeField(draft, HINT_STAGE_2) ?? keystoneField(draft, HINT_STAGE_2);
  const single = onlySize(kind, difficultyOf(draft));
  const shown = shownCounts(draft);
  const asked = countsFor(kind);
  const counts = asked.map((c, i) => {
    const isSplit = c === 'melee' || c === 'ranged';
    const prefill = kind === 'other' && !draft[c].trim() ? '' : shown[c];
    const hint =
      i === 0 ? countsHint(draft) : !size && i === asked.length - 1 ? HINT_STAGE_2 : undefined;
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
  const fields = size ? [size, ...counts] : counts;
  return modal(`${PN_FORM_IDS.kind}:${kind}`, title, ...fields);
}

/** Merge Stage 2 answers onto the draft (same untouched-counts rule as evform). */
export function readPickNightKindForm(
  draft: PickNightDraft,
  interaction: Interaction,
): PickNightDraft {
  const text = modalValues(interaction);
  const picked = modalSelections(interaction);
  const shown = shownCounts(draft);
  const size =
    draft.kind === 'other'
      ? (text.size ?? '')
      : onlySize(draft.kind, difficultyOf(draft)) !== null
        ? ''
        : (picked.size?.[0] ?? '');
  const next: PickNightDraft = {
    ...draft,
    keystone: draft.kind === 'mythic-plus' ? (text.keystone ?? '').trim().slice(0, MAX.count) : '',
    size: size.trim().slice(0, MAX.count),
    step: 2,
  };
  const asked = countsFor(draft.kind);
  const typed = (c: Count) => (text[c] ?? '').trim().slice(0, MAX.count);
  const asShown = (c: Count) => typed(c) === shown[c] || (!typed(c) && !draft[c].trim());
  const touched = asked.some((c) => !asShown(c));
  for (const c of COUNTS) {
    if (!asked.includes(c)) next[c] = '';
    else next[c] = touched ? typed(c) : draft[c];
  }
  return next;
}

function readDetailsForm(
  interaction: Interaction,
  user: string,
  earlier: PickNightDraft | null,
  extras: Pick<
    PickNightDraft,
    'size' | 'hours' | 'access' | 'times' | 'difficulty' | 'keystone' | Count
  >,
): PickNightDraft | null {
  const text = modalValues(interaction);
  const picked = modalSelections(interaction);
  const kind = picked.kind?.[0];
  const same = earlier && earlier.kind === kind;
  const setup = same ? earlier : extras;
  const parsed = pickNightDraftSchema.safeParse({
    user,
    name: (text.name ?? '').trim(),
    kind,
    access: earlier ? earlier.access : extras.access,
    where: (text.where ?? '').trim(),
    voteHours: (picked.vote_hours?.[0] ?? '').trim(),
    quorum: (text.quorum ?? '').trim(),
    // Editing details keeps candidate times already chosen, even when switching kind.
    times: earlier ? earlier.times : extras.times,
    hours: earlier ? earlier.hours : extras.hours,
    difficulty: kind === 'raid' && gameFlavor() === 'retail' ? setup.difficulty : '',
    keystone: kind === 'mythic-plus' ? setup.keystone : '',
    size: setup.size,
    tanks: setup.tanks,
    healers: setup.healers,
    melee: setup.melee,
    ranged: setup.ranged,
    step: same ? earlier.step : 1,
  });
  return parsed.success ? parsed.data : null;
}

function readTimesForm(draft: PickNightDraft, interaction: Interaction): PickNightDraft | null {
  const picked = modalSelections(interaction);
  const dates = picked.dates ?? [];
  const time = picked.time?.[0] ?? '';
  if (dates.length === 0 || !HH_MM.test(time)) return null;
  const added = dates.map((d) => `${d} ${time}`).filter(isRealSlot);
  if (added.length === 0) return null;
  const merged = [...new Set([...draft.times, ...added])].sort().slice(0, MAX_TIMES);
  return { ...draft, times: merged };
}

// ── The preview ──────────────────────────────────────────────────────────────────────────────

const accessButton = (access: RaidAccess) =>
  button(
    PN_FORM_IDS.access,
    access === 'open' ? 'Open to pugs: On' : 'Open to pugs: Off',
    access === 'open' ? ButtonStyle.PRIMARY : ButtonStyle.SECONDARY,
  );

function removeTimeOptions(slots: readonly string[]): SelectOption[] {
  return slots.map((slot) => {
    const [date, time] = splitSlot(slot);
    return {
      label: `${dayText(date)} at ${timeText(time)}`,
      value: slot,
    };
  });
}

function previewSizeText(draft: PickNightDraft, size: number | null): string {
  if (size !== null) return sizeLabel(draft.kind, size);
  return draft.kind === 'other' ? 'Open: no cap, no queue' : 'Not set';
}

function previewVotingValue(check: PickNightDraftCheck): string {
  if (check.voteHours === null || check.closesAt === null) return 'Not readable yet';
  const closes = discordTimestamp(check.closesAt, TimestampStyle.RELATIVE);
  const quorum = check.quorum !== null ? ` · quorum ${check.quorum}` : '';
  return `${voteHoursLabel(check.voteHours)} (closes ${closes})${quorum}`;
}

function previewTimesValue(resolvedSlots: readonly ResolvedSlot[]): string {
  if (resolvedSlots.length === 0) {
    return `None yet — click **${PN_ADD_TIMES_LABEL}** to pick ${MIN_TIMES} to ${MAX_TIMES}.`;
  }
  return resolvedSlots
    .map(({ date, time, at }) =>
      at === null
        ? `• ${dayText(date)} at ${timeText(time)} (skipped by daylight saving)`
        : `• ${when(at)}`,
    )
    .join('\n');
}

function previewDescription(draft: PickNightDraft, hasProblems: boolean): string {
  if (draft.step === 2) {
    return hasProblems
      ? `Fix what’s below, then **${PN_POST_LABEL}**.`
      : `Check it, then **${PN_POST_LABEL}**. The vote goes up in the signup channel, and the winning time becomes the ${kindNoun(draft.kind)}.`;
  }
  return draft.times.length < MIN_TIMES
    ? `**${PN_ADD_TIMES_LABEL}** (${MIN_TIMES} to ${MAX_TIMES}), then **${PN_SET_UP_LABEL}** for its size and comp.`
    : `**${PN_SET_UP_LABEL}** next for its size and comp, or **${PN_ADD_TIMES_LABEL}** for more options.`;
}

function previewRows(draft: PickNightDraft, hasProblems: boolean) {
  const atCap = draft.times.length >= MAX_TIMES;
  const primaryRow =
    draft.step === 2
      ? [
          button(PN_FORM_IDS.post, PN_POST_LABEL, ButtonStyle.SUCCESS, { disabled: hasProblems }),
          button(PN_FORM_IDS.addTimes, PN_ADD_TIMES_LABEL, ButtonStyle.SECONDARY, {
            disabled: atCap,
          }),
          button(PN_FORM_IDS.edit, 'Edit details'),
          button(PN_FORM_IDS.editKind, 'Edit size and comp'),
          button(PN_FORM_IDS.cancel, 'Cancel'),
        ]
      : [
          button(
            PN_FORM_IDS.next,
            PN_SET_UP_LABEL,
            draft.times.length >= MIN_TIMES ? ButtonStyle.PRIMARY : ButtonStyle.SECONDARY,
          ),
          button(
            PN_FORM_IDS.addTimes,
            PN_ADD_TIMES_LABEL,
            draft.times.length < MIN_TIMES ? ButtonStyle.PRIMARY : ButtonStyle.SECONDARY,
            { disabled: atCap },
          ),
          button(PN_FORM_IDS.edit, 'Edit details'),
          button(PN_FORM_IDS.cancel, 'Cancel'),
        ];
  return [
    actionRow(...primaryRow),
    actionRow(accessButton(draft.access)),
    actionRow(
      stringSelect(PN_FORM_IDS.hours, hoursOptions(draft.hours), { placeholder: 'Length' }),
    ),
    ...(draft.kind === 'raid' && gameFlavor() === 'retail'
      ? [
          actionRow(
            stringSelect(PN_FORM_IDS.difficulty, difficultyOptions(draft.difficulty), {
              placeholder: 'Difficulty',
            }),
          ),
        ]
      : []),
    ...(draft.times.length > 0
      ? [
          actionRow(
            stringSelect(PN_FORM_IDS.removeTime, removeTimeOptions(draft.times), {
              placeholder: 'Remove a time…',
              min_values: 1,
              max_values: draft.times.length,
            }),
          ),
        ]
      : []),
  ];
}

/** The draft as a private message: what vote it would post, what's wrong, and the next actions. */
export function previewPickNightMessage(
  draft: PickNightDraft,
  zone: string,
  now: number,
  refusal?: string,
): MessageData {
  const check = checkPickNightDraft(draft, zone, now);
  const problems = refusal ? [...check.problems, refusal] : check.problems;
  const roles = `${rolesText(check.targets)}${check.countsTyped ? '' : ' (the usual comp)'}`;
  const fields = [
    { name: 'Kind', value: KIND_LABELS[draft.kind], inline: true },
    { name: 'Where', value: draft.where.trim() || 'Anywhere', inline: true },
    { name: 'Voting', value: previewVotingValue(check), inline: true },
    {
      name: `Times to vote on (${draft.times.length}/${MAX_TIMES})`,
      value: previewTimesValue(check.resolvedSlots),
      inline: false,
    },
    ...retailPreviewField(draft.kind, difficultyOf(draft), draft.keystone, keystoneOf(draft)),
    { name: 'Size', value: previewSizeText(draft, check.size), inline: true },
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
    title: draft.name.trim() || `Pick a night: new ${kindNoun(draft.kind)}`,
    description: previewDescription(draft, problems.length > 0),
    fields,
    footer: { text: `Only you can see this draft. ${encodePickNightDraft(draft)}` },
  });
  return {
    embeds: [card],
    components: previewRows(draft, problems.length > 0),
    allowed_mentions: { parse: [] },
  };
}

// ── Routing ──────────────────────────────────────────────────────────────────────────────────

const isPickNight = (interaction: Interaction) => {
  const [group, sub] = subcommandPath(interaction);
  return interaction.data?.name === slashCommand() && group === EVENT_GROUP && sub === 'pick-night';
};

/** A bare (or partly typed) `/vintage event pick-night`: no name or no times, so the form opens. */
function opensForm(interaction: Interaction): boolean {
  if (interaction.type !== InteractionType.APPLICATION_COMMAND || !isPickNight(interaction)) {
    return false;
  }
  const values = commandOptions(interaction);
  return !String(values.name ?? '').trim() || !String(values.times ?? '').trim();
}

const formId = (interaction: Interaction) => {
  const id = interaction.data?.custom_id ?? '';
  return id.startsWith(`${PN_FORM_PREFIX}:`) && id.length <= 100 ? id : null;
};

/** Is this one of the pick-night form's steps? */
export function isPickNightFormInteraction(interaction: Interaction): boolean {
  if (opensForm(interaction)) return true;
  return (
    (interaction.type === InteractionType.MESSAGE_COMPONENT ||
      interaction.type === InteractionType.MODAL_SUBMIT) &&
    formId(interaction) !== null
  );
}

/**
 * Size, counts, length, open flag, and any packed `times:` typed as slash options, carried in
 * Stage 1's custom id until it comes back:
 * `pnform:new:<size>:<tanks>:<healers>:<melee>:<ranged>:<hours>:<open>[:<packedTimes>[:<difficulty>:<keystone>]]`
 */
const EXTRAS_SHAPE =
  /^pnform:new(?::(\d{0,2}):(\d{0,2}):(\d{0,2}):(\d{0,2}):(\d{0,2}):([\d.]{0,4}):(1?)(?::([0-9a-z]{0,50})(?::([a-z]{0,6}):(\d{0,2}))?)?)?$/;

function extrasId(values: OptionValues, zone: string): string {
  const part = (v: unknown) =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 100 ? String(v) : '';
  const hours =
    typeof values.hours === 'number' && values.hours > 0
      ? String(values.hours).slice(0, MAX.hours)
      : '';
  const open = values.open === true ? '1' : '';
  const packed =
    typeof values.times === 'string' && values.times.trim()
      ? packSlots(slotsFromOption(values.times, zone))
      : '';
  const parts = [values.size, values.tanks, values.healers, values.melee, values.ranged].map(part);
  const difficulty = isRaidDifficulty(values.difficulty) ? values.difficulty : '';
  const keystone = part(values.keystone);
  if (![...parts, hours, open, packed, difficulty, keystone].some(Boolean))
    return PN_FORM_IDS.details;
  const base = `${PN_FORM_IDS.details}:${parts.join(':')}:${hours}:${open}`;
  if (difficulty || keystone) return `${base}:${packed}:${difficulty}:${keystone}`;
  return packed ? `${base}:${packed}` : base;
}

function draftFromOptions(values: OptionValues): Partial<PickNightDraft> {
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const kind: PickNightKind = (kindsFor(gameFlavor()) as readonly unknown[]).includes(values.kind)
    ? (values.kind as PickNightKind)
    : 'raid';
  const voteHours =
    typeof values.vote_hours === 'number' &&
    Number.isInteger(values.vote_hours) &&
    values.vote_hours >= MIN_VOTE_HOURS &&
    values.vote_hours <= MAX_VOTE_HOURS
      ? String(values.vote_hours)
      : '';
  const quorum =
    typeof values.quorum === 'number' &&
    Number.isInteger(values.quorum) &&
    values.quorum >= MIN_QUORUM &&
    values.quorum <= MAX_QUORUM
      ? String(values.quorum)
      : '';
  return {
    name: text(values.name, MAX.name),
    kind,
    where: text(values.instance, MAX.where),
    ...(voteHours ? { voteHours } : {}),
    ...(quorum ? { quorum } : {}),
  };
}

const NOT_YOURS = () =>
  `That form belongs to someone else. Start your own with \`/${slashCommand()} event pick-night\`.`;
const EXPIRED = () =>
  `That form expired. Start again with \`/${slashCommand()} event pick-night\`; nothing was made.`;

const done = (content: string) =>
  updateMessage({ content, embeds: [], components: [], allowed_mentions: { parse: [] } });

/**
 * A step of the Pick-night form, or null when the interaction isn't one. Checks Polls feature
 * flag, server + member (discordCaller), Raid Leader tier, and draft ownership before anything
 * else.
 */
export async function handlePickNightFormInteraction(
  interaction: Interaction,
  ports: EventPorts,
): Promise<InteractionResponse | null> {
  if (!isPickNightFormInteraction(interaction)) return null;
  if (!featureOn('polls')) return ephemeral(PICK_NIGHT_OFF);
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
    const zone = await guildTimeZone(ports, caller);
    return pickNightDetailsForm(draftFromOptions(values), extrasId(values, zone));
  }

  const id = formId(interaction)!;
  const earlier = draftOf(interaction);
  if (earlier && earlier.user !== user) return ephemeral(NOT_YOURS());

  const step = { interaction, ports, caller, user, id, earlier };
  return interaction.type === InteractionType.MODAL_SUBMIT ? submitted(step) : clicked(step);
}

interface Step {
  interaction: Interaction;
  ports: EventPorts;
  caller: Caller;
  user: string;
  id: string;
  earlier: PickNightDraft | null;
}

function submittedDetails(
  { interaction, ports, user, id, earlier }: Step,
  zone: string,
): InteractionResponse {
  const extras = EXTRAS_SHAPE.exec(id);
  if (!extras) return ephemeral(EXPIRED());
  const [
    ,
    size = '',
    tanks = '',
    healers = '',
    melee = '',
    ranged = '',
    hours = '',
    open = '',
    packedTimes = '',
    rawDifficulty = '',
    keystone = '',
  ] = extras;
  const draft = readDetailsForm(interaction, user, earlier, {
    size,
    tanks,
    healers,
    melee,
    ranged,
    hours,
    access: open === '1' ? 'open' : 'guild',
    difficulty: isRaidDifficulty(rawDifficulty) ? rawDifficulty : '',
    keystone,
    times: unpackSlots(packedTimes),
  });
  if (!draft) return ephemeral(EXPIRED());
  const preview = previewPickNightMessage(draft, zone, ports.now());
  return earlier ? updateMessage(preview) : reply(preview, { ephemeral: true });
}

async function submitted(step: Step) {
  const zone = await guildTimeZone(step.ports, step.caller);
  if (step.interaction.message && !step.earlier) return ephemeral(EXPIRED());
  if (step.id === PN_FORM_IDS.details || step.id.startsWith(`${PN_FORM_IDS.details}:`)) {
    return submittedDetails(step, zone);
  }
  if (!step.earlier) return ephemeral(EXPIRED());
  if (step.id === PN_FORM_IDS.times) {
    const draft = readTimesForm(step.earlier, step.interaction);
    return draft
      ? updateMessage(previewPickNightMessage(draft, zone, step.ports.now()))
      : ephemeral(EXPIRED());
  }
  if (!step.id.startsWith(`${PN_FORM_IDS.kind}:`)) return ephemeral(EXPIRED());
  const kind = step.id.slice(`${PN_FORM_IDS.kind}:`.length);
  const draft =
    kind === step.earlier.kind
      ? readPickNightKindForm(step.earlier, step.interaction)
      : step.earlier;
  return updateMessage(previewPickNightMessage(draft, zone, step.ports.now()));
}

async function updatePreview(
  ports: EventPorts,
  caller: Caller,
  draft: PickNightDraft,
  refusal?: string,
) {
  const zone = await guildTimeZone(ports, caller);
  return updateMessage(previewPickNightMessage(draft, zone, ports.now(), refusal));
}

async function clickedAddTimes(ports: EventPorts, caller: Caller, earlier: PickNightDraft) {
  if (earlier.times.length >= MAX_TIMES) {
    return updatePreview(
      ports,
      caller,
      earlier,
      `You already have ${MAX_TIMES} start times; remove one before adding more.`,
    );
  }
  return pickNightTimesForm(earlier, await guildClock(ports, caller), ports.now());
}

async function clicked({ interaction, ports, caller, id, earlier }: Step) {
  if (id === PN_FORM_IDS.cancel) return done(PN_CANCELLED);
  if (!earlier) return done(EXPIRED());
  switch (id) {
    case PN_FORM_IDS.next:
    case PN_FORM_IDS.editKind:
      return pickNightKindForm(earlier);
    case PN_FORM_IDS.edit:
      return pickNightDetailsForm(earlier);
    case PN_FORM_IDS.addTimes:
      return clickedAddTimes(ports, caller, earlier);
    case PN_FORM_IDS.removeTime: {
      const toRemove = new Set(interaction.data?.values ?? []);
      return updatePreview(ports, caller, {
        ...earlier,
        times: earlier.times.filter((slot) => !toRemove.has(slot)),
      });
    }
    case PN_FORM_IDS.access:
      return updatePreview(ports, caller, {
        ...earlier,
        access: earlier.access === 'open' ? 'guild' : 'open',
      });
    case PN_FORM_IDS.difficulty: {
      const difficulty = pickedDifficulty(
        earlier.kind,
        earlier.difficulty,
        interaction.data?.values?.[0],
      );
      return updatePreview(ports, caller, { ...earlier, difficulty });
    }
    case PN_FORM_IDS.hours: {
      const hours = (interaction.data?.values?.[0] ?? '').trim().slice(0, MAX.hours);
      return updatePreview(ports, caller, { ...earlier, hours: hours || earlier.hours });
    }
    case PN_FORM_IDS.post:
      return post(ports, caller, earlier);
    default:
      return null;
  }
}

/** Post vote: raid-night-poll as the member, exactly as the slash command runs it. */
async function post(ports: EventPorts, caller: Caller, draft: PickNightDraft) {
  const zone = await guildTimeZone(ports, caller);
  const now = ports.now();
  const check = checkPickNightDraft(draft, zone, now);
  if (draft.step !== 2 || !check.input) {
    return updateMessage(previewPickNightMessage(draft, zone, now));
  }
  // The same draft clicked twice (or a click Discord sent again) posts one vote, not two.
  const name = draft.name.trim();
  const expectedQuestion = `When should we run ${name}?`;
  const expectedValues = check.startTimes.map(String);
  const openPolls = await ports.run(caller, 'poll-list', {
    statuses: ['open'],
    tag: RAID_NIGHT_TAG,
  });
  const existing = openPolls.success
    ? (
        (openPolls.data as
          | { question: string; options: { value?: string | null }[] }[]
          | undefined) ?? []
      ).find(
        (p) =>
          p.question === expectedQuestion &&
          p.options.length === expectedValues.length &&
          p.options.every((o, i) => o.value === expectedValues[i]),
      )
    : undefined;
  if (existing) return done(`The vote on **${name}**’s night is already up in the signup channel.`);

  const result = await ports.run(caller, 'raid-night-poll', check.input);
  if (!result.success) {
    const why = failureText(result, NEEDS_LEADER, "That vote isn't valid.");
    return updateMessage(previewPickNightMessage(draft, zone, now, why));
  }
  const { poll, raidNight } = result.data as {
    poll: { closesAt: number | null };
    raidNight: Pick<
      RaidEvent,
      'instance' | 'kind' | 'size' | 'roleTargets' | 'difficulty' | 'keystoneLevel'
    >;
  };
  return done(pickNightPostedText(name, check.startTimes, poll, raidNight));
}
