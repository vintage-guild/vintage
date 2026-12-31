// Response shapes for the Forever profile endpoints Vintage reads. Blizzard hasn't documented
// the Forever namespace (Nov 2026), so these keep only the fields Vintage uses, make most of them
// optional, and ignore the rest: a new or missing field never breaks a fetch, a changed type on a
// field Vintage reads does (it fails the parse, and the caller keeps what it had).
// Field names follow the community's live probes and the Retail API they mirror (see README).
import { z } from 'zod';

/** `{ type: 'EPIC', name: 'Epic' }`; names are strings because every request sends a locale. */
const typed = z.object({ type: z.string(), name: z.string().optional() });
const named = z.object({ id: z.number().int(), name: z.string().optional() });
/** A retail character's or guild's realm (`{ slug: 'terenas', name: 'Terenas' }`); Forever has none. */
const realm = z.object({ slug: z.string(), name: z.string().optional() });

/** `/profile/wow/character/{name}-{surname}` (retail: `/profile/wow/character/{realm}/{name}`) */
export const characterProfileSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  surname: z.string().optional(),
  realm: realm.optional(),
  level: z.number().int(),
  character_class: named.optional(),
  race: named.optional(),
  faction: typed.optional(),
  guild: z.object({ name: z.string(), slug: z.string().optional() }).optional(),
  active_spec: z.object({ name: z.string().optional() }).optional(),
  equipped_item_level: z.number().optional(),
  average_item_level: z.number().optional(),
  last_login_timestamp: z.number().optional(),
});
export type CharacterProfile = z.infer<typeof characterProfileSchema>;

/** `/profile/wow/character/{name}-{surname}/equipment` */
export const characterEquipmentSchema = z.object({
  equipped_items: z
    .array(
      z.object({
        item: z.object({ id: z.number().int() }),
        slot: typed,
        quality: typed.optional(),
        name: z.string().optional(),
        level: z.object({ value: z.number() }).optional(),
      }),
    )
    .default([]),
});
export type CharacterEquipment = z.infer<typeof characterEquipmentSchema>;

/** `/profile/wow/character/{name}-{surname}/character-media` */
export const characterMediaSchema = z.object({
  assets: z.array(z.object({ key: z.string(), value: z.string() })).default([]),
});
export type CharacterMedia = z.infer<typeof characterMediaSchema>;

/**
 * `/profile/wow/character/{name}-{surname}/specializations`. Forever uses talent trees: the active
 * group lists the trees with points spent (live, US, Nov 7 2026: one group, one tree,
 * `specialization: { name: 'Protection' }`, `spent_points: 11`).
 */
export const characterSpecializationsSchema = z.object({
  specialization_groups: z
    .array(
      z.object({
        is_active: z.boolean().optional(),
        specializations: z
          .array(
            z.object({
              specialization: z.object({ name: z.string().optional() }).optional(),
              specialization_name: z.string().optional(),
              spent_points: z.number().optional(),
            }),
          )
          .default([]),
      }),
    )
    .default([]),
});
export type CharacterSpecializations = z.infer<typeof characterSpecializationsSchema>;

/**
 * `/profile/wow/character/{name}-{surname}/professions`. Forever answers Retail's shape
 * (confirmed live 2026-11-19): each profession's skill points sit in `tiers[]`, one tier per
 * profession, whose `max_skill_points` is the current cap (75, 150, 225, 300), and whose
 * `known_recipes` lists every recipe the character knows (id and name). The top-level skill points
 * are kept in case Blizzard flattens it. Retail lists one tier per expansion the character has
 * trained ("Khaz Algar Blacksmithing"), each named in `tier`.
 */
const professionTier = z.object({
  tier: named.optional(),
  skill_points: z.number().optional(),
  max_skill_points: z.number().optional(),
  known_recipes: z.array(named).default([]),
});
const professionEntry = z.object({
  profession: named.optional(),
  skill_points: z.number().optional(),
  max_skill_points: z.number().optional(),
  tiers: z.array(professionTier).default([]),
});
export const characterProfessionsSchema = z.object({
  primaries: z.array(professionEntry).default([]),
  secondaries: z.array(professionEntry).default([]),
});
export type CharacterProfessions = z.infer<typeof characterProfessionsSchema>;

/**
 * `/data/wow/guild/{slug}/roster` (profile namespace; Forever guilds have no realm). Retail's is
 * `/data/wow/guild/{realm}/{slug}/roster`, and its members carry a `realm` instead of a surname.
 */
export const guildRosterSchema = z.object({
  guild: z.object({ name: z.string(), slug: z.string().optional() }).optional(),
  members: z
    .array(
      z.object({
        character: z.object({
          id: z.number().int(),
          name: z.string(),
          surname: z.string().optional(),
          realm: realm.optional(),
          level: z.number().int().optional(),
          playable_class: z.object({ id: z.number().int() }).optional(),
          playable_race: z.object({ id: z.number().int() }).optional(),
        }),
        rank: z.number().int(),
      }),
    )
    .default([]),
});
export type GuildRoster = z.infer<typeof guildRosterSchema>;

/**
 * Game data, `static-forever-{region}` namespace (checked live 2026-11-20). `/data/wow/profession/
 * index` lists every profession (a "Test Profession" among them); `/profession/{id}` names its
 * `skill_tiers` (one per profession in Forever); `/profession/{id}/skill-tier/{tierId}` holds the
 * whole recipe catalog in categories (Blacksmithing: 33 categories, 507 recipes). Recipe ids match
 * a character's `known_recipes`.
 */
export const professionIndexSchema = z.object({
  professions: z.array(named).default([]),
});
export type ProfessionIndex = z.infer<typeof professionIndexSchema>;

export const professionSchema = z.object({
  id: z.number().int(),
  name: z.string().optional(),
  type: z.object({ type: z.string() }).optional(),
  skill_tiers: z.array(named).default([]),
});
export type Profession = z.infer<typeof professionSchema>;

export const professionSkillTierSchema = z.object({
  id: z.number().int(),
  name: z.string().optional(),
  categories: z
    .array(z.object({ name: z.string().optional(), recipes: z.array(named).default([]) }))
    .default([]),
});
export type ProfessionSkillTier = z.infer<typeof professionSkillTierSchema>;

/**
 * `/data/wow/recipe/{id}` (static): the item it makes and its reagents. `description` says what an
 * enchant or a tinker does; those make no item. No source (trainer, drop).
 */
export const recipeSchema = z.object({
  id: z.number().int(),
  name: z.string().optional(),
  description: z.string().optional(),
  crafted_item: named.optional(),
  crafted_quantity: z.object({ value: z.number().optional() }).optional(),
  reagents: z
    .array(z.object({ reagent: named, quantity: z.number().int().default(1) }))
    .default([]),
});
export type Recipe = z.infer<typeof recipeSchema>;

const display = z.object({ display_string: z.string().optional() }).optional();

/**
 * `/data/wow/item/{id}` (static), trimmed to what a tooltip shows: `preview_item` carries
 * Blizzard's own display strings ("565 Armor", "+18 Strength", "Use: Restores 1,350 mana").
 */
export const itemSchema = z.object({
  id: z.number().int(),
  name: z.string().optional(),
  quality: z.object({ type: z.string(), name: z.string().optional() }).optional(),
  level: z.number().optional(),
  preview_item: z
    .object({
      binding: z.object({ name: z.string() }).optional(),
      item_subclass: z.object({ name: z.string() }).optional(),
      inventory_type: z.object({ type: z.string(), name: z.string() }).optional(),
      is_subclass_hidden: z.boolean().optional(),
      unique_equipped: z.string().optional().catch(undefined),
      container_slots: display.catch(undefined),
      armor: z.object({ display }).optional(),
      weapon: z
        .object({
          damage: z.object({ display_string: z.string().optional() }).optional(),
          attack_speed: z.object({ display_string: z.string().optional() }).optional(),
          dps: z.object({ display_string: z.string().optional() }).optional(),
        })
        .optional(),
      stats: z.array(z.object({ is_equip_bonus: z.boolean().optional(), display })).default([]),
      spells: z.array(z.object({ description: z.string().optional() })).default([]),
      requirements: z
        .object({
          level: z.object({ display_string: z.string().optional() }).optional(),
          skill: z.object({ display_string: z.string().optional() }).optional(),
          playable_classes: display.catch(undefined),
        })
        .optional(),
      durability: display.catch(undefined),
      description: z.string().optional(),
    })
    .optional(),
});
export type Item = z.infer<typeof itemSchema>;

/** `/data/wow/media/item/{id}` and `/media/recipe/{id}` (static): the icon is the asset keyed `icon`. */
export const iconMediaSchema = z.object({
  assets: z.array(z.object({ key: z.string(), value: z.string() })).default([]),
});
export type IconMedia = z.infer<typeof iconMediaSchema>;

/** `https://oauth.battle.net/token` with `grant_type=client_credentials` or `authorization_code`. */
export const tokenSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
});

/**
 * `/profile/user/wow` with a user access token (`wow.profile` scope): every WoW account on the
 * signed-in Battle.net account and the namespace's characters on each (Forever checked live
 * 2026-11-30, forum post 60334; retail characters carry a `realm` instead of a surname). `id` is
 * the Battle.net account id; each account's own id is unused here (Vintage only cares which
 * characters are the member's, not which account owns which).
 */
export const userWowProfileSchema = z.object({
  id: z.number().int(),
  wow_accounts: z
    .array(
      z.object({
        characters: z
          .array(
            z.object({
              id: z.number().int(),
              name: z.string(),
              surname: z.string().optional(),
              realm: realm.optional(),
              level: z.number().int().optional(),
            }),
          )
          .default([]),
      }),
    )
    .default([]),
});
export type UserWowProfile = z.infer<typeof userWowProfileSchema>;
