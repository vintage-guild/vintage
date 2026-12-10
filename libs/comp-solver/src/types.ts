import {
  classSchema,
  DEFAULT_GAME_FLAVOR,
  type GameFlavor,
  gameFlavorSchema,
  type RaidDifficulty,
  type Role,
  roleSchema,
} from '@vintage/wow-data';
import { z } from 'zod';

/** WoW: Forever's raid sizes, which the solver's default comps and raid buffs are built for. */
export const RAID_SIZES = [10, 20, 40] as const;
export type RaidSize = (typeof RAID_SIZES)[number];
export const raidSizeSchema = z.union([z.literal(10), z.literal(20), z.literal(40)]);

/** Retail's flexible raids (Raid Finder, Normal, Heroic) seat 10 to 30 players. */
export const FLEX_RAID_SIZE_MIN = 10;
export const FLEX_RAID_SIZE_MAX = 30;
export const FLEX_RAID_SIZES: readonly number[] = Array.from(
  { length: FLEX_RAID_SIZE_MAX - FLEX_RAID_SIZE_MIN + 1 },
  (_, i) => FLEX_RAID_SIZE_MIN + i,
);
/** Retail's Mythic raids seat exactly 20. */
export const MYTHIC_RAID_SIZE = 20;
export const flexRaidSizeSchema = z.number().int().min(FLEX_RAID_SIZE_MIN).max(FLEX_RAID_SIZE_MAX);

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
 * Any group the solver can plan: a 5-player dungeon, a 15-player battleground, a raid. Which
 * sizes an event may use is the caller's rule (the raids module checks it per event kind).
 */
export const groupSizeSchema = z.number().int().min(1).max(MAX_GROUP_SIZE);

/**
 * How a member answered the signup post, best first. `declined` is never eligible;
 * `bench` means they volunteered to sit and are picked only when nobody else fits.
 */
export const SIGNUP_STATUSES = ['accepted', 'late', 'tentative', 'bench', 'declined'] as const;
export type SignupStatus = (typeof SIGNUP_STATUSES)[number];
export const signupStatusSchema = z.enum(SIGNUP_STATUSES);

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
export const compSignupSchema = z.object({
  /** Stable id, unique within one solve (the signup or character id). */
  id: z.string().min(1),
  /** Character name, shown in reasons and used as the last tie-break. */
  name: z.string().min(1),
  class: classSchema,
  spec: z.string().min(1),
  role: roleSchema.optional(),
  status: signupStatusSchema,
  /** Higher goes first (e.g. raider over flex raider). Defaults to 0. */
  priority: z.number().finite().optional(),
  /** When they signed up, epoch ms. Earlier goes first. */
  signedUpAt: z.number().finite(),
  /** Professions they have, for needs a profession covers (an Engineer). Unknown when omitted. */
  professions: z.array(z.string().min(1)).optional(),
  /** Items they carry, for needs an item covers (fire resistance gear). Unknown when omitted. */
  items: z.array(z.string().min(1)).optional(),
  /** A leader put them on Standby: never pulled back in to cover a need (`pullStandby`). */
  benchedByLeader: z.boolean().optional(),
});
export type CompSignup = z.infer<typeof compSignupSchema>;

/** Matches a signup by class, and by spec when given. */
export const providerSchema = z.object({
  class: classSchema,
  spec: z.string().min(1).optional(),
});
export type Provider = z.infer<typeof providerSchema>;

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
export const holderSchema = z
  .object({ profession: z.string().min(1).optional(), item: z.string().min(1).optional() })
  .refine((h) => Boolean(h.profession || h.item), 'Give a profession or an item');
export type Holder = z.infer<typeof holderSchema>;

/**
 * Something the raid needs from specific classes or specs (Mark of the Wild ⇒ a druid), or from
 * whoever has a profession or item (an Engineer, fire resistance gear). Any match counts.
 */
export const requirementSchema = z.object({
  id: z.string().min(1),
  /** Shown in gaps: "no Mark of the Wild". */
  label: z.string().min(1),
  providers: z.array(providerSchema),
  /** Professions or items that also cover it; at least one provider or holder overall. */
  holders: z.array(holderSchema).optional(),
  /** How many providers the raid needs. Defaults to 1. */
  count: z.number().int().min(1).optional(),
  /**
   * A boss need (#421): with the input's `pullStandby`, someone who picked Standby can be seated
   * for it when nobody going covers it. Standing raid buffs leave it off.
   */
  fromStandby: z.boolean().optional(),
  /** `'buff'` (defaults), `'debuff'`, or `'utility'`; read by surfaces that group them. */
  category: z.enum(REQUIREMENT_CATEGORIES).optional(),
  /** `'raid'` (defaults) or `'party'`; read by surfaces, not by `solveComp`. */
  scope: z.enum(REQUIREMENT_SCOPES).optional(),
  /**
   * What the provider gives up to supply it: entries sharing a slot compete for the same
   * provider, who runs one at a time (`'aura'`: a Paladin runs one aura). Read by surfaces.
   */
  slot: z.string().min(1).optional(),
  /** The max-rank spell in wow-data's `SPELLS` (Wowhead's Forever id), for its icon and tooltip. */
  spellId: z.number().int().positive().optional(),
});
export type Requirement = z.infer<typeof requirementSchema>;

export const legacyRoleTargetsSchema = z.object({
  tank: z.number().int().min(0),
  healer: z.number().int().min(0),
  dps: z.number().int().min(0),
});
export type LegacyRoleTargets = z.infer<typeof legacyRoleTargetsSchema>;

export const splitRoleTargetsSchema = z.object({
  tank: z.number().int().min(0),
  healer: z.number().int().min(0),
  melee: z.number().int().min(0),
  ranged: z.number().int().min(0),
});
export type SplitRoleTargets = z.infer<typeof splitRoleTargetsSchema>;

export const roleTargetsSchema = z.union([splitRoleTargetsSchema, legacyRoleTargetsSchema]);
export type RoleTargets = z.infer<typeof roleTargetsSchema>;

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

export const compTemplateSchema = z.object({
  targets: roleTargetsSchema,
  /** Checked in order; earlier requirements pick first. */
  requirements: z.array(requirementSchema).default([]),
});
export type CompTemplate = z.input<typeof compTemplateSchema>;

export const compInputSchema = z
  .object({
    raidSize: groupSizeSchema,
    template: compTemplateSchema,
    signups: z.array(compSignupSchema),
    /** When true, only accepted/late signups can be seated; bench stays benched, tentative is excluded. */
    goingOnly: z.boolean().optional(),
    /**
     * With `goingOnly`: when no going signup can cover a `fromStandby` requirement, seat someone
     * who picked Standby who can (#421). Never one a leader benched (`benchedByLeader`).
     */
    pullStandby: z.boolean().optional(),
    /**
     * The deployment's game, for the role of a signup without one (`roleFor`): retail's specs
     * differ (a Survival Hunter is melee). Defaults to `forever`.
     */
    flavor: gameFlavorSchema.optional(),
  })
  .superRefine((input, ctx) => {
    for (const issue of inputIssues(input)) ctx.addIssue({ code: 'custom', message: issue });
  });
export type CompInput = z.input<typeof compInputSchema>;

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
