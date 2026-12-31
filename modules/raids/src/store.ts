import { type Caller, type CommandResult, commandsFor } from '@vintage/guild-kit';
import type { Character, Member } from '@vintage/identity/contract';
import type { LootDropInput, LootImportedAwardInput } from '@vintage/loot/contract';
import type { KillRecorded, RaidId } from '@vintage/progress/contract';
import type { GameFlavor, RaidDifficulty } from '@vintage/wow-data';
import type {
  Absence,
  RaidAttendance,
  RaidAttendanceInput,
  RaidEvent,
  RaidGroup,
  RaidRecord,
  RaidStatus,
  RaidsEvents,
  RaidTypeRecord,
  Schedule,
  Signup,
} from './contract';

/**
 * The raids module's data port. Commands depend on this, not on Convex: production wires it
 * to the module's Convex component, tests use the memory store in `./testing`.
 */
export interface RaidsStore {
  /** Sorted by name. */
  listSchedules(guildId: string): Promise<Schedule[]>;
  getSchedule(guildId: string, scheduleId: string): Promise<Schedule | null>;
  insertSchedule(schedule: Omit<Schedule, 'id'>): Promise<Schedule>;
  updateSchedule(
    guildId: string,
    scheduleId: string,
    patch: Partial<Omit<Schedule, 'id' | 'guildId'>>,
  ): Promise<Schedule>;
  deleteSchedule(guildId: string, scheduleId: string): Promise<void>;

  /** Sorted by start time. `from` is inclusive, `to` exclusive. */
  listEvents(
    guildId: string,
    filter?: { from?: number; to?: number; scheduleId?: string; statuses?: RaidStatus[] },
  ): Promise<RaidEvent[]>;
  getEvent(guildId: string, eventId: string): Promise<RaidEvent | null>;
  /** Batch-load events by id, omitting missing or other-guild ids. */
  getEvents(guildId: string, eventIds: readonly string[]): Promise<RaidEvent[]>;
  getEventByShortCode(guildId: string, shortCode: string): Promise<RaidEvent | null>;
  insertEvent(event: Omit<RaidEvent, 'id'>): Promise<RaidEvent>;
  updateEvent(
    guildId: string,
    eventId: string,
    patch: Partial<Omit<RaidEvent, 'id' | 'guildId'>>,
  ): Promise<RaidEvent>;
  deleteEvent(guildId: string, eventId: string): Promise<void>;

  /** Sorted by first signup time. */
  listSignups(guildId: string, eventId: string): Promise<Signup[]>;
  getSignup(guildId: string, signupId: string): Promise<Signup | null>;
  getSignupByMember(guildId: string, eventId: string, memberId: string): Promise<Signup | null>;
  /** One member's signups across raids, latest `signedUpAt` first, at most `limit`. */
  listSignupsByMember(guildId: string, memberId: string, limit: number): Promise<Signup[]>;
  insertSignup(signup: Omit<Signup, 'id'>): Promise<Signup>;
  updateSignup(
    guildId: string,
    signupId: string,
    patch: Partial<Omit<Signup, 'id' | 'guildId' | 'eventId' | 'memberId'>>,
  ): Promise<Signup>;
  deleteSignup(guildId: string, signupId: string): Promise<void>;

  /**
   * The export recorded for a raid, if any. `subRaid` (#418) picks one sub-raid's record once
   * the raid is split; omitted or null is the whole (unsplit) raid's record.
   */
  getRecord(guildId: string, eventId: string, subRaid?: number | null): Promise<RaidRecord | null>;
  /** Every record for a raid: one, or one per recorded sub-raid (#418) once it's split. */
  listRecords(guildId: string, eventId: string): Promise<RaidRecord[]>;
  /** A raid's recorded attendance across every sub-raid, sorted by name. */
  listAttendance(guildId: string, eventId: string): Promise<RaidAttendance[]>;
  /** One member's recorded attendance across raids, latest `lastSeenAt` first, at most `limit`. */
  listAttendanceByMember(
    guildId: string,
    memberId: string,
    limit: number,
  ): Promise<RaidAttendance[]>;
  /**
   * Records an export for a raid (or one sub-raid, #418: `record.subRaid`), replacing only the
   * earlier record and attendance for that same raid or sub-raid.
   */
  putRecord(record: Omit<RaidRecord, 'id'>, attendance: RaidAttendanceInput[]): Promise<RaidRecord>;

  /** Absences for the guild or one member; `activeOnly` (default true) filters `endedAt === null`. */
  listAbsences(
    guildId: string,
    filter?: { memberId?: string; activeOnly?: boolean },
  ): Promise<Absence[]>;
  getAbsence(guildId: string, absenceId: string): Promise<Absence | null>;
  insertAbsence(absence: Omit<Absence, 'id'>): Promise<Absence>;
  /** Soft-close an absence by setting `endedAt`. */
  endAbsence(guildId: string, absenceId: string, endedAt: number): Promise<Absence>;

  /** Raid types the guild added (#418), sorted by name. The built-in launch raids aren't stored. */
  listRaidTypes(guildId: string): Promise<RaidTypeRecord[]>;
  insertRaidType(raidType: Omit<RaidTypeRecord, 'id'>): Promise<RaidTypeRecord>;

  /** The guild's raid groups for the weekly recap, sorted by name. */
  listRaidGroups(guildId: string): Promise<RaidGroup[]>;
  insertRaidGroup(group: Omit<RaidGroup, 'id'>): Promise<RaidGroup>;
  /** Replaces a group's fields, keeping its id. */
  updateRaidGroup(guildId: string, group: RaidGroup): Promise<RaidGroup>;
  deleteRaidGroup(guildId: string, groupId: string): Promise<void>;
}

/**
 * What raids reads from identity. apps/api adapts identity's store to this; raids never
 * touches identity's tables (PLAN §4.3).
 */
export interface RaidsMembers {
  getCharacter(guildId: string, characterId: string): Promise<Character | null>;
  /** One member's characters, in identity's order. */
  listCharacters(guildId: string, memberId: string): Promise<Character[]>;
  getMember(guildId: string, memberId: string): Promise<Member | null>;
  /** Batch-load members by id, omitting missing or other-guild ids. */
  getMembers(guildId: string, memberIds: readonly string[]): Promise<Member[]>;
}

/** Publishes raids events on the core bus. */
export interface RaidsEventSink {
  emit<K extends keyof RaidsEvents>(
    guildId: string,
    type: K,
    payload: RaidsEvents[K],
  ): Promise<void>;
}

/**
 * Where raids puts the loot an export recorded. apps/api adapts the loot module's store to
 * this; raids never touches loot's tables (PLAN §4.3, §5.1).
 */
export interface RaidsLoot {
  /**
   * Replaces the drops recorded for a raid, or for one sub-raid of a split raid (#430), keeping
   * the other sub-raids' drops. null is an unsplit raid.
   */
  replaceDrops(
    guildId: string,
    eventId: string,
    drops: LootDropInput[],
    subRaid: number | null,
  ): Promise<unknown>;
  /**
   * Replaces the loot council awards an export brought in (loot-council plan, Part A), per
   * sub-raid like the drops.
   */
  replaceImportedAwards(
    guildId: string,
    eventId: string,
    awards: LootImportedAwardInput[],
    subRaid: number | null,
  ): Promise<unknown>;
}

/**
 * Where raids puts the bosses an export killed (#221). apps/api runs the progress module's
 * kill-record through the registry as the same caller, so its checks apply; raids never touches
 * progress's tables (invariant 3).
 */
export interface RaidsProgress {
  recordKill(
    caller: Caller,
    kill: {
      raidId: RaidId;
      bossId: string;
      difficulty?: RaidDifficulty;
      killedAt: number;
      note: string;
    },
  ): Promise<CommandResult<KillRecorded>>;
}

/**
 * Where raids reads characters' professions, for needs a profession covers (#421). apps/api
 * runs the armory module's armory-guild-roster through the registry as the same caller: the
 * roster the site already keeps, synced in the background, never a Blizzard call. Raids never
 * touches armory's tables (invariant 3).
 */
export interface RaidsArmory {
  /**
   * Professions by registered character id, as need ids ("Engineering" is `engineering`). A
   * character the roster can't match is left out.
   */
  professionsByCharacter(caller: Caller): Promise<Map<string, string[]>>;
}

export interface RaidsDeps {
  raids: RaidsStore;
  members: RaidsMembers;
  events: RaidsEventSink;
  raidLoot: RaidsLoot;
  raidProgress: RaidsProgress;
  /** Optional: without it, profession needs find nobody. */
  raidArmory?: RaidsArmory;
  /** The deployment's game; specs and roles are checked against it. Default `forever`. */
  gameFlavor?: GameFlavor;
}

export const command = commandsFor<RaidsDeps>();
