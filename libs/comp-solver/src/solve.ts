import { type GameFlavor, type Role, roleFor } from '@vintage/wow-data';
import {
  type BenchCode,
  COMP_ROLES,
  type CompGap,
  type CompInput,
  type CompResult,
  type CompSignup,
  compRoleOf,
  type Decision,
  type Exclusion,
  hasSplitDpsTargets,
  inputIssues,
  type Provider,
  type Requirement,
  type RoleTargets,
  type SelectionCode,
  type SignupStatus,
  type TargetRole,
} from './types';

interface Candidate {
  signup: CompSignup;
  role: Role;
  bucket: TargetRole;
}

const SPLIT_ROLES: readonly TargetRole[] = ['tank', 'healer', 'melee', 'ranged'];

function targetBuckets(targets: RoleTargets): readonly TargetRole[] {
  return hasSplitDpsTargets(targets) ? SPLIT_ROLES : COMP_ROLES;
}

function targetFor(targets: RoleTargets, bucket: TargetRole): number {
  if (hasSplitDpsTargets(targets)) {
    return bucket === 'dps' ? targets.melee + targets.ranged : targets[bucket];
  }
  return bucket === 'melee' || bucket === 'ranged' ? targets.dps : targets[bucket];
}

function bucketOf(role: Role, split: boolean): TargetRole {
  return split ? role : compRoleOf(role);
}

const STATUS_ORDER: Record<SignupStatus, number> = {
  accepted: 0,
  late: 1,
  tentative: 2,
  bench: 3,
  declined: 4,
};

function compareNumbers(a: number, b: number): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Code-unit order, so the result never depends on the host's locale. */
function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The pick order: status (accepted, late, tentative, bench), then priority (higher first),
 * then signup time (earlier first), then name, then id. Total, so solves are deterministic.
 */
export function compareSignups(a: CompSignup, b: CompSignup): number {
  return (
    compareNumbers(STATUS_ORDER[a.status], STATUS_ORDER[b.status]) ||
    compareNumbers(b.priority ?? 0, a.priority ?? 0) ||
    compareNumbers(a.signedUpAt, b.signedUpAt) ||
    compareStrings(a.name, b.name) ||
    compareStrings(a.id, b.id)
  );
}

function provides(signup: CompSignup, providers: readonly Provider[]): boolean {
  return providers.some(
    (p) => p.class === signup.class && (p.spec === undefined || p.spec === signup.spec),
  );
}

/** True when the signup covers the requirement by class/spec or by a profession or item. */
function covers(signup: CompSignup, req: Requirement): boolean {
  if (provides(signup, req.providers)) return true;
  return (req.holders ?? []).some(
    (h) =>
      (h.profession !== undefined && (signup.professions?.includes(h.profession) ?? false)) ||
      (h.item !== undefined && (signup.items?.includes(h.item) ?? false)),
  );
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

const ROLE_NOUN: Record<TargetRole, [string, string]> = {
  tank: ['tank', 'tanks'],
  healer: ['healer', 'healers'],
  dps: ['dps', 'dps'],
  melee: ['melee', 'melee'],
  ranged: ['ranged', 'ranged'],
};

function roleNoun(role: TargetRole, n: number): string {
  const [one, many] = ROLE_NOUN[role];
  return plural(n, one, many);
}

function partition(
  signups: readonly CompSignup[],
  split: boolean,
  goingOnly: boolean,
  flavor: GameFlavor | undefined,
): {
  candidates: Candidate[];
  standby: Candidate[];
  excluded: Exclusion[];
} {
  const candidates: Candidate[] = [];
  const standby: Candidate[] = [];
  const excluded: Exclusion[] = [];
  for (const signup of [...signups].sort(compareSignups)) {
    if (signup.status === 'declined') {
      excluded.push({ signup, code: 'declined', reason: 'declined' });
      continue;
    }
    if (goingOnly && signup.status === 'tentative') {
      excluded.push({ signup, code: 'tentative', reason: 'tentative' });
      continue;
    }
    const role = signup.role ?? roleFor(signup.class, signup.spec, flavor);
    if (role === undefined) {
      excluded.push({
        signup,
        code: 'unknown-role',
        reason: `${signup.spec} is not a ${signup.class} spec`,
      });
      continue;
    }
    const candidate = { signup, role, bucket: bucketOf(role, split) };
    if (goingOnly && signup.status === 'bench') {
      standby.push(candidate);
    } else {
      candidates.push(candidate);
    }
  }
  return { candidates, standby, excluded };
}

/** The roster as it's built: who's in, and how full each role is. */
class Roster {
  readonly picked = new Map<string, Decision<SelectionCode>>();
  readonly buckets: readonly TargetRole[];
  readonly counts: Record<TargetRole, number> = {
    tank: 0,
    healer: 0,
    dps: 0,
    melee: 0,
    ranged: 0,
  };

  constructor(
    readonly raidSize: number,
    readonly targets: RoleTargets,
  ) {
    this.buckets = targetBuckets(targets);
  }

  has(c: Candidate): boolean {
    return this.picked.has(c.signup.id);
  }

  target(bucket: TargetRole): number {
    return targetFor(this.targets, bucket);
  }

  hasRoom(bucket: TargetRole): boolean {
    return this.counts[bucket] < this.target(bucket);
  }

  isFull(): boolean {
    return this.picked.size >= this.raidSize;
  }

  shortRoles(): TargetRole[] {
    return this.buckets.filter((r) => this.hasRoom(r));
  }

  pick(c: Candidate, code: SelectionCode, reason: string): void {
    this.picked.set(c.signup.id, { signup: c.signup, role: c.role, code, reason });
    this.counts[c.bucket] += 1;
  }

  providerCount(req: Requirement): number {
    let n = 0;
    for (const d of this.picked.values()) if (covers(d.signup, req)) n += 1;
    return n;
  }
}

/**
 * Phase 1: cover each requirement with the best-ranked provider whose role still has room.
 * `from` says where they came from in the reason (Standby, for the pull).
 */
function pickRequirements(
  roster: Roster,
  candidates: readonly Candidate[],
  requirements: readonly Requirement[],
  from = '',
) {
  for (const req of requirements) {
    let have = roster.providerCount(req);
    const need = req.count ?? 1;
    for (const c of candidates) {
      if (have >= need || roster.isFull()) break;
      if (roster.has(c) || !roster.hasRoom(c.bucket) || !covers(c.signup, req)) continue;
      roster.pick(c, 'requirement', `provides ${req.label}${from}`);
      have += 1;
    }
  }
}

/** Phase 2: fill each role up to its target, best-ranked first. */
function pickRoles(roster: Roster, candidates: readonly Candidate[]) {
  for (const bucket of roster.buckets) {
    for (const c of candidates) {
      if (!roster.hasRoom(bucket)) break;
      if (c.bucket !== bucket || roster.has(c)) continue;
      roster.pick(c, 'role', `${bucket} ${roster.counts[bucket] + 1} of ${roster.target(bucket)}`);
    }
  }
}

/**
 * Phase 3: fill open slots with whoever's left, best-ranked first. A role goes over its
 * target only here, which means nobody signed up for the roles still short.
 */
function pickFill(roster: Roster, candidates: readonly Candidate[]) {
  const short = roster.shortRoles();
  const reason = short.length > 0 ? `open slot: no ${short.join(' or ')} available` : 'open slot';
  for (const c of candidates) {
    if (roster.isFull()) break;
    if (!roster.has(c)) roster.pick(c, 'fill', reason);
  }
}

/**
 * Anyone left after phase 3 is benched because the raid is full. When their role sits
 * exactly at target, the role is the binding reason; when open slots already took extras
 * of their role, the raid size is.
 */
function benchDecision(roster: Roster, c: Candidate): Decision<BenchCode> {
  const target = roster.target(c.bucket);
  const roleFull = roster.counts[c.bucket] <= target;
  const code: BenchCode = roleFull ? 'role-full' : 'raid-full';
  const why = roleFull
    ? `${c.bucket} slots full (${roster.counts[c.bucket]}/${target})`
    : `raid full (${roster.picked.size}/${roster.raidSize})`;
  const reason = c.signup.status === 'bench' ? `signed up as bench; ${why}` : why;
  return { signup: c.signup, role: c.role, code, reason };
}

function roleGaps(roster: Roster): CompGap[] {
  return roster.shortRoles().map((role) => {
    const target = roster.target(role);
    const have = roster.counts[role];
    const missing = target - have;
    return {
      kind: 'role',
      role,
      target,
      have,
      missing,
      reason: `need ${missing} ${roleNoun(role, missing)}`,
    };
  });
}

function requirementGaps(roster: Roster, requirements: readonly Requirement[]): CompGap[] {
  const gaps: CompGap[] = [];
  for (const req of requirements) {
    const need = req.count ?? 1;
    const have = roster.providerCount(req);
    if (have >= need) continue;
    const missing = need - have;
    const reason = have === 0 ? `no ${req.label}` : `need ${missing} more ${req.label}`;
    gaps.push({ kind: 'requirement', id: req.id, label: req.label, need, have, missing, reason });
  }
  return gaps;
}

/** Open slots that the role gaps don't already account for. */
function sizeGap(roster: Roster, roleMissing: number): CompGap[] {
  const missing = roster.raidSize - roster.picked.size - roleMissing;
  if (missing <= 0) return [];
  const reason = `need ${missing} more ${plural(missing, 'player', 'players')}`;
  return [{ kind: 'size', raidSize: roster.raidSize, have: roster.picked.size, missing, reason }];
}

function bySlot(a: Decision<SelectionCode>, b: Decision<SelectionCode>): number {
  const slot = (d: Decision<SelectionCode>) => COMP_ROLES.indexOf(compRoleOf(d.role));
  return compareNumbers(slot(a), slot(b)) || compareSignups(a.signup, b.signup);
}

/**
 * Pick a raid roster from signups: requirements first, then role targets, then open slots.
 * Pure and deterministic: the same input (in any order) gives the same result.
 * Throws a RangeError when `inputIssues` reports a problem; validate with `compInputSchema`
 * first to turn those into input errors.
 */
export function solveComp(input: CompInput): CompResult {
  const issues = inputIssues(input);
  if (issues.length > 0) throw new RangeError(issues.join('; '));

  const requirements = input.template.requirements ?? [];
  const split = hasSplitDpsTargets(input.template.targets);
  const roster = new Roster(input.raidSize, input.template.targets);
  const { candidates, standby, excluded } = partition(
    input.signups,
    split,
    input.goingOnly ?? false,
    input.flavor,
  );

  pickRequirements(roster, candidates, requirements);
  if (input.goingOnly && input.pullStandby) {
    // #421: a need nobody going covers pulls someone who picked Standby, never a leader's bench.
    const pullable = standby.filter((c) => !c.signup.benchedByLeader);
    const pulling = requirements.filter((r) => r.fromStandby);
    pickRequirements(roster, pullable, pulling, ' (pulled from Standby)');
  }
  pickRoles(roster, candidates);
  pickFill(roster, candidates);

  const bench: Decision<BenchCode>[] = [
    ...candidates.filter((c) => !roster.has(c)).map((c) => benchDecision(roster, c)),
    ...standby
      .filter((c) => !roster.has(c))
      .map(
        (c): Decision<BenchCode> => ({
          signup: c.signup,
          role: c.role,
          code: 'standby',
          reason: 'signed up as standby',
        }),
      ),
  ];
  const selected = [...roster.picked.values()].sort(bySlot);
  const rGaps = roleGaps(roster);
  const roleMissing = rGaps.reduce((n, g) => n + g.missing, 0);
  const gaps = [
    ...rGaps,
    ...requirementGaps(roster, requirements),
    ...sizeGap(roster, roleMissing),
  ];
  const melee = selected.filter((d) => d.role === 'melee').length;
  const ranged = selected.filter((d) => d.role === 'ranged').length;

  return {
    selected,
    bench,
    excluded,
    gaps,
    counts: {
      selected: selected.length,
      raidSize: input.raidSize,
      tank: roster.counts.tank,
      healer: roster.counts.healer,
      dps: melee + ranged,
      melee,
      ranged,
      confirmed: selected.filter((d) => d.signup.status === 'accepted').length,
    },
  };
}
