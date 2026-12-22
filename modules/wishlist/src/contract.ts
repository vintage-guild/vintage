// Public surface of the wishlist module (PLAN §3.11, #27). Other modules import only this file.
import type { GearSlot } from '@vintage/loot-table';

/** One ranked item on a character's wishlist. */
export interface WishlistEntry {
  id: string;
  guildId: string;
  characterId: string;
  memberId: string;
  itemId: number;
  itemName: string | null;
  /** 1-based priority rank (1 = highest priority). */
  rank: number;
  note: string | null;
  updatedAt: number;
  updatedBy: string;
}

/** An entry to persist; the store assigns its id. */
export type WishlistEntryInput = Omit<WishlistEntry, 'id'>;

/** Wishlist entry enriched with the character's current display name. */
export interface WishlistEntryView extends WishlistEntry {
  characterName: string | null;
}

/** Cross-module read shape exposed to `loot` via `/contract` (never tables). */
export interface WishlistCandidateInterest {
  characterId: string;
  memberId: string;
  itemId: number;
  itemName: string | null;
  rank: number;
  note: string | null;
}

/** Read-only port other modules (such as `loot`) depend on through `@vintage/wishlist/contract`. */
export interface WishlistReader {
  /** Everyone in the guild who wishlisted `itemId`, ordered by rank ascending. */
  listForItem(guildId: string, itemId: number): Promise<WishlistCandidateInterest[]>;
  /** One character's wishlist, ordered by rank ascending. */
  listForCharacter(guildId: string, characterId: string): Promise<WishlistEntry[]>;
}

/** One slot of a character's gear list: the item wanted there. */
export interface GearPick {
  slot: GearSlot;
  itemId: number;
  /** Null for an item that isn't in the item table and came without a name. */
  itemName: string | null;
}

/**
 * A character's best-in-slot list (#420 decision 17): one item per slot, two rings, two trinkets,
 * and a main hand and off hand, or a two-hander in the main hand alone.
 */
export interface GearList {
  guildId: string;
  characterId: string;
  memberId: string;
  /** In `GEAR_SLOTS` order; a slot with nothing picked is left out. */
  picks: GearPick[];
  updatedAt: number;
  updatedBy: string;
}

export const WISHLIST_COMMANDS = [
  'wishlist-set',
  'wishlist-get',
  'wishlist-list',
  'gear-set',
  'gear-get',
  'gear-link-read',
] as const;
export type WishlistCommandName = (typeof WISHLIST_COMMANDS)[number];

/** Events wishlist emits on the core event bus (PLAN §4.3). None yet. */
export type WishlistEvents = Record<never, never>;
