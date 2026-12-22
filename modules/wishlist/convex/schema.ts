import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

export const entryFields = {
  guildId: v.string(),
  characterId: v.string(),
  memberId: v.string(),
  itemId: v.number(),
  itemName: v.union(v.string(), v.null()),
  rank: v.number(),
  note: v.union(v.string(), v.null()),
  updatedAt: v.number(),
  updatedBy: v.string(),
};

// One character's best-in-slot list, saved whole.
export const gearListFields = {
  guildId: v.string(),
  characterId: v.string(),
  memberId: v.string(),
  picks: v.array(
    v.object({
      // A GEAR_SLOTS name; the command checks it, so a new slot needs no migration.
      slot: v.string(),
      itemId: v.number(),
      itemName: v.union(v.string(), v.null()),
    }),
  ),
  updatedAt: v.number(),
  updatedBy: v.string(),
};

// This module's tables. Every table carries guildId and is read through a guild-scoped index.
export default defineSchema({
  entries: defineTable(entryFields)
    .index('by_guild', ['guildId'])
    .index('by_guild_character', ['guildId', 'characterId', 'rank'])
    .index('by_guild_item', ['guildId', 'itemId', 'rank'])
    .index('by_guild_member', ['guildId', 'memberId']),
  gearLists: defineTable(gearListFields).index('by_guild_character', ['guildId', 'characterId']),
});
