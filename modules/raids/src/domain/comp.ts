import { type CompResult, type CompSignup, solveComp } from '@vintage/comp-solver';
import type { GuildRank } from '@vintage/identity/contract';
import type { RaidEvent, Signup } from '../contract';
import { compSize, eventTemplate } from './kinds';

/**
 * Comp and Standby priority by guild rank (signup-improvements §3): raiders and above first,
 * then recruits, then flex raiders, then members, then friends. `GUILD_RANKS` in identity is
 * unchanged.
 */
export const RANK_PRIORITY: Record<GuildRank, number> = {
  officer: 4,
  'raid-leader': 4,
  raider: 4,
  recruit: 3,
  'flex-raider': 2,
  member: 1,
  friend: 0,
};

const GOING = new Set(['accepted', 'late']);

/** The spec a signup plays on this raid's roster: a leader's `rosterSpec`, else theirs (#411). */
export const rosterSpecOf = (s: Pick<Signup, 'spec' | 'rosterSpec'>): string =>
  s.rosterSpec ?? s.spec;

/** The role a signup plays on this raid's roster: a leader's `rosterRole`, else their own. */
export const rosterRoleOf = (s: Pick<Signup, 'role' | 'rosterRole'>): Signup['role'] =>
  s.rosterRole ?? s.role;

/** True when a leader set a roster spec or role that differs from what the player signed up as. */
export function rosterChanged(
  s: Pick<Signup, 'spec' | 'role' | 'rosterSpec' | 'rosterRole'>,
): boolean {
  return rosterSpecOf(s) !== s.spec || rosterRoleOf(s) !== s.role;
}

/**
 * The signup as it plays on the roster: `spec` and `role` replaced by the leader's roster spec
 * and role when set. For roster surfaces (groups, the party post, final roster, comp, the addon
 * import); the signup card and the player's own replies keep the signup as it is.
 */
export function asRostered<S extends Pick<Signup, 'spec' | 'role' | 'rosterSpec' | 'rosterRole'>>(
  s: S,
): S {
  return rosterChanged(s) ? { ...s, spec: rosterSpecOf(s), role: rosterRoleOf(s) } : s;
}

/** Non-declined signups explicitly seated by a leader. */
export function rosteredSignups(signups: readonly Signup[]): Signup[] {
  return signups.filter((s) => s.roster === 'rostered' && s.status !== 'declined');
}

/**
 * Signups competing for a raid seat: leader-rostered non-declined signups, plus pending Going
 * (`accepted` / `late`) signups. Excludes voluntary Standby (`status: 'bench'`), tentative,
 * declined, and leader-benched (`roster: 'benched'`) signups.
 */
export function competingGoingSignups(signups: readonly Signup[]): Signup[] {
  return signups.filter(
    (s) =>
      (s.roster === 'rostered' && s.status !== 'declined') ||
      (s.roster === 'pending' && GOING.has(s.status)),
  );
}

/** Seats in a party group. A leader may go past it while building groups (#410). */
export const PARTY_SIZE = 5;

/** A party group holding more than `PARTY_SIZE` rostered players. */
export interface OverSizeGroup {
  group: number;
  count: number;
}

/**
 * Party groups with more than `PARTY_SIZE` rostered players, lowest group first. A leader can
 * overfill a group mid-swap; approving refuses and the public party post holds until it's fixed.
 */
export function overSizeGroups(signups: readonly Signup[]): OverSizeGroup[] {
  const counts = new Map<number, number>();
  for (const s of rosteredSignups(signups)) {
    if (s.group !== null) counts.set(s.group, (counts.get(s.group) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, count]) => count > PARTY_SIZE)
    .sort(([a], [b]) => a - b)
    .map(([group, count]) => ({ group, count }));
}

/** "Group 3 has 6" or "Groups 2 and 5 have 6 and 7": for error and notice text. */
export function describeOverSizeGroups(groups: readonly OverSizeGroup[]): string {
  if (groups.length === 1) return `Group ${groups[0]!.group} has ${groups[0]!.count}`;
  const list = (xs: string[]) =>
    xs.length <= 2 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;
  return `Groups ${list(groups.map((g) => String(g.group)))} have ${list(groups.map((g) => String(g.count)))}`;
}

/** True when explicitly rostered signups exceed `event.size`. */
export function isRosterOvercommitted(
  event: Pick<RaidEvent, 'size'>,
  signups: readonly Signup[],
): boolean {
  return event.size !== null && rosteredSignups(signups).length > event.size;
}

/**
 * True when more signups are competing for seats than `event.size` allows, so finalizing without
 * officer approval would force the bot to sit at least one Going signup on its own.
 */
export function isRosterOverCap(
  event: Pick<RaidEvent, 'size'>,
  signups: readonly Signup[],
): boolean {
  return event.size !== null && competingGoingSignups(signups).length > event.size;
}

/**
 * True once an officer's seating decision applies: someone is explicitly rostered, and either the
 * roster is approved, nobody is left waiting on a seat (`roster: 'pending'` and going), or
 * explicit seats already fill the raid. A sign-up has no cap before this: nothing may put a going
 * signup on Standby for capacity alone until an officer reviews and approves the roster, only a
 * member self-selecting it or an explicit leader bench (2026-11-27, reversing signup-improvements
 * row 23's capacity-based card Standby and its live private-reply counterpart, row 38).
 */
export function hasRosterDecision(
  event: Pick<RaidEvent, 'size' | 'rosterApprovedAt'>,
  signups: readonly Signup[],
): boolean {
  // Seats the bot's party draft placed are a suggestion, not a decision (#416).
  const rostered = rosteredSignups(signups).filter((s) => !s.rosterDrafted);
  if (!rostered.length) return false;
  const pendingGoing = signups.some((s) => s.roster === 'pending' && GOING.has(s.status));
  const approved = event.rosterApprovedAt !== null;
  const fullByRoster = event.size !== null && rostered.length >= event.size;
  return approved || !pendingGoing || fullByRoster;
}

/**
 * Solve a raid's comp from its signups and member ranks (going-only by default):
 * - Leader-rostered signups get top priority (100) and count as accepted unless declined.
 * - Leader-benched signups stay on Standby (`bench`).
 * - Pending going signups fill remaining seats by requirements, role targets, and rank priority.
 */
export function solveEventComp(
  event: Pick<RaidEvent, 'kind' | 'size' | 'roleTargets'>,
  signups: readonly Signup[],
  ranks: ReadonlyMap<string, GuildRank | null>,
  { goingOnly = true }: { goingOnly?: boolean } = {},
): CompResult {
  const compSignups: CompSignup[] = signups.map((s) => {
    const rank = ranks.get(s.memberId);
    return {
      id: s.id,
      name: s.characterName,
      class: s.class,
      spec: rosterSpecOf(s),
      role: rosterRoleOf(s),
      status:
        s.roster === 'benched'
          ? 'bench'
          : s.roster === 'rostered' && s.status !== 'declined'
            ? 'accepted'
            : s.status,
      priority: s.roster === 'rostered' ? 100 : rank ? RANK_PRIORITY[rank] : 0,
      signedUpAt: s.signedUpAt,
    };
  });
  const goingCount = compSignups.filter((s) =>
    goingOnly ? GOING.has(s.status) : s.status !== 'declined',
  ).length;
  return solveComp({
    raidSize: compSize(event, goingCount),
    template: eventTemplate(event),
    signups: compSignups,
    goingOnly,
  });
}
