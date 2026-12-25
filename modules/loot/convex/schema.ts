import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

export const dropFields = {
  guildId: v.string(),
  eventId: v.string(),
  itemId: v.number(),
  itemName: v.union(v.string(), v.null()),
  count: v.number(),
  looter: v.string(),
  characterId: v.union(v.string(), v.null()),
  memberId: v.union(v.string(), v.null()),
  at: v.number(),
  source: v.union(v.string(), v.null()),
  lootMethodId: v.union(v.string(), v.null()),
  recordedAt: v.number(),
  // The sub-raid whose export recorded the drop (#430). Optional: rows from before it, and drops
  // of an unsplit raid, have none and read as null.
  subRaid: v.optional(v.number()),
};

export const methodConfigFields = {
  guildId: v.string(),
  methodId: v.string(),
  methodVersion: v.number(),
  configVersion: v.number(),
  config: v.any(),
  state: v.any(),
  updatedAt: v.number(),
  updatedBy: v.string(),
};

export const awardIntentValidator = v.union(
  v.literal('mainspec'),
  v.literal('offspec'),
  v.literal('transmog'),
  v.literal('disenchant'),
  v.literal('other'),
);

export const awardFields = {
  guildId: v.string(),
  eventId: v.string(),
  itemId: v.number(),
  itemName: v.union(v.string(), v.null()),
  characterId: v.string(),
  characterName: v.string(),
  memberId: v.union(v.string(), v.null()),
  intent: awardIntentValidator,
  methodId: v.string(),
  methodVersion: v.number(),
  configVersion: v.number(),
  roll: v.union(v.number(), v.null()),
  note: v.union(v.string(), v.null()),
  awardedAt: v.number(),
  awardedBy: v.string(),
};

// A loot decision an export brought in (loot-council plan, Part A); apart from the method ledger.
export const importedAwardFields = {
  guildId: v.string(),
  eventId: v.string(),
  // The sub-raid whose export recorded it (#430); absent for an unsplit raid.
  subRaid: v.optional(v.number()),
  source: v.union(v.literal('rclc'), v.literal('vintage')),
  ref: v.string(),
  itemId: v.number(),
  itemName: v.union(v.string(), v.null()),
  winner: v.string(),
  characterId: v.union(v.string(), v.null()),
  memberId: v.union(v.string(), v.null()),
  awardedAt: v.number(),
  verified: v.boolean(),
  response: v.union(v.string(), v.null()),
  responseId: v.union(v.string(), v.null()),
  awardReason: v.boolean(),
  votes: v.union(v.number(), v.null()),
  note: v.union(v.string(), v.null()),
  boss: v.union(v.string(), v.null()),
  recordedAt: v.number(),
};

export const rollTypeValidator = v.union(v.literal('bis'), v.literal('ms'), v.literal('os'));

const gargulFactFields = {
  itemId: v.number(),
  itemName: v.union(v.string(), v.null()),
  winner: v.union(v.string(), v.null()),
  rollType: v.union(rollTypeValidator, v.null()),
};
const gargulFacts = v.union(v.object(gargulFactFields), v.null());

// An item awarded in Gargul, with every roll and every correction an officer made to it.
export const gargulAwardFields = {
  ...gargulFactFields,
  guildId: v.string(),
  ref: v.string(),
  itemGuid: v.optional(v.string()),
  awardedAt: v.number(),
  awardedBy: v.union(v.string(), v.null()),
  exported: gargulFacts,
  rolls: v.array(
    v.object({
      player: v.string(),
      class: v.union(v.string(), v.null()),
      amount: v.number(),
      type: v.union(rollTypeValidator, v.null()),
      at: v.union(v.number(), v.null()),
    }),
  ),
  removed: v.boolean(),
  changes: v.array(
    v.object({
      at: v.number(),
      by: v.string(),
      action: v.union(
        v.literal('added'),
        v.literal('edited'),
        v.literal('removed'),
        v.literal('restored'),
      ),
      reason: v.string(),
      before: gargulFacts,
      after: gargulFacts,
    }),
  ),
  recordedAt: v.number(),
};

export const tierFields = {
  guildId: v.string(),
  name: v.string(),
  startsOn: v.union(v.string(), v.null()),
  startsAt: v.number(),
};

// An item from the loot log that libs/loot-table doesn't have (LootItemDetails in the contract).
export const itemFields = {
  itemId: v.number(),
  name: v.union(v.string(), v.null()),
  quality: v.union(
    v.literal('poor'),
    v.literal('common'),
    v.literal('uncommon'),
    v.literal('rare'),
    v.literal('epic'),
    v.literal('legendary'),
    v.null(),
  ),
  itemLevel: v.union(v.number(), v.null()),
  // A LootTableSlot; plain text here, checked by loot-items-record.
  slot: v.union(v.string(), v.null()),
  lines: v.array(v.string()),
  iconUrl: v.union(v.string(), v.null()),
  droppedBy: v.union(v.string(), v.null()),
  source: v.union(v.literal('blizzard'), v.literal('wowhead'), v.null()),
  checkedAt: v.number(),
};

// This module's tables. Every table carries guildId and is read through a guild-scoped index.
export default defineSchema({
  drops: defineTable(dropFields).index('by_guild_event', ['guildId', 'eventId', 'at']),
  methodConfigs: defineTable(methodConfigFields)
    .index('by_guild', ['guildId'])
    .index('by_guild_method', ['guildId', 'methodId']),
  awards: defineTable(awardFields)
    .index('by_guild_awarded', ['guildId', 'awardedAt'])
    .index('by_guild_event', ['guildId', 'eventId', 'awardedAt'])
    .index('by_guild_character', ['guildId', 'characterId', 'awardedAt']),
  importedAwards: defineTable(importedAwardFields)
    .index('by_guild_awarded', ['guildId', 'awardedAt'])
    .index('by_guild_event', ['guildId', 'eventId', 'awardedAt'])
    .index('by_guild_character', ['guildId', 'characterId', 'awardedAt']),
  gargulAwards: defineTable(gargulAwardFields)
    .index('by_guild_awarded', ['guildId', 'awardedAt'])
    .index('by_guild_ref', ['guildId', 'ref']),
  items: defineTable({ ...itemFields, guildId: v.string() }).index('by_guild_item', [
    'guildId',
    'itemId',
  ]),
  tiers: defineTable(tierFields).index('by_guild_starts', ['guildId', 'startsAt']),
});
