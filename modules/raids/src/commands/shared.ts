import { groupSizeSchema, keystoneLevelSchema } from '@vintage/comp-solver/schemas';
import { type RoleTargets, totalRoleTargets } from '@vintage/comp-solver/types';
import { type Caller, error, tierAllows } from '@vintage/guild-kit';
import type { GuildRank } from '@vintage/identity/contract';
import {
  DEFAULT_GAME_FLAVOR,
  DIFFICULTY_LABELS,
  type GameFlavor,
  type RaidDifficulty,
} from '@vintage/wow-data';
import { raidDifficultySchema } from '@vintage/wow-data/schemas';
import { z } from 'zod';
import {
  AKind,
  aKind,
  EVENT_KINDS,
  type EventKind,
  findRaidTypeById,
  instanceOptional,
  KEYSTONE_LEVEL_MAX,
  KEYSTONE_LEVEL_MIN,
  KIND_LABELS,
  kindInFlavor,
  kindRules,
  kindsFor,
  mergeRaidTypes,
  partsInvalid,
  partsLabel,
  partsSeats,
  partsSplit,
  RAID_NOTES_MAX,
  RAID_PARTS_MAX,
  type RaidEvent,
  type RaidPart,
  type RaidType,
  type RemovedMember,
  type Signup,
  sizeFits,
  sizesText,
} from '../contract';
import type { RaidsDeps } from '../store';

/** The kind of event; `raid` when left out. `mythic-plus` only on retail (`flavorProblem`). */
export const kindSchema = z.enum(EVENT_KINDS);

/** The deployment's game: Forever unless `deps.gameFlavor` says otherwise. */
export const flavorOf = (deps: Pick<RaidsDeps, 'gameFlavor'>): GameFlavor =>
  deps.gameFlavor ?? DEFAULT_GAME_FLAVOR;

/** A retail raid's difficulty (create inputs: null or left out for none). */
export const difficultySchema = raidDifficultySchema.nullable();

/** A Mythic+ run's keystone level (create inputs: null or left out for none). */
export const keystoneSchema = keystoneLevelSchema.nullable();

/**
 * Leaves out a `null` difficulty or keystone for a row that never had one: clearing nothing
 * changes nothing, so a Forever row keeps its shape and the reasoning claims no change.
 */
export function withoutNoopClears<
  T extends { difficulty?: RaidDifficulty | null; keystoneLevel?: number | null },
>(row: { difficulty?: RaidDifficulty | null; keystoneLevel?: number | null }, input: T): T {
  const { difficulty, keystoneLevel, ...rest } = input;
  const keepDifficulty =
    difficulty !== undefined && (difficulty !== null || row.difficulty != null);
  const keepKeystone =
    keystoneLevel !== undefined && (keystoneLevel !== null || row.keystoneLevel != null);
  return {
    ...rest,
    ...(keepDifficulty ? { difficulty } : {}),
    ...(keepKeystone ? { keystoneLevel } : {}),
  } as T;
}

/**
 * What the guild's game refuses on an event: a kind it doesn't have (Mythic+ on Forever), a
 * difficulty on anything but a retail raid, or a keystone level on anything but a Mythic+ run.
 * Null when it all fits.
 */
export function flavorProblem(
  flavor: GameFlavor,
  event: { kind: EventKind; difficulty?: RaidDifficulty | null; keystoneLevel?: number | null },
) {
  if (!kindInFlavor(event.kind, flavor)) {
    return error('KIND_NOT_IN_GAME', `${KIND_LABELS[event.kind]} isn't in this guild's game`, {
      suggestion: `Use one of ${kindsFor(flavor).join(', ')}`,
      retryable: false,
    });
  }
  if (event.difficulty && (flavor !== 'retail' || event.kind !== 'raid')) {
    return error(
      'DIFFICULTY_NOT_ALLOWED',
      flavor === 'retail'
        ? `Only a raid has a difficulty, not ${aKind(event.kind)}`
        : "This guild's raids have no difficulty",
      { suggestion: 'Leave out difficulty', retryable: false },
    );
  }
  if (event.keystoneLevel && event.kind !== 'mythic-plus') {
    return error('KEYSTONE_NOT_ALLOWED', `Only a Mythic+ run has a keystone level`, {
      suggestion: `Leave out keystoneLevel, or use kind "mythic-plus" (+${KEYSTONE_LEVEL_MIN} to +${KEYSTONE_LEVEL_MAX})`,
      retryable: false,
    });
  }
  return null;
}

export const eventNotFound = () =>
  error('RAID_NOT_FOUND', 'No such raid', {
    suggestion: 'Use raid-list to find the raid id',
    retryable: false,
  });

export const scheduleNotFound = () =>
  error('SCHEDULE_NOT_FOUND', 'No such schedule', {
    suggestion: 'Use schedule-list to find the schedule id',
    retryable: false,
  });

export const signupNotFound = () =>
  error('SIGNUP_NOT_FOUND', 'No such signup', {
    suggestion: 'Use signup-list for the raid to find the signup id',
    retryable: false,
  });

export const raidTypeNotFound = () =>
  error('RAID_TYPE_NOT_FOUND', 'No such raid type', {
    suggestion: 'Use raid-type-list to find the raid type id',
    retryable: false,
  });

/** The raid type (built in or the guild's) an id names, merging the guild's added types. */
export async function lookupRaidType(
  deps: RaidsDeps,
  guildId: string,
  raidTypeId: string,
): Promise<RaidType | null> {
  const added = await deps.raids.listRaidTypes(guildId);
  return findRaidTypeById(mergeRaidTypes(added, flavorOf(deps)), raidTypeId);
}

/**
 * The raid type an optional `raidTypeId` (#418) names: null when none was given, or
 * `raidTypeNotFound()` when it doesn't match one. Shared by raid-create/-update and
 * schedule-create/-update so each handler has one line to check instead of nested ifs.
 */
export async function resolveRaidTypeId(
  deps: RaidsDeps,
  guildId: string,
  raidTypeId: string | undefined,
): Promise<
  { raidType: RaidType | null; error: null } | { raidType: null; error: ReturnType<typeof error> }
> {
  if (raidTypeId === undefined) return { raidType: null, error: null };
  const raidType = await lookupRaidType(deps, guildId, raidTypeId);
  return raidType ? { raidType, error: null } : { raidType: null, error: raidTypeNotFound() };
}

/** `parts` input: the raids a night runs back to back, each a raid type and its groups. */
export const partsSchema = z
  .array(
    z.object({
      raidTypeId: z.string().min(1),
      groups: z.union([z.literal(1), z.literal(2), z.literal(4)]).default(1),
    }),
  )
  .min(1)
  .max(RAID_PARTS_MAX);

/** What a night's `parts` set on the event or schedule. */
export interface ResolvedParts {
  /** Null when the parts are one raid in one group: that's a plain raid type. */
  parts: RaidPart[] | null;
  instance: string;
  size: number;
  raidTypeId: string;
  subRaidCount: number | null;
}

/**
 * The night `parts` describe, read against the guild's raid types: its stored parts, instance
 * label, seats, first raid type, and split. Null when no parts were given; an error for an
 * unknown raid type, a kind other than raid, or raids that can't share one night.
 */
export async function resolveParts(
  deps: RaidsDeps,
  guildId: string,
  kind: EventKind,
  input: z.output<typeof partsSchema> | undefined,
): Promise<
  { value: ResolvedParts | null; error: null } | { value: null; error: ReturnType<typeof error> }
> {
  if (input === undefined) return { value: null, error: null };
  if (kind !== 'raid') {
    return {
      value: null,
      error: error('PARTS_RAID_ONLY', `Only a raid runs several raids in one night`, {
        suggestion: 'Leave out parts, or use kind "raid"',
        retryable: false,
      }),
    };
  }
  const types = mergeRaidTypes(await deps.raids.listRaidTypes(guildId), flavorOf(deps));
  const parts: RaidPart[] = [];
  for (const { raidTypeId, groups } of input) {
    const type = findRaidTypeById(types, raidTypeId);
    if (!type) return { value: null, error: raidTypeNotFound() };
    parts.push({ raidTypeId: type.id, name: type.name, size: type.size, groups });
  }
  const invalid = partsInvalid(parts);
  if (invalid) {
    return {
      value: null,
      error: error('PARTS_INVALID', invalid, {
        suggestion: 'Split raids the same way into the same seats, at most 40 players',
        retryable: false,
      }),
    };
  }
  const one = parts.length === 1 && parts[0]!.groups === 1;
  return {
    value: {
      parts: one ? null : parts,
      instance: partsLabel(parts),
      size: partsSeats(parts),
      raidTypeId: parts[0]!.raidTypeId,
      subRaidCount: partsSplit(parts),
    },
    error: null,
  };
}

/** What a raid type or a night's raids pick: the type, the night, and the instance and size. */
export interface Typed<I, S> {
  error: null;
  raidType: RaidType | null;
  night: ResolvedParts | null;
  /** The night's label, else the type's name, else what was typed. */
  instance: string | I;
  /** The night's seats, else the type's, else what was typed. */
  size: number | S;
}

/**
 * The raid type (`raidTypeId`) or the night's raids (`parts`) an input picks, read against the
 * guild's raid types, with the instance and size they set over what was typed by hand.
 */
export async function resolveTyped<I, S>(
  deps: RaidsDeps,
  guildId: string,
  kind: EventKind,
  input: {
    raidTypeId: string | undefined;
    parts: z.output<typeof partsSchema> | undefined;
    instance: I;
    size: S;
  },
): Promise<Typed<I, S> | { error: ReturnType<typeof error> }> {
  const resolved = await resolveRaidTypeId(deps, guildId, input.raidTypeId);
  if (resolved.error) return { error: resolved.error };
  const night = await resolveParts(deps, guildId, kind, input.parts);
  if (night.error) return { error: night.error };
  const { raidType } = resolved;
  const picked =
    night.value ?? (raidType ? { instance: raidType.name, size: raidType.size } : null);
  return {
    error: null,
    raidType,
    night: night.value,
    instance: picked ? picked.instance : input.instance,
    size: picked ? picked.size : input.size,
  };
}

/** A night of several raids splits by its raids; raid-split can't change that on its own. */
export const splitByParts = (event: RaidEvent) =>
  error('SPLIT_BY_PARTS', `${event.name} splits by its raids (${event.instance})`, {
    suggestion: 'Change its raids with raid-update parts, or pick one raid type first',
    retryable: false,
  });

/** A raid whose party roster is already approved and posted refuses convert and split (#418). */
export const rosterApproved = (event: RaidEvent) =>
  error('ROSTER_APPROVED', `${event.name}'s roster is already approved and posted`, {
    suggestion: 'Convert or split a raid only before Approve and post',
    retryable: false,
  });

export const notSignedIn = () =>
  error('NOT_SIGNED_IN', 'Sign in with Discord first', {
    suggestion: 'Sign in on the website, or link your Discord account',
    retryable: false,
  });

export const raidClosed = (event: RaidEvent) =>
  error('RAID_CLOSED', `${event.name} is ${event.status}`, {
    suggestion:
      event.status === 'locked'
        ? 'Signups are locked; ask a raid leader to change it'
        : 'Pick an upcoming raid with raid-list',
    retryable: false,
  });

/** Raid leaders and officers run the night: roster, schedules, overrides. */
export const isLeader = (caller: Caller) => tierAllows(caller.tier, 'leader');

/** Signups as the caller reads them: a note is for raid leaders and the member it belongs to. */
export const signupsFor = (caller: Caller, signups: readonly Signup[]): Signup[] => {
  const leader = isLeader(caller);
  return signups.map((s) => ({
    ...s,
    note: leader || s.memberId === caller.memberId ? s.note : null,
  }));
};

/** A raid that can still change (not cancelled or completed). */
export const isLive = (event: RaidEvent) => event.status === 'open' || event.status === 'locked';

/** Epoch ms, or an ISO 8601 date-time with an offset (`2026-11-10T20:00:00-05:00`). */
export const instantSchema = z
  .union([z.number().int().positive(), z.iso.datetime({ offset: true })])
  .transform((value) => (typeof value === 'number' ? value : Date.parse(value)));

/** Players in an event: 1 to 40 here, then checked against the kind by `sizeForKind`. */
export const eventSizeSchema = groupSizeSchema;

/**
 * Size for create inputs: 1 to 40, or left out (null) for an open `other` event. Which kinds may
 * leave it out is `kindRules`' job.
 */
export const optionalSizeSchema = groupSizeSchema
  .nullable()
  .optional()
  .transform((v) => v ?? null);

/**
 * A raid's or schedule's notes: free text up to `RAID_NOTES_MAX` characters, trimmed. Blank or
 * null means none (null), so a surface clears the notes by sending an empty box.
 */
export const notesSchema = z
  .string()
  .trim()
  .max(RAID_NOTES_MAX, { message: `Keep the notes to ${RAID_NOTES_MAX} characters` })
  .nullable()
  .transform((v) => v || null);

/** Instance for create inputs: free text, left out (empty) only for `other` (`kindRules`). */
export const optionalInstanceSchema = z.string().trim().max(60).default('');

/** Instance for update inputs; no `.default()`, or an omitted instance would clear it to `''`. */
export const instanceUpdateSchema = z.string().trim().max(60).optional();

/** What the kind requires on create (comp-solver's, shared with raid-night-poll). */
export { kindRules } from '../contract';

/**
 * `kindRules`, skipped when a raid type (#418) was picked: its name and size (resolved and
 * checked in the handler) stand in for a typed instance and size, whatever the kind.
 */
export function kindRulesOrRaidType(
  input: {
    kind: EventKind;
    size: number | null;
    instance: string;
    raidTypeId?: string;
    parts?: unknown[];
  },
  ctx: z.RefinementCtx,
): void {
  if (input.raidTypeId !== undefined && input.parts !== undefined) {
    ctx.addIssue({ code: 'custom', message: 'Give raidTypeId or parts, not both' });
    return;
  }
  if (input.raidTypeId === undefined && input.parts === undefined) kindRules(input, ctx);
}

/**
 * A size the kind doesn't allow in the guild's game (a 7-player dungeon, a raid with none, a
 * 25-player Mythic raid), or null when it fits.
 */
export function sizeForKind(
  kind: EventKind,
  size: number | null,
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
  difficulty: RaidDifficulty | null = null,
) {
  if (sizeFits(kind, size, flavor, difficulty)) return null;
  const what = size === null ? 'have no size' : `be ${size} players`;
  const which = difficulty ? `A ${DIFFICULTY_LABELS[difficulty]} ${kind}` : AKind(kind);
  return error('SIZE_NOT_ALLOWED', `${which} can't ${what}`, {
    suggestion: `Use a size of ${sizesText(kind, flavor, difficulty)} for ${aKind(kind)}, or pick kind "other"`,
    retryable: false,
  });
}

/** Every kind but `other` names its instance (schedule-update checks the merged values). */
export function instanceForKind(kind: EventKind, instance: string) {
  if (instance || instanceOptional(kind)) return null;
  return error('INSTANCE_REQUIRED', `${AKind(kind)} needs an instance`, {
    suggestion: 'Give the instance, e.g. Molten Core, or pick kind "other"',
    retryable: false,
  });
}

/** A target total above the event size can never be met; an open event has no cap. */
export function targetsTooBig(size: number | null, targets: RoleTargets | null) {
  if (!targets || size === null || totalRoleTargets(targets) <= size) return null;
  return error('ROLE_TARGETS_TOO_BIG', `Role targets add up to more than ${size}`, {
    suggestion: 'Lower the role targets so they fit the size',
    retryable: false,
  });
}

/**
 * Guild rank per signed-up member, loaded in one batched lookup (#595). Missing members resolve
 * to null so comp priority treats them as unranked.
 */
export async function ranksForSignups(
  deps: RaidsDeps,
  guildId: string,
  signups: readonly Signup[],
): Promise<Map<string, GuildRank | null>> {
  const memberIds = [...new Set(signups.map((s) => s.memberId))];
  const ranks = new Map<string, GuildRank | null>();
  if (memberIds.length === 0) return ranks;
  const loaded = await deps.members.getMembers(guildId, memberIds);
  const byId = new Map(loaded.map((m) => [m.id, m.rank]));
  for (const memberId of memberIds) {
    ranks.set(memberId, byId.get(memberId) ?? null);
  }
  return ranks;
}

/**
 * The raid's removal marks with `memberId` marked (replacing an older mark) or cleared; null
 * when none are left.
 */
export function withRemoved(
  event: Pick<RaidEvent, 'removedMembers'>,
  memberId: string,
  mark: RemovedMember | null,
): RemovedMember[] | null {
  const kept = (event.removedMembers ?? []).filter((r) => r.memberId !== memberId);
  const next = mark ? [...kept, mark] : kept;
  return next.length ? next : null;
}
