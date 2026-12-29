import { roleTargetsSchema } from '@vintage/comp-solver/schemas';
import { error, success } from '@vintage/guild-kit';
import type { GameFlavor } from '@vintage/wow-data';
import { z } from 'zod';
import {
  accessOf,
  partsSplit,
  RAID_ACCESS,
  type RaidEvent,
  SCHEDULE_AHEAD_DAYS,
  type Schedule,
  WEEKDAYS,
} from '../contract';
import { localDateOf, parseCalendarDate } from '../domain/absence';
import { isValidTime, isValidTimeZone, nextOccurrence, occurrences } from '../domain/recurrence';
import { command, type RaidsDeps } from '../store';
import {
  difficultySchema,
  eventSizeSchema,
  flavorOf,
  flavorProblem,
  instanceForKind,
  isLive,
  keystoneSchema,
  kindRulesOrRaidType,
  kindSchema,
  notesSchema,
  partsSchema,
  type ResolvedParts,
  resolveTyped,
  scheduleNotFound,
  sizeForKind,
  targetsTooBig,
  withoutNoopClears,
} from './shared';

const DAY_MS = 24 * 60 * 60 * 1000;

const timeSchema = z.string().refine(isValidTime, { message: 'Use 24-hour HH:MM, e.g. "20:00"' });
const timeZoneSchema = z
  .string()
  .refine(isValidTimeZone, { message: 'Use an IANA time zone, e.g. "America/Chicago"' });
const weekdaysSchema = z.array(z.enum(WEEKDAYS)).min(1);
const calendarDateSchema = z.string().trim().min(1);
const reminderHoursSchema = z
  .array(
    z
      .number()
      .int()
      .min(1)
      .max(14 * 24),
  )
  .max(5);

const scheduleFields = {
  name: z.string().trim().min(1).max(60),
  // Empty and null only for kind `other` (kindRules on create, the merged check on update).
  instance: z.string().trim().max(60),
  kind: kindSchema,
  access: z.enum(RAID_ACCESS),
  size: eventSizeSchema.nullable(),
  weekdays: weekdaysSchema,
  time: timeSchema,
  timeZone: timeZoneSchema,
  /** Guild-clock calendar date (`YYYY-MM-DD`) the series begins; defaults to today on create. */
  startDate: calendarDateSchema,
  /** Guild-clock calendar date (`YYYY-MM-DD`), inclusive; null (the default) runs indefinitely. */
  endDate: calendarDateSchema.nullable(),
  durationMinutes: z
    .number()
    .int()
    .min(30)
    .max(8 * 60),
  leadDays: z.number().int().min(1).max(28),
  reminderHours: reminderHoursSchema,
  digestHours: z
    .number()
    .int()
    .min(0)
    .max(14 * 24),
  lockHours: z.number().int().min(0).max(72),
  roleTargets: roleTargetsSchema.nullable(),
  lootMethodId: z.string().min(1).nullable(),
  /** Default notes: each raid copies them when it is created; edit one raid with raid-update. */
  notes: notesSchema,
  /** A raid type (#418) from raid-type-list, filling instance and size from it. */
  raidTypeId: z.string().min(1).optional(),
  /** Several raids each night, back to back, as raid-create takes them. */
  parts: partsSchema.optional(),
  /** A retail raid's difficulty, copied to each raid; null for none. */
  difficulty: difficultySchema,
  /** A Mythic+ run's keystone level, copied to each run; null for none. */
  keystoneLevel: keystoneSchema,
};

const digestBeforeLock = (digestHours: number, lockHours: number) =>
  digestHours < lockHours
    ? error(
        'INVALID_TIMINGS',
        `digestHours (${digestHours}) must be at least lockHours (${lockHours})`,
        {
          suggestion: 'Send the digest at or before the roster is due',
          retryable: false,
        },
      )
    : null;

const invalidDate = (detail: string) =>
  error('INVALID_DATE', detail, { suggestion: 'Use YYYY-MM-DD', retryable: false });

/** `startDate` null means no lower bound (a row from before start dates existed). */
function checkDateRange(startDate: string | null | undefined, endDate: string | null | undefined) {
  const start = startDate == null ? null : parseCalendarDate(startDate);
  if (startDate != null && !start) {
    return invalidDate(`"${startDate}" is not a valid YYYY-MM-DD date`);
  }
  if (endDate == null) return null;
  const end = parseCalendarDate(endDate);
  if (!end) return invalidDate(`"${endDate}" is not a valid YYYY-MM-DD date`);
  if (start && end.epochDay < start.epochDay) {
    return invalidDate(`End date ${endDate} is before start date ${startDate}`);
  }
  return null;
}

export const scheduleCreate = command({
  name: 'schedule-create',
  description:
    'Create a recurring raid night, e.g. Molten Core every Monday and Wednesday at 20:00 Chicago ' +
    'time, or a weekly dungeon, battleground, or other event with kind (default raid; other may ' +
    'leave out size and instance). raidTypeId (#418) picks a raid type from raid-type-list and ' +
    'fills instance and size from it, overriding either given; parts instead runs several raids ' +
    'back to back each night, as raid-create takes them. startDate defaults to today; ' +
    'endDate (inclusive) defaults to none, so the series runs indefinitely until schedule-update ' +
    'gives it one. notes (what to bring, when to be on) are copied to each raid. A retail guild ' +
    'may give a raid a difficulty (lfr, normal, heroic, mythic; Mythic seats 20, the rest 10 to ' +
    '30) and run kind mythic-plus (5 players) with a keystoneLevel; both are copied to each ' +
    'event. Events are created ahead of time by schedule-materialize.',
  tier: 'leader',
  mutation: true,
  input: z
    .object({
      ...scheduleFields,
      instance: scheduleFields.instance.default(''),
      kind: scheduleFields.kind.default('raid'),
      access: scheduleFields.access.default('guild'),
      size: scheduleFields.size.default(null),
      startDate: scheduleFields.startDate.optional(),
      endDate: scheduleFields.endDate.default(null),
      durationMinutes: scheduleFields.durationMinutes.default(180),
      leadDays: scheduleFields.leadDays.default(7),
      reminderHours: scheduleFields.reminderHours.default([24]),
      digestHours: scheduleFields.digestHours.default(12),
      lockHours: scheduleFields.lockHours.default(2),
      roleTargets: scheduleFields.roleTargets.default(null),
      lootMethodId: scheduleFields.lootMethodId.default(null),
      notes: scheduleFields.notes.default(null),
      difficulty: scheduleFields.difficulty.optional(),
      keystoneLevel: scheduleFields.keystoneLevel.optional(),
    })
    .superRefine(kindRulesOrRaidType),
  handler: async (
    { raidTypeId, parts: partsInput, difficulty, keystoneLevel, ...input },
    { guildId, deps, now },
  ) => {
    const flavor = flavorOf(deps);
    const typed = await resolveTyped(deps, guildId, input.kind, {
      raidTypeId,
      parts: partsInput,
      instance: input.instance,
      size: input.size,
    });
    if (typed.error) return typed.error;
    const { raidType, night: parts, instance, size } = typed;
    const startDate = input.startDate ?? localDateOf(now(), input.timeZone);
    const invalid =
      flavorProblem(flavor, { kind: input.kind, difficulty, keystoneLevel }) ??
      sizeForKind(input.kind, size, flavor, difficulty ?? null) ??
      instanceForKind(input.kind, instance) ??
      targetsTooBig(size, input.roleTargets) ??
      digestBeforeLock(input.digestHours, input.lockHours) ??
      checkDateRange(startDate, input.endDate);
    if (invalid) return invalid;
    const schedule = await deps.raids.insertSchedule({
      guildId,
      name: input.name,
      instance,
      kind: input.kind,
      access: input.access,
      size,
      raidTypeId: parts?.raidTypeId ?? raidType?.id ?? null,
      ...(parts?.parts ? { parts: parts.parts } : {}),
      // Only set when given, so Forever's schedules keep their shape.
      ...(difficulty ? { difficulty } : {}),
      ...(keystoneLevel ? { keystoneLevel } : {}),
      recurrence: {
        weekdays: input.weekdays,
        time: input.time,
        timeZone: input.timeZone,
        startDate,
        endDate: input.endDate,
      },
      durationMinutes: input.durationMinutes,
      timings: {
        leadDays: input.leadDays,
        reminderHours: [...input.reminderHours].sort((a, b) => b - a),
        digestHours: input.digestHours,
        lockHours: input.lockHours,
      },
      roleTargets: input.roleTargets,
      lootMethodId: input.lootMethodId,
      notes: input.notes,
      configVersion: 1,
    });
    return success(schedule, {
      reasoning: `${schedule.name}: ${input.weekdays.join('/')} at ${input.time} ${input.timeZone}`,
    });
  },
});

function buildSchedulePatch(
  current: Schedule,
  input: Record<string, unknown> & {
    weekdays?: Schedule['recurrence']['weekdays'];
    time?: string;
    timeZone?: string;
    startDate?: string;
    endDate?: string | null;
    leadDays?: number;
    reminderHours?: number[];
    digestHours?: number;
    lockHours?: number;
  },
): Partial<Schedule> {
  const {
    weekdays,
    time,
    timeZone,
    startDate,
    endDate,
    leadDays,
    reminderHours,
    digestHours,
    lockHours,
    ...rest
  } = input;
  return {
    ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)),
    recurrence: {
      weekdays: weekdays ?? current.recurrence.weekdays,
      time: time ?? current.recurrence.time,
      timeZone: timeZone ?? current.recurrence.timeZone,
      startDate: startDate ?? current.recurrence.startDate ?? null,
      endDate: endDate === undefined ? (current.recurrence.endDate ?? null) : endDate,
      // Nights deleted from the calendar stay deleted.
      ...(current.recurrence.skipDates ? { skipDates: current.recurrence.skipDates } : {}),
    },
    timings: {
      leadDays: leadDays ?? current.timings.leadDays,
      reminderHours: [...(reminderHours ?? current.timings.reminderHours)].sort((a, b) => b - a),
      digestHours: digestHours ?? current.timings.digestHours,
      lockHours: lockHours ?? current.timings.lockHours,
    },
    configVersion: current.configVersion + 1,
  };
}

const typeOrParts = () =>
  error('INVALID_PARAMETERS', 'Give raidTypeId or parts, not both', {
    suggestion: 'Send parts alone for several raids, or raidTypeId alone for one',
    retryable: false,
  });

/**
 * schedule-update's parts fields: the new night when parts were given, none (null) when a
 * night of several raids gets one type, instance, or size by hand or a kind that can't have
 * parts, else nothing.
 */
function schedulePartsPatch(
  current: Schedule,
  night: ResolvedParts | null,
  { handTyped, kind }: { handTyped: boolean; kind: Schedule['kind'] },
): Partial<Schedule> {
  if (night) {
    return {
      instance: night.instance,
      size: night.size,
      raidTypeId: night.raidTypeId,
      parts: night.parts,
    };
  }
  return current.parts && (handTyped || kind !== 'raid') ? { parts: null } : {};
}

/** What's wrong with a merged schedule update, if anything (kind/size/instance/targets/timings/dates). */
function invalidScheduleUpdate(
  current: Schedule,
  input: {
    roleTargets?: Schedule['roleTargets'];
    digestHours?: number;
    lockHours?: number;
    startDate?: string;
    difficulty?: Schedule['difficulty'];
    keystoneLevel?: Schedule['keystoneLevel'];
  },
  kind: Schedule['kind'],
  size: number | null,
  instance: string,
  endDate: string | null,
  flavor: GameFlavor,
) {
  const difficulty =
    input.difficulty === undefined ? (current.difficulty ?? null) : input.difficulty;
  const keystoneLevel =
    input.keystoneLevel === undefined ? (current.keystoneLevel ?? null) : input.keystoneLevel;
  return (
    flavorProblem(flavor, { kind, difficulty, keystoneLevel }) ??
    sizeForKind(kind, size, flavor, difficulty) ??
    instanceForKind(kind, instance) ??
    targetsTooBig(
      size,
      input.roleTargets === undefined ? current.roleTargets : input.roleTargets,
    ) ??
    digestBeforeLock(
      input.digestHours ?? current.timings.digestHours,
      input.lockHours ?? current.timings.lockHours,
    ) ??
    checkDateRange(input.startDate ?? current.recurrence.startDate, endDate)
  );
}

export const scheduleUpdate = command({
  name: 'schedule-update',
  description:
    'Change a schedule (time, days, kind, size, timings, comp targets, default notes, and on ' +
    'retail its difficulty or keystoneLevel; null clears either). ' +
    'raidTypeId (#418) picks a raid type from raid-type-list and fills ' +
    'instance and size from it, overriding either given; parts sets several raids each night ' +
    'instead, and a raid type, instance, or size by hand drops them. startDate moves when the series begins; ' +
    'endDate (inclusive) stops it making new raids after that date, or send null to make it run ' +
    'indefinitely again. Raids not yet posted to Discord (more than the old leadDays ahead) are ' +
    'made again from the new schedule, unless they have signups or a leader edited them; raids ' +
    'already posted keep their time, size, comp, and notes; use raid-update for those. A new ' +
    'startDate or endDate that leaves open or locked raids outside the dates (posted, signed up ' +
    'for, or edited) is refused with RAIDS_OUTSIDE_DATES naming them, unless cancelOutside is ' +
    'true, which cancels them (signups stay for history).',
  tier: 'leader',
  mutation: true,
  input: z.object({
    scheduleId: z.string().min(1),
    ...z.object(scheduleFields).partial().shape,
    cancelOutside: z.boolean().optional(),
  }),
  handler: async (
    { scheduleId, raidTypeId, parts: partsInput, cancelOutside, ...given },
    { guildId, deps, now },
  ) => {
    const current = await deps.raids.getSchedule(guildId, scheduleId);
    if (!current) return scheduleNotFound();
    const input = withoutNoopClears(current, given);
    if (raidTypeId !== undefined && partsInput !== undefined) return typeOrParts();
    const kind = input.kind ?? current.kind;
    // The merged schedule must still make sense: null size means open, so it isn't `??`.
    const typed = await resolveTyped(deps, guildId, kind, {
      raidTypeId,
      parts: partsInput,
      instance: input.instance,
      size: input.size === undefined ? current.size : input.size,
    });
    if (typed.error) return typed.error;
    const { raidType, night, instance, size } = typed;
    const endDate =
      input.endDate === undefined ? (current.recurrence.endDate ?? null) : input.endDate;
    const invalid = invalidScheduleUpdate(
      current,
      input,
      kind,
      size,
      instance ?? current.instance,
      endDate,
      flavorOf(deps),
    );
    if (invalid) return invalid;

    // New dates that leave raids people can already see outside them: cancel those, or ask first.
    const outside = await raidsOutsideDates(deps, guildId, current, input, endDate, now());
    if (outside.length && !cancelOutside) return outsideDates(current, outside);

    const patch = buildSchedulePatch(current, {
      ...input,
      ...(raidType
        ? { instance: raidType.name, size: raidType.size, raidTypeId: raidType.id }
        : {}),
      ...schedulePartsPatch(current, night, {
        handTyped: raidType !== null || input.instance !== undefined || input.size !== undefined,
        kind,
      }),
    });
    const updated = await deps.raids.updateSchedule(guildId, scheduleId, patch);
    for (const event of outside) {
      await deps.raids.updateEvent(guildId, event.id, { status: 'cancelled', cancelledAt: now() });
    }
    const redone = await redoUnseen(deps, guildId, current, updated, now());
    return success(
      { ...updated, cancelled: outside.length },
      { reasoning: updateReasoning(updated, redone, outside.length) },
    );
  },
});

/** "Raid night is now version 3; 12 raids not yet posted made again; 2 raids cancelled". */
function updateReasoning(updated: Schedule, redone: number, cancelled: number): string {
  const plural = (n: number) => `${n} raid${n === 1 ? '' : 's'}`;
  return [
    `${updated.name} is now version ${updated.configVersion}`,
    redone ? `${plural(redone)} not yet posted made again` : '',
    cancelled ? `${plural(cancelled)} outside its dates cancelled` : '',
  ]
    .filter(Boolean)
    .join('; ');
}

/**
 * When an update changes the start or end date: the schedule's open or locked raids still to
 * start whose night falls outside the new dates, leaving out the ones nobody has seen yet (the
 * update removes those anyway). Empty when neither date changes.
 */
async function raidsOutsideDates(
  deps: RaidsDeps,
  guildId: string,
  schedule: Schedule,
  input: { startDate?: string; endDate?: string | null },
  endDate: string | null,
  at: number,
): Promise<RaidEvent[]> {
  if (input.startDate === undefined && input.endDate === undefined) return [];
  const startDate = input.startDate ?? schedule.recurrence.startDate ?? null;
  const zone = schedule.recurrence.timeZone;
  const unseen = new Set((await unseenRaids(deps, guildId, schedule, at)).map((e) => e.id));
  const live = await deps.raids.listEvents(guildId, {
    scheduleId: schedule.id,
    from: at,
    statuses: ['open', 'locked'],
  });
  return live.filter((event) => {
    if (unseen.has(event.id)) return false;
    const date = localDateOf(event.startsAt, zone);
    return (startDate !== null && date < startDate) || (endDate !== null && date > endDate);
  });
}

/** RAIDS_OUTSIDE_DATES: the raids new dates would leave behind, by name and date. */
function outsideDates(schedule: Schedule, raids: RaidEvent[]) {
  const zone = schedule.recurrence.timeZone;
  const named = raids
    .slice(0, 5)
    .map((event) => `${event.name} on ${localDateOf(event.startsAt, zone)}`)
    .join(', ');
  const more = raids.length > 5 ? ` and ${raids.length - 5} more` : '';
  const n = raids.length;
  return error(
    'RAIDS_OUTSIDE_DATES',
    `${n} raid${n === 1 ? '' : 's'} of ${schedule.name} already posted or signed up for would fall outside the new dates: ${named}${more}`,
    {
      suggestion:
        'Send cancelOutside: true to cancel them (signups stay for history), or pick dates that keep them',
    },
  );
}

/** Deletes past raids and their signups, for schedule-delete's `deletePastRaids`. */
async function deleteRaids(deps: RaidsDeps, guildId: string, raids: RaidEvent[]): Promise<void> {
  for (const event of raids) {
    for (const signup of await deps.raids.listSignups(guildId, event.id)) {
      await deps.raids.deleteSignup(guildId, signup.id);
    }
    await deps.raids.deleteEvent(guildId, event.id);
  }
}

export const scheduleDelete = command({
  name: 'schedule-delete',
  description:
    'Delete a recurring schedule. Shows a preview first; confirm to delete. Cancels its upcoming ' +
    'open or locked raids (signups stay for history), and removes the ones not yet posted to ' +
    'Discord that have no signups and no edits; past raids stay on the calendar, and ' +
    'schedule-materialize stops creating new ones. Set deletePastRaids to also delete the past ' +
    'raids themselves (and their signups) instead of keeping them for history. Use schedule-update ' +
    'with an endDate instead to stop it without losing the schedule.',
  tier: 'leader',
  destructive: true,
  input: z.object({
    scheduleId: z.string().min(1),
    deletePastRaids: z.boolean().optional().default(false),
  }),
  handler: async ({ scheduleId, deletePastRaids }, { guildId, deps, dryRun, now }) => {
    const schedule = await deps.raids.getSchedule(guildId, scheduleId);
    if (!schedule) return scheduleNotFound();
    const all = await deps.raids.listEvents(guildId, { scheduleId });
    // Raids nobody has seen yet go with the schedule; the rest are cancelled, for history.
    const unseen = await unseenRaids(deps, guildId, schedule, now());
    const gone = new Set(unseen.map((e) => e.id));
    // A raid that has ended is past even if nobody marked it done: it is kept, never cancelled.
    const ended = (e: RaidEvent) => e.startsAt + e.durationMinutes * 60_000 <= now();
    const upcoming = all
      .filter((e) => isLive(e) && !ended(e) && !gone.has(e.id))
      .sort((a, b) => a.startsAt - b.startsAt);
    const past = all.filter((e) => !isLive(e) || ended(e));
    if (dryRun) {
      const named = ({ id, name, startsAt }: RaidEvent) => ({ id, name, startsAt });
      return success(
        {
          willDelete: schedule,
          raids: upcoming.length,
          willCancel: upcoming.map(named),
          willRemove: [...unseen].sort((a, b) => a.startsAt - b.startsAt).map(named),
          pastRaids: past.length,
        },
        {
          reasoning: upcoming.length
            ? `Deletes ${schedule.name}; cancels ${upcoming.length} upcoming raid${upcoming.length === 1 ? '' : 's'}`
            : `Deletes ${schedule.name}; it has no upcoming raids`,
        },
      );
    }
    for (const event of unseen) await deps.raids.deleteEvent(guildId, event.id);
    for (const event of upcoming) {
      await deps.raids.updateEvent(guildId, event.id, { status: 'cancelled', cancelledAt: now() });
    }
    if (deletePastRaids) await deleteRaids(deps, guildId, past);
    await deps.raids.deleteSchedule(guildId, scheduleId);
    return success(
      {
        deleted: schedule,
        cancelled: upcoming.length,
        deletedPastRaids: deletePastRaids ? past.length : 0,
      },
      { reasoning: `${schedule.name} deleted` },
    );
  },
});

export const scheduleList = command({
  name: 'schedule-list',
  description:
    'List raid schedules, each with its nextStartsAt occurrence (null once its endDate has passed).',
  tier: 'member',
  input: z.object({}),
  handler: async (_input, { guildId, deps, now }) => {
    const schedules = await deps.raids.listSchedules(guildId);
    const at = now();
    return success(
      schedules.map((s) => ({ ...s, nextStartsAt: nextOccurrence(s.recurrence, at) })),
    );
  },
});

/**
 * The raid a schedule makes for one night: its own fields, raid type (#418; absent on older
 * rows reads as null), and its raids and split when it runs several a night.
 */
const eventFromSchedule = (
  guildId: string,
  schedule: Schedule,
  startsAt: number,
): Omit<RaidEvent, 'id'> => ({
  guildId,
  scheduleId: schedule.id,
  name: schedule.name,
  instance: schedule.instance,
  kind: schedule.kind,
  access: accessOf(schedule),
  size: schedule.size,
  raidTypeId: schedule.raidTypeId ?? null,
  ...(schedule.parts ? { parts: schedule.parts, subRaidCount: partsSplit(schedule.parts) } : {}),
  ...(schedule.difficulty ? { difficulty: schedule.difficulty } : {}),
  ...(schedule.keystoneLevel ? { keystoneLevel: schedule.keystoneLevel } : {}),
  startsAt,
  durationMinutes: schedule.durationMinutes,
  status: 'open',
  roleTargets: schedule.roleTargets,
  lootMethodId: schedule.lootMethodId,
  notes: schedule.notes,
  rosterApprovedAt: null,
  rosterApprovedBy: null,
  configVersion: schedule.configVersion,
});

/**
 * Creates a schedule's raids for the next `SCHEDULE_AHEAD_DAYS`. A night that already has one of
 * its raids, even a cancelled or rescheduled one, is passed over: one raid per schedule per
 * local date.
 */
async function materializeSchedule(
  deps: RaidsDeps,
  guildId: string,
  schedule: Schedule,
  from: number,
): Promise<RaidEvent[]> {
  const to = from + SCHEDULE_AHEAD_DAYS * DAY_MS;
  const zone = schedule.recurrence.timeZone;
  const taken = new Set<number | string>();
  // A day early, so a raid rescheduled earlier than the window still holds its night.
  for (const e of await deps.raids.listEvents(guildId, {
    scheduleId: schedule.id,
    from: from - DAY_MS,
    to,
  })) {
    taken.add(e.startsAt);
    taken.add(localDateOf(e.startsAt, zone));
  }
  const created: RaidEvent[] = [];
  for (const startsAt of occurrences(schedule.recurrence, from, to)) {
    if (taken.has(startsAt) || taken.has(localDateOf(startsAt, zone))) continue;
    created.push(await deps.raids.insertEvent(eventFromSchedule(guildId, schedule, startsAt)));
  }
  return created;
}

/**
 * A schedule's raids nobody has seen yet: not on Discord (after its `leadDays`), no signups, and
 * not edited by a leader. Changing or deleting the schedule removes these outright.
 */
async function unseenRaids(
  deps: RaidsDeps,
  guildId: string,
  schedule: Schedule,
  at: number,
): Promise<RaidEvent[]> {
  const ahead = await deps.raids.listEvents(guildId, {
    scheduleId: schedule.id,
    from: at + schedule.timings.leadDays * DAY_MS,
    statuses: ['open'],
  });
  const unseen: RaidEvent[] = [];
  for (const event of ahead) {
    if (event.updatedAt) continue;
    if ((await deps.raids.listSignups(guildId, event.id)).length) continue;
    unseen.push(event);
  }
  return unseen;
}

/**
 * After a schedule changes, its raids nobody has seen yet are made again from the new schedule.
 * Returns how many were removed.
 */
async function redoUnseen(
  deps: RaidsDeps,
  guildId: string,
  before: Schedule,
  after: Schedule,
  at: number,
): Promise<number> {
  const unseen = await unseenRaids(deps, guildId, before, at);
  for (const event of unseen) await deps.raids.deleteEvent(guildId, event.id);
  await materializeSchedule(deps, guildId, after, at);
  return unseen.length;
}

export const scheduleMaterialize = command({
  name: 'schedule-materialize',
  description:
    `Create the raid events each schedule needs over the next ${SCHEDULE_AHEAD_DAYS} days, ` +
    'so they show on the calendar; the coordinator posts each to Discord only leadDays before it ' +
    'starts. Safe to run repeatedly: a night that already has one of the schedule’s raids, even a ' +
    'cancelled or rescheduled one, is passed over.',
  tier: 'leader',
  mutation: true,
  input: z.object({ scheduleId: z.string().min(1).optional() }),
  handler: async ({ scheduleId }, { guildId, deps, now }) => {
    let schedules: Schedule[];
    if (scheduleId) {
      const one = await deps.raids.getSchedule(guildId, scheduleId);
      if (!one) return scheduleNotFound();
      schedules = [one];
    } else {
      schedules = await deps.raids.listSchedules(guildId);
    }

    const from = now();
    const created: RaidEvent[] = [];
    for (const schedule of schedules) {
      created.push(...(await materializeSchedule(deps, guildId, schedule, from)));
    }
    return success(
      { created },
      {
        reasoning: created.length
          ? `Created ${created.length} raid${created.length === 1 ? '' : 's'}`
          : 'Every upcoming raid already exists',
      },
    );
  },
});
