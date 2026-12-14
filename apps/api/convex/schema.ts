import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

// App-level tables only. Each module's tables live in its own component (PLAN §4.3); the
// Discord role → rank map, for one, is identity's `roleRanks` table.
export default defineSchema({
  /** Cross-module event bus (PLAN §4.3), deferred: nothing writes or reads it; old rows are kept (#261). */
  events: defineTable({
    guildId: v.string(),
    type: v.string(),
    payload: v.any(),
    emittedAt: v.number(),
    processedAt: v.optional(v.number()),
  }).index('by_unprocessed', ['processedAt', 'emittedAt']),
  /** Coalesced immediate coordinator tick window per guild (signup-improvements row 9). */
  tickSchedules: defineTable({
    guildId: v.string(),
    scheduledFor: v.number(),
  }).index('by_guild', ['guildId']),
  /** Last ops-channel alert sent per failure kind, for hourly deduplication (#262). */
  opsAlerts: defineTable({
    guildId: v.string(),
    key: v.string(),
    lastSentAt: v.number(),
    lastError: v.string(),
  }).index('by_guild_key', ['guildId', 'key']),
  /** Fixed-window per-member call buckets for /mcp (#175, #9). */
  mcpRateLimits: defineTable({
    guildId: v.string(),
    subject: v.string(),
    windowStart: v.number(),
    count: v.number(),
  }).index('by_guild_subject', ['guildId', 'subject']),
  /** In-flight manual Discord role sync lock per guild (#243). */
  roleSyncRequests: defineTable({
    guildId: v.string(),
    requestedAt: v.number(),
    expiresAt: v.number(),
  }).index('by_guild', ['guildId']),
});
