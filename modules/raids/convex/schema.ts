import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

// Any size from 1 to 40, or null for an open `other` event; which sizes a kind allows is checked
// by the commands (comp-solver kinds.ts).
// Widened from the 10/20/40 literals, so every existing row still matches.
export const eventSize = v.union(v.number(), v.null());

// `mythic-plus` (retail only) was added for second-guild B4; widening, so every row still fits.
export const eventKind = v.union(
  v.literal('raid'),
  v.literal('dungeon'),
  v.literal('battleground'),
  v.literal('other'),
  v.literal('mythic-plus'),
);

// Retail's raid difficulty (B4); optional so Forever's events, and older rows, read as null.
export const difficulty = v.optional(
  v.union(
    v.literal('lfr'),
    v.literal('normal'),
    v.literal('heroic'),
    v.literal('mythic'),
    v.null(),
  ),
);

// A Mythic+ run's keystone level (B4); optional so every other event reads as null.
export const keystoneLevel = v.optional(v.union(v.number(), v.null()));

// The realm of a signup's or attendee's character (B4), for retail guilds whose members play on
// several realms; optional so Forever's rows, and rows before realms existed, read as null.
export const characterRealm = v.optional(v.union(v.string(), v.null()));

export const raidAccess = v.union(v.literal('guild'), v.literal('open'));

export const weekday = v.union(
  v.literal('sun'),
  v.literal('mon'),
  v.literal('tue'),
  v.literal('wed'),
  v.literal('thu'),
  v.literal('fri'),
  v.literal('sat'),
);

export const roleTargets = v.union(
  v.object({ tank: v.number(), healer: v.number(), melee: v.number(), ranged: v.number() }),
  v.object({ tank: v.number(), healer: v.number(), dps: v.number() }),
  v.null(),
);

export const raidStatus = v.union(
  v.literal('open'),
  v.literal('locked'),
  v.literal('cancelled'),
  v.literal('completed'),
);

export const signupStatus = v.union(
  v.literal('accepted'),
  v.literal('late'),
  v.literal('tentative'),
  v.literal('bench'),
  v.literal('declined'),
);

export const rosterState = v.union(
  v.literal('pending'),
  v.literal('rostered'),
  v.literal('benched'),
);

export const role = v.union(
  v.literal('tank'),
  v.literal('healer'),
  v.literal('melee'),
  v.literal('ranged'),
);

// Optional so rows written before notes existed stay valid; the mappers read a missing one as null.
export const notes = v.optional(v.union(v.string(), v.null()));

// One raid of a night that runs several back to back: its raid type and how many groups.
export const raidPart = v.object({
  raidTypeId: v.string(),
  name: v.string(),
  size: v.number(),
  groups: v.number(),
});

export const scheduleFields = {
  guildId: v.string(),
  name: v.string(),
  instance: v.string(),
  // Optional so rows written before kinds existed stay valid; read as 'raid'.
  kind: v.optional(eventKind),
  // Optional so rows written before access existed stay valid; read as 'guild'.
  access: v.optional(raidAccess),
  size: eventSize,
  recurrence: v.object({
    weekdays: v.array(weekday),
    time: v.string(),
    timeZone: v.string(),
    // Optional so rows written before start/end dates existed stay valid; read as unbounded.
    startDate: v.optional(v.union(v.string(), v.null())),
    endDate: v.optional(v.union(v.string(), v.null())),
    // Nights deleted from the calendar (raid-delete); optional, read as none.
    skipDates: v.optional(v.union(v.array(v.string()), v.null())),
  }),
  durationMinutes: v.number(),
  timings: v.object({
    leadDays: v.number(),
    reminderHours: v.array(v.number()),
    // Optional so rows written before digestHours existed stay valid; read as 12.
    digestHours: v.optional(v.number()),
    lockHours: v.number(),
  }),
  roleTargets,
  lootMethodId: v.union(v.string(), v.null()),
  notes,
  // Legacy: pausing a schedule was removed (2026-12-05). `schedules.endPaused` ends any row
  // still paused and clears the flag; drop this once no row has it.
  active: v.optional(v.boolean()),
  configVersion: v.number(),
  // The raid type (#418) raids are created from, when one was picked; optional so rows from
  // before raid types existed, or a schedule typed by hand, read as null.
  raidTypeId: v.optional(v.union(v.string(), v.null())),
  // The raids each night runs back to back; optional so single-raid schedules read as null.
  parts: v.optional(v.union(v.array(raidPart), v.null())),
  difficulty,
  keystoneLevel,
};

// A raid type change, convert, or split (#418), for the coordinator's one-time signup-channel
// notice.
export const raidTypeChange = v.object({
  at: v.number(),
  by: v.union(v.string(), v.null()),
  raidTypeId: v.union(v.string(), v.null()),
  name: v.string(),
  size: v.number(),
  raidsCount: v.number(),
});

export const eventFields = {
  guildId: v.string(),
  scheduleId: v.union(v.string(), v.null()),
  name: v.string(),
  instance: v.string(),
  // Optional so rows written before kinds existed stay valid; read as 'raid'.
  kind: v.optional(eventKind),
  // Optional so rows written before access existed stay valid; read as 'guild'.
  access: v.optional(raidAccess),
  size: eventSize,
  startsAt: v.number(),
  durationMinutes: v.number(),
  status: raidStatus,
  roleTargets,
  lootMethodId: v.union(v.string(), v.null()),
  notes,
  // Optional so rows written before party approval existed stay valid; read as null.
  rosterApprovedAt: v.optional(v.union(v.number(), v.null())),
  rosterApprovedBy: v.optional(v.union(v.string(), v.null())),
  // Optional so rows written before raid-update tracking existed stay valid; read as null.
  updatedAt: v.optional(v.union(v.number(), v.null())),
  updatedBy: v.optional(v.union(v.string(), v.null())),
  // Optional so rows written before raid-delete existed stay valid; read as null.
  cancelledAt: v.optional(v.union(v.number(), v.null())),
  // Optional so rows written before short site links existed stay valid until backfilled.
  shortCode: v.optional(v.union(v.string(), v.null())),
  configVersion: v.number(),
  // The raid type (#418) this raid is, when one was picked; optional so rows from before raid
  // types existed, or a raid typed by hand, read as null.
  raidTypeId: v.optional(v.union(v.string(), v.null())),
  // The last raid-type change, convert, or split (#418); optional so older rows read as null.
  raidTypeChange: v.optional(v.union(raidTypeChange, v.null())),
  // Split into this many sub-raids (#418, one of SUB_RAID_COUNTS); optional so older rows, and
  // raids never split, read as null.
  subRaidCount: v.optional(v.union(v.number(), v.null())),
  // Who leads each sub-raid (#418); optional so older rows, and unsplit raids, read as null.
  subRaidLeaders: v.optional(
    v.union(v.array(v.object({ subRaid: v.number(), memberId: v.string() })), v.null()),
  ),
  // Members a leader took off a guild raid (roster-remove, #508), so opt-out attendance doesn't
  // count them back in; optional so older rows, and raids nobody was removed from, read as null.
  removedMembers: v.optional(
    v.union(
      v.array(
        v.object({ memberId: v.string(), by: v.union(v.string(), v.null()), at: v.number() }),
      ),
      v.null(),
    ),
  ),
  // The raids this night runs back to back; optional so single-raid events read as null.
  parts: v.optional(v.union(v.array(raidPart), v.null())),
  difficulty,
  keystoneLevel,
  // The raid group an officer picked per half (weekly recap); optional so older rows stay valid.
  raidGroupPicks: v.optional(
    v.union(
      v.array(v.object({ subRaid: v.union(v.number(), v.null()), groupId: v.string() })),
      v.null(),
    ),
  ),
};

export const signupFields = {
  guildId: v.string(),
  eventId: v.string(),
  memberId: v.string(),
  characterId: v.string(),
  characterName: v.string(),
  characterRealm,
  class: v.string(),
  spec: v.string(),
  role,
  // True when a role was picked for this raid (#149); optional so older rows stay valid.
  rolePicked: v.optional(v.boolean()),
  // Other roles this character can play for this raid; optional so older rows read as [].
  alsoRoles: v.optional(v.array(role)),
  status: signupStatus,
  // How late (5, 15, or 30 minutes) when status is 'late'; optional so older rows read as null.
  lateMinutes: v.optional(v.union(v.literal(5), v.literal(15), v.literal(30), v.null())),
  note: v.union(v.string(), v.null()),
  signedUpAt: v.number(),
  updatedAt: v.number(),
  // Optional so rows written before updatedBy existed stay valid; read as null.
  updatedBy: v.optional(v.union(v.string(), v.null())),
  roster: rosterState,
  group: v.union(v.number(), v.null()),
  // A leader's spec and role for this raid's roster only (#411); the player's own `spec` and
  // `role` stay as they signed up. Optional so older rows read as null (as signed up).
  rosterSpec: v.optional(v.union(v.string(), v.null())),
  rosterRole: v.optional(v.union(role, v.null())),
  // Set when a seated player's own spec change took them off the roster (#412), so the
  // coordinator tells the ops channel once. Optional so older rows read as null.
  specUnseat: v.optional(
    v.union(
      v.object({
        at: v.number(),
        from: v.string(),
        to: v.string(),
        group: v.union(v.number(), v.null()),
      }),
      v.null(),
    ),
  ),
  // Optional so rows written before the queue existed stay valid; read as false / null.
  queued: v.optional(v.boolean()),
  promotedAt: v.optional(v.union(v.number(), v.null())),
  // True for a seat the bot's party draft placed (#416), until a leader moves or benches them.
  // Optional so older rows read as false.
  rosterDrafted: v.optional(v.boolean()),
  // True for a signup the bot made under opt-out attendance (signup-implicit-sync); answering
  // clears it. Optional so older rows read as a member's own answer.
  implicit: v.optional(v.boolean()),
};

export const recordFields = {
  guildId: v.string(),
  eventId: v.string(),
  // Which sub-raid (#418) this record is for; optional so older, unsplit rows read as null.
  subRaid: v.optional(v.union(v.number(), v.null())),
  exportKey: v.string(),
  exporter: v.string(),
  exportedAt: v.number(),
  addonVersion: v.string(),
  snapshots: v.number(),
  attended: v.number(),
  drops: v.number(),
  recordedAt: v.number(),
  recordedBy: v.string(),
  /** Optional: records from before boss attempts (#221) read as null. */
  bosses: v.optional(
    v.union(
      v.null(),
      v.object({
        killed: v.number(),
        total: v.union(v.number(), v.null()),
        wipes: v.number(),
        firstPullAt: v.number(),
        lastEndAt: v.number(),
      }),
    ),
  ),
};

export const attendanceFields = {
  guildId: v.string(),
  eventId: v.string(),
  name: v.string(),
  class: v.union(v.string(), v.null()),
  characterId: v.union(v.string(), v.null()),
  memberId: v.union(v.string(), v.null()),
  snapshots: v.number(),
  labels: v.array(v.string()),
  firstSeenAt: v.number(),
  lastSeenAt: v.number(),
  /** Credited for standing by on the bench (#222); in no snapshot. Absent on older rows. */
  stoodBy: v.optional(v.boolean()),
  // Which sub-raid's export (#418) this attendance came from; optional so older, unsplit rows
  // read as null.
  subRaid: v.optional(v.union(v.number(), v.null())),
  characterRealm,
};

export const absenceKind = v.union(v.literal('dates'), v.literal('weekly'));

export const lateMinutes = v.union(v.literal(5), v.literal(15), v.literal(30));

export const weeklyNight = v.object({
  day: weekday,
  type: v.union(v.literal('away'), v.literal('late')),
  lateMinutes: v.union(lateMinutes, v.null()),
});

export const absenceFields = {
  guildId: v.string(),
  memberId: v.string(),
  kind: absenceKind,
  from: v.union(v.string(), v.null()),
  to: v.union(v.string(), v.null()),
  nights: v.union(v.array(weeklyNight), v.null()),
  timeZone: v.string(),
  reason: v.union(v.string(), v.null()),
  createdBy: v.string(),
  createdAt: v.number(),
  endedAt: v.union(v.number(), v.null()),
};

// A raid type a leader added (#418); the launch raids are built in and never stored.
export const raidTypeFields = {
  guildId: v.string(),
  name: v.string(),
  size: v.number(),
  bosses: v.number(),
  createdBy: v.string(),
  createdAt: v.number(),
};

// A raid group (weekly recap): the main raid, one of its halves, or the OnO raid.
export const raidGroupFields = {
  guildId: v.string(),
  name: v.string(),
  ono: v.boolean(),
  scheduleIds: v.array(v.string()),
  coreMemberIds: v.array(v.string()),
  createdBy: v.string(),
  createdAt: v.number(),
  updatedAt: v.number(),
};

// Every table carries guildId and is read through a guild-scoped index.
export default defineSchema({
  schedules: defineTable(scheduleFields).index('by_guild', ['guildId']),
  raidEvents: defineTable(eventFields)
    .index('by_guild_start', ['guildId', 'startsAt'])
    .index('by_guild_schedule_start', ['guildId', 'scheduleId', 'startsAt'])
    .index('by_guild_short_code', ['guildId', 'shortCode']),
  signups: defineTable(signupFields)
    .index('by_guild_event', ['guildId', 'eventId'])
    .index('by_guild_event_member', ['guildId', 'eventId', 'memberId'])
    // A member's history across raids, for signup-suggest's series guess.
    .index('by_guild_member', ['guildId', 'memberId', 'signedUpAt']),
  // The export a raid was recorded from (raid-export-record): one per raid, or one per sub-raid
  // (#418) once it's split.
  raidRecords: defineTable(recordFields).index('by_guild_event', ['guildId', 'eventId']),
  attendance: defineTable(attendanceFields)
    .index('by_guild_event', ['guildId', 'eventId'])
    // A member's attended history across raids, for signup-suggest (#185).
    .index('by_guild_member', ['guildId', 'memberId', 'lastSeenAt']),
  absences: defineTable(absenceFields)
    .index('by_guild', ['guildId'])
    .index('by_guild_member', ['guildId', 'memberId']),
  raidTypes: defineTable(raidTypeFields).index('by_guild', ['guildId']),
  raidGroups: defineTable(raidGroupFields).index('by_guild', ['guildId']),
});
