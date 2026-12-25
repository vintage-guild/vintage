// Public surface of the loot module. Other modules import only this file.
import type { LootAwardRecord } from '@vintage/loot-core';
import type { GearSlot, LootTableQuality, LootTableSlot, WornSlot } from '@vintage/loot-table';
import type { WowClass } from '@vintage/wow-data';

export {
  AWARD_INTENTS,
  type AwardDraft,
  type AwardIntent,
  type CandidateTier,
  type CompletedRaid,
  type CouncilCharTally,
  type CouncilConfig,
  type CouncilState,
  DEFAULT_COUNCIL_CONFIG,
  DEFAULT_METHOD_ID,
  DEFAULT_MSOS_CONFIG,
  type LootAwardRecord,
  type LootItem,
  type LootMethod,
  type LootMethodInfo,
  type MethodContext,
  type MsosCharTally,
  type MsosConfig,
  type MsosState,
  type RaidAttendee,
  type RaidContext,
  type RankedCandidate,
  type Standing,
  type ValidationResult,
  type WishlistSignal,
} from '@vintage/loot-core';

/**
 * An item someone looted in a raid, as the addon saw it (PLAN §5.1 "drops"). Recorded from a
 * raid export by raid-export-record; awards under a loot method (#26) build on these.
 */
export interface LootDrop {
  id: string;
  guildId: string;
  eventId: string;
  itemId: number;
  /** From the item data the client revealed, when the export carries it. */
  itemName: string | null;
  count: number;
  /** As the game showed it: `Name`, or `Name-Realm`. */
  looter: string;
  /** The raid signup the looter matched; null for someone not signed up. */
  characterId: string | null;
  memberId: string | null;
  /** UTC epoch ms. */
  at: number;
  /** Encounter the item dropped from, when the addon knew it. */
  source: string | null;
  /** The raid's loot method when the drop was recorded (PLAN §5.3); null when it has none. */
  lootMethodId: string | null;
  recordedAt: number;
  /**
   * The sub-raid whose export recorded this drop, for a raid split into several (#418, #430);
   * null for an unsplit raid.
   */
  subRaid: number | null;
}

/** A drop to record for a raid; the store adds the id, guild, raid, and sub-raid. */
export type LootDropInput = Omit<LootDrop, 'id' | 'guildId' | 'eventId' | 'subRaid'>;

/** One guild-scoped award in the loot ledger (PLAN §5.3: stamps method + versions). */
export interface LootAward extends LootAwardRecord {
  guildId: string;
}

/** An award to persist; the store assigns its id. */
export type LootAwardInput = Omit<LootAward, 'id'>;

/** Where an imported award was decided: RCLootCouncil, or (later) the Vintage addon's council. */
export const IMPORTED_AWARD_SOURCES = ['rclc', 'vintage'] as const;
export type ImportedAwardSource = (typeof IMPORTED_AWARD_SOURCES)[number];

/**
 * A loot decision made in the game and brought in by a raid export (loot-council plan, Part A):
 * who an addon's loot council gave an item to. Kept apart from the method ledger (`LootAward`):
 * it records a decision already made, so no loot method validates it, and it doesn't count
 * toward any method's standings (decided 2026-12-08). Recorded by raid-export-record, which
 * replaces a raid's imported awards as it replaces its drops.
 */
export interface LootImportedAward {
  id: string;
  guildId: string;
  eventId: string;
  /** The sub-raid whose export recorded it (#430); null for an unsplit raid. */
  subRaid: number | null;
  source: ImportedAwardSource;
  /** The source's own id for the award, unique per winner. */
  ref: string;
  itemId: number;
  /** From the item data the client revealed, when the export carries it. */
  itemName: string | null;
  /** As the source wrote it: `Name`, `Name-Realm`, or Forever's `First Last`. */
  winner: string;
  /** The raid signup the winner matched; null for someone the site couldn't match. */
  characterId: string | null;
  memberId: string | null;
  /** UTC epoch ms. */
  awardedAt: number;
  /**
   * The game also reported the item dropping in the raid. An unverified award is kept (LC8): a
   * traded item never shows as a drop to its winner, but any client can write the source's data.
   */
  verified: boolean;
  /** The winner's answer as the source showed it ("Mainspec/Need"), and its id. */
  response: string | null;
  responseId: string | null;
  /** Given for a master-looter reason (Disenchant, Bank), not a raider's answer. */
  awardReason: boolean;
  votes: number | null;
  note: string | null;
  boss: string | null;
  recordedAt: number;
}

/** An imported award to record for a raid; the store adds the id, guild, raid, and sub-raid. */
export type LootImportedAwardInput = Omit<
  LootImportedAward,
  'id' | 'guildId' | 'eventId' | 'subRaid'
>;

/** Per-guild configuration and opaque method state for one loot method. */
export interface LootMethodConfigRecord {
  id: string;
  guildId: string;
  methodId: string;
  methodVersion: number;
  /** Starts at 0 (unconfigured defaults) and bumps by 1 on every `loot-method-configure`. */
  configVersion: number;
  config: unknown;
  state: unknown;
  updatedAt: number;
  updatedBy: string;
}

export type LootMethodConfigInput = Omit<LootMethodConfigRecord, 'id'>;

/**
 * What a roll was for. The guild rolls in Gargul: 101 is BIS, 100 mainspec, 99 offspec
 * (docs/features/active/gargul-loot).
 */
export const ROLL_TYPES = ['bis', 'ms', 'os'] as const;
export type RollType = (typeof ROLL_TYPES)[number];

export interface GargulRoll {
  /** As the game showed it: `First Last`. */
  player: string;
  /** The game's class token, lowercased; null when the export left it out. */
  class: string | null;
  amount: number;
  /** Null for a range the guild doesn't use. */
  type: RollType | null;
  /** UTC epoch ms. */
  at: number | null;
}

/** Who got what, and with which roll: the part of an award an officer can correct. */
export interface GargulAwardFacts {
  itemId: number;
  itemName: string | null;
  /** Null when the item was disenchanted. */
  winner: string | null;
  /** Null when no roll was recorded for the winner, or it isn't clear which of theirs won. */
  rollType: RollType | null;
}

/**
 * An officer's correction, or a duplicate their import removed, kept so the history of an award can
 * be read back.
 */
export interface GargulAwardChange {
  at: number;
  /** The officer's member id. */
  by: string;
  action: 'added' | 'edited' | 'removed' | 'restored';
  reason: string;
  /** The award before and after; null where there was none. */
  before: GargulAwardFacts | null;
  after: GargulAwardFacts | null;
}

/**
 * An item awarded in Gargul, from its Detailed (JSON) export or added by an officer. What the
 * export said is kept in `exported`, so a correction survives the next import and can be undone.
 */
export interface GargulAward extends GargulAwardFacts {
  guildId: string;
  /** Gargul's checksum for the award, or `added:…` for one an officer added. */
  ref: string;
  /** The game's id for the very item, when the export has it. */
  itemGuid?: string;
  /** UTC epoch ms. */
  awardedAt: number;
  /** The master looter, as the game showed them. */
  awardedBy: string | null;
  exported: GargulAwardFacts | null;
  rolls: GargulRoll[];
  /** Removed by an officer, or by the import as a duplicate: kept for the record, counted nowhere. */
  removed: boolean;
  changes: GargulAwardChange[];
  recordedAt: number;
}

/** A raid tier. Everyone's BIS slots start empty with a new one; earlier ones stay readable. */
export interface LootTier {
  id: string;
  name: string;
  /** The first raid night, `YYYY-MM-DD` in the guild's time zone; null for the first tier. */
  startsOn: string | null;
  /** When that night starts, UTC epoch ms; 0 for the first tier. */
  startsAt: number;
}

/**
 * A guild character, as loot needs it: whose it is, and whether they raid. One only on the in-game
 * roster, registered by nobody, has no id or member.
 */
export interface LootCharacter {
  id: string | null;
  /** The game's full name when it's known. */
  name: string;
  class: WowClass | null;
  memberId: string | null;
  memberName: string | null;
  isMain: boolean;
  /** A flex raider or up: the member in Discord, or the character in game. */
  raids: boolean;
}

/** Items one lookup asks about, and the most `loot-items-record` takes. */
export const LOOT_ITEM_BATCH = 50;

/** An item in the loot log that `libs/loot-table` doesn't have, looked up once and kept. */
export interface LootItemDetails {
  itemId: number;
  /** Null, like the rest, when neither source has the item. */
  name: string | null;
  quality: LootTableQuality | null;
  itemLevel: number | null;
  /** Null for anything not worn: a recipe, a boss shard, a token. */
  slot: LootTableSlot | null;
  /** Tooltip lines; a tab puts the rest on the right, a leading `~` is effect text. */
  lines: string[];
  iconUrl: string | null;
  droppedBy: string | null;
  source: 'blizzard' | 'wowhead' | null;
  checkedAt: number;
}

export const LOOT_COMMANDS = [
  'loot-list',
  'loot-methods-list',
  'loot-method-configure',
  'loot-candidates',
  'loot-award',
  'loot-history',
  'gargul-import',
  'gargul-list',
  'gargul-award-add',
  'gargul-award-edit',
  'gargul-award-remove',
  'gargul-award-restore',
  'bis-slots-get',
  'loot-log-get',
  'loot-tier-start',
  'loot-tier-update',
  'loot-items-pending',
  'loot-items-record',
] as const;
export type LootCommandName = (typeof LOOT_COMMANDS)[number];

/** Events loot emits on the core event bus (PLAN §4.3). None yet. */
export type LootEvents = Record<never, never>;

/** Why an award needs an officer's look. */
export type AwardIssue =
  | { kind: 'repeat'; wins: { ref: string; itemId: number; itemName: string | null }[] }
  /** No roll of the winner's in the export, or several of different types and no saying which won. */
  | { kind: 'no-roll' | 'several-rolls' }
  /** The winner was awarded this item earlier that night, and one of the two has no rolls. */
  | { kind: 'duplicate' }
  /** Won with BIS, but the item table doesn't say which slot it goes in. */
  | { kind: 'unknown-slot' };

export interface GargulAwardView extends Omit<
  GargulAward,
  'guildId' | 'recordedAt' | 'changes' | 'itemGuid'
> {
  night: string;
  slot: WornSlot | null;
  /** The winner's registered character, when their name matches one. */
  characterId: string | null;
  winnerClass: string | null;
  /** The number the winner rolled with `rollType`. */
  roll: number | null;
  issue: AwardIssue | null;
  changes: (GargulAwardChange & { byName: string | null })[];
}

/** A tier as the pages list it. Archived tiers stay readable. */
export interface LootTierView extends LootTier {
  state: 'running' | 'upcoming' | 'archived';
}

/** A gear slot a raider used, by winning this item with a BIS roll. */
export interface BisSlotUse {
  /** The award. */
  ref: string;
  itemId: number;
  itemName: string | null;
  /** UTC epoch ms. */
  wonAt: number;
}

/** One item a character won, for their loot log. */
export interface LootLogEntry {
  ref: string;
  itemId: number;
  itemName: string | null;
  rollType: RollType | null;
  wonAt: number;
  night: string;
  /** The raid that night, when the calendar has one. */
  raidName: string | null;
}

/** Everything a character won, newest tier and newest item first. Tiers without a win are left out. */
export interface LootLog {
  /** Null when nobody registered this character. */
  characterId: string | null;
  name: string;
  class: string | null;
  tiers: { id: string; name: string; entries: LootLogEntry[] }[];
  /** What was looked up about the items the item table doesn't have. */
  items: LootItemDetails[];
}

/** One raider's used gear slots in a tier. A two-hander is in both hands. */
export interface BisSlotRaider {
  /** Null for a character nobody registered. */
  characterId: string | null;
  name: string;
  class: string | null;
  used: Partial<Record<GearSlot, BisSlotUse>>;
}
