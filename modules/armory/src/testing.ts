import type {
  ArmoryLink,
  BattleNetLink,
  BattleNetPending,
  BattleNetRefusal,
  ProfessionCatalog,
  RecipeDetail,
  RosterEntry,
  RosterRecipe,
} from './contract';
import type {
  ArmoryBattleNetAuth,
  ArmoryCharacter,
  ArmoryCharacterAdd,
  ArmoryDeps,
  ArmoryMember,
  ArmoryNewCharacter,
  ArmoryStore,
  BattleNetStore,
  CatalogStore,
  RosterStore,
} from './store';

/** Code-point order, like the component's `by_guild_name` index (not the locale's). */
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byName = (a: ArmoryLink, b: ArmoryLink) =>
  compare(a.name, b.name) || compare(a.surname, b.surname);

/** In-memory ArmoryStore for tests and local agents. Same behavior contract as the component. */
export function createMemoryArmoryStore(): ArmoryStore & { links: Map<string, ArmoryLink> } {
  const links = new Map<string, ArmoryLink>();
  let seq = 0;
  const find = (guildId: string, match: (l: ArmoryLink) => boolean) =>
    [...links.values()].find((l) => l.guildId === guildId && match(l)) ?? null;
  return {
    links,
    async listLinks(guildId) {
      return [...links.values()].filter((l) => l.guildId === guildId).sort(byName);
    },
    async getLink(guildId, linkId) {
      return find(guildId, (l) => l.id === linkId);
    },
    async getLinkByCharacter(guildId, characterId) {
      return find(guildId, (l) => l.characterId === characterId);
    },
    async getLinkBySlug(guildId, slug) {
      return find(guildId, (l) => l.slug === slug);
    },
    async insertLink(input) {
      const link = { ...input, id: `armory_${++seq}` };
      links.set(link.id, link);
      return link;
    },
    async updateLink(guildId, linkId, patch) {
      const link = find(guildId, (l) => l.id === linkId);
      if (!link) throw new Error(`No armory link ${linkId}`);
      const updated = { ...link, ...patch };
      links.set(linkId, updated);
      return updated;
    },
    async deleteLink(guildId, linkId) {
      if (find(guildId, (l) => l.id === linkId)) links.delete(linkId);
    },
  };
}

const byRank = (a: RosterEntry, b: RosterEntry) =>
  a.guildRank - b.guildRank || compare(a.name, b.name);

/** In-memory RosterStore for tests. Same behavior contract as the component. */
export function createMemoryRosterStore(): RosterStore & {
  entries: Map<string, RosterEntry>;
  /** Recipes by entry id. */
  recipes: Map<string, { guildId: string; recipes: RosterRecipe[] }>;
} {
  const entries = new Map<string, RosterEntry>();
  const recipes = new Map<string, { guildId: string; recipes: RosterRecipe[] }>();
  let seq = 0;
  return {
    entries,
    recipes,
    async listEntries(guildId) {
      return [...entries.values()].filter((e) => e.guildId === guildId).sort(byRank);
    },
    async getEntryBySlug(guildId, slug) {
      return [...entries.values()].find((e) => e.guildId === guildId && e.slug === slug) ?? null;
    },
    async insertEntry(input) {
      const entry: RosterEntry = {
        ...input,
        preferredRole: input.preferredRole ?? null,
        alsoRoles: input.alsoRoles ?? [],
        id: `roster_${++seq}`,
      };
      entries.set(entry.id, entry);
      return entry;
    },
    async updateEntry(guildId, entryId, patch) {
      const entry = entries.get(entryId);
      if (!entry || entry.guildId !== guildId) throw new Error(`No roster entry ${entryId}`);
      const updated = { ...entry, ...patch };
      entries.set(entryId, updated);
      return updated;
    },
    async deleteEntry(guildId, entryId) {
      const entry = entries.get(entryId);
      if (entry && entry.guildId === guildId) {
        entries.delete(entryId);
        recipes.delete(entryId);
      }
    },
    async listRecipes(guildId) {
      return [...recipes]
        .filter(([, r]) => r.guildId === guildId && r.recipes.length > 0)
        .map(([entryId, r]) => ({ entryId, recipes: r.recipes }));
    },
    async setRecipes(guildId, entryId, list) {
      const entry = entries.get(entryId);
      if (!entry || entry.guildId !== guildId) throw new Error(`No roster entry ${entryId}`);
      recipes.set(entryId, { guildId, recipes: [...list] });
    },
  };
}

/** In-memory CatalogStore for tests. One row per guild and profession, like the component. */
export function createMemoryCatalogStore(): CatalogStore & {
  rows: ProfessionCatalog[];
  details: RecipeDetail[];
} {
  const rows: ProfessionCatalog[] = [];
  const details: RecipeDetail[] = [];
  let seq = 0;
  return {
    rows,
    details,
    async listRecipeItems(guildId) {
      return details
        .filter((d) => d.guildId === guildId)
        .map(({ recipeId, itemId, quality, iconUrl, summary, itemLevel, reagents }) => ({
          recipeId,
          itemId,
          quality,
          ...(iconUrl === undefined ? {} : { iconUrl }),
          ...(summary === undefined ? {} : { summary }),
          ...(itemLevel === undefined ? {} : { itemLevel }),
          ...(itemId === null ? { materials: reagents.map((r) => r.name) } : {}),
        }));
    },
    async getRecipeDetail(guildId, recipeId) {
      return details.find((d) => d.guildId === guildId && d.recipeId === recipeId) ?? null;
    },
    async putRecipeDetails(list) {
      for (const detail of list) {
        const at = details.findIndex(
          (d) => d.guildId === detail.guildId && d.recipeId === detail.recipeId,
        );
        const row = { ...detail, id: details[at]?.id ?? `detail_${++seq}` };
        if (at >= 0) details[at] = row;
        else details.push(row);
      }
    },
    async listCatalog(guildId) {
      return rows
        .filter((r) => r.guildId === guildId)
        .sort((a, b) => compare(a.profession, b.profession));
    },
    async putCatalog(catalog) {
      const at = rows.findIndex(
        (r) => r.guildId === catalog.guildId && r.profession === catalog.profession,
      );
      if (at >= 0) rows[at] = { ...catalog, id: rows[at]?.id ?? `catalog_${++seq}` };
      else rows.push({ ...catalog, id: `catalog_${++seq}` });
    },
  };
}

/** In-memory BattleNetStore for tests. One row per member, like the component. */
export function createMemoryBattleNetStore(): BattleNetStore & {
  links: Map<string, BattleNetLink>;
  pending: Map<string, BattleNetPending>;
  refusals: Map<string, BattleNetRefusal>;
} {
  const links = new Map<string, BattleNetLink>();
  const pending = new Map<string, BattleNetPending>();
  const refusals = new Map<string, BattleNetRefusal>();
  let seq = 0;
  const key = (guildId: string, memberId: string) => `${guildId}:${memberId}`;
  return {
    links,
    pending,
    refusals,
    async getLink(guildId, memberId) {
      return links.get(key(guildId, memberId)) ?? null;
    },
    async listLinksByAccount(guildId, bnetAccountId) {
      return [...links.values()].filter(
        (l) => l.guildId === guildId && l.bnetAccountId === bnetAccountId,
      );
    },
    async holdPending(input, now) {
      for (const [k, p] of pending) {
        if (p.guildId === input.guildId && p.expiresAt <= now) pending.delete(k);
      }
      pending.set(key(input.guildId, input.claimId), { ...input, id: `pending_${++seq}` });
    },
    async takePending(guildId, claimId) {
      const held = pending.get(key(guildId, claimId)) ?? null;
      pending.delete(key(guildId, claimId));
      return held;
    },
    async putLink(input) {
      const existing = links.get(key(input.guildId, input.memberId));
      const link = { ...input, id: existing?.id ?? `bnet_${++seq}` };
      links.set(key(input.guildId, input.memberId), link);
      return link;
    },
    async deleteLink(guildId, memberId) {
      links.delete(key(guildId, memberId));
    },
    // The component also deletes each refusal when it expires (a scheduled purge); here the
    // sweep on write and the expiry check on read stand in for it.
    async putRefusal(input, now) {
      for (const [k, r] of refusals) {
        if (r.guildId === input.guildId && r.expiresAt <= now) refusals.delete(k);
      }
      const existing = refusals.get(key(input.guildId, input.memberId));
      refusals.set(key(input.guildId, input.memberId), {
        ...input,
        id: existing?.id ?? `refusal_${++seq}`,
      });
    },
    async getRefusal(guildId, memberId, now) {
      const refusal = refusals.get(key(guildId, memberId));
      return refusal && refusal.expiresAt > now ? refusal : null;
    },
    async deleteRefusal(guildId, memberId) {
      refusals.delete(key(guildId, memberId));
    },
  };
}

/** A fake Battle.net auth port for tests: always configured, a predictable URL. */
export function createMemoryBattleNetAuth(): ArmoryBattleNetAuth & {
  calls: { guildId: string; memberId: string }[];
} {
  const calls: { guildId: string; memberId: string }[] = [];
  return {
    calls,
    async authorizeUrl(guildId, memberId) {
      calls.push({ guildId, memberId });
      return { ok: true, url: `https://oauth.battle.net/authorize?state=${guildId}.${memberId}` };
    },
  };
}

export interface MemoryArmoryDeps extends ArmoryDeps {
  armory: ReturnType<typeof createMemoryArmoryStore>;
  armoryRoster: ReturnType<typeof createMemoryRosterStore>;
  armoryCatalog: ReturnType<typeof createMemoryCatalogStore>;
  armoryBattleNet: ReturnType<typeof createMemoryBattleNetStore>;
  armoryBattleNetAuth: ReturnType<typeof createMemoryBattleNetAuth>;
  /** Registered characters by guild; tests add and remove them. */
  characters: Map<string, ArmoryCharacter[]>;
  /** Synced Discord members by guild; tests add and remove them (#353). */
  auditMembers: Map<string, ArmoryMember[]>;
  /** Every fetch asked for, in order. */
  fetches: { guildId: string; linkIds: string[] }[];
  /** Every roster sync asked for, in order. */
  rosterSyncs: string[];
  /** Every catalog sync asked for, in order. */
  catalogSyncs: string[];
  armoryCharacterAdd: ArmoryCharacterAdd;
  /** Every character `armoryCharacterAdd` registered, with the class and spec it was given. */
  added: (ArmoryNewCharacter & { id: string; memberId: string })[];
}

export function createMemoryArmoryDeps(): MemoryArmoryDeps {
  const characters = new Map<string, ArmoryCharacter[]>();
  const auditMembers = new Map<string, ArmoryMember[]>();
  const fetches: MemoryArmoryDeps['fetches'] = [];
  const rosterSyncs: MemoryArmoryDeps['rosterSyncs'] = [];
  const catalogSyncs: MemoryArmoryDeps['catalogSyncs'] = [];
  const added: MemoryArmoryDeps['added'] = [];
  return {
    added,
    // Like identity's character-add, just enough: a guild-wide unique name (and realm, on
    // retail), the caller's own.
    armoryCharacterAdd: {
      async add(caller, input) {
        const list = characters.get(caller.guildId) ?? [];
        if (!caller.memberId) return { ok: false, code: 'NOT_SIGNED_IN', message: 'No member' };
        const same = (c: ArmoryCharacter) =>
          c.name.toLowerCase() === input.name.toLowerCase() && c.realm === input.realm;
        if (list.some(same)) {
          return {
            ok: false,
            code: 'CHARACTER_NAME_TAKEN',
            message: `${input.name} is already registered`,
            suggestion: 'Pick another name',
          };
        }
        const character = {
          id: `c-added-${added.length + 1}`,
          memberId: caller.memberId,
          name: input.name,
          class: input.class,
          ...(input.realm ? { realm: input.realm } : {}),
        };
        characters.set(caller.guildId, [...list, character]);
        added.push({ ...input, id: character.id, memberId: caller.memberId });
        return { ok: true, character };
      },
    },
    armory: createMemoryArmoryStore(),
    armoryRoster: createMemoryRosterStore(),
    armoryCatalog: createMemoryCatalogStore(),
    armoryBattleNet: createMemoryBattleNetStore(),
    armoryBattleNetAuth: createMemoryBattleNetAuth(),
    characters,
    auditMembers,
    fetches,
    rosterSyncs,
    catalogSyncs,
    armoryCatalogEffects: {
      async sync(guildId) {
        catalogSyncs.push(guildId);
      },
    },
    armoryCharacters: {
      async getCharacter(guildId, characterId) {
        return (characters.get(guildId) ?? []).find((c) => c.id === characterId) ?? null;
      },
      async listCharacters(guildId) {
        return [...(characters.get(guildId) ?? [])];
      },
    },
    armoryMembers: {
      async listMembers(guildId) {
        return [...(auditMembers.get(guildId) ?? [])];
      },
    },
    armoryEffects: {
      async fetch(guildId, linkIds) {
        fetches.push({ guildId, linkIds: [...linkIds] });
      },
    },
    armoryRosterEffects: {
      async sync(guildId) {
        rosterSyncs.push(guildId);
      },
    },
  };
}
