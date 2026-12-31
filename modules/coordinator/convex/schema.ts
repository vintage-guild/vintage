import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

export const guildRank = v.union(
  v.literal('officer'),
  v.literal('raid-leader'),
  v.literal('raider'),
  v.literal('ono-raider'),
  v.literal('flex-raider'),
  v.literal('recruit'),
  v.literal('member'),
  v.literal('friend'),
);

export const weekday = v.union(
  v.literal('sun'),
  v.literal('mon'),
  v.literal('tue'),
  v.literal('wed'),
  v.literal('thu'),
  v.literal('fri'),
  v.literal('sat'),
);

export const actionStatus = v.union(
  v.literal('pending'),
  v.literal('sent'),
  v.literal('skipped'),
  v.literal('failed'),
);

export const configFields = {
  guildId: v.string(),
  signupChannelId: v.union(v.string(), v.null()),
  /** Optional: rows saved before open raids existed read as null. */
  openSignupChannelId: v.optional(v.union(v.string(), v.null())),
  /** Optional: read as null (the raid's signup channel). */
  rosterChannelId: v.optional(v.union(v.string(), v.null())),
  /** Optional: rows saved before leads channel existed read as null. */
  leadsChannelId: v.optional(v.union(v.string(), v.null())),
  opsChannelId: v.union(v.string(), v.null()),
  expectedRanks: v.array(guildRank),
  dmReminders: v.boolean(),
  /** Retired 2026-11-28: reminders ping each person. Kept so rows that set it still load. */
  reminderRoleIds: v.optional(v.array(v.string())),
  /** Optional: rows saved before the DM rank filter existed read as null (DM everyone). */
  dmRanks: v.optional(v.union(v.array(guildRank), v.null())),
  /** Optional: rows saved before server events existed read as off. */
  serverEvents: v.optional(v.boolean()),
  /** Optional so rows saved before #130 still load; read as false (officers turn it on). */
  weeklyAssessment: v.optional(v.boolean()),
  /** Optional so rows saved before #65 still load; read as false (officers turn it on). */
  postRaidFeedbackSurvey: v.optional(v.boolean()),
  /** Optional so rows saved before the tentative check still load; read as false. */
  tentativeCheck: v.optional(v.boolean()),
  /** Optional so rows saved before the week post still load; read as false. */
  weekPost: v.optional(v.boolean()),
  /** Optional so rows saved before opt-out attendance still load; read as 'signup'. */
  attendance: v.optional(v.union(v.literal('signup'), v.literal('opt-out'))),
  /** Optional so rows saved before the weekly plan post (D5) still load; read as false. */
  planPost: v.optional(v.boolean()),
  /** Optional: read as 'wed'. */
  planPostDay: v.optional(weekday),
  /** Optional: read as '18:00'. */
  planPostTime: v.optional(v.string()),
  /** Optional: read as null (the guild's default zone). */
  planPostTimeZone: v.optional(v.union(v.string(), v.null())),
  /** Optional: read as null (the signup channel). */
  planPostChannelId: v.optional(v.union(v.string(), v.null())),
  /** The weekly recap; all optional so rows saved before it still load (toConfig's defaults). */
  recapPost: v.optional(v.boolean()),
  recapPostDay: v.optional(weekday),
  recapPostTime: v.optional(v.string()),
  recapPostTimeZone: v.optional(v.union(v.string(), v.null())),
  recapChannelId: v.optional(v.union(v.string(), v.null())),
  recapApproval: v.optional(v.boolean()),
  paused: v.boolean(),
  updatedAt: v.number(),
};

export const raidNightOutcome = v.union(
  v.literal('pending'),
  v.literal('created'),
  v.literal('unresolved'),
  v.literal('cancelled'),
);

export const raidNightFields = {
  guildId: v.string(),
  pollId: v.string(),
  name: v.string(),
  instance: v.string(),
  // Optional so nights from before event kinds (#151) stay valid; read as 'raid'. Widened with
  // 'mythic-plus' (#514), so every existing row still validates with no migration.
  kind: v.optional(
    v.union(
      v.literal('raid'),
      v.literal('dungeon'),
      v.literal('battleground'),
      v.literal('other'),
      v.literal('mythic-plus'),
    ),
  ),
  // Optional so nights from before access existed stay valid; read as 'guild'.
  access: v.optional(v.union(v.literal('guild'), v.literal('open'))),
  // Any size from 1 to 40, checked per kind by raid-night-poll. Widened from 10/20/40.
  size: v.union(v.number(), v.null()),
  // Retail's raid difficulty and Mythic+ keystone (#514); optional so Forever and older rows stay valid.
  difficulty: v.optional(
    v.union(
      v.literal('lfr'),
      v.literal('normal'),
      v.literal('heroic'),
      v.literal('mythic'),
      v.null(),
    ),
  ),
  keystoneLevel: v.optional(v.union(v.number(), v.null())),
  roleTargets: v.optional(
    v.union(
      v.object({ tank: v.number(), healer: v.number(), melee: v.number(), ranged: v.number() }),
      v.object({ tank: v.number(), healer: v.number(), dps: v.number() }),
      v.null(),
    ),
  ),
  durationMinutes: v.number(),
  createdBy: v.string(),
  createdAt: v.number(),
  outcome: raidNightOutcome,
  raidEventId: v.union(v.string(), v.null()),
  detail: v.union(v.string(), v.null()),
};

export default defineSchema({
  /** One row per guild; missing means the defaults. */
  config: defineTable(configFields).index('by_guild', ['guildId']),
  /** Every coordinator action and why (PLAN §6.2). The key is (guild, event, rule, target). */
  actions: defineTable({
    guildId: v.string(),
    eventId: v.string(),
    rule: v.string(),
    target: v.string(),
    status: actionStatus,
    discordMessageId: v.union(v.string(), v.null()),
    detail: v.union(v.string(), v.null()),
    renderHash: v.union(v.string(), v.null()),
    claimedAt: v.number(),
    finishedAt: v.union(v.number(), v.null()),
  })
    .index('by_guild_event', ['guildId', 'eventId'])
    .index('by_key', ['guildId', 'eventId', 'rule', 'target'])
    .index('by_guild_claimed', ['guildId', 'claimedAt']),
  /** The officers' weekly plan text (D5), one row per week, named by the week's post day. */
  weeklyPlans: defineTable({
    guildId: v.string(),
    week: v.string(),
    text: v.string(),
    updatedBy: v.union(v.string(), v.null()),
    updatedAt: v.number(),
  }).index('by_guild_week', ['guildId', 'week']),
  /** Raid-night polls (#64): the raid to create when its poll picks a time. */
  raidNights: defineTable(raidNightFields).index('by_guild_outcome', ['guildId', 'outcome']),
  /**
   * Last announced signup/absence state per member per raid, seeded at T-24h digest and updated
   * after each `#leads` change post (signup-improvements §4, row 9).
   */
  announcedState: defineTable({
    guildId: v.string(),
    eventId: v.string(),
    memberId: v.string(),
    signupId: v.union(v.string(), v.null()),
    characterName: v.union(v.string(), v.null()),
    class: v.union(v.string(), v.null()),
    spec: v.union(v.string(), v.null()),
    role: v.union(
      v.literal('tank'),
      v.literal('healer'),
      v.literal('melee'),
      v.literal('ranged'),
      v.null(),
    ),
    status: v.union(
      v.literal('accepted'),
      v.literal('late'),
      v.literal('tentative'),
      v.literal('bench'),
      v.literal('declined'),
      v.null(),
    ),
    lateMinutes: v.union(v.literal(5), v.literal(15), v.literal(30), v.null()),
    note: v.union(v.string(), v.null()),
    seated: v.boolean(),
    group: v.union(v.number(), v.null()),
    roster: v.union(v.literal('pending'), v.literal('rostered'), v.literal('benched'), v.null()),
    updatedAt: v.number(),
    updatedBy: v.union(v.string(), v.null()),
    absenceSummary: v.union(v.string(), v.null()),
    // Optional: set on the sentinel `__raid__` row to diff raid size/comp edits in `#leads`.
    eventSize: v.optional(v.union(v.number(), v.null())),
    eventRoleTargets: v.optional(
      v.union(
        v.object({ tank: v.number(), healer: v.number(), melee: v.number(), ranged: v.number() }),
        v.object({ tank: v.number(), healer: v.number(), dps: v.number() }),
        v.null(),
      ),
    ),
    announcedAt: v.number(),
  })
    .index('by_guild_event', ['guildId', 'eventId'])
    .index('by_key', ['guildId', 'eventId', 'memberId']),
});
