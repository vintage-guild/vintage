import { classSchema, gameFlavorSchema, roleSchema } from '@vintage/wow-data/schemas';
import { z } from 'zod';
import { KEYSTONE_LEVEL_MAX, KEYSTONE_LEVEL_MIN } from './kinds';
import type { Need, NeedGroups, NeedSource } from './needs';
import {
  type CompInput,
  type CompSignup,
  type CompTemplate,
  FLEX_RAID_SIZE_MAX,
  FLEX_RAID_SIZE_MIN,
  type Holder,
  inputIssues,
  type LegacyRoleTargets,
  MAX_GROUP_SIZE,
  type Provider,
  REQUIREMENT_CATEGORIES,
  REQUIREMENT_SCOPES,
  type Requirement,
  type RoleTargets,
  SIGNUP_STATUSES,
  type SplitRoleTargets,
} from './types';

export const raidSizeSchema = z.union([z.literal(10), z.literal(20), z.literal(40)]);

export const flexRaidSizeSchema = z.number().int().min(FLEX_RAID_SIZE_MIN).max(FLEX_RAID_SIZE_MAX);

/**
 * Any group the solver can plan: a 5-player dungeon, a 15-player battleground, a raid. Which
 * sizes an event may use is the caller's rule (the raids module checks it per event kind).
 */
export const groupSizeSchema = z.number().int().min(1).max(MAX_GROUP_SIZE);

export const signupStatusSchema = z.enum(SIGNUP_STATUSES);

export const keystoneLevelSchema = z.number().int().min(KEYSTONE_LEVEL_MIN).max(KEYSTONE_LEVEL_MAX);

export const compSignupSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  class: classSchema,
  spec: z.string().min(1),
  role: roleSchema.optional(),
  status: signupStatusSchema,
  priority: z.number().finite().optional(),
  signedUpAt: z.number().finite(),
  professions: z.array(z.string().min(1)).optional(),
  items: z.array(z.string().min(1)).optional(),
  benchedByLeader: z.boolean().optional(),
}) satisfies z.ZodType<CompSignup, CompSignup>;

export const providerSchema = z.object({
  class: classSchema,
  spec: z.string().min(1).optional(),
}) satisfies z.ZodType<Provider, Provider>;

export const holderSchema = z
  .object({ profession: z.string().min(1).optional(), item: z.string().min(1).optional() })
  .refine(
    (h) => Boolean(h.profession || h.item),
    'Give a profession or an item',
  ) satisfies z.ZodType<Holder, Holder>;

export const requirementSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  providers: z.array(providerSchema),
  holders: z.array(holderSchema).optional(),
  count: z.number().int().min(1).optional(),
  fromStandby: z.boolean().optional(),
  category: z.enum(REQUIREMENT_CATEGORIES).optional(),
  scope: z.enum(REQUIREMENT_SCOPES).optional(),
  slot: z.string().min(1).optional(),
  spellId: z.number().int().positive().optional(),
}) satisfies z.ZodType<Requirement, Requirement>;

export const legacyRoleTargetsSchema = z.object({
  tank: z.number().int().min(0),
  healer: z.number().int().min(0),
  dps: z.number().int().min(0),
}) satisfies z.ZodType<LegacyRoleTargets>;

export const splitRoleTargetsSchema = z.object({
  tank: z.number().int().min(0),
  healer: z.number().int().min(0),
  melee: z.number().int().min(0),
  ranged: z.number().int().min(0),
}) satisfies z.ZodType<SplitRoleTargets>;

export const roleTargetsSchema = z.union([
  splitRoleTargetsSchema,
  legacyRoleTargetsSchema,
]) satisfies z.ZodType<RoleTargets>;

export const compTemplateSchema = z.object({
  targets: roleTargetsSchema,
  /** Checked in order; earlier requirements pick first. */
  requirements: z.array(requirementSchema).default([]),
}) satisfies z.ZodType<unknown, CompTemplate>;

export const compInputSchema = z
  .object({
    raidSize: groupSizeSchema,
    template: compTemplateSchema,
    signups: z.array(compSignupSchema),
    goingOnly: z.boolean().optional(),
    pullStandby: z.boolean().optional(),
    flavor: gameFlavorSchema.optional(),
  })
  .superRefine((input, ctx) => {
    for (const issue of inputIssues(input)) ctx.addIssue({ code: 'custom', message: issue });
  }) satisfies z.ZodType<unknown, CompInput>;

/** Where a need comes from, best first: a buff in `BUFFS`, a profession, or an item. */
export const needSourceSchema = z.union([
  z.object({ buff: z.string().min(1) }).strict(),
  z.object({ profession: z.string().min(1) }).strict(),
  z.object({ item: z.string().min(1) }).strict(),
]) satisfies z.ZodType<NeedSource>;

export const needGroupsSchema = z.union([
  z.literal('raid'),
  z.literal('every'),
  z.array(roleSchema).min(1),
]) satisfies z.ZodType<NeedGroups>;

export const needSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    sources: z.array(needSourceSchema).min(1),
    groups: needGroupsSchema,
    count: z.number().int().min(1).optional(),
    seats: z.boolean().optional(),
  })
  .refine(
    (n) => n.groups === 'raid' || n.sources.every((s) => 'buff' in s),
    'A profession or item need covers the whole raid (groups: "raid")',
  ) satisfies z.ZodType<Need>;
