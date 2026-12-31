import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

const nullableString = v.union(v.string(), v.null());
const nullableNumber = v.union(v.number(), v.null());

export const status = v.union(
  v.literal('pending'),
  v.literal('found'),
  v.literal('not-found'),
  v.literal('error'),
);

export const profile = v.object({
  blizzardId: v.number(),
  name: v.string(),
  surname: v.string(),
  realm: v.optional(v.string()),
  level: v.number(),
  className: nullableString,
  raceName: nullableString,
  faction: nullableString,
  guildName: nullableString,
  guildSlug: nullableString,
  activeSpec: nullableString,
  equippedItemLevel: nullableNumber,
  averageItemLevel: nullableNumber,
  lastLoginAt: nullableNumber,
});

export const item = v.object({
  slot: v.string(),
  itemId: v.number(),
  name: nullableString,
  quality: nullableString,
  itemLevel: nullableNumber,
});

/**
 * Retail's realm slug, next to `surname` (empty on retail). Optional: WoW: Forever rows have
 * none, so every existing row stays valid without a backfill.
 */
const realm = v.optional(v.string());

/** Every field but the link's id, guild, and character: what an update may change. */
export const linkPatchFields = {
  name: v.string(),
  surname: v.string(),
  realm,
  slug: v.string(),
  status,
  profile: v.union(profile, v.null()),
  equipment: v.array(item),
  avatarUrl: nullableString,
  classMismatch: v.boolean(),
  error: nullableString,
  linkedBy: v.string(),
  linkedAt: v.number(),
  requestedAt: v.number(),
  checkedAt: nullableNumber,
  fetchedAt: nullableNumber,
};

export const linkFields = {
  guildId: v.string(),
  characterId: v.string(),
  ...linkPatchFields,
};

export const rosterStatus = v.union(v.literal('pending'), v.literal('found'), v.literal('error'));

export const rosterProfession = v.object({
  name: v.string(),
  level: v.number(),
  maxLevel: nullableNumber,
});

export const rosterRecipe = v.object({
  id: v.number(),
  name: v.string(),
  profession: v.string(),
});

const rosterRole = v.union(
  v.literal('tank'),
  v.literal('healer'),
  v.literal('melee'),
  v.literal('ranged'),
);
const nullableRosterRole = v.union(rosterRole, v.null());

/** Every field but the entry's id, guild, and blizzardId: what an update may change. */
export const rosterEntryPatchFields = {
  name: v.string(),
  surname: v.string(),
  realm,
  slug: v.string(),
  level: v.number(),
  guildRank: v.number(),
  status: rosterStatus,
  className: nullableString,
  raceName: nullableString,
  activeSpec: nullableString,
  professions: v.array(rosterProfession),
  avatarUrl: nullableString,
  profileUrl: nullableString,
  error: nullableString,
  checkedAt: nullableNumber,
  // Officer-assigned roles for unlinked roster entries; optional so existing rows stay valid.
  preferredRole: v.optional(nullableRosterRole),
  alsoRoles: v.optional(v.array(rosterRole)),
};

export const rosterEntryFields = {
  guildId: v.string(),
  blizzardId: v.number(),
  ...rosterEntryPatchFields,
};

export const catalogFields = {
  guildId: v.string(),
  profession: v.string(),
  professionId: v.number(),
  categories: v.array(
    v.object({
      name: v.string(),
      recipes: v.array(v.object({ id: v.number(), name: v.string() })),
    }),
  ),
  syncedAt: v.number(),
};

export const battleNetCharacter = v.object({
  name: v.string(),
  surname: v.string(),
  realm,
  slug: v.string(),
  level: nullableNumber,
  className: v.optional(nullableString),
  activeSpec: v.optional(nullableString),
});

export const battleNetLinkFields = {
  guildId: v.string(),
  memberId: v.string(),
  bnetAccountId: v.number(),
  characters: v.array(battleNetCharacter),
  linkedAt: v.number(),
};

/** A sign-in the OAuth callback holds until its member claims it (#454). */
export const battleNetPendingFields = {
  guildId: v.string(),
  memberId: v.string(),
  claimId: v.string(),
  bnetAccountId: v.number(),
  characters: v.array(battleNetCharacter),
  expiresAt: v.number(),
};

/**
 * A claim refused because its account is another member's (#461): the account id only, never
 * the characters or the holder. Deleted when it expires (`BNET_REFUSAL_TTL_MS`).
 */
export const battleNetRefusalFields = {
  guildId: v.string(),
  memberId: v.string(),
  bnetAccountId: v.number(),
  refusedAt: v.number(),
  expiresAt: v.number(),
};

export const recipeDetailFields = {
  guildId: v.string(),
  recipeId: v.number(),
  itemId: nullableNumber,
  itemName: nullableString,
  quality: nullableString,
  quantity: v.number(),
  lines: v.array(v.string()),
  reagents: v.array(v.object({ name: v.string(), quantity: v.number() })),
  // Absent on rows from before 2026-12-31; the next catalog sync fills them in.
  itemLevel: v.optional(nullableNumber),
  iconUrl: v.optional(nullableString),
  summary: v.optional(nullableString),
  syncedAt: v.number(),
};

// Every table carries guildId and is read through a guild-scoped index.
export default defineSchema({
  links: defineTable(linkFields)
    .index('by_guild_name', ['guildId', 'name', 'surname'])
    .index('by_guild_character', ['guildId', 'characterId'])
    .index('by_guild_slug', ['guildId', 'slug']),
  rosterEntries: defineTable({
    ...rosterEntryFields,
    // Legacy single officer-assigned off-role from #301, read as `alsoRoles` until the row's
    // roles are next set. Drop once no row has it.
    secondaryRole: v.optional(nullableRosterRole),
  })
    .index('by_guild_slug', ['guildId', 'slug'])
    .index('by_guild_rank', ['guildId', 'guildRank']),
  /** One row per roster entry that knows recipes; read only by the recipe search. */
  rosterRecipes: defineTable({
    guildId: v.string(),
    entryId: v.id('rosterEntries'),
    recipes: v.array(rosterRecipe),
  }).index('by_guild_entry', ['guildId', 'entryId']),
  /** One row per recipe: what it makes and takes, for the website's tooltip. */
  recipeDetails: defineTable(recipeDetailFields).index('by_guild_recipe', ['guildId', 'recipeId']),
  /** One row per profession: Blizzard's whole recipe catalog for it, replaced by each sync. */
  professionCatalog: defineTable(catalogFields).index('by_guild_profession', [
    'guildId',
    'profession',
  ]),
  /** One row per member who has signed in to Battle.net; replaced outright on each sign-in. */
  battleNetLinks: defineTable(battleNetLinkFields)
    .index('by_guild_member', ['guildId', 'memberId'])
    .index('by_guild_account', ['guildId', 'bnetAccountId']),
  /** Sign-ins waiting for the member who started them to claim them; single-use, short-lived. */
  battleNetPending: defineTable(battleNetPendingFields)
    .index('by_guild_claim', ['guildId', 'claimId'])
    .index('by_guild_expires', ['guildId', 'expiresAt']),
  /** Refused claims officers can look up (#461); one per member, deleted when they expire. */
  battleNetRefusals: defineTable(battleNetRefusalFields)
    .index('by_guild_member', ['guildId', 'memberId'])
    .index('by_guild_expires', ['guildId', 'expiresAt']),
});
