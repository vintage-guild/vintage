import { signupStatusSchema } from '@vintage/comp-solver/schemas';
import { SIGNUP_STATUSES, type SignupStatus } from '@vintage/comp-solver/types';
import { type Caller, error, success, tierAllows } from '@vintage/guild-kit';
import type { Character } from '@vintage/identity/contract';
import {
  classRoles,
  cleanAlsoRoles,
  DEFAULT_GAME_FLAVOR,
  type GameFlavor,
  type Role,
  roleFor,
} from '@vintage/wow-data';
import { roleSchema } from '@vintage/wow-data/schemas';
import { z } from 'zod';
import { accessOf, type LateMinutes, type RaidEvent, type Signup } from '../contract';
import {
  guessCharacter,
  mergeHistory,
  type PastNight,
  roleForSpec,
  seriesWindow,
} from '../domain/guess';
import { command, type RaidsDeps } from '../store';
import {
  eventNotFound,
  isLeader,
  notSignedIn,
  raidClosed,
  signupsFor,
  withRemoved,
} from './shared';

const characterNotFound = () =>
  error('CHARACTER_NOT_FOUND', 'No such character, or it is not yours', {
    suggestion: 'Use character-list to see your characters, or character-add to register one',
    retryable: false,
  });

const badSpec = (character: Character, spec: string) =>
  error('INVALID_SPEC', `"${spec}" is not a ${character.class} spec`, {
    suggestion: `Pick a ${character.class} spec, or leave spec out to keep ${character.name}'s`,
    retryable: false,
  });

const cantPlay = (character: Character, rejected: Role[], flavor: GameFlavor) =>
  error('INVALID_ROLE', `A ${character.class} can't play ${rejected.join(' or ')}`, {
    suggestion: `alsoRoles takes the roles a ${character.class} can play: ${classRoles(character.class, flavor).join(', ')}`,
    retryable: false,
  });

const needsLateMinutes = () =>
  error('LATE_MINUTES_REQUIRED', 'Pick how late you will be: 5, 15, or 30 minutes', {
    suggestion: 'Pass lateMinutes: 5, 15, or 30 (more than 30 minutes is absent)',
    retryable: false,
  });

const lateMinutesSchema = z.union([z.literal(5), z.literal(15), z.literal(30)]);
const alsoRolesSchema = z.array(roleSchema).max(8);

const statusRank = (s: Signup) => SIGNUP_STATUSES.indexOf(s.status);

interface SignupWrite {
  guildId: string;
  eventId: string;
  character: Character;
  status: SignupStatus;
  lateMinutes: LateMinutes | null;
  note: string | null | undefined;
  /** Resolved spec, role, rolePicked, and alsoRoles for this signup. */
  spec: string;
  role: Role;
  rolePicked: boolean;
  alsoRoles: Role[];
  updatedBy: string | null;
  existing: Signup | null;
}

/**
 * The spec and role the signup records. The same character keeps the signup's spec and role
 * (changing status keeps what was chosen for the raid); a new character starts from its saved
 * spec and role (switching character clears both). A spec chosen for this raid re-guesses the
 * role unless a role was picked for it; a picked role wins. The saved character never changes.
 */
function playOf(
  flavor: GameFlavor,
  character: Character,
  existing: Signup | null,
  specInput: string | undefined,
  roleInput: Role | null | undefined,
): { spec: string; role: Role; rolePicked: boolean } {
  const same = existing && existing.characterId === character.id ? existing : null;
  let spec = same ? same.spec : character.spec;
  let role = same ? same.role : character.role;
  let rolePicked = same?.rolePicked ?? false;
  if (specInput !== undefined && specInput !== spec) {
    spec = specInput;
    if (!rolePicked) role = roleForSpec(character, spec, flavor) ?? role;
  }
  if (roleInput === null) {
    rolePicked = false;
    role = roleForSpec(character, spec, flavor) ?? role;
  } else if (roleInput !== undefined) {
    role = roleInput;
    rolePicked = true;
  }
  return { spec, role, rolePicked };
}

/** Resolve alsoRoles for a signup: explicit input wins, else keep same-character or copy character's. */
function resolveAlsoRoles(
  flavor: GameFlavor,
  character: Character,
  existing: Signup | null,
  role: Role,
  input: Role[] | undefined,
): { alsoRoles: Role[] } | { rejected: Role[] } {
  if (input !== undefined) {
    const cleaned = cleanAlsoRoles(character.class, role, input, flavor);
    if (cleaned.rejected.length > 0) return { rejected: cleaned.rejected };
    return { alsoRoles: cleaned.alsoRoles };
  }
  const same = existing && existing.characterId === character.id ? existing : null;
  const base = same ? same.alsoRoles : character.alsoRoles;
  return { alsoRoles: cleanAlsoRoles(character.class, role, base, flavor).alsoRoles };
}

/**
 * What a re-answer does to the roster. Swapping characters or declining drops any roster spot,
 * and so does a seated player changing their own spec (#411): the leader re-places them. A
 * leader's roster spec was for the old spec or character, or a seat that's gone, so it clears;
 * a spec change that unseats is recorded for the coordinator's ops notice (#412).
 */
type RosterPatch = Partial<
  Pick<Signup, 'roster' | 'group' | 'rosterSpec' | 'rosterRole' | 'specUnseat'>
>;

function rosterPatch(existing: Signup, w: SignupWrite, at: number): RosterPatch {
  const sameCharacter = existing.characterId === w.character.id;
  const specChanged = sameCharacter && existing.spec !== w.spec;
  const specUnseats = specChanged && existing.roster === 'rostered' && w.status !== 'declined';
  const dropSeat = !sameCharacter || w.status === 'declined' || specUnseats;
  const clearRosterSpec = (existing.rosterSpec ?? null) !== null && (dropSeat || specChanged);
  return {
    ...(dropSeat ? { roster: 'pending' as const, group: null } : {}),
    ...(clearRosterSpec ? { rosterSpec: null, rosterRole: null } : {}),
    ...(specUnseats
      ? { specUnseat: { at, from: existing.spec, to: w.spec, group: existing.group } }
      : {}),
  };
}

/**
 * Insert the member's signup, or update it in place. `signedUpAt` is kept as a record only
 * (seating is comp-based, not first-come). A new signup always starts `roster: 'pending'`:
 * standby only ever comes from the member pressing Standby or a leader seating/benching them.
 */
function writeSignup(deps: RaidsDeps, w: SignupWrite, at: number): Promise<Signup> {
  const realm =
    w.character.realm !== undefined
      ? { characterRealm: w.character.realm }
      : w.existing?.characterRealm
        ? { characterRealm: null }
        : {};
  const snapshot = {
    characterId: w.character.id,
    characterName: w.character.name,
    ...realm,
    class: w.character.class,
    spec: w.spec,
    role: w.role,
    rolePicked: w.rolePicked,
    alsoRoles: w.alsoRoles,
  };
  if (w.existing) {
    return deps.raids.updateSignup(w.guildId, w.existing.id, {
      ...snapshot,
      status: w.status,
      lateMinutes: w.lateMinutes,
      ...(w.note === undefined ? {} : { note: w.note }),
      updatedAt: at,
      updatedBy: w.updatedBy,
      ...rosterPatch(w.existing, w, at),
      // An answer makes an opt-out guild's implicit signup the member's own.
      ...(w.existing.implicit ? { implicit: false } : {}),
    });
  }
  return deps.raids.insertSignup({
    guildId: w.guildId,
    eventId: w.eventId,
    memberId: w.character.memberId,
    ...snapshot,
    status: w.status,
    lateMinutes: w.lateMinutes,
    note: w.note ?? null,
    signedUpAt: at,
    updatedAt: at,
    updatedBy: w.updatedBy,
    roster: 'pending',
    group: null,
    queued: false,
    promotedAt: null,
  });
}

/** Why this caller can't change signups for the raid any more, or null when they can. */
function closedTo(event: RaidEvent, leader: boolean, now: number) {
  if (event.status !== 'open' && !(leader && event.status === 'locked')) return raidClosed(event);
  if (event.startsAt <= now && !leader) {
    return error('RAID_STARTED', `${event.name} has already started`, {
      suggestion: 'Ask a raid leader to update your signup',
      retryable: false,
    });
  }
  return null;
}

/** Gate guild raids to `recruit`+ while open raids allow `friend`+ (signup-improvements row 23). */
function accessRefusal(caller: Caller, event: RaidEvent) {
  if (accessOf(event) === 'open') return null;
  if (tierAllows(caller.tier, 'recruit')) return null;
  // Friends don't see guild raids at all; Members see them but can't sign up.
  if (!tierAllows(caller.tier, 'member')) return eventNotFound();
  return error('FORBIDDEN', 'Signing up for a guild raid needs the Recruit rank or higher', {
    suggestion: 'Ask an officer if your Discord rank seems wrong, or join an open raid',
    retryable: false,
  });
}

function resolveLateMinutes(
  status: SignupStatus,
  input: LateMinutes | null | undefined,
  existing: Signup | null,
): { lateMinutes: LateMinutes | null } | { missing: true } {
  if (status !== 'late') return { lateMinutes: null };
  const resolved = input ?? (existing?.status === 'late' ? existing.lateMinutes : null);
  return resolved === null ? { missing: true } : { lateMinutes: resolved };
}

function signupChanged(existing: Signup | null, written: Signup): boolean {
  if (!existing) return true;
  const alsoChanged =
    existing.alsoRoles.length !== written.alsoRoles.length ||
    existing.alsoRoles.some((r, i) => r !== written.alsoRoles[i]);
  return (
    existing.status !== written.status ||
    existing.lateMinutes !== written.lateMinutes ||
    existing.characterId !== written.characterId ||
    existing.spec !== written.spec ||
    existing.role !== written.role ||
    alsoChanged
  );
}

async function loadEventForSignup(
  deps: RaidsDeps,
  guildId: string,
  eventId: string,
  caller: Caller,
  now: number,
): Promise<{ event: RaidEvent; leader: boolean } | { failure: ReturnType<typeof error> }> {
  const leader = isLeader(caller);
  if (!caller.memberId && !leader) return { failure: notSignedIn() };
  const event = await deps.raids.getEvent(guildId, eventId);
  if (!event) return { failure: eventNotFound() };
  const refusal = accessRefusal(caller, event) ?? closedTo(event, leader, now);
  if (refusal) return { failure: refusal };
  return { event, leader };
}

function signupReasoning(characterName: string, event: RaidEvent, written: Signup): string {
  if (written.roster === 'benched' && event.rosterApprovedAt !== null) {
    return `${characterName}: on Standby for ${event.name} (roster is already approved)`;
  }
  return `${characterName}: ${written.status} for ${event.name}`;
}

/**
 * An answer, the member's own or a leader's for them, puts a member a leader removed back on the
 * raid (#508): opt-out attendance may count them in again.
 */
async function clearRemoved(deps: RaidsDeps, event: RaidEvent, memberId: string) {
  if (!(event.removedMembers ?? []).some((r) => r.memberId === memberId)) return;
  await deps.raids.updateEvent(event.guildId, event.id, {
    removedMembers: withRemoved(event, memberId, null),
  });
}

export const signupSet = command({
  name: 'signup-set',
  description:
    'Sign up for a raid with one of your characters, or change your answer (accepted, late, ' +
    'tentative, bench, declined). One signup per member per raid. Guild raids require the Recruit ' +
    'tier; open raids allow Friends and Members too. Raid leaders may sign up ' +
    "anyone's character and may change locked raids. spec plays the character as another of " +
    "its class's specs for this raid only (the role follows); the saved character doesn't " +
    'change. role plays it as tank, healer, melee or ranged for this raid (null follows the ' +
    'spec again); a picked role stays when the spec changes. Switching character clears both; ' +
    'changing your answer keeps them.',
  tier: 'friend',
  mutation: true,
  input: z.object({
    eventId: z.string().min(1),
    characterId: z.string().min(1),
    status: signupStatusSchema,
    /** Required when status is `late`: 5, 15, or 30 minutes (more than 30 is absent). */
    lateMinutes: lateMinutesSchema.nullable().optional(),
    note: z.string().trim().max(200).nullable().optional(),
    /** A spec of the character's class, for this raid only (e.g. a druid's feral-tank). */
    spec: z.string().trim().min(1).max(40).optional(),
    /** A role for this raid only (a Fury warrior tanking); null follows the spec again. */
    role: roleSchema.nullable().optional(),
    /** Other roles the character can flex to for this raid only; defaults to the character's alsoRoles. */
    alsoRoles: alsoRolesSchema.optional(),
  }),
  handler: async (
    { eventId, characterId, status, lateMinutes, note, spec, role, alsoRoles },
    { caller, guildId, deps, now },
  ) => {
    const loaded = await loadEventForSignup(deps, guildId, eventId, caller, now());
    if ('failure' in loaded) return loaded.failure;
    const { event, leader } = loaded;

    const character = await deps.members.getCharacter(guildId, characterId);
    if (!character || (character.memberId !== caller.memberId && !leader)) {
      return characterNotFound();
    }
    const flavor = deps.gameFlavor ?? DEFAULT_GAME_FLAVOR;
    if (spec !== undefined && !roleFor(character.class, spec, flavor)) {
      return badSpec(character, spec);
    }

    const existing = await deps.raids.getSignupByMember(guildId, eventId, character.memberId);
    const late = resolveLateMinutes(status, lateMinutes, existing);
    if ('missing' in late) return needsLateMinutes();

    const play = playOf(flavor, character, existing, spec, role);
    const resolvedAlso = resolveAlsoRoles(flavor, character, existing, play.role, alsoRoles);
    if ('rejected' in resolvedAlso) return cantPlay(character, resolvedAlso.rejected, flavor);

    const written = await writeSignup(
      deps,
      {
        guildId,
        eventId,
        character,
        status,
        lateMinutes: late.lateMinutes,
        note,
        ...play,
        alsoRoles: resolvedAlso.alsoRoles,
        updatedBy: caller.memberId ?? caller.discordId ?? null,
        existing,
      },
      now(),
    );
    await clearRemoved(deps, event, character.memberId);
    if (signupChanged(existing, written)) {
      await deps.events.emit(guildId, 'signup-changed', {
        eventId,
        memberId: character.memberId,
        characterId: character.id,
        from: existing?.status ?? null,
        to: status,
      });
    }
    return success(written, {
      reasoning: signupReasoning(character.name, event, written),
    });
  },
});

/** Enough of the member's recent signups to find SERIES_WINDOW from one series among others. */
const HISTORY_LIMIT = 50;

/** The member's recent attendance and signups in the same series as `event`, with their raids. */
async function seriesOf(
  deps: RaidsDeps,
  guildId: string,
  memberId: string,
  event: RaidEvent,
): Promise<PastNight[]> {
  const [recentSignups, recentAttendance] = await Promise.all([
    deps.raids.listSignupsByMember(guildId, memberId, HISTORY_LIMIT),
    deps.raids.listAttendanceByMember(guildId, memberId, HISTORY_LIMIT),
  ]);
  const eventIds = new Set<string>();
  for (const s of recentSignups) {
    if (s.status !== 'declined' && s.eventId !== event.id) eventIds.add(s.eventId);
  }
  for (const a of recentAttendance) {
    if (a.characterId && a.eventId !== event.id) eventIds.add(a.eventId);
  }
  if (eventIds.size === 0) return [];
  const loaded = await deps.raids.getEvents(guildId, [...eventIds]);
  const events = new Map<string, RaidEvent | null>(loaded.map((e) => [e.id, e]));
  return seriesWindow(event, mergeHistory(recentSignups, recentAttendance, events));
}

export const signupSuggest = command({
  name: 'signup-suggest',
  description:
    'Which of your characters you are likely bringing to a raid, with the spec, role and a ' +
    'short reason: this raid’s signup, else your main, else (no main) the one you brought ' +
    'most to your last 5 raids from the same schedule (attended raids count above signups ' +
    'alone; one-offs: the same instance), else your only character. Null when there is no ' +
    'good guess; pick with character-list then.',
  tier: 'friend',
  input: z.object({ eventId: z.string().min(1) }),
  handler: async ({ eventId }, { caller, guildId, deps }) => {
    const memberId = caller.memberId;
    if (!memberId) return notSignedIn();
    const event = await deps.raids.getEvent(guildId, eventId);
    if (!event) return eventNotFound();
    const denied = accessRefusal(caller, event);
    if (denied) return denied;
    const characters = await deps.members.listCharacters(guildId, memberId);
    const existing = await deps.raids.getSignupByMember(guildId, eventId, memberId);

    // The series only matters when neither this raid's signup (none, or its character was
    // deleted since) nor a main can answer.
    const signedUp = existing && characters.some((c) => c.id === existing.characterId);
    const window =
      signedUp || characters.some((c) => c.isMain)
        ? []
        : await seriesOf(deps, guildId, memberId, event);

    const flavor = deps.gameFlavor ?? DEFAULT_GAME_FLAVOR;
    const guess = guessCharacter(event, existing, characters, window, flavor);
    return success(guess, {
      reasoning: guess
        ? `${guess.characterName} (${guess.spec}): ${guess.reason}`
        : characters.length
          ? 'No good guess: pick one of your characters'
          : 'No characters yet: register one with character-add',
    });
  },
});

export const signupGet = command({
  name: 'signup-get',
  description: "Your signup for a raid. Raid leaders may look up anyone's with memberId.",
  tier: 'friend',
  input: z.object({ eventId: z.string().min(1), memberId: z.string().min(1).optional() }),
  handler: async ({ eventId, memberId }, { caller, guildId, deps }) => {
    const who = memberId ?? caller.memberId;
    if (!who) return notSignedIn();
    if (who !== caller.memberId && !isLeader(caller)) {
      return error('FORBIDDEN', "Only raid leaders can see someone else's signup detail", {
        suggestion: 'Use signup-list to see who signed up',
        retryable: false,
      });
    }
    const event = await deps.raids.getEvent(guildId, eventId);
    if (!event) return eventNotFound();
    const denied = accessRefusal(caller, event);
    if (denied) return denied;
    return success(await deps.raids.getSignupByMember(guildId, eventId, who));
  },
});

export const signupList = command({
  name: 'signup-list',
  description:
    'Everyone signed up for a raid, best answer first (accepted before tentative). Seating is ' +
    'comp-based; legacy queuePosition is always null.',
  tier: 'friend',
  input: z.object({
    eventId: z.string().min(1),
    statuses: z.array(signupStatusSchema).min(1).optional(),
  }),
  handler: async ({ eventId, statuses }, { caller, guildId, deps }) => {
    const event = await deps.raids.getEvent(guildId, eventId);
    if (!event) return eventNotFound();
    const denied = accessRefusal(caller, event);
    if (denied) return denied;
    const all = signupsFor(caller, await deps.raids.listSignups(guildId, eventId));
    const signups = all
      .filter((s) => !statuses || statuses.includes(s.status))
      .sort((a, b) => statusRank(a) - statusRank(b) || a.signedUpAt - b.signedUpAt)
      .map((s) => ({
        ...s,
        queuePosition: null,
      }));
    return success(signups);
  },
});
