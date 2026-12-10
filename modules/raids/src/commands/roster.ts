import { type Caller, error, success } from '@vintage/guild-kit';
import type { GuildRank } from '@vintage/identity/contract';
import { classSpecs, DEFAULT_GAME_FLAVOR, roleFor } from '@vintage/wow-data';
import { z } from 'zod';
import {
  describeOverSizeGroups,
  draftEventGroups,
  draftRoster,
  type GroupDraftResult,
  kindNoun,
  kindOf,
  MAX_EVENT_SIZE,
  type Need,
  needsFor,
  needsProfessions,
  overSizeGroups,
  PARTY_SIZE,
  type RaidEvent,
  rosteredSignups,
  type Signup,
  type SignupHoldings,
  solveEventComp,
  takesImplicit,
} from '../contract';
import { command, type RaidsDeps } from '../store';
import { eventNotFound, flavorOf, isLive, raidClosed, signupNotFound, withRemoved } from './shared';

const GROUP_SIZE = PARTY_SIZE;

/** The signup and its raid, when both exist and the raid can still change. */
async function liveSignup(deps: RaidsDeps, guildId: string, signupId: string) {
  const signup = await deps.raids.getSignup(guildId, signupId);
  if (!signup) return { failure: signupNotFound() };
  const event = await deps.raids.getEvent(guildId, signup.eventId);
  if (!event) return { failure: eventNotFound() };
  if (!isLive(event)) return { failure: raidClosed(event) };
  return { signup, event };
}

const declined = (signup: Signup) =>
  error('SIGNUP_DECLINED', `${signup.characterName} declined this raid`, {
    suggestion: 'They need to change their answer (or a raid leader can with signup-set) first',
    retryable: false,
  });

type CommandCtx = { guildId: string; deps: RaidsDeps };

/** Handler for roster-lock / roster-unlock. */
function setStatus(status: 'open' | 'locked') {
  return async ({ eventId }: { eventId: string }, { guildId, deps }: CommandCtx) => {
    const event = await deps.raids.getEvent(guildId, eventId);
    if (!event) return eventNotFound();
    if (!isLive(event)) return raidClosed(event);
    if (event.status === status) {
      return success(event, { reasoning: `${event.name} is already ${status}` });
    }
    const updated = await deps.raids.updateEvent(guildId, eventId, { status });
    return success(updated, {
      reasoning:
        status === 'locked'
          ? `${event.name} is locked; only raid leaders can change signups`
          : `${event.name} is open for signups again`,
    });
  };
}

export const rosterLock = command({
  name: 'roster-lock',
  description: 'Lock signups for a raid; after this only raid leaders can change them.',
  tier: 'leader',
  mutation: true,
  input: z.object({ eventId: z.string().min(1) }),
  handler: setStatus('locked'),
});

export const rosterUnlock = command({
  name: 'roster-unlock',
  description: 'Reopen signups for a locked raid.',
  tier: 'leader',
  mutation: true,
  input: z.object({ eventId: z.string().min(1) }),
  handler: setStatus('open'),
});

function groupsBySignup(draft: GroupDraftResult): Map<string, number> {
  const groupBySignup = new Map<string, number>();
  for (const g of draft.groups) {
    for (const id of g.ids) groupBySignup.set(id, g.group);
  }
  return groupBySignup;
}

const GOING_STATUS = new Set(['accepted', 'late']);

/** Decide who is seated and who is benched when approving a roster, matching `finalRoster`. */
async function resolveApprovalSeats(
  deps: RaidsDeps,
  guildId: string,
  event: RaidEvent,
  signups: readonly Signup[],
): Promise<{ selected: Signup[]; bench: Signup[] }> {
  const seated = rosteredSignups(signups);
  const pendingGoing = signups.some((s) => s.roster === 'pending' && GOING_STATUS.has(s.status));
  const fullByRoster = event.size !== null && seated.length >= event.size;
  if (seated.length > 0 && (!pendingGoing || fullByRoster)) {
    return {
      selected: seated,
      bench: signups.filter(
        (s) =>
          s.roster === 'benched' ||
          (s.roster === 'pending' && (s.status === 'bench' || GOING_STATUS.has(s.status))),
      ),
    };
  }
  const ranks = new Map<string, GuildRank | null>();
  for (const memberId of new Set(signups.map((s) => s.memberId))) {
    ranks.set(memberId, (await deps.members.getMember(guildId, memberId))?.rank ?? null);
  }
  const comp = solveEventComp(event, signups, ranks, { goingOnly: true, flavor: flavorOf(deps) });
  const byId = new Map(signups.map((s) => [s.id, s]));
  return {
    selected: comp.selected
      .map((d) => byId.get(d.signup.id))
      .filter((s): s is Signup => Boolean(s)),
    bench: comp.bench.map((d) => byId.get(d.signup.id)).filter((s): s is Signup => Boolean(s)),
  };
}

/** Materialize drafted comp seats and party groups onto signups at approval time. */
async function materializeApprovedRoster(
  deps: RaidsDeps,
  guildId: string,
  event: RaidEvent,
  signups: readonly Signup[],
) {
  if (signups.length === 0) return;
  const { selected, bench } = await resolveApprovalSeats(deps, guildId, event, signups);
  const groupBySignup = groupsBySignup(
    draftEventGroups(selected, event.size ?? MAX_EVENT_SIZE, { flavor: flavorOf(deps) }),
  );

  for (const s of selected) {
    const group = groupBySignup.get(s.id) ?? s.group;
    if (s.roster !== 'rostered' || s.group !== group) {
      await deps.raids.updateSignup(guildId, s.id, { roster: 'rostered', group });
    }
  }
  for (const s of bench) {
    if (s.roster !== 'benched' || s.group !== null) {
      await deps.raids.updateSignup(guildId, s.id, { roster: 'benched', group: null });
    }
  }
}

export const rosterApprove = command({
  name: 'roster-approve',
  description:
    'Approve and post the drafted party groups for a raid, which locks a raid (other kinds never ' +
    'lock). Refuses if more players are seated than the raid holds or a group has more than 5. ' +
    'After approval, only leaders change seats and new signups land on Standby.',
  tier: 'leader',
  mutation: true,
  input: z.object({ eventId: z.string().min(1) }),
  handler: async ({ eventId }, { caller, guildId, deps, now }) => {
    const event = await deps.raids.getEvent(guildId, eventId);
    if (!event) return eventNotFound();
    if (!isLive(event)) return raidClosed(event);
    const signups = await deps.raids.listSignups(guildId, event.id);
    const seated = rosteredSignups(signups);
    if (event.size !== null && seated.length > event.size) {
      const over = seated.length - event.size;
      return error(
        'ROSTER_OVERCOMMITTED',
        `${event.name} has ${seated.length} seated for ${event.size} seats`,
        {
          suggestion: `Move ${over} seated ${over === 1 ? 'player' : 'players'} to Standby with roster-bench (or increase the raid size) before approving`,
          retryable: false,
        },
      );
    }
    const overSize = overSizeGroups(signups);
    if (overSize.length > 0) {
      return error(
        'GROUP_OVER_SIZE',
        `${describeOverSizeGroups(overSize)} of ${GROUP_SIZE} seats`,
        {
          suggestion: `Move players with roster-move until every group has ${GROUP_SIZE} or fewer, then approve`,
          retryable: false,
        },
      );
    }
    if (event.rosterApprovedAt !== null) {
      return success(event, { reasoning: `${event.name} roster is already approved` });
    }
    await materializeApprovedRoster(deps, guildId, event, signups);
    const actor = caller.memberId ?? caller.discordId ?? 'system';
    const at = now();
    // Approving a raid's roster is what locks it; other kinds never lock (TJ, 2026-12-05).
    const updated = await deps.raids.updateEvent(guildId, eventId, {
      rosterApprovedAt: at,
      rosterApprovedBy: actor,
      ...(kindOf(event) === 'raid' ? { status: 'locked' as const } : {}),
    });
    await deps.events.emit(guildId, 'roster-approved', {
      eventId: event.id,
      approvedBy: actor,
      approvedAt: at,
    });
    return success(updated, { reasoning: `${event.name} roster approved` });
  },
});

/**
 * What each signup's character has, for needs that ask: professions from the armory's guild
 * roster (one read, only when a need can be covered by a profession). Undefined otherwise.
 */
export async function holdingsFor(
  deps: RaidsDeps,
  caller: Caller,
  needs: readonly Need[],
): Promise<((s: Signup) => SignupHoldings | undefined) | undefined> {
  if (!deps.raidArmory || !needsProfessions(needs)) return undefined;
  const professions = await deps.raidArmory.professionsByCharacter(caller);
  return (s) => {
    const list = professions.get(s.characterId);
    return list ? { professions: list } : undefined;
  };
}

/**
 * Whether `roster-draft` writes this seat: a new seat or group, or a leader's Generate groups
 * making a drafted seat theirs. The bot's draft never re-marks a seat a leader placed.
 */
function needsSeat(s: Signup, group: number, drafted: boolean): boolean {
  if (s.roster !== 'rostered' || s.group !== group) return true;
  return !drafted && s.rosterDrafted === true;
}

export const rosterDraft = command({
  name: 'roster-draft',
  description:
    'Seat the best comp from who signed up (raid buffs, role targets, then rank) and lay them ' +
    'into party groups, moving party-buff providers where the guild wants them (a Shadow ' +
    'Priest and Shamans with the healers, a Paladin with the tanks). Anyone a leader already ' +
    'placed keeps their group. Going signups the comp leaves out stay unassigned, never ' +
    'benched. Does not approve or post.',
  tier: 'leader',
  mutation: true,
  input: z.object({ eventId: z.string().min(1) }),
  handler: async ({ eventId }, { caller, guildId, deps, now }) => {
    const event = await deps.raids.getEvent(guildId, eventId);
    if (!event) return eventNotFound();
    if (!isLive(event)) return raidClosed(event);
    const signups = await deps.raids.listSignups(guildId, event.id);
    const ranks = new Map<string, GuildRank | null>();
    for (const memberId of new Set(signups.map((s) => s.memberId))) {
      ranks.set(memberId, (await deps.members.getMember(guildId, memberId))?.rank ?? null);
    }
    // Guild party priorities for now; boss needs join when they're stored (#421).
    const flavor = flavorOf(deps);
    const needs = needsFor([], flavor);
    const holdings = await holdingsFor(deps, caller, needs);
    const { selected, draft } = draftRoster(event, signups, ranks, {
      needs,
      flavor,
      ...(holdings ? { holdings } : {}),
    });
    const groupBySignup = groupsBySignup(draft);

    const at = now();
    const by = caller.memberId ?? caller.discordId ?? null;
    // The coordinator's party draft (system) is a suggestion, a leader's Generate groups a
    // decision (#416).
    const drafted = caller.surface === 'system';
    let placed = 0;
    for (const s of selected) {
      // No group means groupDraft kept a leader's out-of-range group or ran out of seats: leave it.
      const group = groupBySignup.get(s.id);
      if (group === undefined || !needsSeat(s, group, drafted)) continue;
      await deps.raids.updateSignup(guildId, s.id, {
        roster: 'rostered',
        group,
        rosterDrafted: drafted,
        updatedAt: at,
        updatedBy: by,
      });
      placed += 1;
    }
    const left = signups.filter(
      (s) => s.roster === 'pending' && GOING_STATUS.has(s.status) && !groupBySignup.has(s.id),
    ).length;
    const groups = new Set(groupBySignup.values()).size;
    const seated = groupBySignup.size;
    // Needs the draft couldn't cover: no provider seated, or none free to move.
    const missing = draft.coverage
      .filter((c) => !c.met)
      .map(({ need, label, group }) => ({ need, label, group }));
    return success(
      { event, seated, placed, left, missing },
      {
        reasoning:
          `Seated ${seated} in ${groups} ${groups === 1 ? 'group' : 'groups'}` +
          (left ? `; ${left} left unassigned` : ''),
      },
    );
  },
});

export const rosterBench = command({
  name: 'roster-bench',
  description: 'Move a signed-up character to Standby for this raid (they keep their signup).',
  tier: 'leader',
  mutation: true,
  input: z.object({ signupId: z.string().min(1) }),
  handler: async ({ signupId }, { caller, guildId, deps, now }) => {
    const found = await liveSignup(deps, guildId, signupId);
    if (found.failure) return found.failure;
    const { signup } = found;
    if (signup.status === 'declined') return declined(signup);
    const updated = await deps.raids.updateSignup(guildId, signupId, {
      roster: 'benched',
      group: null,
      rosterDrafted: false,
      updatedAt: now(),
      updatedBy: caller.memberId ?? caller.discordId ?? null,
    });
    return success(updated, { reasoning: `${signup.characterName} moved to Standby` });
  },
});

/** `roster-move` with no group: out of their group or Standby, back to unassigned (`pending`). */
async function unassign(
  deps: RaidsDeps,
  guildId: string,
  signup: Signup,
  by: string | null,
  at: number,
) {
  if (signup.roster === 'pending' && signup.group === null) {
    return success(signup, { reasoning: `${signup.characterName} is already unassigned` });
  }
  const updated = await deps.raids.updateSignup(guildId, signup.id, {
    roster: 'pending',
    group: null,
    rosterDrafted: false,
    updatedAt: at,
    updatedBy: by,
  });
  return success(updated, { reasoning: `${signup.characterName} → unassigned` });
}

/** Groups for a size: 8 for 40, 4 for 20, 3 for 15, 2 for 10, 1 for a dungeon; 8 when open. */
const groupCount = (event: RaidEvent) => Math.ceil((event.size ?? MAX_EVENT_SIZE) / GROUP_SIZE);

export const rosterMove = command({
  name: 'roster-move',
  description:
    'Put a signed-up character in a raid group (1–8 for 40s), or take them out of their group or ' +
    'Standby with group null, so they are unassigned again. The roster and groups may exceed ' +
    'their limits while you swap; roster-approve refuses until both are within limits.',
  tier: 'leader',
  mutation: true,
  input: z.object({
    signupId: z.string().min(1),
    group: z.number().int().min(1).max(8).nullable(),
  }),
  handler: async ({ signupId, group }, { caller, guildId, deps, now }) => {
    const found = await liveSignup(deps, guildId, signupId);
    if (found.failure) return found.failure;
    const { signup, event } = found;
    if (signup.status === 'declined') return declined(signup);
    if (group === null) {
      return unassign(deps, guildId, signup, caller.memberId ?? caller.discordId ?? null, now());
    }
    if (group > groupCount(event)) {
      return error(
        'GROUP_OUT_OF_RANGE',
        `${event.size === null ? 'An open event' : `A ${event.size}-person ${kindNoun(event.kind)}`} has ${groupCount(event)} groups`,
        {
          suggestion: `Pick a group from 1 to ${groupCount(event)}`,
          retryable: false,
        },
      );
    }
    // Groups and the whole roster may exceed their limits during a swap. Approval refuses until
    // the leader moves someone out; the Tonight board shows the overage while this is in progress.
    const updated = await deps.raids.updateSignup(guildId, signupId, {
      roster: 'rostered',
      group,
      rosterDrafted: false,
      updatedAt: now(),
      updatedBy: caller.memberId ?? caller.discordId ?? null,
    });
    return success(updated, { reasoning: `${signup.characterName} → group ${group}` });
  },
});

/** "restoration" → "Restoration", "feral-tank" → "Feral (tank)": for messages. */
const specWords = (spec: string) => {
  const name = spec
    .replace(/-tank$/, '')
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
  return spec.endsWith('-tank') ? `${name} (tank)` : name;
};

/** `roster-spec` with no spec (or their own): clear the roster's spec, back as signed up. */
async function asSignedUp(
  deps: RaidsDeps,
  guildId: string,
  signup: Signup,
  by: string | null,
  at: number,
) {
  if ((signup.rosterSpec ?? null) === null && (signup.rosterRole ?? null) === null) {
    return success(signup, {
      reasoning: `${signup.characterName} already plays ${specWords(signup.spec)}, as signed up`,
    });
  }
  const updated = await deps.raids.updateSignup(guildId, signup.id, {
    rosterSpec: null,
    rosterRole: null,
    updatedAt: at,
    updatedBy: by,
  });
  return success(updated, {
    reasoning: `${signup.characterName} plays ${specWords(signup.spec)} again, as signed up`,
  });
}

export const rosterSpec = command({
  name: 'roster-spec',
  description:
    "Play a signed-up character as another spec for this raid's roster only (Enhancement → " +
    'Restoration plays them as a healer). The spec must be one of their class whose role they ' +
    'signed up for or said they also play. Their signup keeps what they chose; the party post ' +
    'marks the change. spec null (or their own spec) puts them back as signed up.',
  tier: 'leader',
  mutation: true,
  input: z.object({ signupId: z.string().min(1), spec: z.string().min(1).nullable() }),
  handler: async ({ signupId, spec }, { caller, guildId, deps, now }) => {
    const found = await liveSignup(deps, guildId, signupId);
    if (found.failure) return found.failure;
    const { signup } = found;
    if (signup.status === 'declined') return declined(signup);
    const by = caller.memberId ?? caller.discordId ?? null;
    // Their own spec is the same as no roster spec: back as signed up.
    const target = spec === null || spec === signup.spec ? null : spec;
    if (target === null) return asSignedUp(deps, guildId, signup, by, now());
    const flavor = deps.gameFlavor ?? DEFAULT_GAME_FLAVOR;
    const role = roleFor(signup.class, target, flavor);
    if (role === undefined) {
      const specs = Object.keys(classSpecs(signup.class, flavor)).map(specWords).join(', ');
      return error('INVALID_SPEC', `"${target}" is not a ${signup.class} spec`, {
        suggestion: `Pick one of ${specs}, or null to play them as they signed up`,
        retryable: false,
      });
    }
    const playable = [signup.role, ...signup.alsoRoles.filter((r) => r !== signup.role)];
    if (!playable.includes(role)) {
      return error('ROLE_NOT_OFFERED', `${signup.characterName} didn't sign up to play ${role}`, {
        suggestion: `Pick a spec for ${playable.join(' or ')}; they can add roles they play to their signup`,
        retryable: false,
      });
    }
    if (signup.rosterSpec === target && signup.rosterRole === role) {
      return success(signup, {
        reasoning: `${signup.characterName} already plays ${specWords(target)}`,
      });
    }
    // Only the roster's copy changes (#411): the signup's own spec, role, and alsoRoles stay.
    const updated = await deps.raids.updateSignup(guildId, signupId, {
      rosterSpec: target,
      rosterRole: role,
      updatedAt: now(),
      updatedBy: by,
    });
    return success(updated, {
      reasoning:
        `${signup.characterName} plays ${specWords(target)} (${role}) for this raid; ` +
        `signed up ${specWords(signup.spec)}`,
    });
  },
});

export const rosterRemove = command({
  name: 'roster-remove',
  description:
    "Remove someone's signup from a raid entirely. Shows a preview first; confirm to remove. On " +
    "a guild raid it also marks them removed, so opt-out attendance doesn't count them back in " +
    'until they answer themselves or a leader runs roster-restore.',
  tier: 'leader',
  destructive: true,
  input: z.object({ signupId: z.string().min(1) }),
  handler: async ({ signupId }, { caller, guildId, deps, dryRun, now }) => {
    const found = await liveSignup(deps, guildId, signupId);
    if (found.failure) return found.failure;
    const { signup, event } = found;
    // Only guild raids count anyone in implicitly, so only they need the mark (#508).
    const staysOff = takesImplicit(event);
    if (dryRun) {
      return success(
        { willRemove: signup, staysOff },
        {
          reasoning:
            `Removes ${signup.characterName} from ${event.name}` +
            (staysOff ? '; they stay off this raid until they answer or are restored' : ''),
        },
      );
    }
    await deps.raids.deleteSignup(guildId, signupId);
    if (staysOff) {
      const mark = {
        memberId: signup.memberId,
        by: caller.memberId ?? caller.discordId ?? null,
        at: now(),
      };
      await deps.raids.updateEvent(guildId, event.id, {
        removedMembers: withRemoved(event, signup.memberId, mark),
      });
    }
    await deps.events.emit(guildId, 'signup-changed', {
      eventId: event.id,
      memberId: signup.memberId,
      characterId: signup.characterId,
      from: signup.status,
      to: null,
    });
    return success({ removed: signup, staysOff });
  },
});

export const rosterRestore = command({
  name: 'roster-restore',
  description:
    'Undo roster-remove for a member on a guild raid: clear the mark that keeps opt-out ' +
    'attendance from counting them in, so the next tick counts them in again. Their signup ' +
    'itself is not restored; in a signup guild they answer again as usual.',
  tier: 'leader',
  mutation: true,
  input: z.object({ eventId: z.string().min(1), memberId: z.string().min(1) }),
  handler: async ({ eventId, memberId }, { guildId, deps }) => {
    const event = await deps.raids.getEvent(guildId, eventId);
    if (!event) return eventNotFound();
    if (!isLive(event)) return raidClosed(event);
    if (!(event.removedMembers ?? []).some((r) => r.memberId === memberId)) {
      return error('MEMBER_NOT_REMOVED', `Nobody removed that member from ${event.name}`, {
        suggestion: 'Check raid-get: removedMembers lists who a leader took off this raid',
        retryable: false,
      });
    }
    const updated = await deps.raids.updateEvent(guildId, eventId, {
      removedMembers: withRemoved(event, memberId, null),
    });
    return success(updated, {
      reasoning: `Restored to ${event.name}; opt-out attendance counts them in at the next tick`,
    });
  },
});
