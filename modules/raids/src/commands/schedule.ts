import { roleTargetsSchema } from '@vintage/comp-solver';
import { error, success } from '@vintage/guild-kit';
import { z } from 'zod';
import { accessOf, RAID_ACCESS, type RaidEvent, type Schedule, WEEKDAYS } from '../contract';
import { isValidTime, isValidTimeZone, nextOccurrence, occurrences } from '../domain/recurrence';
import { command } from '../store';
import {
  eventSizeSchema,
  instanceForKind,
  kindRulesOrRaidType,
  kindSchema,
  notesSchema,
  resolveRaidTypeId,
  scheduleNotFound,
  sizeForKind,
  targetsTooBig,
} from './shared';

const DAY_MS = 24 * 60 * 60 * 1000;

const timeSchema = z.string().refine(isValidTime, { message: 'Use 24-hour HH:MM, e.g. "20:00"' });
const timeZoneSchema = z
  .string()
  .refine(isValidTimeZone, { message: 'Use an IANA time zone, e.g. "America/Chicago"' });
const weekdaysSchema = z.array(z.enum(WEEKDAYS)).min(1);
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
};

const digestBeforeLock = (digestHours: number, lockHours: number) =>
  digestHours < lockHours
    ? error(
        'INVALID_TIMINGS',
        `digestHours (${digestHours}) must be at least lockHours (${lockHours})`,
        {
          suggestion: 'Send the digest at or before signups lock',
          retryable: false,
        },
      )
    : null;

export const scheduleCreate = command({
  name: 'schedule-create',
  description:
    'Create a recurring raid night, e.g. Molten Core every Monday and Wednesday at 20:00 Chicago ' +
    'time, or a weekly dungeon, battleground, or other event with kind (default raid; other may ' +
    'leave out size and instance). raidTypeId (#418) picks a raid type from raid-type-list and ' +
    'fills instance and size from it, overriding either given. notes (what to bring, when to be ' +
    'on) are copied to each raid. Events are created ahead of time by schedule-materialize.',
  tier: 'leader',
  mutation: true,
  input: z
    .object({
      ...scheduleFields,
      instance: scheduleFields.instance.default(''),
      kind: scheduleFields.kind.default('raid'),
      access: scheduleFields.access.default('guild'),
      size: scheduleFields.size.default(null),
      durationMinutes: scheduleFields.durationMinutes.default(180),
      leadDays: scheduleFields.leadDays.default(7),
      reminderHours: scheduleFields.reminderHours.default([24]),
      digestHours: scheduleFields.digestHours.default(12),
      lockHours: scheduleFields.lockHours.default(2),
      roleTargets: scheduleFields.roleTargets.default(null),
      lootMethodId: scheduleFields.lootMethodId.default(null),
      notes: scheduleFields.notes.default(null),
    })
    .superRefine(kindRulesOrRaidType),
  handler: async ({ raidTypeId, ...input }, { guildId, deps }) => {
    const resolved = await resolveRaidTypeId(deps, guildId, raidTypeId);
    if (resolved.error) return resolved.error;
    const { raidType } = resolved;
    const instance = raidType ? raidType.name : input.instance;
    const size = raidType ? raidType.size : input.size;
    const invalid =
      sizeForKind(input.kind, size) ??
      instanceForKind(input.kind, instance) ??
      targetsTooBig(size, input.roleTargets) ??
      digestBeforeLock(input.digestHours, input.lockHours);
    if (invalid) return invalid;
    const schedule = await deps.raids.insertSchedule({
      guildId,
      name: input.name,
      instance,
      kind: input.kind,
      access: input.access,
      size,
      raidTypeId: raidType?.id ?? null,
      recurrence: { weekdays: input.weekdays, time: input.time, timeZone: input.timeZone },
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
      active: true,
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
    leadDays?: number;
    reminderHours?: number[];
    digestHours?: number;
    lockHours?: number;
  },
): Partial<Schedule> {
  const { weekdays, time, timeZone, leadDays, reminderHours, digestHours, lockHours, ...rest } =
    input;
  return {
    ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)),
    recurrence: {
      weekdays: weekdays ?? current.recurrence.weekdays,
      time: time ?? current.recurrence.time,
      timeZone: timeZone ?? current.recurrence.timeZone,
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

export const scheduleUpdate = command({
  name: 'schedule-update',
  description:
    'Change a schedule (time, days, kind, size, timings, comp targets, default notes) or pause it ' +
    'with active: false. raidTypeId (#418) picks a raid type from raid-type-list and fills ' +
    'instance and size from it, overriding either given. Raids already created keep their time, ' +
    'size, comp, and notes; use raid-update for those.',
  tier: 'leader',
  mutation: true,
  input: z.object({
    scheduleId: z.string().min(1),
    ...z.object(scheduleFields).partial().shape,
    active: z.boolean().optional(),
  }),
  handler: async ({ scheduleId, raidTypeId, ...input }, { guildId, deps }) => {
    const current = await deps.raids.getSchedule(guildId, scheduleId);
    if (!current) return scheduleNotFound();
    const resolved = await resolveRaidTypeId(deps, guildId, raidTypeId);
    if (resolved.error) return resolved.error;
    const { raidType } = resolved;
    const instance = raidType ? raidType.name : input.instance;
    const size = raidType ? raidType.size : input.size === undefined ? current.size : input.size;
    // The merged schedule must still make sense: null size means open, so it isn't `??`.
    const kind = input.kind ?? current.kind;
    const invalid =
      sizeForKind(kind, size) ??
      instanceForKind(kind, instance ?? current.instance) ??
      targetsTooBig(
        size,
        input.roleTargets === undefined ? current.roleTargets : input.roleTargets,
      ) ??
      digestBeforeLock(
        input.digestHours ?? current.timings.digestHours,
        input.lockHours ?? current.timings.lockHours,
      );
    if (invalid) return invalid;

    const patch = buildSchedulePatch(current, {
      ...input,
      ...(raidType
        ? { instance: raidType.name, size: raidType.size, raidTypeId: raidType.id }
        : {}),
    });
    const updated = await deps.raids.updateSchedule(guildId, scheduleId, patch);
    return success(updated, {
      reasoning: `${updated.name} is now version ${updated.configVersion}`,
    });
  },
});

export const scheduleList = command({
  name: 'schedule-list',
  description:
    'List raid schedules (active ones unless includeInactive), each with its nextStartsAt occurrence.',
  tier: 'member',
  input: z.object({ includeInactive: z.boolean().default(false) }),
  handler: async ({ includeInactive }, { guildId, deps, now }) => {
    const schedules = await deps.raids.listSchedules(
      guildId,
      includeInactive ? {} : { active: true },
    );
    const at = now();
    return success(
      schedules.map((s) => ({
        ...s,
        nextStartsAt: s.active ? nextOccurrence(s.recurrence, at) : null,
      })),
    );
  },
});

/** A schedule's raid type (#418) for a materialized event; absent on older rows reads as null. */
const raidTypeIdOf = (schedule: Schedule): string | null => schedule.raidTypeId ?? null;

export const scheduleMaterialize = command({
  name: 'schedule-materialize',
  description:
    'Create the raid events each active schedule needs over its lead window (default 7 days). ' +
    'Safe to run repeatedly: an occurrence that already has an event, even a cancelled one, is skipped.',
  tier: 'leader',
  mutation: true,
  input: z.object({ scheduleId: z.string().min(1).optional() }),
  handler: async ({ scheduleId }, { guildId, deps, now }) => {
    let schedules: Schedule[];
    if (scheduleId) {
      const one = await deps.raids.getSchedule(guildId, scheduleId);
      if (!one) return scheduleNotFound();
      schedules = one.active ? [one] : [];
    } else {
      schedules = await deps.raids.listSchedules(guildId, { active: true });
    }

    const from = now();
    const created: RaidEvent[] = [];
    for (const schedule of schedules) {
      const to = from + schedule.timings.leadDays * DAY_MS;
      const existing = new Set(
        (await deps.raids.listEvents(guildId, { scheduleId: schedule.id, from, to })).map(
          (e) => e.startsAt,
        ),
      );
      for (const startsAt of occurrences(schedule.recurrence, from, to)) {
        if (existing.has(startsAt)) continue;
        created.push(
          await deps.raids.insertEvent({
            guildId,
            scheduleId: schedule.id,
            name: schedule.name,
            instance: schedule.instance,
            kind: schedule.kind,
            access: accessOf(schedule),
            size: schedule.size,
            raidTypeId: raidTypeIdOf(schedule),
            startsAt,
            durationMinutes: schedule.durationMinutes,
            status: 'open',
            roleTargets: schedule.roleTargets,
            lootMethodId: schedule.lootMethodId,
            notes: schedule.notes,
            rosterApprovedAt: null,
            rosterApprovedBy: null,
            configVersion: schedule.configVersion,
          }),
        );
      }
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
