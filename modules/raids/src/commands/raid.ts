import { roleTargetsSchema } from '@vintage/comp-solver/schemas';
import type { SignupStatus } from '@vintage/comp-solver/types';
import { error, success, type Tier, tierAllows } from '@vintage/guild-kit';
import type { GameFlavor, RaidDifficulty } from '@vintage/wow-data';
import { z } from 'zod';
import {
  accessOf,
  kindOf,
  normalizeShortCode,
  onDiscord,
  RAID_ACCESS,
  RAID_STATUSES,
  type RaidAccess,
  type RaidEvent,
  type RaidType,
  type Schedule,
  type Signup,
  sizeLabel,
} from '../contract';
import { localDateOf, resolveAbsenceCoverage } from '../domain/absence';
import { locksAt, postsAt, timingsFor } from '../domain/timings';
import { command, type RaidsDeps } from '../store';
import {
  difficultySchema,
  eventNotFound,
  flavorOf,
  flavorProblem,
  instanceForKind,
  instanceUpdateSchema,
  instantSchema,
  isLive,
  keystoneSchema,
  kindRulesOrRaidType,
  kindSchema,
  lookupRaidType,
  notesSchema,
  optionalInstanceSchema,
  optionalSizeSchema,
  partsSchema,
  type ResolvedParts,
  raidClosed,
  raidTypeNotFound,
  resolveTyped,
  rosterApproved,
  signupsFor,
  sizeForKind,
  targetsTooBig,
  withoutNoopClears,
} from './shared';

const DAY_MS = 24 * 60 * 60 * 1000;

const inPast = () =>
  error('RAID_IN_PAST', 'That time has already passed', {
    suggestion: 'Pick a future start time',
    retryable: false,
  });

/**
 * An outside run (loot-council LC9): an officer records a run the guild didn't schedule, so its
 * event is made after it happened. Only an open event, which expects nobody and sends no
 * reminders; since its start has passed it gets no signup post and members can't sign up (a
 * leader still can, until it's recorded, to match the guildmates who went). Once its
 * export is recorded it gets the usual raid summary, like any recorded raid.
 */
const outsideRun = (access: RaidAccess, tier: Tier) =>
  access === 'open' && tierAllows(tier, 'officer');

/** Signup counts by status, for summaries anyone in the guild may see. */
function countByStatus(signups: Signup[]): Record<SignupStatus, number> {
  const counts = { accepted: 0, late: 0, tentative: 0, bench: 0, declined: 0 };
  for (const s of signups) counts[s.status]++;
  return counts;
}

export const raidCreate = command({
  name: 'raid-create',
  description:
    'Create a one-off event (not from a schedule), open for signups: a raid (10, 20 or 40), a ' +
    'dungeon (5), a battleground (10, 15 or 40), or another event (kind other, e.g. a ' +
    'levelling group: size 1 to 40 or none for open with no cap or queue; instance optional). ' +
    'raidTypeId (#418) picks a raid type from raid-type-list and fills instance and size from ' +
    'it, overriding either given. parts (instead of raidTypeId) runs several raids back to back ' +
    'on one signup, e.g. [{raidTypeId: onyxias-lair}, {raidTypeId: barrow-deeps, groups: 2}] ' +
    'for "Onyxia\'s Lair, then Barrow Deeps ×2": groups 2 or 4 splits that raid into sub-raids, ' +
    'and the night seats its largest split raid. roleTargets default to the kind: raid comps by ' +
    'size, 1 tank/1 healer/3 dps for dungeons, no tank for battlegrounds, none for other. notes ' +
    '(up to 500 characters) say what to bring and when to be on; members see them on the ' +
    'signup card. An officer may give an open event (access open) a start that has passed, to ' +
    'record an outside run’s addon export against it (raid-export-record), e.g. a pick-up raid ' +
    'run in RCLootCouncil (loot-council LC9). A retail guild may give a raid a difficulty (lfr, ' +
    'normal, heroic, mythic: Mythic seats 20, the rest flex 10 to 30) and run kind mythic-plus ' +
    '(5 players) with a keystoneLevel (+2 and up); a Forever guild has neither.',
  tier: 'leader',
  mutation: true,
  input: z
    .object({
      name: z.string().trim().min(1).max(60),
      instance: optionalInstanceSchema,
      kind: kindSchema.default('raid'),
      access: z.enum(RAID_ACCESS).default('guild'),
      size: optionalSizeSchema,
      raidTypeId: z.string().min(1).optional(),
      parts: partsSchema.optional(),
      startsAt: instantSchema,
      durationMinutes: z
        .number()
        .int()
        .min(30)
        .max(8 * 60)
        .default(180),
      roleTargets: roleTargetsSchema.nullable().default(null),
      lootMethodId: z.string().min(1).nullable().default(null),
      notes: notesSchema.default(null),
      difficulty: difficultySchema.optional(),
      keystoneLevel: keystoneSchema.optional(),
    })
    .superRefine(kindRulesOrRaidType),
  handler: async (
    { raidTypeId, parts: partsInput, difficulty, keystoneLevel, ...input },
    { caller, guildId, deps, now },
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
    const invalid =
      flavorProblem(flavor, { kind: input.kind, difficulty, keystoneLevel }) ??
      sizeForKind(input.kind, size, flavor, difficulty ?? null) ??
      instanceForKind(input.kind, instance) ??
      targetsTooBig(size, input.roleTargets);
    if (invalid) return invalid;
    if (input.startsAt <= now() && !outsideRun(input.access, caller.tier)) return inPast();
    const event = await deps.raids.insertEvent({
      guildId,
      scheduleId: null,
      ...input,
      instance,
      size,
      raidTypeId: parts?.raidTypeId ?? raidType?.id ?? null,
      ...(parts ? { parts: parts.parts, subRaidCount: parts.subRaidCount } : {}),
      // Only set when given, so Forever's events keep their shape.
      ...(difficulty ? { difficulty } : {}),
      ...(keystoneLevel ? { keystoneLevel } : {}),
      status: 'open',
      rosterApprovedAt: null,
      rosterApprovedBy: null,
      configVersion: 1,
    });
    return success(event, {
      reasoning: `${event.name} (${sizeLabel(event.kind, event.size)}) is open for signups`,
    });
  },
});

const GROUP_SIZE = 5;

async function clearOutOfRangeGroups(
  deps: {
    raids: {
      listSignups: (g: string, e: string) => Promise<Signup[]>;
      updateSignup: (g: string, id: string, p: { group: null }) => Promise<unknown>;
    };
  },
  guildId: string,
  eventId: string,
  nextSize: number,
) {
  const maxGroup = Math.max(1, Math.ceil(nextSize / GROUP_SIZE));
  const signups = await deps.raids.listSignups(guildId, eventId);
  for (const s of signups) {
    if (s.group !== null && s.group > maxGroup) {
      await deps.raids.updateSignup(guildId, s.id, { group: null });
    }
  }
}

function raidUpdateReasoning(
  updated: { name: string; kind: RaidEvent['kind']; size: number | null; instance: string },
  input: {
    name?: string;
    startsAt?: number;
    notes?: string | null;
    instance?: string;
    size?: number | null;
    roleTargets?: unknown;
    difficulty?: unknown;
    keystoneLevel?: unknown;
  },
): string {
  const what = [
    input.name === undefined ? null : 'renamed',
    input.startsAt === undefined ? null : 'moved',
    input.notes === undefined ? null : 'notes saved',
    input.instance === undefined ? null : `instance set (${updated.instance || 'none'})`,
    input.size === undefined ? null : `resized (${sizeLabel(updated.kind, updated.size)})`,
    input.roleTargets === undefined ? null : 'comp updated',
    input.difficulty === undefined ? null : 'difficulty set',
    input.keystoneLevel === undefined ? null : 'keystone set',
  ];
  const changed = what.filter(Boolean);
  return changed.length
    ? `${updated.name} ${changed.join(', ')}; signups kept`
    : `${updated.name} unchanged`;
}

/** Only the fields actually given, so an omitted one leaves the raid's own value alone. */
function raidUpdatePatch(input: {
  name?: string;
  startsAt?: number;
  notes?: string | null;
  instance?: string;
  size?: number | null;
  roleTargets?: RaidEvent['roleTargets'];
  difficulty?: RaidEvent['difficulty'];
  keystoneLevel?: RaidEvent['keystoneLevel'];
}): Partial<RaidEvent> {
  return {
    ...(input.name === undefined ? {} : { name: input.name }),
    ...(input.startsAt === undefined ? {} : { startsAt: input.startsAt }),
    ...(input.notes === undefined ? {} : { notes: input.notes }),
    ...(input.instance === undefined ? {} : { instance: input.instance }),
    ...(input.size === undefined ? {} : { size: input.size }),
    ...(input.roleTargets === undefined ? {} : { roleTargets: input.roleTargets }),
    ...(input.difficulty === undefined ? {} : { difficulty: input.difficulty }),
    ...(input.keystoneLevel === undefined ? {} : { keystoneLevel: input.keystoneLevel }),
  };
}

/** raid-update's raid-type fields (#418), or none when no type was picked. */
function raidTypeUpdatePatch(
  raidType: RaidType | null,
  at: number,
  by: string | null,
): Partial<RaidEvent> {
  if (!raidType) return {};
  return {
    raidTypeId: raidType.id,
    raidTypeChange: {
      at,
      by,
      raidTypeId: raidType.id,
      name: raidType.name,
      size: raidType.size,
      raidsCount: 1,
    },
  };
}

/**
 * One type, instance, or size makes a raid one raid again: its split goes with its leaders,
 * whether it came from its parts or from raid-split (#620), and so does a notice of it not yet
 * sent. A new type's own notice goes after this patch. Nothing when it isn't split.
 */
function splitClearedPatch(event: RaidEvent): Partial<RaidEvent> {
  if (!event.parts && !event.subRaidCount) return {};
  return { parts: null, subRaidCount: null, subRaidLeaders: null, raidTypeChange: null };
}

/**
 * raid-update's parts fields: the new night's parts, split, and type change when parts were
 * given; cleared parts and split when the raid gets one type, instance, or size by hand;
 * nothing otherwise.
 */
function partsUpdatePatch(
  event: RaidEvent,
  night: ResolvedParts | null,
  handTyped: boolean,
  at: number,
  by: string | null,
): Partial<RaidEvent> {
  if (night) {
    const sameSplit = night.subRaidCount === (event.subRaidCount ?? null);
    return {
      parts: night.parts,
      raidTypeId: night.raidTypeId,
      subRaidCount: night.subRaidCount,
      subRaidLeaders: sameSplit ? (event.subRaidLeaders ?? null) : null,
      raidTypeChange: {
        at,
        by,
        raidTypeId: night.raidTypeId,
        name: night.instance,
        size: night.size,
        // The name already says how it splits ("Barrow Deeps ×2"), so the notice reads "now …".
        raidsCount: 1,
      },
    };
  }
  return handTyped ? splitClearedPatch(event) : {};
}

/**
 * A raid that moves needs its roster approved again (TJ, 2026-12-05): it opens for signups right
 * away and its approval is cleared. Seats and groups stay as the leaders' starting point, and
 * approving again locks it.
 */
function reopenPatch(event: RaidEvent, startsAt: number | undefined): Partial<RaidEvent> {
  const moved = startsAt !== undefined && startsAt !== event.startsAt;
  if (!moved || kindOf(event) !== 'raid') return {};
  if (event.status !== 'locked' && event.rosterApprovedAt === null) return {};
  return { status: 'open', rosterApprovedAt: null, rosterApprovedBy: null };
}

/**
 * Why raid-update can't change this raid: it's finished, the new time has passed, or new raids
 * for the night come after its roster was approved and posted.
 */
function updateRefused(
  event: RaidEvent,
  startsAt: number | undefined,
  newParts: boolean,
  at: number,
) {
  if (!isLive(event)) return raidClosed(event);
  if (startsAt !== undefined && startsAt <= at) return inPast();
  if (newParts && event.rosterApprovedAt !== null) return rosterApproved(event);
  return null;
}

/** raid-update's reasoning: the type-change wording when a type was picked, else the usual one. */
function raidUpdateReasoningWithType(
  event: RaidEvent,
  updated: RaidEvent,
  raidType: RaidType | null,
  input: Parameters<typeof raidUpdateReasoning>[1],
): string {
  return raidType
    ? `${updated.name} is now ${raidType.name} (${sizeLabel(event.kind, raidType.size)}); signups kept`
    : raidUpdateReasoning(updated, input);
}

/** The difficulty and keystone a raid would have after an update, checked with its size. */
function retailUpdateProblem(
  flavor: GameFlavor,
  event: RaidEvent,
  input: { difficulty?: RaidDifficulty | null; keystoneLevel?: number | null },
  nextSize: number | null,
) {
  const difficulty = input.difficulty === undefined ? (event.difficulty ?? null) : input.difficulty;
  const keystoneLevel =
    input.keystoneLevel === undefined ? (event.keystoneLevel ?? null) : input.keystoneLevel;
  return (
    flavorProblem(flavor, { kind: event.kind, difficulty, keystoneLevel }) ??
    sizeForKind(event.kind, nextSize, flavor, difficulty)
  );
}

export const raidUpdate = command({
  name: 'raid-update',
  description:
    'Update a raid after it exists: rename it, move its start time (a recurring raid rescheduled ' +
    'to another day still holds its original night, so the schedule won’t make a new raid there), change its notes (what to bring, when to ' +
    'be on; empty or null clears them), change its instance (empty only for kind other), change its ' +
    'size (nullable for kind other), change its comp roleTargets (null resets to the kind ' +
    'default), or pick a raid type (#418, raidTypeId from raid-type-list) which fills instance ' +
    'and size from it, overriding either given, and tells the signup channel. parts (as on ' +
    'raid-create) changes the raids the night runs back to back, and its split; refused once the ' +
    'roster is approved and posted. A raid type, instance, or size by hand drops the parts. Give ' +
    'at least one. Allowed while open or locked, including after start; completed and cancelled ' +
    'raids refuse. Signups and seats are kept. Moving a raid with an approved roster opens it ' +
    'for signups and clears the approval, so a leader approves it again. On retail, difficulty ' +
    '(a raid’s) and keystoneLevel (a Mythic+ run’s) change too; null clears either.',
  tier: 'leader',
  mutation: true,
  input: z
    .object({
      eventId: z.string().min(1),
      name: z.string().trim().min(1).max(60).optional(),
      startsAt: instantSchema.optional(),
      notes: notesSchema.optional(),
      instance: instanceUpdateSchema,
      size: optionalSizeSchema.optional(),
      raidTypeId: z.string().min(1).optional(),
      parts: partsSchema.optional(),
      roleTargets: roleTargetsSchema.nullable().optional(),
      difficulty: difficultySchema.optional(),
      keystoneLevel: keystoneSchema.optional(),
    })
    .refine((i) => i.raidTypeId === undefined || i.parts === undefined, {
      message: 'Give raidTypeId or parts, not both',
    })
    .refine(
      (i) =>
        i.name !== undefined ||
        i.startsAt !== undefined ||
        i.notes !== undefined ||
        i.instance !== undefined ||
        i.size !== undefined ||
        i.raidTypeId !== undefined ||
        i.parts !== undefined ||
        i.roleTargets !== undefined ||
        i.difficulty !== undefined ||
        i.keystoneLevel !== undefined,
      {
        message:
          'Give at least one of name, startsAt, notes, instance, size, raidTypeId, parts, ' +
          'roleTargets, difficulty, or keystoneLevel',
      },
    ),
  handler: async ({ raidTypeId, parts: partsInput, ...given }, { caller, guildId, deps, now }) => {
    const { eventId, startsAt, roleTargets } = given;
    const event = await deps.raids.getEvent(guildId, eventId);
    if (!event) return eventNotFound();
    const input = withoutNoopClears(event, given);
    const refused = updateRefused(event, startsAt, partsInput !== undefined, now());
    if (refused) return refused;
    const typed = await resolveTyped(deps, guildId, event.kind, {
      raidTypeId,
      parts: partsInput,
      instance: input.instance,
      size: input.size,
    });
    if (typed.error) return typed.error;
    const { raidType, night, instance, size } = typed;
    const nextSize = size === undefined ? event.size : size;
    const nextTargets = roleTargets === undefined ? event.roleTargets : roleTargets;
    const nextInstance = instance === undefined ? event.instance : instance;
    const invalid =
      retailUpdateProblem(flavorOf(deps), event, input, nextSize) ??
      instanceForKind(event.kind, nextInstance) ??
      targetsTooBig(nextSize, nextTargets);
    if (invalid) return invalid;

    const at = now();
    const by = caller.memberId ?? caller.discordId ?? null;
    const handTyped = raidType !== null || input.instance !== undefined || input.size !== undefined;
    const reopen = reopenPatch(event, startsAt);
    const updated = await deps.raids.updateEvent(guildId, eventId, {
      ...raidUpdatePatch({ ...input, instance, size }),
      ...reopen,
      ...partsUpdatePatch(event, night, handTyped, at, by),
      ...raidTypeUpdatePatch(raidType, at, by),
      updatedAt: at,
      updatedBy: by,
    });

    // A recurring raid rescheduled to another day still holds its original night.
    if (startsAt !== undefined) await holdNight(deps, guildId, event, startsAt);

    // Moving reopens the raid, so a simultaneous shrink must clear invalid groups too.
    if (updated.rosterApprovedAt === null && size !== undefined && nextSize !== null) {
      await clearOutOfRangeGroups(deps, guildId, eventId, nextSize);
    }

    const reasoning = night
      ? `${updated.name} now runs ${night.instance} (${sizeLabel(event.kind, night.size)}); signups kept`
      : raidUpdateReasoningWithType(event, updated, raidType, input);
    return success(updated, {
      reasoning: reopen.status
        ? `${reasoning}; signups open again and the roster needs approving again`
        : reasoning,
    });
  },
});

/**
 * Bench (not unassign) anyone seated in a group the new, smaller size no longer has, so the
 * leader sees them on Standby and drags them back in (#418 convert). Returns who moved.
 */
async function benchOutOfRangeGroups(
  deps: RaidsDeps,
  guildId: string,
  eventId: string,
  nextSize: number,
  at: number,
  by: string | null,
): Promise<Signup[]> {
  const maxGroup = Math.max(1, Math.ceil(nextSize / GROUP_SIZE));
  const signups = await deps.raids.listSignups(guildId, eventId);
  const overflow = signups.filter(
    (s) => s.roster === 'rostered' && s.group !== null && s.group > maxGroup,
  );
  for (const s of overflow) {
    await deps.raids.updateSignup(guildId, s.id, {
      roster: 'benched',
      group: null,
      rosterDrafted: false,
      updatedAt: at,
      updatedBy: by,
    });
  }
  return overflow;
}

export const raidConvert = command({
  name: 'raid-convert',
  description:
    'Convert a raid to another raid type (#418), one raid, not a split: sets its instance and ' +
    'size from the type (raidTypeId from raid-type-list). Groups follow the new size; anyone ' +
    'seated in a group the raid no longer has moves to Standby for the leader to drag back in. ' +
    'Refused once the roster is approved and posted (use before Approve and post).',
  tier: 'leader',
  mutation: true,
  input: z.object({ eventId: z.string().min(1), raidTypeId: z.string().min(1) }),
  handler: async ({ eventId, raidTypeId }, { caller, guildId, deps, now }) => {
    const event = await deps.raids.getEvent(guildId, eventId);
    if (!event) return eventNotFound();
    if (!isLive(event)) return raidClosed(event);
    if (event.rosterApprovedAt !== null) return rosterApproved(event);
    const raidType = await lookupRaidType(deps, guildId, raidTypeId);
    if (!raidType) return raidTypeNotFound();
    const invalid =
      sizeForKind(event.kind, raidType.size, flavorOf(deps), event.difficulty ?? null) ??
      instanceForKind(event.kind, raidType.name) ??
      targetsTooBig(raidType.size, event.roleTargets);
    if (invalid) return invalid;

    const at = now();
    const by = caller.memberId ?? caller.discordId ?? null;
    const updated = await deps.raids.updateEvent(guildId, eventId, {
      instance: raidType.name,
      size: raidType.size,
      raidTypeId: raidType.id,
      ...splitClearedPatch(event),
      raidTypeChange: {
        at,
        by,
        raidTypeId: raidType.id,
        name: raidType.name,
        size: raidType.size,
        raidsCount: 1,
      },
      updatedAt: at,
      updatedBy: by,
    });
    const benched = await benchOutOfRangeGroups(deps, guildId, eventId, raidType.size, at, by);
    return success(
      { ...updated, benched },
      {
        reasoning:
          `${updated.name} converted to ${raidType.name} (${sizeLabel(event.kind, raidType.size)})` +
          (benched.length ? `; ${benched.length} moved to Standby` : '; signups kept'),
      },
    );
  },
});

export const raidCancel = command({
  name: 'raid-cancel',
  description: 'Cancel a raid. Shows a preview first; confirm to cancel. Signups stay for history.',
  tier: 'leader',
  destructive: true,
  input: z.object({ eventId: z.string().min(1) }),
  handler: async ({ eventId }, { guildId, deps, dryRun, now }) => {
    const event = await deps.raids.getEvent(guildId, eventId);
    if (!event) return eventNotFound();
    if (!isLive(event)) return raidClosed(event);
    const signups = await deps.raids.listSignups(guildId, eventId);
    const affected = signups.filter((s) => s.status !== 'declined').length;
    if (dryRun) {
      return success(
        { willCancel: event, signups: affected },
        { reasoning: `Cancels ${event.name}; ${affected} people signed up` },
      );
    }
    const cancelled = await deps.raids.updateEvent(guildId, eventId, {
      status: 'cancelled',
      cancelledAt: now(),
    });
    return success({ cancelled, signups: affected });
  },
});

/**
 * How long after a cancel the raid can't be deleted: the coordinator's next tick (every 5
 * minutes) redraws its Discord card as cancelled and cancels the server event, which it can't
 * do once the raid is gone.
 */
export const DELETE_AFTER_CANCEL_MS = 10 * 60 * 1000;

const notCancelled = (event: RaidEvent) =>
  error('RAID_NOT_CANCELLED', `${event.name} isn't cancelled`, {
    suggestion: 'Cancel it first with raid-cancel',
    retryable: false,
  });

const justCancelled = () =>
  error('RAID_JUST_CANCELLED', 'This raid was cancelled a moment ago', {
    suggestion: 'Try again in 10 minutes, once Discord shows it as cancelled',
    retryable: true,
  });

/**
 * Keeps a recurring raid's original night from being made again by adding it to the schedule's
 * skipDates: the raid was deleted, or rescheduled to another day. With `movedTo` (raid-update),
 * only when the new start is another day in the schedule's zone.
 */
async function holdNight(
  deps: RaidsDeps,
  guildId: string,
  event: RaidEvent,
  movedTo?: number,
): Promise<void> {
  if (!event.scheduleId) return;
  const schedule = await deps.raids.getSchedule(guildId, event.scheduleId);
  if (!schedule) return;
  const zone = schedule.recurrence.timeZone;
  const date = localDateOf(event.startsAt, zone);
  if (movedTo !== undefined && localDateOf(movedTo, zone) === date) return;
  if (schedule.recurrence.skipDates?.includes(date)) return;
  // Another raid may still hold this night, even if a later edit will rebuild it.
  const nearby = await deps.raids.listEvents(guildId, {
    scheduleId: schedule.id,
    from: event.startsAt - 2 * DAY_MS,
    to: event.startsAt + 2 * DAY_MS,
  });
  if (nearby.some((other) => other.id !== event.id && localDateOf(other.startsAt, zone) === date))
    return;
  const skipDates = [...new Set([...(schedule.recurrence.skipDates ?? []), date])].sort();
  await deps.raids.updateSchedule(guildId, schedule.id, {
    recurrence: { ...schedule.recurrence, skipDates },
  });
}

export const raidDelete = command({
  name: 'raid-delete',
  description:
    'Delete a cancelled raid for good, with its signups. Shows a preview first; confirm to ' +
    'delete. Only a cancelled raid can be deleted, and not in the 10 minutes after its cancel, ' +
    'while Discord updates its card. A recurring night stays deleted: schedule-materialize ' +
    "won't make it again. Records and attendance from an export stay.",
  tier: 'leader',
  destructive: true,
  input: z.object({ eventId: z.string().min(1) }),
  handler: async ({ eventId }, { guildId, deps, dryRun, now }) => {
    const event = await deps.raids.getEvent(guildId, eventId);
    if (!event) return eventNotFound();
    if (event.status !== 'cancelled') return notCancelled(event);
    if (event.cancelledAt && now() - event.cancelledAt < DELETE_AFTER_CANCEL_MS) {
      return justCancelled();
    }
    const signups = await deps.raids.listSignups(guildId, eventId);
    if (dryRun) {
      return success(
        { willDelete: event, signups: signups.length },
        { reasoning: `Deletes ${event.name} and its ${signups.length} signups` },
      );
    }
    for (const signup of signups) await deps.raids.deleteSignup(guildId, signup.id);
    await holdNight(deps, guildId, event);
    await deps.raids.deleteEvent(guildId, eventId);
    return success(
      { deleted: event, signups: signups.length },
      { reasoning: `${event.name} deleted` },
    );
  },
});

export const raidComplete = command({
  name: 'raid-complete',
  description:
    'Mark a raid as done after it started. Records attendance (the roster, or accepted signups ' +
    'when no roster was set) and starts post-raid work.',
  tier: 'leader',
  mutation: true,
  input: z.object({ eventId: z.string().min(1) }),
  handler: async ({ eventId }, { guildId, deps, now }) => {
    const event = await deps.raids.getEvent(guildId, eventId);
    if (!event) return eventNotFound();
    if (!isLive(event)) return raidClosed(event);
    if (event.startsAt > now()) {
      return error('RAID_NOT_STARTED', `${event.name} hasn't started yet`, {
        suggestion: 'Complete it after the raid, or use raid-cancel if it is not happening',
        retryable: false,
      });
    }
    const signups = await deps.raids.listSignups(guildId, eventId);
    const rostered = signups.filter((s) => s.roster === 'rostered');
    const attending = rostered.length
      ? rostered
      : signups.filter((s) => s.status === 'accepted' || s.status === 'late');
    const attendees = attending.map(({ memberId, characterId }) => ({ memberId, characterId }));
    const completed = await deps.raids.updateEvent(guildId, eventId, { status: 'completed' });
    await deps.events.emit(guildId, 'raid-completed', {
      eventId,
      scheduleId: event.scheduleId,
      startsAt: event.startsAt,
      attendees,
    });
    return success(
      { completed, attendees },
      { reasoning: `${event.name} completed with ${attendees.length} attending` },
    );
  },
});

export const raidGet = command({
  name: 'raid-get',
  description:
    'One raid (by eventId or case-insensitive shortCode) with signup counts, when the roster is due (locksAt), ' +
    'and your own signup. Recruits and up see the full signup list; Friends see open raids only.',
  tier: 'friend',
  input: z
    .object({
      eventId: z.string().min(1).optional(),
      shortCode: z.string().trim().min(1).optional(),
    })
    .refine((i) => i.eventId !== undefined || i.shortCode !== undefined, {
      message: 'Give eventId or shortCode',
    }),
  handler: async ({ eventId, shortCode }, { caller, guildId, deps }) => {
    const normalizedCode = shortCode === undefined ? undefined : normalizeShortCode(shortCode);
    const event =
      eventId !== undefined
        ? await deps.raids.getEvent(guildId, eventId)
        : await deps.raids.getEventByShortCode(guildId, normalizedCode!);
    if (!event) return eventNotFound();
    if (
      eventId !== undefined &&
      normalizedCode !== undefined &&
      event.shortCode !== normalizedCode
    ) {
      return eventNotFound();
    }
    const open = accessOf(event) === 'open';
    if (!open && !tierAllows(caller.tier, 'member')) return eventNotFound();
    const signups = await deps.raids.listSignups(guildId, event.id);
    const mine = signups.find((s) => s.memberId === caller.memberId) ?? null;
    const canSeeList = open || tierAllows(caller.tier, 'recruit');
    const schedule = event.scheduleId
      ? await deps.raids.getSchedule(guildId, event.scheduleId)
      : null;
    return success({
      event,
      locksAt: locksAt(event, timingsFor(schedule)),
      counts: countByStatus(signups),
      mine,
      ...(canSeeList ? { signups: signupsFor(caller, signups) } : {}),
    });
  },
});

export const raidList = command({
  name: 'raid-list',
  description:
    'Raids in a time window, soonest first, with signup counts, your own answer (and the ' +
    'character and late minutes), whether an absence of yours covers it, when the roster is due (locksAt), ' +
    'and whether its signup is posted on Discord (posted, postsAt: a recurring raid leadDays ' +
    'before it starts, a one-off at once with postsAt null). Defaults to open and locked raids in the next 14 days. Friends see open raids only.',
  tier: 'friend',
  input: z.object({
    from: instantSchema.optional(),
    to: instantSchema.optional(),
    statuses: z.array(z.enum(RAID_STATUSES)).min(1).default(['open', 'locked']),
    scheduleId: z.string().min(1).optional(),
  }),
  handler: async ({ from, to, statuses, scheduleId }, { caller, guildId, deps, now }) => {
    const start = from ?? now();
    const allEvents = await deps.raids.listEvents(guildId, {
      from: start,
      to: to ?? start + 14 * DAY_MS,
      statuses,
      ...(scheduleId ? { scheduleId } : {}),
    });
    const events = tierAllows(caller.tier, 'member')
      ? allEvents
      : allEvents.filter((e) => accessOf(e) === 'open');
    // Each schedule once, however many of its raids are in the window.
    const schedules = new Map<string, Promise<Schedule | null>>();
    const scheduleOf = (id: string | null) => {
      if (!id) return Promise.resolve(null);
      if (!schedules.has(id)) schedules.set(id, deps.raids.getSchedule(guildId, id));
      return schedules.get(id) ?? Promise.resolve(null);
    };
    const myAbsences = caller.memberId
      ? await deps.raids.listAbsences(guildId, { memberId: caller.memberId, activeOnly: true })
      : [];
    const withCounts = await Promise.all(
      events.map(async (event) => {
        const [signups, schedule] = await Promise.all([
          deps.raids.listSignups(guildId, event.id),
          scheduleOf(event.scheduleId),
        ]);
        const mine = signups.find((s) => s.memberId === caller.memberId);
        const timings = timingsFor(schedule);
        return {
          event,
          counts: countByStatus(signups),
          myStatus: mine?.status ?? null,
          myCharacterName: mine?.characterName ?? null,
          myLateMinutes: mine?.lateMinutes ?? null,
          myAway: resolveAbsenceCoverage(myAbsences, event.startsAt).coverage === 'away',
          locksAt: locksAt(event, timings),
          postsAt: postsAt(event, timings),
          posted: onDiscord(event, timings, now()),
        };
      }),
    );
    return success(withCounts, {
      reasoning: `${events.length} raid${events.length === 1 ? '' : 's'}`,
    });
  },
});
