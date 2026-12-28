import { commandsFor } from '@vintage/guild-kit';
import type { LootMethodRegistry, RaidAttendee } from '@vintage/loot-core';
import type { WishlistReader } from '@vintage/wishlist/contract';
import type {
  GargulAward,
  LootAward,
  LootAwardInput,
  LootCharacter,
  LootDrop,
  LootDropInput,
  LootImportedAward,
  LootImportedAwardInput,
  LootItemDetails,
  LootMethodConfigInput,
  LootMethodConfigRecord,
  LootTier,
} from './contract';

export interface LootAwardFilter {
  eventId?: string;
  characterId?: string;
  limit?: number;
}

/** The loot module's data port. Production adapts it to the Convex component in apps/api. */
export interface LootStore {
  /** A raid's drops, in the order they were looted. */
  listDrops(guildId: string, eventId: string): Promise<LootDrop[]>;
  /**
   * Replaces the drops a raid's export recorded (a re-recorded export), and returns every drop
   * of the raid. For a split raid (#430) it replaces only `subRaid`'s drops and keeps the other
   * sub-raids'; null (the default) is an unsplit raid.
   */
  replaceDrops(
    guildId: string,
    eventId: string,
    drops: LootDropInput[],
    subRaid?: number | null,
  ): Promise<LootDrop[]>;
  /** Saved config + state for one loot method in a guild, or null before first configure/apply. */
  getMethodConfig(guildId: string, methodId: string): Promise<LootMethodConfigRecord | null>;
  /** Every configured loot method row for a guild. */
  listMethodConfigs(guildId: string): Promise<LootMethodConfigRecord[]>;
  /** Creates or updates a guild's config + state row for one loot method. */
  upsertMethodConfig(record: LootMethodConfigInput): Promise<LootMethodConfigRecord>;
  /** Recorded loot awards, newest first. */
  listAwards(guildId: string, filter?: LootAwardFilter): Promise<LootAward[]>;
  /** Records one loot award on the ledger. */
  insertAward(award: LootAwardInput): Promise<LootAward>;
  /** Awards a raid export brought in, newest first, filtered like `listAwards`. */
  listImportedAwards(guildId: string, filter?: LootAwardFilter): Promise<LootImportedAward[]>;
  /**
   * Replaces the awards a raid's export brought in (a re-recorded export), like `replaceDrops`:
   * for a split raid (#430) only `subRaid`'s, keeping the other sub-raids'. Returns the count kept
   * for the raid.
   */
  replaceImportedAwards(
    guildId: string,
    eventId: string,
    awards: LootImportedAwardInput[],
    subRaid?: number | null,
  ): Promise<number>;
  /** Gargul awards made in [from, to), oldest first, removed ones included. */
  listGargulAwards(guildId: string, range?: { from?: number; to?: number }): Promise<GargulAward[]>;
  /** The Gargul awards with these refs, in any order; unknown refs are left out. */
  getGargulAwards(guildId: string, refs: readonly string[]): Promise<GargulAward[]>;
  /** Writes awards whole, replacing any with the same ref. */
  saveGargulAwards(guildId: string, awards: GargulAward[]): Promise<void>;
  /** Saved tiers, oldest first. Empty until an officer names or starts one. */
  listTiers(guildId: string): Promise<LootTier[]>;
  insertTier(guildId: string, tier: Omit<LootTier, 'id'>): Promise<LootTier>;
  updateTier(guildId: string, tier: LootTier): Promise<LootTier>;
  /** Items looked up because the item table doesn't have them, in any order. */
  listItems(guildId: string): Promise<LootItemDetails[]>;
  /** Writes items whole, replacing any with the same id. */
  putItems(guildId: string, items: LootItemDetails[]): Promise<void>;
}

/** Raid metadata and attendees needed by loot commands, read through a port (never raids tables). */
export interface LootRaidContext {
  eventId: string;
  name: string;
  lootMethodId: string | null;
  attendees: RaidAttendee[];
}

export interface LootRaidReader {
  getRaidContext(guildId: string, eventId: string): Promise<LootRaidContext | null>;
  /** Raids starting in [from, to) that weren't cancelled, earliest first. */
  listRaids(
    guildId: string,
    range: { from: number; to: number },
  ): Promise<{ name: string; startsAt: number }[]>;
}

/** The guild's characters, read through a port (never identity's tables). */
export interface LootPeople {
  listCharacters(guildId: string): Promise<LootCharacter[]>;
}

/** Looks up the loot log's unknown items after the command, outside its transaction. */
export interface LootItemLookup {
  lookUp(guildId: string): Promise<void>;
}

export interface LootDeps {
  loot: LootStore;
  lootRaids: LootRaidReader;
  lootPeople: LootPeople;
  /** Absent where nothing can reach Blizzard or Wowhead: tests and the site's fixtures. */
  lootItems?: LootItemLookup;
  /** Read-only wishlist contract port (`@vintage/wishlist/contract`), never wishlist tables (#27). */
  lootWishlist?: WishlistReader;
  /** Optional custom registry for tests or future plugins; defaults to `defaultLootMethods`. */
  lootMethods?: LootMethodRegistry;
}

export const command = commandsFor<LootDeps>();
