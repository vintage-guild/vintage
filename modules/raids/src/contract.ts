// Public surface of the raids module. Other modules import only this file.

import type { RaidPart } from '@vintage/comp-solver/parts';
import type { RoleTargets, SignupStatus } from '@vintage/comp-solver/types';
import type { RaidId } from '@vintage/progress/contract';
import type { RaidDifficulty, Role, WowClass } from '@vintage/wow-data';
import { type EventKind, kindOf } from './domain/kinds';
import type { RaidGroupPick } from './domain/raid-groups';
import type { Weekday } from './domain/recurrence';

export {
  BUFFS,
  buffsFor,
  DEFAULT_PARTY_PRIORITIES,
  type GroupDraftResult,
  type GroupMember,
  groupDraft,
  type Need,
  type NeedCoverage,
  needsFor,
  type PartyGroup,
} from '@vintage/comp-solver';
export { SCHEDULE_AHEAD_DAYS } from '@vintage/comp-solver/kinds';
export {
  PART_GROUPS,
  type PartGroups,
  partLabel,
  partsInvalid,
  partsLabel,
  partsSeats,
  partsSplit,
  RAID_PARTS_MAX,
  type RaidPart,
} from '@vintage/comp-solver/parts';
export {
  type CompResult,
  dpsTargetOf,
  hasSplitDpsTargets,
  type LegacyRoleTargets,
  type RaidSize,
  type RoleTargets,
  type SignupStatus,
  type SplitRoleTargets,
  type TargetRole,
  totalRoleTargets,
} from '@vintage/comp-solver/types';
export {
  absenceCovers,
  type CalendarDate,
  excusedAtLock,
  localDateOf,
  parseCalendarDate,
  resolveAbsenceCoverage,
  weekdayOf,
} from './domain/absence';
export {
  FALLBACK_RAID_TIME,
  FALLBACK_TIME_ZONE,
  type GuildClock,
  resolveGuildClock,
} from './domain/clock';
export {
  asRostered,
  competingGoingSignups,
  describeOverSizeGroups,
  draftEventGroups,
  draftRoster,
  type EventCompOptions,
  hasRosterDecision,
  isRosterOverCap,
  isRosterOvercommitted,
  needsProfessions,
  type OverSizeGroup,
  overSizeGroups,
  PARTY_SIZE,
  professionId,
  professionsByCharacterFrom,
  RANK_PRIORITY,
  rosterChanged,
  rosteredSignups,
  rosterRoleOf,
  rosterSpecOf,
  type SignupHoldings,
  solveEventComp,
} from './domain/comp';
export { eventProblem } from './domain/event-check';
export {
  type CompRole,
  compRole,
  rolesNeeded,
  SERIES_WINDOW,
  type SignupGuess,
} from './domain/guess';
export {
  AKind,
  aKind,
  compSize,
  defaultRoleTargets,
  EVENT_KINDS,
  type EventKind,
  eventTemplate,
  hasRoleTargets,
  instanceLabel,
  instanceOptional,
  KEYSTONE_LEVEL_MAX,
  KEYSTONE_LEVEL_MIN,
  KIND_LABELS,
  KIND_SIZES,
  kindInFlavor,
  kindNoun,
  kindOf,
  kindRules,
  kindSizes,
  kindsFor,
  MAX_EVENT_SIZE,
  sizeFits,
  sizeLabel,
  sizeOptional,
  sizesText,
  targetsOf,
} from './domain/kinds';
export {
  type GroupedRun,
  groupRuns,
  RAID_GROUP_CORE_MAX,
  RAID_GROUP_NAME_MAX,
  type RaidGroup,
  type RaidGroupPick,
  type RunGroup,
  raidGroupKey,
} from './domain/raid-groups';
export {
  BUILT_IN_RAID_TYPES,
  builtInRaidTypes,
  findRaidType,
  findRaidTypeById,
  mergeRaidTypes,
  RAID_TYPE_BOSSES_MAX,
  RAID_TYPE_NAME_MAX,
  RAID_TYPE_SIZES,
  type RaidType,
  type RaidTypeRecord,
  raidTypeKey,
  raidTypeSizes,
} from './domain/raid-types';
export {
  nextOccurrence,
  type WallClock,
  WEEKDAYS,
  type Weekday,
  zonedTime,
} from './domain/recurrence';
export {
  generateShortCode,
  isValidShortCode,
  normalizeShortCode,
  SHORT_CODE_ALPHABET,
  SHORT_CODE_LENGTH,
  SHORT_CODE_MAX_RETRIES,
} from './domain/short-code';
export {
  groupsPerSubRaid,
  localGroupOf,
  SUB_RAID_COUNTS,
  signupsInSubRaid,
  subRaidGroupRange,
  subRaidOfGroup,
  subRaidSplitInvalid,
} from './domain/sub-raids';

/** When a schedule's raids happen, in the schedule's own time zone (so DST is handled). */
export interface Recurrence {
  weekdays: Weekday[];
  /** Local start time, `HH:MM` (24h). */
  time: string;
  /** IANA zone, e.g. `America/New_York`. */
  timeZone: string;
  /**
   * Guild-clock calendar date (`YYYY-MM-DD`) the series begins; no occurrence before it
   * materializes. Absent or null on rows from before start dates existed (no lower bound).
   */
  startDate?: string | null;
  /**
   * Guild-clock calendar date (`YYYY-MM-DD`), inclusive, after which the series makes no more
   * raids. Null (the default) runs indefinitely; set it later with schedule-update.
   */
  endDate?: string | null;
  /**
   * Guild-clock calendar dates (`YYYY-MM-DD`) whose raid was deleted from the calendar
   * (raid-delete), so materializing never makes that night again. Absent or null: none.
   */
  skipDates?: string[] | null;
}

export const RAID_ACCESS = ['guild', 'open'] as const;
/** `guild` is the guild's own nights (Recruit+, Flex Standby-only, reminders); `open` welcomes pugs/Friends. */
export type RaidAccess = (typeof RAID_ACCESS)[number];

/** Access of a stored schedule or raid; older rows without `access` read as `guild`. */
export const accessOf = (row: { access?: RaidAccess | null }): RaidAccess => row.access ?? 'guild';

/**
 * Whether opt-out attendance counts the expected ranks in for this event
 * (`signup-implicit-sync`): guild raids only. Dungeons, battlegrounds, other events, and open
 * raids stay opt-in: people answer them.
 */
export const takesImplicit = (event: { kind?: EventKind | null; access?: RaidAccess | null }) =>
  kindOf(event) === 'raid' && accessOf(event) === 'guild';

/** Coordinator timings (PLAN §6.2). Per schedule, so each raid night can differ. */
export interface ScheduleTimings {
  /**
   * How many days ahead a recurring event's raids are posted to Discord for signups. They're
   * created earlier, `SCHEDULE_AHEAD_DAYS` ahead, so they show on the calendar.
   */
  leadDays: number;
  /** Reminder offsets before start, in hours (e.g. 24). */
  reminderHours: number[];
  /** Officer/leads digest and party draft offset before start, in hours (default 12). */
  digestHours: number;
  /** The roster is due this many hours before start (`locksAt`); approving it does not lock the raid. */
  lockHours: number;
}

export interface Schedule {
  id: string;
  guildId: string;
  name: string;
  /** Instance or activity, e.g. "Molten Core"; empty for an `other` event that names none. */
  instance: string;
  /** What kind of event; rows from before kinds existed read as `raid`. */
  kind: EventKind;
  /** Guild raid or open (pugs welcome); rows from before access existed read as `guild`. */
  access: RaidAccess;
  /** Players; allowed sizes depend on the kind (`sizeFits`). Null: an open `other` event. */
  size: number | null;
  recurrence: Recurrence;
  durationMinutes: number;
  timings: ScheduleTimings;
  /** Comp targets; null means the default for the kind and size (`defaultRoleTargets`). */
  roleTargets: RoleTargets | null;
  lootMethodId: string | null;
  /** Default notes each new raid copies when it is created; null for none. */
  notes: string | null;
  /** Bumped on every update; events record the version they were created from. */
  configVersion: number;
  /**
   * The raid type (#418) its raids are created from, when one was picked in the schedule form;
   * null for a schedule typed by hand, or one from before raid types existed. Informational only:
   * `instance` and `size` are what raids actually use.
   */
  raidTypeId?: string | null;
  /**
   * The raids each night runs back to back (`RaidPart`), when it runs more than one or splits
   * one; `instance` and `size` are set from them (`partsLabel`, `partsSeats`). Null or absent for
   * a night of one raid.
   */
  parts?: RaidPart[] | null;
  /** A retail raid's difficulty, copied to each raid; null or absent for none (every Forever event). */
  difficulty?: RaidDifficulty | null;
  /** A Mythic+ run's keystone level, copied to each run; null or absent for other kinds. */
  keystoneLevel?: number | null;
}

/**
 * A raid type change, convert, or split (#418), kept on the event so the coordinator can tell
 * the signup channel once per change. `raidsCount` is 1 for a plain type change or a convert,
 * and the number of sub-raids for a split.
 */
export interface RaidTypeChange {
  at: number;
  by: string | null;
  raidTypeId: string | null;
  name: string;
  size: number;
  raidsCount: number;
}

/** A member a leader took off a guild raid (`roster-remove`), and who did it when. */
export interface RemovedMember {
  memberId: string;
  /** Member or discord id of the leader. */
  by: string | null;
  at: number;
}

export const RAID_STATUSES = ['open', 'locked', 'cancelled', 'completed'] as const;
/** `open` takes signups; `locked` only takes leader changes; the last two are final. */
export type RaidStatus = (typeof RAID_STATUSES)[number];

export interface RaidEvent {
  id: string;
  guildId: string;
  /** The schedule this raid came from; null for one-off raids. */
  scheduleId: string | null;
  name: string;
  /** Where or what, e.g. "Molten Core"; empty for an `other` event that names none. */
  instance: string;
  /** What kind of event; rows from before kinds existed read as `raid`. */
  kind: EventKind;
  /** Guild raid or open (pugs welcome); rows from before access existed read as `guild`. */
  access: RaidAccess;
  /** Players; allowed sizes depend on the kind (`sizeFits`). Null: an open `other` event. */
  size: number | null;
  /** Epoch ms. */
  startsAt: number;
  durationMinutes: number;
  status: RaidStatus;
  roleTargets: RoleTargets | null;
  lootMethodId: string | null;
  /**
   * What to bring and when to be on ("Fire resist and flasks. On at 7:45."), at most
   * `RAID_NOTES_MAX` characters; blank lines split paragraphs. Null for none; rows from before
   * notes existed read as null.
   */
  notes: string | null;
  /** When a raid leader approved and posted the party roster (epoch ms); null before approval. */
  rosterApprovedAt: number | null;
  /** Member or discord id of the leader who approved the party roster; null before approval. */
  rosterApprovedBy: string | null;
  /** Last time a leader edited this raid via `raid-update` (epoch ms); absent/null on older rows. */
  updatedAt?: number | null;
  /** Member or discord id of the leader who last edited this raid; absent/null on older rows. */
  updatedBy?: string | null;
  /** When the raid was cancelled (epoch ms); absent/null on older rows and live raids. */
  cancelledAt?: number | null;
  /** Six-character lowercase short link code (e.g. `k3m9qz`), unique per guild; absent/null on unbackfilled rows. */
  shortCode?: string | null;
  configVersion: number;
  /**
   * The raid type (#418) this raid is, when one was picked (create, raid-update, or
   * raid-convert); null for a raid typed by hand, or one from before raid types existed.
   * Informational only: `instance` and `size` are what the raid actually uses.
   */
  raidTypeId?: string | null;
  /** The last raid-type change, convert, or split; null until one happens. */
  raidTypeChange?: RaidTypeChange | null;
  /**
   * Split into this many sub-raids (#418), each a contiguous slice of party groups 1..N (2 or
   * 4, from `SUB_RAID_COUNTS`); null or absent for one raid. `raid-split` sets it; refused once
   * the roster is approved and posted, same as `raid-convert`.
   */
  subRaidCount?: number | null;
  /**
   * Who leads each sub-raid (#418), set by `raid-subraid-leader`; absent sub-raids have no
   * leader yet. Null or absent while the raid isn't split.
   */
  subRaidLeaders?: { subRaid: number; memberId: string }[] | null;
  /**
   * Members a leader took off this guild raid with `roster-remove` (#508). Opt-out attendance
   * (`signup-implicit-sync`) doesn't count them back in. The member's own answer (`signup-set`)
   * or `roster-restore` clears the mark. Null or absent when nobody was removed.
   */
  removedMembers?: RemovedMember[] | null;
  /**
   * The raids this night runs back to back ("Onyxia's Lair, then Barrow Deeps ×2"), when more
   * than one or a split one was picked; `instance`, `size`, and `subRaidCount` come from them.
   * Null or absent for one raid. Changing the raid type, instance, or size by hand clears them.
   */
  parts?: RaidPart[] | null;
  /**
   * A retail raid's difficulty (Mythic, Heroic…), which also sets its sizes (Mythic is 20);
   * null or absent for none, as on every Forever event. Surfaces show it with `instanceLabel`.
   */
  difficulty?: RaidDifficulty | null;
  /** A Mythic+ run's keystone level (+2 and up); null or absent for every other kind. */
  keystoneLevel?: number | null;
  /**
   * The raid group an officer picked for this raid, or for one half of it (`raid-group-pick`),
   * when its core couldn't settle it. Null or absent: `groupRuns` works it out.
   */
  raidGroupPicks?: RaidGroupPick[] | null;
}

/** The longest raid or schedule notes, in characters. */
export const RAID_NOTES_MAX = 500;

export const ROSTER_STATES = ['pending', 'rostered', 'benched'] as const;
/** A leader's roster decision for a signup: not decided yet, in a group, or benched. */
export type RosterState = (typeof ROSTER_STATES)[number];

/** A seated player's own spec change that took them off the roster (#412). */
export interface SpecUnseat {
  at: number;
  from: string;
  to: string;
  group: number | null;
}

/** One member's answer for one raid, with the character they bring (one signup per member). */
export interface Signup {
  id: string;
  guildId: string;
  eventId: string;
  memberId: string;
  characterId: string;
  /** Character snapshot at signup time, so posts and comp don't need identity lookups. */
  characterName: string;
  /**
   * The character's realm at signup time, when the guild's game has realms and the character
   * records one (retail); null or absent otherwise, as on every Forever signup.
   */
  characterRealm?: string | null;
  class: WowClass;
  spec: string;
  role: Role;
  /**
   * True when a role was picked for this raid (signup-set `role`): a spec change keeps it.
   * Absent or false: the role follows the spec. Switching character clears it.
   */
  rolePicked?: boolean;
  /** Other roles this character can play for this raid; copied from the character at signup time. */
  alsoRoles: Role[];
  status: SignupStatus;
  /** How many minutes late (5, 15, or 30) when status is `late`; null for other statuses or older rows. */
  lateMinutes: LateMinutes | null;
  note: string | null;
  /** First answer, epoch ms; kept as a record only (signups are comp-based, not first-come). */
  signedUpAt: number;
  updatedAt: number;
  /** Member or discord id of whoever last changed this signup (the player or a raid leader). */
  updatedBy: string | null;
  roster: RosterState;
  /** Raid group 1–8 when rostered, otherwise null. */
  group: number | null;
  /**
   * A leader's spec for this raid's roster only (`roster-spec`, #411); null or absent plays the
   * signup's own `spec`. `spec` and `role` always stay what the player signed up as.
   */
  rosterSpec?: string | null;
  /** The role `rosterSpec` plays; null or absent plays the signup's own `role`. */
  rosterRole?: Role | null;
  /**
   * The last time this player's own spec change took them off the roster (#412): when, from and
   * to which spec, and the group they left. The coordinator tells the ops channel once per `at`.
   */
  specUnseat?: SpecUnseat | null;
  /** Legacy queue flag (kept for stored rows; new signups always write false). */
  queued: boolean;
  /** Legacy queue promotion timestamp (kept for stored rows; new signups always write null). */
  promotedAt: number | null;
  /**
   * True for a seat the bot's party draft placed (#416), so the website starts from the draft:
   * it isn't a leader's decision (`hasRosterDecision`) until a leader moves, benches, or approves.
   */
  rosterDrafted?: boolean;
  /**
   * True for a signup the bot made under opt-out attendance (`signup-implicit-sync`): the member
   * is expected at every raid and hasn't answered, so they count as in. Answering clears it.
   * Absent or false: the member's (or a leader's) own answer.
   */
  implicit?: boolean;
}

/**
 * Whether Discord sees a raid yet: a one-off always, a recurring event's raid only from its
 * `leadDays` before it starts, as when raids were created that late. The coordinator's tick
 * source and Discord's raid lists filter by this, so creating raids early changes nothing there.
 */
export const onDiscord = (
  event: Pick<RaidEvent, 'scheduleId' | 'startsAt'>,
  timings: Pick<ScheduleTimings, 'leadDays'>,
  now: number,
): boolean => !event.scheduleId || event.startsAt < now + timings.leadDays * 86_400_000;

/** Coordinator timings for one-off raids that have no schedule. */
export const DEFAULT_TIMINGS: ScheduleTimings = {
  leadDays: 7,
  reminderHours: [24],
  digestHours: 12,
  lockHours: 2,
};

/** One attendance snapshot from an addon export, counted (raid-export-check). */
export interface ExportSnapshot {
  /** Unix seconds. */
  at: number;
  /** `start`, a boss name, `end`, or `manual`; null when the addon gave none. */
  label: string | null;
  present: number;
  online: number;
}

/** Someone the export saw, matched to a signup for the raid when one fits. */
export interface ExportAttendee {
  /** As the game showed it: `Name`, or `Name-Realm`. */
  name: string;
  class?: string;
  /** How many snapshots they were in. */
  snapshots: number;
  characterId: string | null;
  memberId: string | null;
  /** Their answer for the raid, when they matched a signup. */
  status: SignupStatus | null;
  /** Matched by name alone: the export showed a realm the signup doesn't have. */
  matchedWithoutRealm: boolean;
}

export interface ExportLoot {
  itemId: number;
  /** From the item data the client revealed, when the export carries it. */
  itemName: string | null;
  looter: string;
  characterId: string | null;
  /** Unix seconds. */
  at: number;
  count: number;
  source: string | null;
}

/**
 * A loot decision the export brought in from an addon's loot council (loot-council plan, Part
 * A): RCLootCouncil's award, with the winner matched to a signup when the site can.
 */
export interface ExportAward {
  itemId: number;
  /** From the item data the client revealed, when the export carries it. */
  itemName: string | null;
  /** As the source wrote it: `Name`, `Name-Realm`, or Forever's `First Last`. */
  winner: string;
  characterId: string | null;
  /** Unix seconds. */
  at: number;
  source: 'rclc' | 'vintage';
  ref: string;
  /** The game also reported the item dropping in the raid (LC8 keeps unverified ones). */
  verified: boolean;
  response: string | null;
  responseId: string | null;
  awardReason: boolean;
  votes: number | null;
  note: string | null;
  boss: string | null;
}

/** Something about the export that makes the match doubtful, said plainly. */
export interface ExportWarning {
  /** OTHER_GUILD: the export names another guild. OTHER_RAID: the addon made it for another
   * raid than the one picked. TIMES_APART: no snapshot falls near the raid's start. */
  code: 'OTHER_GUILD' | 'OTHER_RAID' | 'TIMES_APART';
  message: string;
}

/** What raid-export-check reports: the export read and matched, nothing recorded. */
/** One boss the export has attempts for (#221): how the night went against it. */
export interface ExportBoss {
  /** The game's encounter id; null when the game kept it secret. */
  encounterId: number | null;
  name: string;
  attempts: number;
  kills: number;
  wipes: number;
  /** Unix seconds of the first kill, or null. */
  firstKilledAt: number | null;
  /** Seconds spent in the fight across all attempts. */
  seconds: number;
}

export interface ExportCheck {
  event: { id: string; name: string; startsAt: number; status: RaidStatus } | null;
  /** Where the raid came from: the caller's eventId, the export's own, or none. */
  eventSource: 'input' | 'export' | null;
  /** The export names another guild. */
  otherGuild: boolean;
  exporter: string;
  /** Unix seconds. */
  exportedAt: number;
  addonVersion: string;
  snapshots: ExportSnapshot[];
  attendees: ExportAttendee[];
  loot: ExportLoot[];
  /** The loot council's awards the export carries; empty for an export without them. */
  awards: ExportAward[];
  itemsSeen: number;
  /** Seen in the raid but not signed up for it (empty when no raid matched). */
  unknownNames: string[];
  /** Expected (the roster, else everyone going with a spot) but in no snapshot. */
  absent: { characterId: string; characterName: string; status: SignupStatus }[];
  /** Said no to the raid but were seen in it. */
  declinedButSeen: string[];
  /**
   * Bench people the leader confirmed stood by (#222), from the import's bench; empty for an
   * export without the list. Whether standing by counts as attendance is decided with #29.
   */
  standby: { characterId: string; name: string; reason: 'standby' | 'queued' | 'benched' }[];
  /** Each boss attempted, in the order first pulled; empty for an export without attempts. */
  bosses: ExportBoss[];
  /** Reasons to doubt the match, most serious first; empty when it looks right. */
  warnings: ExportWarning[];
}

/**
 * Someone the recorded export saw in the raid (raid-export-record). Being in any snapshot counts
 * as attending (decided with #29, 2026-10-29); `snapshots` and `labels` keep how much of the
 * night they were there for, so a loot method can weigh it.
 */
export interface RaidAttendance {
  id: string;
  guildId: string;
  eventId: string;
  /** As the game showed it: `Name`, or `Name-Realm`. */
  name: string;
  class: string | null;
  /** The raid signup the name matched; null for someone not signed up. */
  characterId: string | null;
  memberId: string | null;
  /** How many of the export's snapshots they were in. */
  snapshots: number;
  /** The labels of those snapshots (`start`, a boss, `end`, `manual`), unlabelled ones left out. */
  labels: string[];
  /** UTC epoch ms of the first and last snapshot they were in (the export's time for standby). */
  firstSeenAt: number;
  lastSeenAt: number;
  /**
   * Stood by on the bench and counted as attending (full credit, decided 2026-10-30 for #222 and
   * #29): in no snapshot, so `snapshots` is 0. Absent for everyone else.
   */
  stoodBy?: boolean;
  /**
   * Which sub-raid's export this came from (#418); null or absent for an unsplit raid's single
   * record.
   */
  subRaid?: number | null;
  /**
   * The character's realm: the export's `Name-Realm`, else the matched signup's. Null or absent
   * when neither says: the game leaves out the realm of everyone on the exporter's own realm, and
   * Forever signups carry none, so on Forever only cross-realm members get one.
   */
  characterRealm?: string | null;
}

/** One person's attendance before it is stored. */
export type RaidAttendanceInput = Omit<RaidAttendance, 'id' | 'guildId' | 'eventId'>;

/**
 * The export a raid's attendance and loot were recorded from; one per raid, or one per sub-raid
 * (#418) once it's split, so recording one sub-raid's export never replaces another's.
 */
export interface RaidRecord {
  id: string;
  guildId: string;
  eventId: string;
  /** Which sub-raid this is (#418); null or absent for an unsplit raid's single record. */
  subRaid?: number | null;
  /** Who exported and when: the same export pasted again changes nothing. */
  exportKey: string;
  exporter: string;
  /** UTC epoch ms. */
  exportedAt: number;
  addonVersion: string;
  snapshots: number;
  attended: number;
  drops: number;
  recordedAt: number;
  recordedBy: string;
  /** The night's boss attempts in sum, for the raid summary; null for an export without them. */
  bosses: RecordBosses | null;
}

/** A raid record's boss attempts in sum (#221): the summary's "Bosses: 6/8, 14 wipes, 2h 41m". */
export interface RecordBosses {
  /** Bosses killed at least once; when the night's raids are known, only their bosses. */
  killed: number;
  /**
   * Bosses across the night's distinct catalog raids. Null when none are known:
   * a dungeon, or boss names the game spells differently.
   */
  total: number | null;
  wipes: number;
  /** UTC epoch ms: the first pull, and the end of the last attempt. */
  firstPullAt: number;
  lastEndAt: number;
}

/** A boss the export killed, and the progress boss it matched (#221). */
export interface ExportKill {
  /** As the game named it. */
  name: string;
  encounterId: number | null;
  /** UTC epoch ms of the night's first kill of it. */
  killedAt: number;
  /** The guild's raid and boss it matched by id or name; both null when it matched none. */
  raidId: RaidId | null;
  bossId: string | null;
}

/**
 * What recording did with a kill: `first` is now the ledger entry, `again` was logged behind an
 * earlier first kill, `duplicate` was already recorded, `unmatched` matched no launch boss,
 * `refused` was turned down by kill-record (`detail` says why, e.g. before the raids opened).
 */
export type LedgerOutcome = 'first' | 'again' | 'duplicate' | 'unmatched' | 'refused';

export interface LedgerKill extends ExportKill {
  outcome: LedgerOutcome;
  detail: string | null;
}

export const ABSENCE_KINDS = ['dates', 'weekly'] as const;
export type AbsenceKind = (typeof ABSENCE_KINDS)[number];

/** Allowed minutes late for a late signup or weekly late night; later than 30 is absent. */
export const LATE_MINUTES = [5, 15, 30] as const;
export type LateMinutes = (typeof LATE_MINUTES)[number];

export const ABSENCE_REASON_MAX = 200;
export const ABSENCE_OPEN_MAX = 10;
export const ABSENCE_MAX_DAYS = 60;
export const ABSENCE_MAX_AHEAD_DAYS = 180;

export interface WeeklyNight {
  day: Weekday;
  type: 'away' | 'late';
  /** Late minutes for `late` nights; null for `away`. */
  lateMinutes: LateMinutes | null;
}

/**
 * A member's advance absence (date range) or weekly availability rule (absences.plan.md §1).
 * Removed or replaced rows set `endedAt` instead of being hard-deleted, preserving history
 * for excused attendance checks.
 */
export interface Absence {
  id: string;
  guildId: string;
  memberId: string;
  kind: AbsenceKind;
  /** dates: guild-clock calendar days, inclusive, `YYYY-MM-DD`. null for weekly. */
  from: string | null;
  to: string | null;
  /** weekly: one entry per weekday the rule covers. null for dates. */
  nights: WeeklyNight[] | null;
  /** The guild clock when it was added; coverage reads the raid's start in this zone. */
  timeZone: string;
  /** At most ABSENCE_REASON_MAX (200) characters; null for none. Officer/leader-only on reads of others. */
  reason: string | null;
  /** Who added it: the member, or a leader adding it for them. */
  createdBy: string;
  createdAt: number;
  /** When it was removed or replaced; null while active. */
  endedAt: number | null;
}

export type AbsenceCoverage = 'away' | { type: 'late'; lateMinutes: LateMinutes } | null;

export const RAIDS_COMMANDS = [
  'schedule-create',
  'schedule-update',
  'schedule-delete',
  'schedule-list',
  'schedule-materialize',
  'raid-create',
  'raid-update',
  'raid-convert',
  'raid-split',
  'raid-subraid-leader',
  'raid-cancel',
  'raid-delete',
  'raid-complete',
  'raid-get',
  'raid-list',
  'signup-set',
  'signup-suggest',
  'signup-get',
  'signup-list',
  'signup-implicit-sync',
  'roster-approve',
  'roster-draft',
  'roster-bench',
  'roster-move',
  'roster-spec',
  'roster-remove',
  'roster-restore',
  'comp-suggest',
  'raid-export-check',
  'raid-export-record',
  'attendance-list',
  'absence-add',
  'absence-weekly-set',
  'absence-remove',
  'absence-list',
  'raid-type-list',
  'raid-type-add',
  'raid-group-list',
  'raid-group-set',
  'raid-group-delete',
  'raid-group-pick',
] as const;
export type RaidsCommandName = (typeof RAIDS_COMMANDS)[number];

/** Events raids emits on the core event bus (PLAN §4.3). */
export interface RaidsEvents {
  /** A signup was created, changed, or removed (`to: null`). The coordinator refreshes posts. */
  'signup-changed': {
    eventId: string;
    memberId: string;
    characterId: string;
    from: SignupStatus | null;
    to: SignupStatus | null;
  };
  /** A queued member got a spot because someone ahead dropped out. The coordinator tells them. */
  'signup-promoted': { eventId: string; memberId: string; characterId: string };
  /** A raid finished. Loot and attendance (#29) start from here. */
  'raid-completed': {
    eventId: string;
    scheduleId: string | null;
    startsAt: number;
    attendees: { memberId: string; characterId: string }[];
  };
  /**
   * An officer recorded the addon's export for a raid (raid-export-record): attendance and loot
   * are stored. Comes after `raid-completed` when the record also completed the raid. The raid
   * summary post doesn't wait for it: the coordinator's tick reads the record itself (#221).
   */
  'raid-recorded': {
    eventId: string;
    /** Signed-up people the export saw; pick-ups aren't members of the raid. */
    attendees: { memberId: string; characterId: string }[];
    drops: number;
    /** A different export was recorded for this raid before. */
    replaced: boolean;
  };
  /** An advance absence or weekly rule was added, replaced, or ended. */
  'absence-changed': {
    absenceId: string;
    memberId: string;
    kind: AbsenceKind;
    action: 'added' | 'weekly-set' | 'removed';
  };
  /** A raid leader approved and posted the party roster. */
  'roster-approved': {
    eventId: string;
    approvedBy: string;
    approvedAt: number;
  };
}
