import {
  buffsFor,
  type CompResult,
  type CompSignup,
  type GroupDraftResult,
  groupDraft,
  type Need,
  needRequirements,
  needsFor,
  solveComp,
} from '@vintage/comp-solver';
import type { GuildRank } from '@vintage/identity/contract';
import type { GameFlavor } from '@vintage/wow-data';
import type { RaidEvent, Signup } from '../contract';
import { compSize, eventTemplate, MAX_EVENT_SIZE } from './kinds';

/**
 * Comp and Standby priority by guild rank (signup-improvements §3): raiders and above first,
 * then OnO raiders, recruits, flex raiders, members, and friends. `GUILD_RANKS` in identity keeps
 * the guild's own order, with flex raiders above recruits.
 */
export const RANK_PRIORITY: Record<GuildRank, number> = {
  officer: 5,
  'raid-leader': 5,
  raider: 5,
  'ono-raider': 4,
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
  const seated = rosteredSignups(signups);
  // Older approvals can still carry bot draft marks on every seat.
  if (event.rosterApprovedAt !== null) return seated.length > 0;
  const rostered = seated.filter((s) => !s.rosterDrafted);
  if (!rostered.length) return false;
  const pendingGoing = signups.some((s) => s.roster === 'pending' && GOING.has(s.status));
  const fullByRoster = event.size !== null && rostered.length >= event.size;
  return !pendingGoing || fullByRoster;
}

/** A profession's need id: Blizzard's "Engineering" is `engineering`, "First Aid" `first-aid`. */
export const professionId = (name: string): string =>
  name.trim().toLowerCase().split(/\s+/).join('-');

/**
 * Professions by registered character id from the armory's guild roster listing (what
 * `RaidsArmory` hosts return). Entries matched to no character are skipped.
 */
export function professionsByCharacterFrom(
  roster: readonly { characterId: string | null; professions: readonly { name: string }[] }[],
): Map<string, string[]> {
  const byCharacter = new Map<string, string[]>();
  for (const entry of roster) {
    if (entry.characterId) {
      byCharacter.set(
        entry.characterId,
        entry.professions.map((p) => professionId(p.name)),
      );
    }
  }
  return byCharacter;
}

/** True when any need can be covered by a profession, so its holders are worth reading. */
export const needsProfessions = (needs: readonly Need[]): boolean =>
  needs.some((n) => n.sources.some((s) => 'profession' in s));

/** Professions and items a signup's character has, for profession and item needs. */
export interface SignupHoldings {
  professions?: string[];
  items?: string[];
}

export interface EventCompOptions {
  /** Only going signups are seated (default true); Standby and tentative stay out. */
  goingOnly?: boolean;
  /**
   * Needs in priority order (#421). Those with `seats` (boss needs) add requirements; the rest
   * only steer `draftEventGroups`.
   */
  needs?: readonly Need[];
  /**
   * Seat a self-selected Standby signup when nobody going covers a need (roster-draft only, a
   * deliberate exception to "Standby is never assigned automatically"). Never a leader's bench.
   */
  pullStandby?: boolean;
  /** What each signup's character carries, for profession and item needs. */
  holdings?: (s: Signup) => SignupHoldings | undefined;
  /**
   * The deployment's game (`deps.gameFlavor`): its role targets, raid buffs, spec roles, and
   * party priorities. Defaults to `forever`.
   */
  flavor?: GameFlavor;
}

/** The holdings fields a comp signup or group member carries, only when known. */
function heldFields(held: SignupHoldings | undefined): SignupHoldings {
  return {
    ...(held?.professions ? { professions: held.professions } : {}),
    ...(held?.items ? { items: held.items } : {}),
  };
}

/** How the comp reads a signup's answer: a leader's bench is Standby, a leader's seat is going. */
function compStatus(s: Signup): CompSignup['status'] {
  if (s.roster === 'benched') return 'bench';
  return s.roster === 'rostered' && s.status !== 'declined' ? 'accepted' : s.status;
}

/**
 * Solve a raid's comp from its signups and member ranks (going-only by default):
 * - Leader-rostered signups get top priority (100) and count as accepted unless declined.
 * - Leader-benched signups stay on Standby (`bench`), and `pullStandby` never takes them.
 * - Pending going signups fill remaining seats by requirements (raid buffs, then boss needs),
 *   role targets, and rank priority.
 */
export function solveEventComp(
  event: Pick<RaidEvent, 'kind' | 'size' | 'roleTargets' | 'difficulty'>,
  signups: readonly Signup[],
  ranks: ReadonlyMap<string, GuildRank | null>,
  { goingOnly = true, needs = [], pullStandby = false, holdings, flavor }: EventCompOptions = {},
): CompResult {
  const compSignups: CompSignup[] = signups.map((s) => {
    const rank = ranks.get(s.memberId);
    return {
      id: s.id,
      name: s.characterName,
      class: s.class,
      spec: rosterSpecOf(s),
      role: rosterRoleOf(s),
      status: compStatus(s),
      priority: s.roster === 'rostered' ? 100 : rank ? RANK_PRIORITY[rank] : 0,
      signedUpAt: s.signedUpAt,
      ...(s.roster === 'benched' ? { benchedByLeader: true } : {}),
      ...heldFields(holdings?.(s)),
    };
  });
  const goingCount = compSignups.filter((s) =>
    goingOnly ? GOING.has(s.status) : s.status !== 'declined',
  ).length;
  const raidSize = compSize(event, goingCount, flavor);
  const template = eventTemplate(event, flavor);
  return solveComp({
    raidSize,
    template: {
      ...template,
      requirements: [
        ...(template.requirements ?? []),
        ...needRequirements(needs, { raidSize, groupSize: PARTY_SIZE, catalog: buffsFor(flavor) }),
      ],
    },
    signups: compSignups,
    goingOnly,
    pullStandby,
    ...(flavor ? { flavor } : {}),
  });
}

/**
 * Party groups for seated signups, by their roster spec and role (#411): leaders' groups stay,
 * then `groupDraft` seats the rest by role and moves providers where `needs` want them.
 */
export function draftEventGroups(
  selected: readonly Signup[],
  raidSize: number,
  {
    flavor,
    needs = needsFor([], flavor),
    holdings,
  }: Pick<EventCompOptions, 'needs' | 'holdings' | 'flavor'> = {},
): GroupDraftResult {
  return groupDraft(
    selected.map((s) => ({
      id: s.id,
      role: rosterRoleOf(s),
      group: s.group,
      class: s.class,
      spec: rosterSpecOf(s),
      ...heldFields(holdings?.(s)),
    })),
    { raidSize, groupSize: PARTY_SIZE, needs, ...(flavor ? { flavor } : {}) },
  );
}

/**
 * Generate groups (`roster-draft`): who sits (pulling from Standby for a need nobody going
 * covers) and where. Needs default to the guild's party priorities; boss needs go first.
 */
export function draftRoster(
  event: Pick<RaidEvent, 'kind' | 'size' | 'roleTargets' | 'difficulty'>,
  signups: readonly Signup[],
  ranks: ReadonlyMap<string, GuildRank | null>,
  {
    flavor,
    needs = needsFor([], flavor),
    holdings,
  }: Pick<EventCompOptions, 'needs' | 'holdings' | 'flavor'> = {},
): { comp: CompResult; selected: Signup[]; draft: GroupDraftResult } {
  const comp = solveEventComp(event, signups, ranks, {
    goingOnly: true,
    needs,
    pullStandby: true,
    ...(holdings ? { holdings } : {}),
    ...(flavor ? { flavor } : {}),
  });
  const byId = new Map(signups.map((s) => [s.id, s]));
  const selected = comp.selected
    .map((d) => byId.get(d.signup.id))
    .filter((s): s is Signup => Boolean(s));
  const draft = draftEventGroups(selected, event.size ?? MAX_EVENT_SIZE, {
    needs,
    ...(holdings ? { holdings } : {}),
    ...(flavor ? { flavor } : {}),
  });
  return { comp, selected, draft };
}
