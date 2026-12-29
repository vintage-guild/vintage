// Recurring raid schedules from Discord (`/vintage schedule ...`, raid-scheduling.plan.md §2).
// Pure over ports, so Convex (`convex/discord.ts`) and the JTBD host run the same flow:
//   /vintage schedule create         → stage 1 modal `schedform:new` (Name, Kind, Where, Nights,
//                                      Time) → preview (Set up schedule, Edit details, Open to
//                                      pugs toggle, Cancel, Length select) → stage 2 modal
//                                      `schedform:kind:<kind>` (Size, Tanks, Healers, Melee,
//                                      Ranged) → preview → Create schedule → schedule-create,
//                                      schedule-materialize({ scheduleId }), afterChange()
//   /vintage schedule list           → schedule-list, showing nights, time, and nextStartsAt
//   /vintage schedule edit <id>      → filled-in preview straight at step 2 (Save schedule, Edit
//                                      details, Edit size and comp, Open to pugs, Cancel, Length);
//                                      sends only changed fields to schedule-update so unshown
//                                      settings (timeZone, timings, notes, lootMethodId) stay intact
//   /vintage schedule delete <id>    → schedule-delete's preview (upcoming raids that will be
//                                      cancelled, and past raids kept for history unless
//                                      delete_past_raids is set), then a Yes, delete it / Keep it
//                                      confirm, like the Manage button's Cancel event
import {
  actionRow,
  autocompleteResult,
  ButtonStyle,
  button,
  discordTimestamp,
  type Embed,
  embed,
  focusedOption,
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
  stringSelect,
  subcommandPath,
  TimestampStyle,
  updateMessage,
} from '@vintage/discord-kit';
import { type Caller, tierAllows } from '@vintage/guild-kit';
import {
  accessOf,
  EVENT_KINDS,
  type EventKind,
  hasSplitDpsTargets,
  instanceOptional,
  KIND_LABELS,
  kindNoun,
  kindsFor,
  RAID_ACCESS,
  type RaidAccess,
  type RoleTargets,
  type Schedule,
  sizeLabel,
  sizesText,
  WEEKDAYS,
  type Weekday,
} from '@vintage/raids/contract';
import type { RaidDifficulty } from '@vintage/wow-data';
import { raidDifficultySchema } from '@vintage/wow-data/schemas';
import { z } from 'zod';
import {
  commandOptions,
  discordCaller,
  ephemeral,
  failureText,
  type MemberPorts,
  slashCommand,
} from './discord-common';
import {
  difficultyOptions,
  hoursOptions,
  pickedDifficulty,
  retailPreviewField,
  timeOptions,
  timeText,
  zoneCity,
} from './discord-event-form';
import {
  DEFAULT_RAID_HOURS,
  type EventPorts,
  type GuildClock,
  guildClock,
  rolesText,
  whatText,
  when,
} from './discord-events';
import {
  COUNT_LENGTH,
  checkComposition,
  compositionForm,
  difficultyOf,
  draftCodec,
  footerOf,
  hoursText,
  keystoneOf,
  minutesOf,
  readComposition as readKindForm,
  sameTargets,
} from './discord-form-common';
import { gameFlavor } from './game-flavor';

export const SCHEDULE_GROUP = 'schedule';
export const SCHED_FORM_PREFIX = 'schedform';
export const SCHED_FORM_IDS = {
  details: `${SCHED_FORM_PREFIX}:new`,
  kind: `${SCHED_FORM_PREFIX}:kind`,
  next: `${SCHED_FORM_PREFIX}:next`,
  edit: `${SCHED_FORM_PREFIX}:edit`,
  editKind: `${SCHED_FORM_PREFIX}:edit-kind`,
  access: `${SCHED_FORM_PREFIX}:access`,
  hours: `${SCHED_FORM_PREFIX}:hours`,
  difficulty: `${SCHED_FORM_PREFIX}:difficulty`,
  save: `${SCHED_FORM_PREFIX}:save`,
  cancel: `${SCHED_FORM_PREFIX}:cancel`,
  deleteConfirm: `${SCHED_FORM_PREFIX}:delconfirm`,
} as const;

export const NEEDS_LEADER_SCHEDULE =
  'Managing schedules from Discord needs the Raid Leader rank or higher. Ask a raid leader or officer.';
export const NO_SCHEDULES = () =>
  `No schedules yet. Use \`/${slashCommand()} schedule create\` to add one.`;
export const SCHEDULE_CANCELLED = 'Cancelled, nothing was saved.';
export const OLD_SCHEDULE_DRAFT = () =>
  `That draft expired. Run \`/${slashCommand()} schedule create\` or \`/${slashCommand()} schedule edit\` to open the form again. Nothing was saved.`;

const DRAFT_TAG = 's4.';
const MAX = { name: 60, where: 60, hours: 4, count: COUNT_LENGTH } as const;
const WEEKDAY_ORDER: readonly Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const WEEKDAY_PLURAL: Record<Weekday, string> = {
  sun: 'Sundays',
  mon: 'Mondays',
  tue: 'Tuesdays',
  wed: 'Wednesdays',
  thu: 'Thursdays',
  fri: 'Fridays',
  sat: 'Saturdays',
};
const WEEKDAY_NAME: Record<Weekday, string> = {
  sun: 'Sunday',
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
};
const WEEKDAY_SHORT: Record<Weekday, string> = {
  sun: 'Sun',
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
};

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

const scheduleDraftSchema = z
  .object({
    user: z.string().min(1).max(32),
    scheduleId: z.string().min(1).max(64).nullable(),
    configVersion: z.number().int().positive().nullable(),
    name: z.string().max(MAX.name),
    kind: z.enum(EVENT_KINDS),
    access: z.enum(RAID_ACCESS),
    where: z.string().max(MAX.where),
    weekdays: z.array(z.enum(WEEKDAYS)).min(1).max(7),
    time: z.string().regex(HH_MM),
    timeZone: z.string().min(1).max(80),
    hours: z.string().max(MAX.hours),
    size: z.string().max(MAX.count),
    tanks: z.string().max(MAX.count),
    healers: z.string().max(MAX.count),
    melee: z.string().max(MAX.count),
    ranged: z.string().max(MAX.count),
    /** A saved combined DPS count, kept until the kind, size or counts change; no form asks for it. */
    dps: z.number().int().min(0).nullable(),
    difficulty: z.union([raidDifficultySchema, z.literal('')]),
    keystone: z.string().max(MAX.count),
    step: z.union([z.literal(1), z.literal(2)]),
  })
  .strict();

export type ScheduleDraft = z.infer<typeof scheduleDraftSchema>;

export type SchedulePorts = EventPorts;

export interface ScheduleAutocompletePorts extends MemberPorts {
  schedules(): Promise<Schedule[]>;
}

type ScheduleListItem = Schedule & { nextStartsAt?: number | null };

// ── Draft encoding ───────────────────────────────────────────────────────────────────────────

export const { encode: encodeScheduleDraft, decode: decodeScheduleDraft } = draftCodec(
  DRAFT_TAG,
  scheduleDraftSchema,
);

export const isOldScheduleDraft = (footer: string | undefined) =>
  /(?:^|\s)s[123]\.[A-Za-z0-9_-]{1,1500}$/.test(footer ?? '');

const draftOf = (interaction: Interaction) => decodeScheduleDraft(footerOf(interaction));

// ── Formatting & reading helpers ─────────────────────────────────────────────────────────────

const orderedWeekdays = (days: readonly Weekday[]): Weekday[] =>
  WEEKDAY_ORDER.filter((d) => days.includes(d));

/** "Mondays and Wednesdays", "Mondays, Wednesdays, and Fridays". */
export function nightsList(days: readonly Weekday[]): string {
  const words = orderedWeekdays(days).map((d) => WEEKDAY_PLURAL[d]);
  if (words.length <= 1) return words[0] ?? '';
  if (words.length === 2) return `${words[0]} and ${words[1]}`;
  return `${words.slice(0, -1).join(', ')}, and ${words.at(-1)}`;
}

export interface ScheduleDraftCheck {
  problems: string[];
  size: number | null;
  targets: RoleTargets;
  countsTyped: boolean;
  minutes: number | null;
  fields: {
    name: string;
    instance: string;
    kind: EventKind;
    access: RaidAccess;
    size: number | null;
    roleTargets: RoleTargets | null;
    weekdays: Weekday[];
    time: string;
    timeZone: string;
    durationMinutes: number;
    difficulty?: RaidDifficulty;
    keystoneLevel?: number;
  } | null;
}

export function checkScheduleDraft(draft: ScheduleDraft): ScheduleDraftCheck {
  const minutes = minutesOf(draft);
  const {
    size,
    targets,
    difficulty,
    keystone,
    countsTyped,
    problems: compositionProblems,
  } = checkComposition(draft);
  const problems: string[] = [];

  if (!draft.name.trim()) problems.push(`Give the ${kindNoun(draft.kind)} schedule a name.`);
  if (!draft.where.trim() && !instanceOptional(draft.kind)) {
    problems.push('Say where it runs, like Molten Core.');
  }
  if (draft.weekdays.length === 0) problems.push('Pick at least one night.');
  if (minutes === null) problems.push('Length is half an hour to 8 hours.');
  problems.push(...compositionProblems);

  if (problems.length > 0 || minutes === null) {
    return { problems, size, targets, countsTyped, minutes, fields: null };
  }
  return {
    problems,
    size,
    targets,
    countsTyped,
    minutes,
    fields: {
      name: draft.name.trim(),
      instance: draft.where.trim(),
      kind: draft.kind,
      access: draft.access,
      size,
      roleTargets: countsTyped ? targets : null,
      weekdays: orderedWeekdays(draft.weekdays),
      time: draft.time,
      timeZone: draft.timeZone,
      durationMinutes: minutes,
      ...(difficulty ? { difficulty } : {}),
      ...(keystone !== null ? { keystoneLevel: keystone } : {}),
    },
  };
}

export function draftFromSchedule(user: string, schedule: Schedule): ScheduleDraft {
  const saved = schedule.roleTargets;
  const split = saved && hasSplitDpsTargets(saved);
  return {
    user,
    scheduleId: schedule.id,
    configVersion: schedule.configVersion,
    name: schedule.name,
    kind: schedule.kind,
    access: accessOf(schedule),
    where: schedule.instance,
    weekdays: orderedWeekdays(schedule.recurrence.weekdays),
    time: schedule.recurrence.time,
    timeZone: schedule.recurrence.timeZone,
    hours: String(Number((schedule.durationMinutes / 60).toFixed(2))),
    size: schedule.size === null ? '' : String(schedule.size),
    tanks: saved ? String(saved.tank) : '',
    healers: saved ? String(saved.healer) : '',
    melee: split ? String(saved.melee) : '',
    ranged: split ? String(saved.ranged) : '',
    dps: saved && !hasSplitDpsTargets(saved) ? saved.dps : null,
    difficulty: schedule.difficulty ?? '',
    keystone: schedule.keystoneLevel != null ? String(schedule.keystoneLevel) : '',
    step: 2,
  };
}

// ── Modals & preview ─────────────────────────────────────────────────────────────────────────

/** Read per call: the raid line follows the game (src/game-flavor.ts). */
const kindDescriptions = (): Record<EventKind, string> => ({
  raid: `${sizesText('raid', gameFlavor())} players`,
  dungeon: '5 players',
  battleground: '10, 15 or 40 players, no tanks',
  other: 'Any size or open; where is optional',
  'mythic-plus': '5 players, a keystone run',
});

const value = (text: string | undefined) => (text ? { value: text } : {});

/** Stage 1 modal (5/5): Name, Kind, Where, Nights (weekday multi-select), Time. */
export function scheduleDetailsForm(
  draft: Partial<ScheduleDraft>,
  clock: GuildClock,
): InteractionResponse {
  const kind = draft.kind ?? 'raid';
  const zone = draft.timeZone ?? clock.zone;
  const selectedDays = new Set(draft.weekdays ?? []);
  const kinds = kindsFor(gameFlavor()).map((k) => ({
    label: KIND_LABELS[k],
    value: k,
    description: kindDescriptions()[k],
    ...(k === kind ? { default: true } : {}),
  }));
  const dayOptions = WEEKDAY_ORDER.map((day) => ({
    label: WEEKDAY_NAME[day],
    value: day,
    ...(selectedDays.has(day) ? { default: true } : {}),
  }));
  return modal(
    SCHED_FORM_IDS.details,
    draft.scheduleId ? 'Edit schedule' : 'New schedule',
    label(
      'Name',
      labelledTextInput('name', {
        required: true,
        max_length: MAX.name,
        placeholder: 'Raid night',
        ...value(draft.name),
      }),
    ),
    label('Kind', radioGroup('kind', kinds)),
    label(
      'Where',
      labelledTextInput('where', {
        required: false,
        max_length: MAX.where,
        placeholder: 'Molten Core',
        ...value(draft.where),
      }),
      'Needed except for Event',
    ),
    label(
      'Nights',
      stringSelect('weekdays', dayOptions, {
        placeholder: 'Pick one or more nights',
        min_values: 1,
        max_values: 7,
      }),
    ),
    label(
      `Time (${zoneCity(zone)})`.slice(0, 45),
      stringSelect('time', timeOptions(clock.time, draft.time)),
      `In ${zone}`.slice(0, 100),
    ),
  );
}

export function scheduleKindForm(draft: ScheduleDraft): InteractionResponse {
  return compositionForm(draft, {
    id: SCHED_FORM_IDS.kind,
    title: 'comp',
    hint: null,
    openPlaceholder: 'Empty for open: no cap',
  });
}

function readDetailsForm(
  interaction: Interaction,
  user: string,
  earlier: ScheduleDraft | null,
  defaultZone: string,
): ScheduleDraft | null {
  const text = modalValues(interaction);
  const picked = modalSelections(interaction);
  const kind = picked.kind?.[0];
  const same = earlier && earlier.kind === kind;
  const parsed = scheduleDraftSchema.safeParse({
    user,
    scheduleId: earlier?.scheduleId ?? null,
    configVersion: earlier?.configVersion ?? null,
    name: (text.name ?? '').trim(),
    kind,
    access: earlier ? earlier.access : 'guild',
    where: (text.where ?? '').trim(),
    weekdays: picked.weekdays ?? [],
    time: picked.time?.[0],
    timeZone: earlier ? earlier.timeZone : defaultZone,
    hours: earlier ? earlier.hours : String(DEFAULT_RAID_HOURS),
    ...(same
      ? {
          size: earlier.size,
          tanks: earlier.tanks,
          healers: earlier.healers,
          melee: earlier.melee,
          ranged: earlier.ranged,
          dps: earlier.dps,
          difficulty: earlier.difficulty,
          keystone: earlier.keystone,
        }
      : {
          size: '',
          tanks: '',
          healers: '',
          melee: '',
          ranged: '',
          dps: null,
          difficulty: '',
          keystone: '',
        }),
    step: same ? earlier.step : earlier?.scheduleId ? 2 : 1,
  });
  return parsed.success ? parsed.data : null;
}

function previewSizeText(draft: ScheduleDraft, size: number | null): string {
  if (size !== null) return sizeLabel(draft.kind, size);
  return draft.kind === 'other' ? 'Open: no cap' : 'Not set';
}

function previewDescription(draft: ScheduleDraft, problems: readonly string[], primary: string) {
  if (draft.step !== 2) return '**Set up schedule** next for its size and comp.';
  if (problems.length) return `Fix what’s below, then **${primary}**.`;
  return draft.scheduleId !== null
    ? 'Check it, then **Save schedule**. Already-posted raids keep their old details.'
    : 'Check it, then **Create schedule**. This week’s raids post right away.';
}

function schedulePreviewButtons(draft: ScheduleDraft, primaryLabel: string, hasProblems: boolean) {
  const toggle = button(
    SCHED_FORM_IDS.access,
    draft.access === 'open' ? 'Open to pugs: On' : 'Open to pugs: Off',
    draft.access === 'open' ? ButtonStyle.PRIMARY : ButtonStyle.SECONDARY,
  );
  if (draft.step === 2) {
    return [
      button(SCHED_FORM_IDS.save, primaryLabel, ButtonStyle.SUCCESS, { disabled: hasProblems }),
      button(SCHED_FORM_IDS.edit, 'Edit details'),
      button(SCHED_FORM_IDS.editKind, 'Edit size and comp'),
      toggle,
      button(SCHED_FORM_IDS.cancel, 'Cancel'),
    ];
  }
  return [
    button(SCHED_FORM_IDS.next, 'Set up schedule', ButtonStyle.PRIMARY),
    button(SCHED_FORM_IDS.edit, 'Edit details'),
    toggle,
    button(SCHED_FORM_IDS.cancel, 'Cancel'),
  ];
}

/** Preview message (2–3 of 5 action rows): buttons, Length select, and retail raid Difficulty. */
export function schedulePreviewMessage(draft: ScheduleDraft, refusal?: string): MessageData {
  const check = checkScheduleDraft(draft);
  const problems = refusal ? [...check.problems, refusal] : check.problems;
  const retailRaid = gameFlavor() === 'retail' && draft.kind === 'raid';
  const primaryLabel = draft.scheduleId !== null ? 'Save schedule' : 'Create schedule';
  const roles = `${rolesText(check.targets)}${check.countsTyped ? '' : ' (the usual comp)'}`;
  const fields = [
    { name: 'Kind', value: KIND_LABELS[draft.kind], inline: true },
    { name: 'Where', value: draft.where.trim() || 'Anywhere', inline: true },
    ...retailPreviewField(draft.kind, difficultyOf(draft), draft.keystone, keystoneOf(draft)),
    {
      name: 'Nights',
      value: `${nightsList(draft.weekdays)} at ${timeText(draft.time)} (${zoneCity(draft.timeZone)})`,
      inline: false,
    },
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
      ? [{ name: 'Fix before saving', value: problems.map((p) => `• ${p}`).join('\n') }]
      : []),
  ];
  const card: Embed = embed({
    title: draft.name.trim() || `New ${kindNoun(draft.kind)} schedule`,
    description: previewDescription(draft, problems, primaryLabel),
    fields,
    footer: { text: `Only you can see this draft. ${encodeScheduleDraft(draft)}` },
  });
  return {
    embeds: [card],
    components: [
      actionRow(...schedulePreviewButtons(draft, primaryLabel, problems.length > 0)),
      actionRow(
        stringSelect(SCHED_FORM_IDS.hours, hoursOptions(draft.hours), { placeholder: 'Length' }),
      ),
      ...(retailRaid
        ? [
            actionRow(
              stringSelect(SCHED_FORM_IDS.difficulty, difficultyOptions(draft.difficulty), {
                placeholder: 'Difficulty',
              }),
            ),
          ]
        : []),
    ],
    allowed_mentions: { parse: [] },
  };
}

// ── Schedule lookup & commands ───────────────────────────────────────────────────────────────

async function allSchedules(ports: SchedulePorts, caller: Caller): Promise<ScheduleListItem[]> {
  const res = await ports.run(caller, 'schedule-list', {});
  return res.success ? ((res.data as ScheduleListItem[] | undefined) ?? []) : [];
}

function findSchedule(list: readonly ScheduleListItem[], query: string): ScheduleListItem | null {
  const q = query.trim();
  if (!q) return null;
  return (
    list.find((s) => s.id === q) ??
    list.find((s) => s.name.toLowerCase() === q.toLowerCase()) ??
    null
  );
}

export const NOT_FOUND = () =>
  `I couldn’t find that schedule. Pick one from the suggestions, or run \`/${slashCommand()} schedule list\`.`;

async function listSchedules(ports: SchedulePorts, caller: Caller): Promise<InteractionResponse> {
  const res = await ports.run(caller, 'schedule-list', {});
  if (!res.success) {
    return ephemeral(failureText(res, 'Listing schedules needs the Member rank or higher.'));
  }
  const items = (res.data as ScheduleListItem[] | undefined) ?? [];
  if (items.length === 0) return ephemeral(NO_SCHEDULES());
  const lines = items.map((s) => {
    const next = s.nextStartsAt ? ` · next ${when(s.nextStartsAt)}` : '';
    return (
      `• **${s.name}** (${whatText(s)}) — ` +
      `${nightsList(s.recurrence.weekdays)} at ${timeText(s.recurrence.time)} ` +
      `(${zoneCity(s.recurrence.timeZone)})${next}`
    );
  });
  return ephemeral(lines.join('\n').slice(0, 2000));
}

function diffSchedulePatch(
  existing: Schedule,
  fields: NonNullable<ScheduleDraftCheck['fields']>,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (fields.name !== existing.name) patch.name = fields.name;
  if (fields.instance !== existing.instance) patch.instance = fields.instance;
  if (fields.kind !== existing.kind) patch.kind = fields.kind;
  if (fields.access !== accessOf(existing)) patch.access = fields.access;
  if (fields.size !== existing.size) patch.size = fields.size;
  if (!sameTargets(fields.roleTargets, existing.roleTargets)) {
    patch.roleTargets = fields.roleTargets;
  }
  const prevDays = orderedWeekdays(existing.recurrence.weekdays);
  if (JSON.stringify(fields.weekdays) !== JSON.stringify(prevDays)) {
    patch.weekdays = fields.weekdays;
  }
  if (fields.time !== existing.recurrence.time) patch.time = fields.time;
  if (fields.durationMinutes !== existing.durationMinutes) {
    patch.durationMinutes = fields.durationMinutes;
  }
  const nextDifficulty = fields.difficulty ?? null;
  if (nextDifficulty !== (existing.difficulty ?? null)) patch.difficulty = nextDifficulty;
  const nextKeystone = fields.keystoneLevel ?? null;
  if (nextKeystone !== (existing.keystoneLevel ?? null)) patch.keystoneLevel = nextKeystone;
  return patch;
}

const done = (content: string) =>
  updateMessage({ content, embeds: [], components: [], allowed_mentions: { parse: [] } });

/** A raid schedule-delete's preview names. */
type NamedRaid = { name: string; startsAt: number };

/** The raids a schedule-delete cancels, by name and date; past five, the rest are counted. */
function cancelWhat(raids: NamedRaid[]): string {
  const [first] = raids;
  if (!first) return '';
  if (raids.length === 1) {
    return `This cancels **${first.name}** on ${when(first.startsAt)}.`;
  }
  const lines = raids.slice(0, 5).map((r) => `• **${r.name}** on ${when(r.startsAt)}`);
  if (raids.length > 5) lines.push(`• and ${raids.length - 5} more`);
  return `This cancels ${raids.length} upcoming raids.\n${lines.join('\n')}\n`;
}

/** The nights not on Discord yet that a schedule-delete removes, by count and dates. */
function removeWhat(nights: NamedRaid[], cancels: boolean): string {
  const [first] = nights;
  const last = nights.at(-1);
  if (!first || !last) return '';
  const day = (raid: NamedRaid) => discordTimestamp(raid.startsAt, TimestampStyle.LONG_DATE);
  const what = `${nights.length} ${cancels ? 'later' : 'upcoming'} night${nights.length === 1 ? '' : 's'}`;
  const dates = nights.length === 1 ? `on ${day(first)}` : `from ${day(first)} to ${day(last)}`;
  return `${what} not on Discord yet will be removed, ${dates}.`;
}

/** What schedule-delete's preview means, in words. */
function deleteWhat(
  willCancel: NamedRaid[],
  willRemove: NamedRaid[],
  pastRaids: number,
  deletePastRaids: boolean,
): string {
  const upcoming = [cancelWhat(willCancel), removeWhat(willRemove, willCancel.length > 0)]
    .filter(Boolean)
    .join(' ');
  const cancel = upcoming || 'It has no upcoming raids.';
  if (!pastRaids) return cancel;
  const past = deletePastRaids
    ? `${pastRaids} past raid${pastRaids === 1 ? '' : 's'} will be deleted too, signups and all.`
    : `It has ${pastRaids} past raid${pastRaids === 1 ? '' : 's'}, kept for history.`;
  return `${cancel} ${past}`;
}

/** Delete, step one: schedule-delete's preview (the raids it cancels, past raid count), with a confirm. */
async function deleteAsk(
  ports: SchedulePorts,
  caller: Caller,
  schedule: Schedule,
  deletePastRaids: boolean,
): Promise<InteractionResponse> {
  const preview = await ports.run(caller, 'schedule-delete', {
    scheduleId: schedule.id,
    deletePastRaids,
  });
  if (!preview.success) return ephemeral(failureText(preview, NEEDS_LEADER_SCHEDULE));
  const data = (
    preview.data as
      | {
          preview?: { willCancel?: NamedRaid[]; willRemove?: NamedRaid[]; pastRaids?: number };
        }
      | undefined
  )?.preview;
  const what = deleteWhat(
    data?.willCancel ?? [],
    data?.willRemove ?? [],
    data?.pastRaids ?? 0,
    deletePastRaids,
  );
  return reply(
    {
      content: `Delete **${schedule.name}**? ${what} You can’t undo this.`,
      components: [
        actionRow(
          button(
            `${SCHED_FORM_IDS.deleteConfirm}:${schedule.id}:${deletePastRaids ? 1 : 0}`,
            'Yes, delete it',
            ButtonStyle.DANGER,
          ),
          button(SCHED_FORM_IDS.cancel, 'Keep it', ButtonStyle.SECONDARY),
        ),
      ],
      allowed_mentions: { parse: [] },
    },
    { ephemeral: true },
  );
}

/** Delete, step two: a fresh preview, confirmed at once (like Manage's Cancel event). */
async function deleteConfirm(
  ports: SchedulePorts,
  caller: Caller,
  scheduleId: string,
  deletePastRaids: boolean,
): Promise<InteractionResponse> {
  const input = { scheduleId, deletePastRaids };
  const preview = await ports.run(caller, 'schedule-delete', input);
  if (!preview.success) return done(failureText(preview, NEEDS_LEADER_SCHEDULE));
  const token = (preview.data as { confirmToken?: string } | undefined)?.confirmToken;
  const result = await ports.run(caller, 'schedule-delete', input, token);
  if (!result.success) return done(failureText(result, NEEDS_LEADER_SCHEDULE));
  const data = result.data as { deleted: Schedule; deletedPastRaids?: number } | undefined;
  await ports.afterChange();
  const name = data?.deleted?.name ?? 'the schedule';
  const deletedPast = data?.deletedPastRaids ?? 0;
  return done(
    deletedPast
      ? `Deleted **${name}** and ${deletedPast} past raid${deletedPast === 1 ? '' : 's'}.`
      : `Deleted **${name}**.`,
  );
}

async function saveSchedule(
  ports: SchedulePorts,
  caller: Caller,
  draft: ScheduleDraft,
): Promise<InteractionResponse> {
  const check = checkScheduleDraft(draft);
  if (draft.step !== 2 || !check.fields) return updateMessage(schedulePreviewMessage(draft));

  if (draft.scheduleId) {
    const existing = findSchedule(await allSchedules(ports, caller), draft.scheduleId);
    if (!existing) return done(NOT_FOUND());
    if (draft.configVersion !== existing.configVersion) {
      return done(
        `This schedule changed while the form was open. Nothing was saved. Run \`/${slashCommand()} schedule edit\` to open it again.`,
      );
    }
    const patch = diffSchedulePatch(existing, check.fields);
    if (Object.keys(patch).length === 0) {
      return done(`No changes to save for **${existing.name}**.`);
    }
    const res = await ports.run(caller, 'schedule-update', {
      scheduleId: existing.id,
      ...patch,
    });
    if (!res.success) {
      return updateMessage(schedulePreviewMessage(draft, failureText(res, NEEDS_LEADER_SCHEDULE)));
    }
    const saved = res.data as Schedule;
    return done(
      `Saved **${saved.name}**. Raids already posted keep their old details; change those one at a time on the site.`,
    );
  }

  const res = await ports.run(caller, 'schedule-create', check.fields);
  if (!res.success) {
    return updateMessage(schedulePreviewMessage(draft, failureText(res, NEEDS_LEADER_SCHEDULE)));
  }
  const created = res.data as Schedule;
  await ports.run(caller, 'schedule-materialize', { scheduleId: created.id });
  await ports.afterChange();
  return done(
    `Made **${created.name}** (${whatText(created)}) on ${nightsList(created.recurrence.weekdays)} ` +
      `at ${timeText(created.recurrence.time)}. This week's raids are posting now.`,
  );
}

// ── Interaction routing & autocomplete ───────────────────────────────────────────────────────

const isScheduleGroup = (interaction: Interaction) =>
  interaction.data?.name === slashCommand() && subcommandPath(interaction)[0] === SCHEDULE_GROUP;

const schedFormId = (interaction: Interaction) => {
  const id = interaction.data?.custom_id ?? '';
  return id.startsWith(`${SCHED_FORM_PREFIX}:`) && id.length <= 100 ? id : null;
};

export function isScheduleInteraction(interaction: Interaction): boolean {
  if (interaction.type === InteractionType.APPLICATION_COMMAND && isScheduleGroup(interaction)) {
    return true;
  }
  return (
    (interaction.type === InteractionType.MESSAGE_COMPONENT ||
      interaction.type === InteractionType.MODAL_SUBMIT) &&
    schedFormId(interaction) !== null
  );
}

const NOT_YOURS = () =>
  `That form belongs to someone else. Start your own with \`/${slashCommand()} schedule create\`.`;
const EXPIRED = () =>
  `I can’t read that form any more. Start again with \`/${slashCommand()} schedule create\`; nothing was saved.`;

async function handleSlash(
  interaction: Interaction,
  ports: SchedulePorts,
  caller: Caller,
  user: string,
): Promise<InteractionResponse | null> {
  const [, sub] = subcommandPath(interaction);
  if (sub === 'list') return listSchedules(ports, caller);
  if (!tierAllows(caller.tier, 'leader')) return ephemeral(NEEDS_LEADER_SCHEDULE);
  if (sub === 'create') {
    const clock = await guildClock(ports, caller);
    return scheduleDetailsForm({}, clock);
  }
  const values = commandOptions(interaction);
  const query = String(values.schedule ?? '');
  if (sub === 'edit') {
    const target = findSchedule(await allSchedules(ports, caller), query);
    if (!target) return ephemeral(NOT_FOUND());
    return reply(schedulePreviewMessage(draftFromSchedule(user, target)), { ephemeral: true });
  }
  if (sub === 'delete') {
    const target = findSchedule(await allSchedules(ports, caller), query);
    if (!target) return ephemeral(NOT_FOUND());
    return deleteAsk(ports, caller, target, values.delete_past_raids === true);
  }
  return null;
}

async function handleScheduleModal(
  interaction: Interaction,
  ports: SchedulePorts,
  caller: Caller,
  user: string,
  id: string,
  earlier: ScheduleDraft | null,
): Promise<InteractionResponse> {
  if (id === SCHED_FORM_IDS.details) {
    const clock = await guildClock(ports, caller);
    const draft = readDetailsForm(interaction, user, earlier, clock.zone);
    if (!draft) return ephemeral(EXPIRED());
    const preview = schedulePreviewMessage(draft);
    return earlier ? updateMessage(preview) : reply(preview, { ephemeral: true });
  }
  if (!id.startsWith(`${SCHED_FORM_IDS.kind}:`) || !earlier) return ephemeral(EXPIRED());
  const kind = id.slice(`${SCHED_FORM_IDS.kind}:`.length);
  const draft = kind === earlier.kind ? readKindForm(earlier, interaction) : earlier;
  return updateMessage(schedulePreviewMessage(draft));
}

/** The delete-confirm button's custom_id: `schedform:delconfirm:<scheduleId>:<0|1>`. */
function parseDeleteConfirmId(id: string): { scheduleId: string; deletePastRaids: boolean } {
  const rest = id.slice(`${SCHED_FORM_IDS.deleteConfirm}:`.length);
  const sep = rest.lastIndexOf(':');
  return {
    scheduleId: sep === -1 ? rest : rest.slice(0, sep),
    deletePastRaids: sep !== -1 && rest.slice(sep + 1) === '1',
  };
}

async function handleScheduleClick(
  interaction: Interaction,
  ports: SchedulePorts,
  caller: Caller,
  id: string,
  earlier: ScheduleDraft | null,
): Promise<InteractionResponse | null> {
  if (id === SCHED_FORM_IDS.cancel) return done(SCHEDULE_CANCELLED);
  if (id.startsWith(`${SCHED_FORM_IDS.deleteConfirm}:`)) {
    const { scheduleId, deletePastRaids } = parseDeleteConfirmId(id);
    return deleteConfirm(ports, caller, scheduleId, deletePastRaids);
  }
  if (!earlier) return done(EXPIRED());
  if (id === SCHED_FORM_IDS.next || id === SCHED_FORM_IDS.editKind) {
    return scheduleKindForm(earlier);
  }
  if (id === SCHED_FORM_IDS.edit) {
    return scheduleDetailsForm(earlier, await guildClock(ports, caller));
  }
  if (id === SCHED_FORM_IDS.access) {
    return updateMessage(
      schedulePreviewMessage({ ...earlier, access: earlier.access === 'open' ? 'guild' : 'open' }),
    );
  }
  if (id === SCHED_FORM_IDS.hours) {
    const hours = (interaction.data?.values?.[0] ?? '').trim().slice(0, MAX.hours);
    return updateMessage(schedulePreviewMessage({ ...earlier, hours: hours || earlier.hours }));
  }
  if (id === SCHED_FORM_IDS.difficulty) {
    const difficulty = pickedDifficulty(
      earlier.kind,
      earlier.difficulty,
      interaction.data?.values?.[0],
    );
    return updateMessage(schedulePreviewMessage({ ...earlier, difficulty }));
  }
  if (id === SCHED_FORM_IDS.save) return saveSchedule(ports, caller, earlier);
  return null;
}

async function handleComponentOrModal(
  interaction: Interaction,
  ports: SchedulePorts,
  caller: Caller,
  user: string,
): Promise<InteractionResponse | null> {
  const component = interaction.type === InteractionType.MESSAGE_COMPONENT;
  if (!tierAllows(caller.tier, 'leader')) {
    return component ? done(NEEDS_LEADER_SCHEDULE) : ephemeral(NEEDS_LEADER_SCHEDULE);
  }
  const id = schedFormId(interaction)!;
  if (
    id !== SCHED_FORM_IDS.cancel &&
    !id.startsWith(`${SCHED_FORM_IDS.deleteConfirm}:`) &&
    isOldScheduleDraft(footerOf(interaction))
  ) {
    return done(OLD_SCHEDULE_DRAFT());
  }
  const earlier = draftOf(interaction);
  if (earlier && earlier.user !== user) return ephemeral(NOT_YOURS());
  return interaction.type === InteractionType.MODAL_SUBMIT
    ? handleScheduleModal(interaction, ports, caller, user, id, earlier)
    : handleScheduleClick(interaction, ports, caller, id, earlier);
}

export async function handleScheduleInteraction(
  interaction: Interaction,
  ports: SchedulePorts,
): Promise<InteractionResponse | null> {
  if (!isScheduleInteraction(interaction)) return null;
  const who = await discordCaller(interaction, ports, 'schedules');
  if ('refusal' in who) return who.refusal;
  const user = interactionUser(interaction)?.id ?? '';
  return interaction.type === InteractionType.APPLICATION_COMMAND
    ? handleSlash(interaction, ports, who.caller, user)
    : handleComponentOrModal(interaction, ports, who.caller, user);
}

/** Autocomplete for `/vintage schedule edit|delete` (`schedule:`). */
export async function handleScheduleAutocomplete(
  interaction: Interaction,
  ports: ScheduleAutocompletePorts,
): Promise<InteractionResponse | null> {
  if (
    interaction.type !== InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE ||
    !isScheduleGroup(interaction)
  ) {
    return null;
  }
  const none = autocompleteResult([]);
  if (!ports.discordGuildId || interaction.guild_id !== ports.discordGuildId) return none;
  const focused = focusedOption(interaction);
  if (focused?.name !== 'schedule') return none;
  const user = interactionUser(interaction);
  const member = user ? await ports.memberByDiscordId(user.id) : null;
  if (!member || !tierAllows(member.tier, 'leader')) return none;

  const q = focused.value.trim().toLowerCase();
  const list = (await ports.schedules()).filter(
    (s) => !q || s.name.toLowerCase().includes(q) || s.instance.toLowerCase().includes(q),
  );
  const ordered = [...list].sort((a, b) => a.name.localeCompare(b.name));
  const choices = ordered.slice(0, 25).map((s) => {
    const days = orderedWeekdays(s.recurrence.weekdays)
      .map((d) => WEEKDAY_SHORT[d])
      .join('/');
    return {
      name: `${s.name} · ${days} ${timeText(s.recurrence.time)}`.slice(0, 100),
      value: s.id,
    };
  });
  return autocompleteResult(choices);
}
