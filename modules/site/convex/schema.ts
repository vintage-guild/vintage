import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

export const wowClass = v.union(
  v.literal('warrior'),
  v.literal('paladin'),
  v.literal('hunter'),
  v.literal('rogue'),
  v.literal('priest'),
  v.literal('shaman'),
  v.literal('mage'),
  v.literal('warlock'),
  v.literal('druid'),
  // Retail's classes (wow-data's classSchema is both games'); widened only, nothing to backfill.
  v.literal('deathknight'),
  v.literal('demonhunter'),
  v.literal('evoker'),
  v.literal('monk'),
);

export const recruitingFields = {
  guildId: v.string(),
  headline: v.string(),
  pitch: v.string(),
  needs: v.array(
    v.object({
      wowClass,
      // Optional: lines saved before roles existed have none, and read as 'any'.
      role: v.optional(
        v.union(
          v.literal('any'),
          v.literal('tank'),
          v.literal('healer'),
          v.literal('melee'),
          v.literal('ranged'),
        ),
      ),
      specs: v.string(),
      need: v.union(v.literal('high'), v.literal('medium'), v.literal('low'), v.literal('closed')),
    }),
  ),
  updatedAt: v.number(),
  updatedBy: v.string(),
};

export const profileFields = {
  guildId: v.string(),
  // Optional: profiles saved before the headline existed have none, and read as the starter's.
  headline: v.optional(v.object({ lead: v.string(), accent: v.string() })),
  pills: v.array(v.string()),
  intro: v.string(),
  aboutLead: v.string(),
  aboutSections: v.array(v.object({ heading: v.string(), body: v.string() })),
  discordInvite: v.union(v.string(), v.null()),
  contactEmail: v.union(v.string(), v.null()),
  updatedAt: v.number(),
  updatedBy: v.string(),
};

// A theme's colors: each optional, absent for Vintage's (see `guild-theme-set`).
const accentColors = v.object({
  accent: v.optional(v.string()),
  highlight: v.optional(v.string()),
  secondary: v.optional(v.string()),
});

export const themeFields = {
  guildId: v.string(),
  dark: accentColors,
  light: accentColors,
  updatedAt: v.number(),
  updatedBy: v.string(),
};

// Every table carries guildId and is read through a guild-scoped index. One recruiting row and one
// profile row per guild; until one exists the commands answer the starter text from the contract.
export default defineSchema({
  recruiting: defineTable(recruitingFields).index('by_guild', ['guildId']),
  profile: defineTable(profileFields).index('by_guild', ['guildId']),
  // Added after launch: a new table, so no existing row has to change.
  theme: defineTable(themeFields).index('by_guild', ['guildId']),
});
