import {
  DEFAULT_GAME_FLAVOR,
  type GameFlavor,
  type RaidDifficulty,
  type Role,
  type WowClass,
} from '@vintage/wow-data';

/** WoW: Forever's raid sizes, which the solver's default comps and raid buffs are built for. */
export const RAID_SIZES = [10, 20, 40] as const;
export type RaidSize = (typeof RAID_SIZES)[number];

/** Retail's flexible raids (Raid Finder, Normal, Heroic) seat 10 to 30 players. */
export const FLEX_RAID_SIZE_MIN = 10;
export const FLEX_RAID_SIZE_MAX = 30;
export const FLEX_RAID_SIZES: readonly number[] = Array.from(
  { length: FLEX_RAID_SIZE_MAX - FLEX_RAID_SIZE_MIN + 1 },
  (_, i) => FLEX_RAID_SIZE_MIN + i,
);
/** Retail's Mythic raids seat exactly 20. */
export const MYTHIC_RAID_SIZE = 20;

/**
 * The raid sizes a flavor allows: Forever's 10, 20 and 40; retail's 10 to 30, or exactly 20 for
 * a Mythic raid. A retail raid without a difficulty takes any flex size (Mythic's 20 is one).
 */
export function raidSizesFor(
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
  difficulty: RaidDifficulty | null = null,
): readonly number[] {
  if (flavor === 'forever') return RAID_SIZES;
  return difficulty === 'mythic' ? [MYTHIC_RAID_SIZE] : FLEX_RAID_SIZES;
}

/** Whether a raid may have `size` players in the flavor (and difficulty). */
export function raidSizeFits(
  size: number,
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
  difficulty: RaidDifficulty | null = null,
): boolean {
  return raidSizesFor(flavor, difficulty).includes(size);
}

/** The largest group the solver plans for. */
export const MAX_GROUP_SIZE = 40;

/**
 * How a member answered the signup post, best first. `declined` is never eligible;
 * `bench` means they volunteered to sit and are picked only when nobody else fits.
 */
export const SIGNUP_STATUSES = ['accepted', 'late', 'tentative', 'bench', 'declined'] as const;
export type SignupStatus = (typeof SIGNUP_STATUSES)[number];

/** The legacy template buckets: melee and ranged both count as dps. */
export const COMP_ROLES = ['tank', 'healer', 'dps'] as const;
export type CompRole = (typeof COMP_ROLES)[number];

/** Any role a template target or gap can name: tank, healer, combined dps, or split melee/ranged. */
export const TARGET_ROLES = ['tank', 'healer', 'dps', 'melee', 'ranged'] as const;
export type TargetRole = (typeof TARGET_ROLES)[number];

export function compRoleOf(role: Role): CompRole {
  return role === 'melee' || role === 'ranged' ? 'dps' : role;
}

/**
 * One character signed up for one raid. The raids module maps its signups onto this.
 * `role` falls back to the class/spec's role from wow-data when omitted.
 */
export interface CompSignup {
  /** Stable id, unique within one solve (the signup or character id). */
  id: string;
  /** Character name, shown in reasons and used as the last tie-break. */
  name: string;
  class: WowClass;
  spec: string;
  role?: Role;
  status: SignupStatus;
  /** Higher goes first (e.g. raider over flex raider). Defaults to 0. */
  priority?: number;
  /** When they signed up, epoch ms. Earlier goes first. */
  signedUpAt: number;
  /** Professions they have, for needs a profession covers (an Engineer). Unknown when omitted. */
  professions?: string[];
  /** Items they carry, for needs an item covers (fire resistance gear). Unknown when omitted. */
  items?: string[];
  /** A leader put them on Standby: never pulled back in to cover a need (`pullStandby`). */
  benchedByLeader?: boolean;
}

/** Matches a signup by class, and by spec when given. */
export interface Provider {
  class: WowClass;
  spec?: string;
}

/** What kind of ask an entry is: a standing buff, a debuff on the enemy, or situational utility
 * (e.g. Tremor Totem, resistance auras) a raid wants a provider for without needing it running
 * all the time. Defaults to `'buff'`. */
export const REQUIREMENT_CATEGORIES = ['buff', 'debuff', 'utility'] as const;
export type RequirementCategory = (typeof REQUIREMENT_CATEGORIES)[number];

/** Who it reaches: everyone in the raid, or only the provider's party of five. Defaults to
 * `'raid'`. Party entries matter for group placement; `solveComp` still counts them raid-wide. */
export const REQUIREMENT_SCOPES = ['raid', 'party'] as const;
export type RequirementScope = (typeof REQUIREMENT_SCOPES)[number];

/** Matches a signup by something they have rather than their class: a profession or an item. */
export interface Holder {
  profession?: string;
  item?: string;
}

/**
 * Something the raid needs from specific classes or specs (Mark of the Wild ⇒ a druid), or from
 * whoever has a profession or item (an Engineer, fire resistance gear). Any match counts.
 */
export interface Requirement {
  id: string;
  /** Shown in gaps: "no Mark of the Wild". */
  label: string;
  providers: Provider[];
  /** Professions or items that also cover it; at least one provider or holder overall. */
  holders?: Holder[];
  /** How many providers the raid needs. Defaults to 1. */
  count?: number;
  /**
   * A boss need (#421): with the input's `pullStandby`, someone who picked Standby can be seated
   * for it when nobody going covers it. Standing raid buffs leave it off.
   */
  fromStandby?: boolean;
  /** `'buff'` (defaults), `'debuff'`, or `'utility'`; read by surfaces that group them. */
  category?: RequirementCategory;
  /** `'raid'` (defaults) or `'party'`; read by surfaces, not by `solveComp`. */
  scope?: RequirementScope;
  /**
   * What the provider gives up to supply it: entries sharing a slot compete for the same
   * provider, who runs one at a time (`'aura'`: a Paladin runs one aura). Read by surfaces.
   */
  slot?: string;
  /** The max-rank spell in wow-data's `SPELLS` (Wowhead's Forever id), for its icon and tooltip. */
  spellId?: number;
}

export interface LegacyRoleTargets {
  tank: number;
  healer: number;
  dps: number;
}

export interface SplitRoleTargets {
  tank: number;
  healer: number;
  melee: number;
  ranged: number;
}

export type RoleTargets = SplitRoleTargets | LegacyRoleTargets;

/** True when the targets split DPS into separate melee and ranged counts. */
export function hasSplitDpsTargets(targets: RoleTargets): targets is SplitRoleTargets {
  return 'melee' in targets && 'ranged' in targets;
}

/** Total DPS target, whether stored as split melee + ranged or legacy combined dps. */
export function dpsTargetOf(targets: RoleTargets): number {
  return hasSplitDpsTargets(targets) ? targets.melee + targets.ranged : targets.dps;
}

/** Sum of all role targets. */
export function totalRoleTargets(targets: RoleTargets): number {
  return targets.tank + targets.healer + dpsTargetOf(targets);
}

const FOREVER_DEFAULT_TARGETS: Record<RaidSize, LegacyRoleTargets> = {
  10: { tank: 2, healer: 3, dps: 5 },
  20: { tank: 3, healer: 5, dps: 12 },
  40: { tank: 4, healer: 10, dps: 26 },
};

/** Retail's Mythic raid: 20 players, 2 tanks, 4 healers. */
const MYTHIC_TARGETS: LegacyRoleTargets = { tank: 2, healer: 4, dps: 14 };

/**
 * Retail's default role targets for a raid of `size` at `difficulty`, or null when the size
 * doesn't fit (Mythic is exactly 20; the rest flex from 10 to 30). Flex raids take 2 tanks and
 * a healer per 5 players, at least 2: 10 → 2/2/6, 20 → 2/4/14, 25 → 2/5/18, 30 → 2/6/22.
 */
export function retailRoleTargets(
  size: number,
  difficulty: RaidDifficulty | null = null,
): LegacyRoleTargets | null {
  if (!raidSizeFits(size, 'retail', difficulty)) return null;
  if (difficulty === 'mythic' && size === MYTHIC_RAID_SIZE) return { ...MYTHIC_TARGETS };
  const healer = Math.max(2, Math.round(size / 5));
  return { tank: 2, healer, dps: size - 2 - healer };
}

/** Default role targets for a raid of `size` in `flavor` (and `difficulty`), or null. */
export function defaultRaidTargets(
  size: number,
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
  difficulty: RaidDifficulty | null = null,
): LegacyRoleTargets | null {
  if (flavor === 'forever') {
    return (RAID_SIZES as readonly number[]).includes(size)
      ? { ...FOREVER_DEFAULT_TARGETS[size as RaidSize] }
      : null;
  }
  return retailRoleTargets(size, difficulty);
}

export interface CompTemplate {
  targets: RoleTargets;
  /** Checked in order; earlier requirements pick first. */
  requirements?: Requirement[];
}

export interface CompInput {
  raidSize: number;
  template: CompTemplate;
  signups: CompSignup[];
  /** When true, only accepted/late signups can be seated; bench stays benched, tentative is excluded. */
  goingOnly?: boolean;
  /**
   * With `goingOnly`: when no going signup can cover a `fromStandby` requirement, seat someone
   * who picked Standby who can (#421). Never one a leader benched (`benchedByLeader`).
   */
  pullStandby?: boolean;
  /**
   * The deployment's game, for the role of a signup without one (`roleFor`): retail's specs
   * differ (a Survival Hunter is melee). Defaults to `forever`.
   */
  flavor?: GameFlavor;
}

/** Problems that make an input unsolvable. Empty when the input is fine. */
export function inputIssues(input: CompInput): string[] {
  const issues: string[] = [];
  const total = totalRoleTargets(input.template.targets);
  if (total > input.raidSize) {
    issues.push(`role targets (${total}) exceed the raid size (${input.raidSize})`);
  }
  const seen = new Set<string>();
  for (const s of input.signups) {
    if (seen.has(s.id)) issues.push(`duplicate signup id: ${s.id}`);
    seen.add(s.id);
  }
  for (const req of input.template.requirements ?? []) {
    if (req.providers.length === 0 && !req.holders?.length) {
      issues.push(`requirement ${req.id} has no provider or holder`);
    }
  }
  return issues;
}

/** Why a signup was selected. */
export type SelectionCode = 'requirement' | 'role' | 'fill';
/** Why an eligible signup sits on the bench. */
export type BenchCode = 'role-full' | 'raid-full' | 'standby';
/** Why a signup was not considered at all. */
export type ExcludedCode = 'declined' | 'unknown-role' | 'tentative';

export interface Decision<Code extends string> {
  signup: CompSignup;
  /** The role this signup plays: given, or derived from class/spec. */
  role: Role;
  code: Code;
  /** Short English reason for posts and digests. */
  reason: string;
}

export interface Exclusion {
  signup: CompSignup;
  code: ExcludedCode;
  reason: string;
}

export type CompGap =
  | {
      kind: 'role';
      role: TargetRole;
      target: number;
      have: number;
      missing: number;
      reason: string;
    }
  | {
      kind: 'requirement';
      id: string;
      label: string;
      need: number;
      have: number;
      missing: number;
      reason: string;
    }
  | { kind: 'size'; raidSize: number; have: number; missing: number; reason: string };

export interface CompCounts {
  selected: number;
  raidSize: number;
  tank: number;
  healer: number;
  dps: number;
  melee: number;
  ranged: number;
  /** Selected signups whose status is `accepted`. */
  confirmed: number;
}

export interface CompResult {
  /** Grouped tank, healer, dps; best-ranked first within each group. */
  selected: Decision<SelectionCode>[];
  /** Best-ranked first: the first entry is the first pick if a slot opens. */
  bench: Decision<BenchCode>[];
  /** Declined or unplaceable signups. Not part of `selected` or `bench`. */
  excluded: Exclusion[];
  gaps: CompGap[];
  counts: CompCounts;
}
