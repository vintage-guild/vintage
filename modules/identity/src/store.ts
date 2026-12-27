import { commandsFor } from '@vintage/guild-kit';
import type { GameFlavor } from '@vintage/wow-data';
import type { Character, Member, MemberPrefs, RoleRankMap } from './contract';

/**
 * The identity module's data port. Commands depend on this, not on Convex: production
 * wires it to the module's Convex component, tests use the memory store in `./testing`.
 */
export interface IdentityStore {
  getMember(guildId: string, memberId: string): Promise<Member | null>;
  /** Batch-load members by id, omitting missing or other-guild ids. */
  getMembers(guildId: string, memberIds: readonly string[]): Promise<Member[]>;
  getMemberByDiscordId(guildId: string, discordId: string): Promise<Member | null>;
  listMembers(guildId: string): Promise<Member[]>;
  /** Insert or update by (guildId, discordId); keeps existing prefs. Returns the stored member. */
  upsertMember(member: Omit<Member, 'id' | 'prefs'>): Promise<Member>;
  setPrefs(guildId: string, memberId: string, prefs: MemberPrefs): Promise<Member>;

  listCharacters(guildId: string, filter?: { memberId?: string }): Promise<Character[]>;
  getCharacter(guildId: string, characterId: string): Promise<Character | null>;
  insertCharacter(character: Omit<Character, 'id'>): Promise<Character>;
  updateCharacter(
    guildId: string,
    characterId: string,
    patch: Partial<Omit<Character, 'id' | 'guildId' | 'memberId'>>,
  ): Promise<Character>;
  deleteCharacter(guildId: string, characterId: string): Promise<void>;

  /** The guild's Discord role id → guild rank map (empty until an officer sets it). */
  getRoleRankMap(guildId: string): Promise<RoleRankMap>;
  /** Replace the guild's whole role → rank map. Returns the stored map. */
  setRoleRankMap(guildId: string, map: RoleRankMap): Promise<RoleRankMap>;
}

/** Re-reads one Discord account's server membership now (apps/api: the bot, then member-sync). */
export interface MemberRefresh {
  request(guildId: string, discordId: string): Promise<void>;
}

/** Schedules a full Discord role sync (apps/api: roleSync.syncAllMembers), deduplicated in flight. */
export interface RoleSyncScheduler {
  request(guildId: string, now: number): Promise<'scheduled' | 'pending'>;
}

export interface IdentityDeps {
  identity: IdentityStore;
  /** Optional: hosts without the bot (tests, the website's fixtures) leave it out. */
  memberRefresh?: MemberRefresh;
  /** Optional: schedules a full Discord role sync on officer demand (#243). */
  roleSync?: RoleSyncScheduler;
  /** The deployment's game; classes and specs are checked against it. Default `forever`. */
  gameFlavor?: GameFlavor;
  /**
   * Retail only: the guild's home realm slug (`terenas`), the realm a character gets when the
   * member names none. Unset on WoW: Forever, which has no realms.
   */
  guildRealm?: string;
}

export const command = commandsFor<IdentityDeps>();
