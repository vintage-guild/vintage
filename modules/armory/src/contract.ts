// Public surface of the armory module. Other modules import only this file.
//
// A member links one of their registered characters (identity) to its armory entry. On WoW:
// Forever, by the character's surname: Forever has no realms, and `{name}-{surname}` is how
// Blizzard's profile API finds a character. On retail, by its realm (`realm`, a slug), with
// `surname` left empty; the slug is then `{name}-{realm}`. Vintage then keeps what the armory says about it
// (level, item level, gear, portrait) and refreshes it in the background. The armory is public
// data: a link says which armory character a member says is theirs, not proof that it is.

/** What Vintage last heard from the armory for a link. */
export const ARMORY_STATUSES = ['pending', 'found', 'not-found', 'error'] as const;
export type ArmoryStatus = (typeof ARMORY_STATUSES)[number];

/** The armory's profile of a character, trimmed to what Vintage shows. */
export interface ArmoryProfile {
  /** Blizzard's character id; stays the same through a rename. */
  blizzardId: number;
  name: string;
  surname: string;
  /** Retail's realm slug reported by the profile (`area-52`); absent on Forever. */
  realm?: string;
  level: number;
  className: string | null;
  raceName: string | null;
  /** `ALLIANCE` or `HORDE`. */
  faction: string | null;
  guildName: string | null;
  guildSlug: string | null;
  /**
   * The talent tree with the most points in the active group (Forever's profile has no
   * `active_spec`; `/specializations` has the trees). The registered spec stays the source for
   * raid roles; this is what the armory says.
   */
  activeSpec: string | null;
  equippedItemLevel: number | null;
  averageItemLevel: number | null;
  /** Epoch ms. */
  lastLoginAt: number | null;
}

/** One equipped item. */
export interface ArmoryItem {
  /** Blizzard's slot type: `HEAD`, `MAIN_HAND`, … */
  slot: string;
  itemId: number;
  name: string | null;
  /** Blizzard's quality type, lowercased: `epic`, `rare`, … */
  quality: string | null;
  itemLevel: number | null;
}

/** A registered character linked to its armory entry. */
export interface ArmoryLink {
  id: string;
  guildId: string;
  /** Identity's character id. */
  characterId: string;
  /** The armory first name when it was linked: the registered name without its last name. */
  name: string;
  /** Forever's last name; empty on retail. */
  surname: string;
  /** Retail's realm slug (`terenas`); absent on Forever. */
  realm?: string;
  /** `{name}-{surname}` (retail `{name}-{realm}`), lowercased: unique per guild. */
  slug: string;
  status: ArmoryStatus;
  /** The last profile the armory gave. Kept through later errors and misses. */
  profile: ArmoryProfile | null;
  equipment: ArmoryItem[];
  avatarUrl: string | null;
  /** The armory's class differs from the registered one: likely the wrong surname. */
  classMismatch: boolean;
  /** Why the last check failed, when it did. */
  error: string | null;
  /** Member who linked it, or the surface for system jobs. */
  linkedBy: string;
  linkedAt: number;
  /** When a fetch was last asked for (link, refresh, or the sweep). */
  requestedAt: number;
  /** When the armory last answered, found or not. */
  checkedAt: number | null;
  /** When the armory last found it. */
  fetchedAt: number | null;
}

/** A link with the owner it has now (identity's character, read when asked). */
export interface ArmoryEntry extends ArmoryLink {
  memberId: string;
  /**
   * This link's slug is one of the member's Forever characters, Battle.net sign-in confirmed
   * (read-time, against `BattleNetLink`): a link is a claim, this says it's also proof.
   */
  verified: boolean;
}

/** What one fetch found, as `armory-record` takes it. */
export type ArmoryFetchResult =
  | {
      status: 'found';
      /** Omitted fields keep their saved values when a secondary request fails. */
      profile: Omit<ArmoryProfile, 'activeSpec'> & { activeSpec?: string | null };
      equipment?: ArmoryItem[];
      avatarUrl?: string | null;
    }
  | { status: 'not-found' }
  | { status: 'error'; error: string };

/** A link is refreshed by the sweep once its last check is this old. */
export const ARMORY_STALE_MS = 12 * 60 * 60 * 1000;

// Battle.net sign-in (#353 follow-up, armory.plan.md): a member proves which Forever characters
// are theirs by signing in to Battle.net once (`wow.profile` scope) instead of just claiming a
// surname. apps/api's OAuth callback holds what it found (`armory-battlenet-hold`) for the member
// who started the sign-in to claim (`armory-battlenet-claim`, #454); the actual Blizzard calls
// never happen in a command, same as the rest of the armory.

/** One character Battle.net confirmed belongs to the signed-in account. */
export interface BattleNetCharacter {
  name: string;
  /** Forever's last name; empty on retail. */
  surname: string;
  /** Retail's realm slug; absent on Forever. */
  realm?: string;
  /** `characterRefSlug`, lowercased: matches `ArmoryLink.slug` and `RosterEntry.slug`. */
  slug: string;
  level: number | null;
  /**
   * Blizzard's class name ("Warrior") and talent spec ("Fury"), read at sign-in so adding the
   * character needs no Blizzard call. Null when the read failed (or a low level has no talents);
   * absent on sign-ins from before they were read.
   */
  className?: string | null;
  activeSpec?: string | null;
}

/** A confirmed character as `armory-battlenet-get` answers it, matched to the member's own. */
export interface BattleNetCharacterView extends BattleNetCharacter {
  /** The member's registered character this is (linked, or registered by full name), or null. */
  characterId: string | null;
  /**
   * When not registered: the member's character with the same first name, no last name, and no
   * armory link ("Bloodfen"), which `armory-battlenet-add` links instead of registering another.
   */
  linkTo: { characterId: string; name: string } | null;
  /** `className` as Vintage's class id (`warrior`), or null when Blizzard didn't say. */
  suggestedClass: string | null;
  /**
   * `activeSpec` as that class's spec id (`fury`): what adding registers as the raid spec
   * unless the member picks another. From talents, so often an off-spec; null when unknown.
   */
  suggestedSpec: string | null;
}

/**
 * A member's Battle.net sign-in: the account and the Forever characters it had at the time.
 * One per member; signing in again replaces it outright (Blizzard gives no refresh token, so a
 * new alt only shows up once the member signs in again).
 */
export interface BattleNetLink {
  id: string;
  guildId: string;
  memberId: string;
  bnetAccountId: number;
  characters: BattleNetCharacter[];
  linkedAt: number;
}

/** A sign-in's result, as `armory-battlenet-record` (system only: seeding and repair) takes it. */
export type BattleNetFetchResult =
  | { status: 'linked'; bnetAccountId: number; characters: BattleNetCharacter[] }
  | { status: 'error'; error: string };

/**
 * A sign-in the OAuth callback holds until the member who started it claims it from the
 * signed-in website (`armory-battlenet-claim`, #454). The callback can't see who's signed in
 * (the site's session isn't a cookie on the API's domain), so it never writes a sign-in itself:
 * a link someone else started and you finished is refused at the claim, not recorded.
 */
export interface BattleNetPending {
  id: string;
  guildId: string;
  /** The member who started the sign-in (from the signed `state`). */
  memberId: string;
  /** Random and single-use; it only ever travels in the redirect back to the site. */
  claimId: string;
  bnetAccountId: number;
  characters: BattleNetCharacter[];
  expiresAt: number;
}

/**
 * A claim refused because its Battle.net account is another member's (`ARMORY_BNET_ACCOUNT_TAKEN`,
 * #461), kept on the claimant for `BNET_REFUSAL_TTL_MS` so an officer can find who holds the
 * account (`armory-battlenet-holder-get`) and release it. Only the account id is kept: never the
 * characters, and never the holder, who is looked up when an officer asks.
 */
export interface BattleNetRefusal {
  id: string;
  guildId: string;
  /** The member whose claim was refused. One row per member: a later refusal replaces it. */
  memberId: string;
  bnetAccountId: number;
  refusedAt: number;
  expiresAt: number;
}

/** The signed OAuth `state` a connect link carries is good for this long. */
export const BNET_STATE_TTL_MS = 10 * 60 * 1000;
/** A held sign-in can be claimed for this long after Blizzard redirects back. */
export const BNET_CLAIM_TTL_MS = 10 * 60 * 1000;
/** A refused claim stays visible to officers this long, then it's deleted (#461). */
export const BNET_REFUSAL_TTL_MS = 72 * 60 * 60 * 1000;
/** A member may ask for a refresh this often per character. */
export const ARMORY_REFRESH_COOLDOWN_MS = 10 * 60 * 1000;
/** Links one sweep asks to refresh, so a run stays well inside Blizzard's rate limit. */
export const ARMORY_SWEEP_BATCH = 25;

// Guild roster: every character currently in the Forever guild's in-game roster (Blizzard's own
// membership, from `guildRoster()`), independent of any member's link. Replaces the officers'
// Google Sheet (docs/features/active/guild-roster).

export const ROSTER_STATUSES = ['pending', 'found', 'error'] as const;
export type RosterStatus = (typeof ROSTER_STATUSES)[number];

/** Raid roles matching `@vintage/wow-data`'s `ROLES` union. */
export const ROSTER_ROLES = ['tank', 'healer', 'melee', 'ranged'] as const;
export type RosterRole = (typeof ROSTER_ROLES)[number];

/** One profession on a roster character, with its spent and max skill points. */
export interface RosterProfession {
  name: string;
  level: number;
  maxLevel: number | null;
}

/** A recipe a roster character knows, from its profession's `known_recipes`. */
export interface RosterRecipe {
  /** Blizzard's recipe id. */
  id: number;
  name: string;
  profession: string;
}

/** A character in the guild's in-game roster, enriched from the armory in the background. */
export interface RosterEntry {
  id: string;
  guildId: string;
  /** Blizzard's character id; stays the same through a rename. */
  blizzardId: number;
  name: string;
  /** Forever's last name; empty on retail. */
  surname: string;
  /** Retail's realm slug: guild members can be on other connected realms. Absent on Forever. */
  realm?: string;
  /** `{name}-{surname}` (retail `{name}-{realm}`), lowercased: unique per guild. */
  slug: string;
  level: number;
  /** Blizzard's native in-game guild rank, 0 = Guild Master. Undocumented: no rank name yet. */
  guildRank: number;
  status: RosterStatus;
  className: string | null;
  raceName: string | null;
  activeSpec: string | null;
  professions: RosterProfession[];
  avatarUrl: string | null;
  /** The character's public armory page. */
  profileUrl: string | null;
  /** Why the last enrichment failed, when it did. */
  error: string | null;
  /** Epoch ms; null until the first enrichment pass. */
  checkedAt: number | null;
  /** Officer-assigned main raid role for unlinked roster entries (preserved across syncs). */
  preferredRole?: RosterRole | null;
  /**
   * Officer-assigned other roles an unlinked roster entry also plays: roles its class can play,
   * never `preferredRole`. Absent or [] when none.
   */
  alsoRoles?: RosterRole[];
}

/**
 * A roster character as `armory-guild-roster` answers it, with the guild member and registered
 * character it belongs to (for recruits and up; null below recruit), plus its declared main role
 * and the other roles it plays (from the matched registered character, else officer-assigned on
 * the entry).
 */
export interface RosterListing extends RosterEntry {
  memberId: string | null;
  characterId: string | null;
  preferredRole: RosterRole | null;
  alsoRoles: RosterRole[];
  /**
   * Its member raids as OnO by Discord role while the character's in-game rank is Guild Master,
   * Officer, or Raider: the roster groups it with OnO raiders.
   */
  raidsAsOno: boolean;
}

/** A roster character who can craft a recipe, with its skill in that profession. */
export interface RecipeCrafter {
  name: string;
  surname: string;
  realm?: string;
  slug: string;
  level: number;
  className: string | null;
  profileUrl: string | null;
  skill: number;
  maxSkill: number | null;
}

/**
 * What a recipe list shows about each recipe. All null until the recipe's details sync.
 */
export interface RecipeItem {
  /** The item it makes, for a Wowhead link; null for an enchant. */
  itemId: number | null;
  /** The item's quality (`uncommon`, `rare`, …), for the name's color. */
  quality: string | null;
  /** The item's icon, or the recipe's own for an enchant, on Blizzard's image server. */
  iconUrl: string | null;
  /** What it does or makes, on one line: "Head, Plate · +18 Strength". */
  summary: string | null;
}

/**
 * A recipe's stored list details; `iconUrl`, `summary` and `itemLevel` are absent on rows older than
 * them. `materials` names the reagents of one that makes no item, for its place in the lists.
 */
export type StoredRecipeItem = { recipeId: number } & Pick<RecipeItem, 'itemId' | 'quality'> &
  Partial<Pick<RecipeItem, 'iconUrl' | 'summary'>> & {
    itemLevel?: number | null;
    materials?: string[];
  };

/** One recipe `armory-recipe-search` found, with everyone on the roster who knows it. */
export interface RecipeMatch extends RecipeItem {
  id: number;
  name: string;
  profession: string;
  crafters: RecipeCrafter[];
}

/** Recipes one search answers at most; a longer list means the query is too broad. */
export const RECIPE_SEARCH_LIMIT = 50;

/** Discord's hard limit for each autocomplete choice's name and value. */
export const RECIPE_FINDER_AUTOCOMPLETE_MAX_LENGTH = 100;
/** Discord's hard limit for choices returned by one autocomplete interaction. */
export const RECIPE_FINDER_AUTOCOMPLETE_MAX_CHOICES = 25;
/** Practical cap on distinct recipes accepted in a single `armory-recipe-find` query. */
export const RECIPE_FINDER_MAX_RECIPES = 10;
/** Maximum length of the raw comma-delimited `recipes` string on submit. */
export const RECIPE_FINDER_MAX_INPUT_LENGTH = 400;

/** One guild crafter able to make a recipe, with Discord member attribution when linked. */
export interface RecipeMaker {
  /** Identity member id when matched to an in-server Discord member, else null. */
  memberId: string | null;
  /** Discord user id for channel mentions when matched to an in-server member, else null. */
  discordId: string | null;
  /** Discord display name when matched to an in-server member, else null. */
  displayName: string | null;
  /** Canonical profession name recorded for this maker. */
  profession: string;
  /** Best profession skill across this maker's characters that know the recipe. */
  skill: number;
  maxSkill: number | null;
  /** In-game roster character name(s) that know the recipe, highest skill first. */
  characters: string[];
}

/** One resolved canonical recipe in `armory-recipe-find`, grouped with its guild makers. */
export interface RecipeFinderMatch {
  name: string;
  recipeIds: number[];
  profession: string;
  makers: RecipeMaker[];
}

/** What `armory-recipe-find` answers (#491). */
export interface RecipeFinderResult {
  profession: string;
  /** True when the guild has catalog or known roster recipes for this profession. */
  hasCatalogData: boolean;
  /** Resolved canonical recipes in requested order, deduplicated. */
  recipes: RecipeFinderMatch[];
  /** Requested recipe names not found in this profession, deduplicated. */
  unknown: string[];
  /** Number of duplicate recipe entries collapsed during normalization. */
  duplicateCount: number;
}

/**
 * Every recipe one roster character knows, kept apart from its `RosterEntry` (hundreds per
 * character) and read only by `armory-recipe-search`.
 */
export interface RosterRecipes {
  /** The `RosterEntry` it belongs to. */
  entryId: string;
  recipes: RosterRecipe[];
}

/**
 * What one roster character's enrichment found, as `armory-guild-roster-record` takes it. A
 * field left out means its request failed (a 429 or a 5xx, say): the record keeps what it had
 * instead of blanking it until the next pass. `null` and `[]` mean Blizzard answered with none.
 */
export type RosterFetchResult =
  | {
      status: 'found';
      className: string | null;
      raceName: string | null;
      activeSpec?: string | null;
      professions?: RosterProfession[];
      recipes?: RosterRecipe[];
      avatarUrl?: string | null;
      profileUrl: string | null;
    }
  | { status: 'error'; error: string };

/** A roster character one sync asks Blizzard's guild roster endpoint about. */
export interface RosterMember {
  blizzardId: number;
  name: string;
  surname: string;
  /** Retail's realm slug; absent on Forever. */
  realm?: string;
  slug: string;
  level: number;
  guildRank: number;
}

/** An entry is re-enriched by the sync once its last check is this old. */
export const ROSTER_STALE_MS = 24 * 60 * 60 * 1000;
/**
 * Serialized bytes one `armory-guild-roster-record` call stays under, well inside Convex's
 * argument limit: 60 characters with hundreds of recipes each can outgrow a single call.
 */
export const ROSTER_RECORD_BYTES = 4_000_000;
/** Roster entries one sync enriches, so a run stays well inside Blizzard's rate limit. */
export const ROSTER_SYNC_BATCH = 60;

// The recipe catalog: every recipe each profession has, from Blizzard's game data (not any
// character), so the website can show recipes nobody in the guild knows yet.

/** One of a profession's recipe categories, as Blizzard groups them ("Weapon Stones"). */
export interface CatalogCategory {
  name: string;
  recipes: { id: number; name: string }[];
}

/** One profession's whole recipe catalog. */
export interface ProfessionCatalog {
  id: string;
  guildId: string;
  /** Blizzard's profession name: `Blacksmithing`, `First Aid`. */
  profession: string;
  professionId: number;
  categories: CatalogCategory[];
  /** Epoch ms of the sync that wrote it. */
  syncedAt: number;
}

/** A profession on the overview: its size, the guild's coverage, and its best crafters. */
export interface ProfessionSummary {
  profession: string;
  /** Recipes in Blizzard's catalog; null until the catalog has synced. */
  recipeCount: number | null;
  /** Catalog recipes someone on the roster knows. */
  knownCount: number;
  /** Roster characters (level 10 and up) with the profession, at any skill. */
  crafterCount: number;
  /** The best three by skill. */
  top: RecipeCrafter[];
}

/** A recipe in a profession's catalog, with everyone on the roster who knows it. */
export interface CatalogRecipe extends RecipeItem {
  id: number;
  name: string;
  /** Best skill first; empty when nobody knows it. */
  crafters: RecipeCrafter[];
}

/** One profession's whole catalog with the guild's knowledge, for its page. */
export interface ProfessionDetail {
  profession: string;
  recipeCount: number;
  knownCount: number;
  categories: { name: string; recipes: CatalogRecipe[] }[];
}

/**
 * Blizzard lists a profession's skill itself among a character's known recipes, once per rank
 * ("Fishing", "Mining"). Not something to craft, so every list leaves it out. What Forever's
 * gathering skills do make (Fish Bowl, Camp Chair, Incense Candle) stays.
 */
export const isSkillRank = (recipe: { name: string }, profession: string) =>
  recipe.name.trim().toLowerCase() === profession.trim().toLowerCase();

/**
 * What a recipe makes and takes, from Blizzard's `/recipe/{id}` and the crafted item's
 * `/item/{id}`, for the website's tooltip. For an enchant or a tinker, which make no item, `lines`
 * is what it does. Blizzard doesn't say where a recipe is learned; the
 * website links the item on Wowhead for that.
 */
export interface RecipeDetail {
  id: string;
  guildId: string;
  recipeId: number;
  itemId: number | null;
  itemName: string | null;
  /** Blizzard's quality type, lowercased: `epic`, `rare`, … */
  quality: string | null;
  /** How many one craft makes. */
  quantity: number;
  /** Tooltip lines in Blizzard's own words; a tab puts the rest on the right, a leading `~` is
   *  effect text. */
  lines: string[];
  reagents: { name: string; quantity: number }[];
  /** This and the two below are absent on a row synced before 2026-12-31, until the next sync. */
  itemLevel?: number | null;
  iconUrl?: string | null;
  summary?: string | null;
  syncedAt: number;
}

/** A recipe on a character's list. */
export interface RecipeRef extends RecipeItem {
  id: number;
  name: string;
}

/** One roster character's crafting: each profession's known and missing catalog recipes. */
export interface CharacterRecipes {
  name: string;
  surname: string;
  realm?: string;
  slug: string;
  level: number;
  className: string | null;
  profileUrl: string | null;
  professions: {
    profession: string;
    skill: number;
    maxSkill: number | null;
    /** Highest level first; includes recipes it knows that the catalog lacks. */
    known: RecipeRef[];
    /** Catalog recipes it doesn't know, highest level first. */
    missing: RecipeRef[];
  }[];
}

/** Recipe details one daily sync fetches at most (three Blizzard calls each), so a run stays short. */
export const RECIPE_DETAIL_SYNC_LIMIT = 2500;
/** Recipe details one record call carries. */
export const RECIPE_DETAIL_BATCH = 50;

/** Blizzard's in-game guild rank indices as Vintage names them (0 = GM). */
export const IN_GAME_RANK_NAMES: Readonly<Record<number, string>> = {
  0: 'Guild Master',
  1: 'Officer',
  2: 'Officer Alt',
  3: 'Raider',
  4: 'OnO Raider',
  5: 'Flex Raider',
  6: 'Recruit',
  7: 'Members & Alts',
};

export const ROSTER_AUDIT_SECTIONS = ['mismatches', 'unlinked', 'departed', 'all'] as const;
export type RosterAuditSection = (typeof ROSTER_AUDIT_SECTIONS)[number];

/** One Discord member whose Discord rank differs from their highest in-game character's rank. */
export interface RosterAuditMismatch {
  memberId: string;
  discordId: string;
  displayName: string;
  discordRank: string | null;
  expectedRank: string;
  characterName: string;
  inGameRank: number;
  inGameRankName: string;
}

/** One active Discord member with a guild role who has no matched character on the in-game roster. */
export interface RosterAuditMissingInGame {
  memberId: string;
  discordId: string;
  displayName: string;
  discordRank: string;
  registeredCharacters: string[];
}

/** One in-game roster character not matched to any Discord member. */
export interface RosterAuditUnlinkedCharacter {
  name: string;
  surname: string;
  slug: string;
  level: number;
  inGameRank: number;
  inGameRankName: string;
}

/** One member who left Discord (`inServer: false`) but still has character(s) in-game. */
export interface RosterAuditLeftDiscord {
  memberId: string;
  discordId: string;
  displayName: string;
  characters: string[];
}

export interface RosterAuditSummary {
  discordMembersChecked: number;
  inGameCharacters: number;
  matchedMembers: number;
  mismatches: number;
  discordWithoutInGame: number;
  inGameWithoutDiscord: number;
  leftDiscordStillInGame: number;
}

/** What `roster-rank-audit` answers (#353). */
export interface RosterRankAudit {
  section: RosterAuditSection;
  summary: RosterAuditSummary;
  mismatches: RosterAuditMismatch[];
  discordWithoutInGame: RosterAuditMissingInGame[];
  inGameWithoutDiscord: RosterAuditUnlinkedCharacter[];
  leftDiscordStillInGame: RosterAuditLeftDiscord[];
}
