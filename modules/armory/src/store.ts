import { type Caller, commandsFor, type Tier } from '@vintage/guild-kit';
import type { GameFlavor, Role, WowClass } from '@vintage/wow-data';
import type {
  ArmoryLink,
  BattleNetLink,
  BattleNetPending,
  BattleNetRefusal,
  ProfessionCatalog,
  RecipeDetail,
  RecipeItem,
  RosterEntry,
  RosterRecipe,
  RosterRecipes,
  RosterRole,
} from './contract';

/**
 * The armory module's data port. Commands depend on this, not on Convex: production wires it
 * to the module's Convex component, tests use the memory store in `./testing`.
 */
export interface ArmoryStore {
  /** Sorted by name, then surname. */
  listLinks(guildId: string): Promise<ArmoryLink[]>;
  getLink(guildId: string, linkId: string): Promise<ArmoryLink | null>;
  getLinkByCharacter(guildId: string, characterId: string): Promise<ArmoryLink | null>;
  getLinkBySlug(guildId: string, slug: string): Promise<ArmoryLink | null>;
  insertLink(link: Omit<ArmoryLink, 'id'>): Promise<ArmoryLink>;
  updateLink(
    guildId: string,
    linkId: string,
    patch: Partial<Omit<ArmoryLink, 'id' | 'guildId' | 'characterId'>>,
  ): Promise<ArmoryLink>;
  deleteLink(guildId: string, linkId: string): Promise<void>;
}

/** A registered character, as armory needs it. */
export interface ArmoryCharacter {
  id: string;
  memberId: string;
  name: string;
  class: string;
  role?: RosterRole;
  /** Other roles it plays (identity's `Character.alsoRoles`). */
  alsoRoles?: RosterRole[];
  /** Retail's realm slug (identity's `Character.realm`); absent on Forever. */
  realm?: string;
}

/**
 * What armory reads from identity. apps/api adapts identity's store to this; armory never
 * touches identity's tables (PLAN §4.3).
 */
export interface ArmoryCharacters {
  getCharacter(guildId: string, characterId: string): Promise<ArmoryCharacter | null>;
  listCharacters(guildId: string): Promise<ArmoryCharacter[]>;
}

/** A synced Discord member, as the roster rank audit needs them (#353). */
export interface ArmoryMember {
  id: string;
  discordId: string;
  displayName: string;
  rank: string | null;
  /** Permission tier; can be above the rank's own (an officer who raids as OnO). */
  tier?: Tier;
  inServer: boolean;
}

/** What `armory-battlenet-add` asks identity to register: `character-add`'s input. */
export interface ArmoryNewCharacter {
  name: string;
  class: WowClass;
  spec: string;
  role?: Role;
  isMain: boolean;
  /** Retail's realm slug; left out on Forever. */
  realm?: string;
}

export type ArmoryAddResult =
  | { ok: true; character: ArmoryCharacter }
  | { ok: false; code: string; message: string; suggestion?: string };

/**
 * Registers a character through identity's own `character-add`, run as the caller, so identity
 * keeps its checks (name taken, one main, role from spec). apps/api wires it to the registry,
 * like raids reaching progress through `kill-record`; armory never writes identity's tables.
 */
export interface ArmoryCharacterAdd {
  add(caller: Caller, character: ArmoryNewCharacter): Promise<ArmoryAddResult>;
}

/** Read-only member port adapted by apps/api from identity for `roster-rank-audit`. */
export interface ArmoryMembers {
  listMembers(guildId: string): Promise<ArmoryMember[]>;
}

/** Fetches from Blizzard outside the transaction (apps/api), then calls `armory-record`. */
export interface ArmoryEffects {
  fetch(guildId: string, linkIds: readonly string[]): Promise<void>;
}

/**
 * The Battle.net sign-in port: one link per member. Production wires it to the same armory
 * component's `battleNetLinks` table, tests use the memory store in `./testing`.
 */
export interface BattleNetStore {
  getLink(guildId: string, memberId: string): Promise<BattleNetLink | null>;
  /** Every sign-in with this Battle.net account (one, normally; more only in older data). */
  listLinksByAccount(guildId: string, bnetAccountId: number): Promise<BattleNetLink[]>;
  /** Inserts or replaces the member's one row. */
  putLink(link: Omit<BattleNetLink, 'id'>): Promise<BattleNetLink>;
  deleteLink(guildId: string, memberId: string): Promise<void>;
  /** Holds a sign-in for its claim, dropping the guild's expired ones as it goes. */
  holdPending(pending: Omit<BattleNetPending, 'id'>, now: number): Promise<void>;
  /** Removes and answers the held sign-in (single-use), or null. Expired ones are answered too. */
  takePending(guildId: string, claimId: string): Promise<BattleNetPending | null>;
  /**
   * Keeps the member's refused claim (#461), replacing theirs, and drops the guild's expired
   * ones as it goes. The host also deletes it once it expires.
   */
  putRefusal(refusal: Omit<BattleNetRefusal, 'id'>, now: number): Promise<void>;
  /** The member's refused claim while it hasn't expired, or null. */
  getRefusal(guildId: string, memberId: string, now: number): Promise<BattleNetRefusal | null>;
  deleteRefusal(guildId: string, memberId: string): Promise<void>;
}

/**
 * Battle.net's own sign-in link for a member, with a short-lived signed `state` (apps/api owns
 * the secret and the redirect; a command never talks to Blizzard, same as the rest of armory).
 */
export interface ArmoryBattleNetAuth {
  authorizeUrl(
    guildId: string,
    memberId: string,
  ): Promise<{ ok: true; url: string } | { ok: false; error: string }>;
}

/**
 * The guild-roster port. Commands depend on this, not on Convex; production wires it to the
 * same armory component's `rosterEntries` table, tests use the memory store in `./testing`.
 */
export interface RosterStore {
  /** Sorted by guild rank, then name. */
  listEntries(guildId: string): Promise<RosterEntry[]>;
  getEntryBySlug(guildId: string, slug: string): Promise<RosterEntry | null>;
  insertEntry(entry: Omit<RosterEntry, 'id'>): Promise<RosterEntry>;
  updateEntry(
    guildId: string,
    entryId: string,
    patch: Partial<Omit<RosterEntry, 'id' | 'guildId' | 'blizzardId'>>,
  ): Promise<RosterEntry>;
  /** Deletes the entry and its recipes. */
  deleteEntry(guildId: string, entryId: string): Promise<void>;
  /** Every entry's recipes, for `armory-recipe-search`; entries with none are left out. */
  listRecipes(guildId: string): Promise<RosterRecipes[]>;
  /** Replaces one entry's recipes. */
  setRecipes(guildId: string, entryId: string, recipes: RosterRecipe[]): Promise<void>;
}

/**
 * Fetches Blizzard's guild roster and enriches a batch outside the transaction (apps/api), then
 * calls `armory-guild-roster-record`.
 */
export interface RosterEffects {
  sync(guildId: string): Promise<void>;
}

/** The recipe catalog port: one row per profession, wired to the `professionCatalog` table. */
export interface CatalogStore {
  /** Sorted by profession name. */
  listCatalog(guildId: string): Promise<ProfessionCatalog[]>;
  /** Inserts or replaces one profession's catalog. */
  putCatalog(catalog: Omit<ProfessionCatalog, 'id'>): Promise<void>;
  /** Every recipe with details, the item it makes and its quality: small, for lists and the sync. */
  listRecipeItems(guildId: string): Promise<({ recipeId: number } & RecipeItem)[]>;
  getRecipeDetail(guildId: string, recipeId: number): Promise<RecipeDetail | null>;
  /** Inserts or replaces each recipe's details. */
  putRecipeDetails(details: Omit<RecipeDetail, 'id'>[]): Promise<void>;
}

/** Reads Blizzard's profession catalog outside the transaction (apps/api), then records it. */
export interface CatalogEffects {
  sync(guildId: string): Promise<void>;
}

/** Keys are prefixed so they never collide with another module's deps in apps/api. */
export interface ArmoryDeps {
  armory: ArmoryStore;
  /** The deployment's game; specs and roles are read in it. Default `forever`. */
  gameFlavor?: GameFlavor;
  /**
   * Retail only: the guild's home realm slug (`terenas`), for characters registered without a
   * realm. Unset on WoW: Forever, which has no realms.
   */
  guildRealm?: string;
  armoryCharacters: ArmoryCharacters;
  /** Optional: hosts supporting `armory-battlenet-add` wire identity's `character-add`. */
  armoryCharacterAdd?: ArmoryCharacterAdd;
  /** Optional: hosts supporting `roster-rank-audit` wire identity's synced members (#353). */
  armoryMembers?: ArmoryMembers;
  armoryEffects: ArmoryEffects;
  armoryRoster: RosterStore;
  armoryRosterEffects: RosterEffects;
  armoryCatalog: CatalogStore;
  armoryCatalogEffects: CatalogEffects;
  armoryBattleNet: BattleNetStore;
  armoryBattleNetAuth: ArmoryBattleNetAuth;
}

export const command = commandsFor<ArmoryDeps>();
