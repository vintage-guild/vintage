// Adapters from module ports to Convex: each module's store calls its own component.
// Commands never see Convex; they get these through `deps` (PLAN §3.3).

import type { AgentDeps, AgentStore } from '@vintage/agent/commands';
import {
  type AgentConfig,
  type AgentConfirmation,
  type AgentDelivery,
  type AgentRun,
  defaultAgentConfig,
} from '@vintage/agent/contract';
import type { ApplicationsDeps, ApplicationsStore } from '@vintage/applications/commands';
import {
  type Application,
  type ApplicationsConfig,
  defaultApplicationsConfig,
} from '@vintage/applications/contract';
import type {
  ArmoryBattleNetAuth,
  ArmoryDeps,
  ArmoryStore,
  BattleNetStore,
  CatalogStore,
  RosterStore,
} from '@vintage/armory/commands';
import type { ProfessionCatalog, RosterListing } from '@vintage/armory/contract';
import type { CoordinatorDeps, CoordinatorStore } from '@vintage/coordinator/commands';
import { type CoordinatorConfig, defaultConfig } from '@vintage/coordinator/contract';
import type { Caller, CommandResult } from '@vintage/guild-kit';
import type { IdentityDeps, IdentityStore } from '@vintage/identity/commands';
import type { Character, GuildRank, Member, RoleRankMap } from '@vintage/identity/contract';
import { type InsightsDeps, type InsightsStore, ownersByName } from '@vintage/insights/commands';
import type { InsightFinding, InsightRun } from '@vintage/insights/contract';
import type { LogsDeps, LogsStore } from '@vintage/logs/commands';
import type { LogReport } from '@vintage/logs/contract';
import type { LootDeps, LootStore } from '@vintage/loot/commands';
import type { LootItemDetails } from '@vintage/loot/contract';
import type { PollsDeps, PollsEventSink, PollsStore } from '@vintage/polls/commands';
import type { Poll } from '@vintage/polls/contract';
import type { ProgressDeps, ProgressStore } from '@vintage/progress/commands';
import type { KillRecorded } from '@vintage/progress/contract';
import type { RaidsDeps, RaidsEventSink, RaidsStore } from '@vintage/raids/commands';
import { professionsByCharacterFrom, type Signup } from '@vintage/raids/contract';
import type { SiteDeps, SiteStore } from '@vintage/site/commands';
import {
  createWishlistReader,
  type WishlistDeps,
  type WishlistStore,
} from '@vintage/wishlist/commands';
import type { GearList } from '@vintage/wishlist/contract';
import type { WowClass } from '@vintage/wow-data';
import {
  type GenericMutationCtx,
  type GenericQueryCtx,
  makeFunctionReference,
} from 'convex/server';
import { battleNetAuthEnv, buildAuthorizeUrl } from '../src/battlenet-oauth';
import { gameFlavor, guildRealm } from '../src/game-flavor';
import { createLootPeople, createLootRaidReader } from '../src/loot-raids';
import { createTickSource } from '../src/tick-source';
import { components } from './_generated/api';
import type { DataModel } from './_generated/dataModel';

type QueryCtx = GenericQueryCtx<DataModel>;
type MutationCtx = GenericMutationCtx<DataModel>;
type Ctx = QueryCtx | MutationCtx;

const identity = components.identity;

function writable(ctx: Ctx): MutationCtx {
  if (!('runMutation' in ctx)) {
    throw new Error(
      'This command changes data and must run through the `run` mutation, not `read`',
    );
  }
  return ctx;
}

// Component rows store class as a plain string; the module's commands only ever write valid classes.
const asCharacter = (row: Omit<Character, 'class'> & { class: string }): Character => ({
  ...row,
  class: row.class as WowClass,
});
const asMember = (row: Member): Member => row;

export function identityStore(ctx: Ctx): IdentityStore {
  return {
    getMember: async (guildId, memberId) => {
      const row = await ctx.runQuery(identity.members.get, { guildId, memberId });
      return row && asMember(row);
    },
    getMembers: async (guildId, memberIds) => {
      const ids = [...new Set(memberIds)];
      if (ids.length === 0) return [];
      return (await ctx.runQuery(identity.members.getMany, { guildId, memberIds: ids })).map(
        asMember,
      );
    },
    getMemberByDiscordId: async (guildId, discordId) => {
      const row = await ctx.runQuery(identity.members.byDiscordId, { guildId, discordId });
      return row && asMember(row);
    },
    listMembers: async (guildId) =>
      (await ctx.runQuery(identity.members.list, { guildId })).map(asMember),
    upsertMember: async (member) =>
      asMember(await writable(ctx).runMutation(identity.members.upsert, member)),
    setPrefs: async (guildId, memberId, prefs) =>
      asMember(
        await writable(ctx).runMutation(identity.members.setPrefs, { guildId, memberId, prefs }),
      ),

    listCharacters: async (guildId, filter = {}) =>
      (await ctx.runQuery(identity.characters.list, { guildId, ...filter })).map(asCharacter),
    getCharacter: async (guildId, characterId) => {
      const row = await ctx.runQuery(identity.characters.get, { guildId, characterId });
      return row && asCharacter(row);
    },
    insertCharacter: async (character) =>
      asCharacter(await writable(ctx).runMutation(identity.characters.insert, character)),
    updateCharacter: async (guildId, characterId, patch) =>
      asCharacter(
        await writable(ctx).runMutation(identity.characters.update, {
          guildId,
          characterId,
          patch,
        }),
      ),
    deleteCharacter: async (guildId, characterId) => {
      await writable(ctx).runMutation(identity.characters.remove, { guildId, characterId });
    },

    getRoleRankMap: async (guildId) =>
      asRoleRankMap(await ctx.runQuery(identity.roleRanks.list, { guildId })),
    setRoleRankMap: async (guildId, map) =>
      asRoleRankMap(
        await writable(ctx).runMutation(identity.roleRanks.replace, {
          guildId,
          entries: Object.entries(map).map(([discordRoleId, rank]) => ({ discordRoleId, rank })),
        }),
      ),
  };
}

// The component stores one row per role (Discord ids as values, not object keys).
const asRoleRankMap = (entries: { discordRoleId: string; rank: GuildRank }[]): RoleRankMap =>
  Object.fromEntries(entries.map((e) => [e.discordRoleId, e.rank]));

// Referenced by name to avoid a type cycle with the generated api (as applicationAction is).
const syncSignIn = makeFunctionReference<'action', { discordId: string }>('auth:syncSignIn');
const syncAllMembers = makeFunctionReference<'action', Record<string, never>>(
  'roleSync:syncAllMembers',
);
/** Lock ceiling for a manual role sync so a crashed action never wedges future requests (#243). */
const ROLE_SYNC_LOCK_MS = 2 * 60_000;

export function identityDeps(ctx: Ctx): IdentityDeps {
  return {
    identity: identityStore(ctx),
    // member-refresh: the same read-and-sync a sign-in runs, now (#145).
    memberRefresh: {
      request: async (_guildId, discordId) => {
        await writable(ctx).scheduler.runAfter(0, syncSignIn, { discordId });
      },
    },
    // member-sync-request: schedule roleSync.syncAllMembers once while not already in flight (#243).
    roleSync: {
      request: async (guildId, now) => {
        const m = writable(ctx);
        const existing = await m.db
          .query('roleSyncRequests')
          .withIndex('by_guild', (q) => q.eq('guildId', guildId))
          .first();
        if (existing && existing.expiresAt > now) return 'pending';
        const expiresAt = now + ROLE_SYNC_LOCK_MS;
        if (existing) {
          await m.db.patch(existing._id, { requestedAt: now, expiresAt });
        } else {
          await m.db.insert('roleSyncRequests', { guildId, requestedAt: now, expiresAt });
        }
        await m.scheduler.runAfter(0, syncAllMembers, {});
        return 'scheduled';
      },
    },
  };
}

const raids = components.raids;

// Like characters, signup rows store class as a plain string.
const asSignup = (row: Omit<Signup, 'class'> & { class: string }): Signup => ({
  ...row,
  class: row.class as WowClass,
});

export function raidsStore(ctx: Ctx): RaidsStore {
  return {
    listSchedules: (guildId) => ctx.runQuery(raids.schedules.list, { guildId }),
    getSchedule: (guildId, scheduleId) =>
      ctx.runQuery(raids.schedules.get, { guildId, scheduleId }),
    insertSchedule: (schedule) => writable(ctx).runMutation(raids.schedules.insert, schedule),
    updateSchedule: (guildId, scheduleId, patch) =>
      writable(ctx).runMutation(raids.schedules.update, { guildId, scheduleId, patch }),
    deleteSchedule: (guildId, scheduleId) =>
      writable(ctx).runMutation(raids.schedules.remove, { guildId, scheduleId }),

    listEvents: (guildId, filter = {}) =>
      ctx.runQuery(raids.raidEvents.list, { guildId, ...filter }),
    getEvent: (guildId, eventId) => ctx.runQuery(raids.raidEvents.get, { guildId, eventId }),
    getEvents: async (guildId, eventIds) => {
      const ids = [...new Set(eventIds)];
      if (ids.length === 0) return [];
      return ctx.runQuery(raids.raidEvents.getMany, { guildId, eventIds: ids });
    },
    getEventByShortCode: (guildId, shortCode) =>
      ctx.runQuery(raids.raidEvents.byShortCode, { guildId, shortCode }),
    insertEvent: (event) => writable(ctx).runMutation(raids.raidEvents.insert, event),
    updateEvent: (guildId, eventId, patch) =>
      writable(ctx).runMutation(raids.raidEvents.update, { guildId, eventId, patch }),
    deleteEvent: (guildId, eventId) =>
      writable(ctx).runMutation(raids.raidEvents.remove, { guildId, eventId }),

    listSignups: async (guildId, eventId) =>
      (await ctx.runQuery(raids.signups.list, { guildId, eventId })).map(asSignup),
    getSignup: async (guildId, signupId) => {
      const row = await ctx.runQuery(raids.signups.get, { guildId, signupId });
      return row && asSignup(row);
    },
    getSignupByMember: async (guildId, eventId, memberId) => {
      const row = await ctx.runQuery(raids.signups.byMember, { guildId, eventId, memberId });
      return row && asSignup(row);
    },
    listSignupsByMember: async (guildId, memberId, limit) =>
      (await ctx.runQuery(raids.signups.listByMember, { guildId, memberId, limit })).map(asSignup),
    insertSignup: async (signup) =>
      asSignup(await writable(ctx).runMutation(raids.signups.insert, signup)),
    updateSignup: async (guildId, signupId, patch) =>
      asSignup(await writable(ctx).runMutation(raids.signups.update, { guildId, signupId, patch })),
    deleteSignup: async (guildId, signupId) => {
      await writable(ctx).runMutation(raids.signups.remove, { guildId, signupId });
    },

    getRecord: (guildId, eventId, subRaid = null) =>
      ctx.runQuery(raids.records.get, { guildId, eventId, subRaid }),
    listRecords: (guildId, eventId) => ctx.runQuery(raids.records.list, { guildId, eventId }),
    listAttendance: (guildId, eventId) =>
      ctx.runQuery(raids.records.attendance, { guildId, eventId }),
    listAttendanceByMember: (guildId, memberId, limit) =>
      ctx.runQuery(raids.records.attendanceByMember, { guildId, memberId, limit }),
    putRecord: (record, attendance) =>
      writable(ctx).runMutation(raids.records.put, { record, attendance }),

    listAbsences: (guildId, filter = {}) =>
      ctx.runQuery(raids.absences.list, { guildId, ...filter }),
    getAbsence: (guildId, absenceId) => ctx.runQuery(raids.absences.get, { guildId, absenceId }),
    insertAbsence: (absence) => writable(ctx).runMutation(raids.absences.insert, absence),
    endAbsence: (guildId, absenceId, endedAt) =>
      writable(ctx).runMutation(raids.absences.end, { guildId, absenceId, endedAt }),

    listRaidTypes: (guildId) => ctx.runQuery(raids.raidTypes.list, { guildId }),
    insertRaidType: (raidType) => writable(ctx).runMutation(raids.raidTypes.insert, raidType),

    listRaidGroups: (guildId) => ctx.runQuery(raids.raidGroups.list, { guildId }),
    insertRaidGroup: (group) => writable(ctx).runMutation(raids.raidGroups.insert, group),
    updateRaidGroup: (guildId, group) =>
      writable(ctx).runMutation(raids.raidGroups.update, { ...group, guildId }),
    deleteRaidGroup: async (guildId, groupId) => {
      await writable(ctx).runMutation(raids.raidGroups.remove, { guildId, groupId });
    },
  };
}

/**
 * Module events are dropped until the bus has a subscriber (#261; PLAN §4.3). Nothing read the
 * `events` table, and every reaction runs through the scheduler instead (`scheduleCoalescedTick`,
 * `pollPosts`), so storing them only grew the table. Modules still publish through their
 * sink ports, and their tests still check what's published; a future bus replaces this one
 * adapter. The table and its rows stay until that's decided.
 */
function eventSink(): RaidsEventSink & PollsEventSink {
  return { emit: async () => {} };
}

/**
 * `run` is the registry (commands.ts passes it in): an export's kills go on the ledger as
 * kill-record, run as the officer recording, so progress keeps its own checks (#221).
 */
export function raidsDeps(ctx: Ctx, run: RunCommand): RaidsDeps {
  const people = identityStore(ctx);
  return {
    raids: raidsStore(ctx),
    members: {
      getCharacter: (guildId, characterId) => people.getCharacter(guildId, characterId),
      listCharacters: (guildId, memberId) => people.listCharacters(guildId, { memberId }),
      getMember: (guildId, memberId) => people.getMember(guildId, memberId),
      getMembers: (guildId, memberIds) => people.getMembers(guildId, memberIds),
    },
    events: eventSink(),
    raidLoot: lootStore(ctx),
    raidProgress: {
      recordKill: async (caller, kill) =>
        (await run(caller, 'kill-record', kill)) as CommandResult<KillRecorded>,
    },
    // Professions from the roster the site already keeps (#421); a failed read finds nobody.
    raidArmory: {
      professionsByCharacter: async (caller) => {
        const roster = await run(caller, 'armory-guild-roster', {});
        return professionsByCharacterFrom(roster.success ? (roster.data as RosterListing[]) : []);
      },
    },
  };
}

const loot = components.loot;

export function lootStore(ctx: Ctx): LootStore {
  return {
    listDrops: (guildId, eventId) => ctx.runQuery(loot.drops.list, { guildId, eventId }),
    replaceDrops: (guildId, eventId, drops, subRaid = null) =>
      writable(ctx).runMutation(loot.drops.replace, { guildId, eventId, subRaid, drops }),
    getMethodConfig: (guildId, methodId) => ctx.runQuery(loot.configs.get, { guildId, methodId }),
    listMethodConfigs: (guildId) => ctx.runQuery(loot.configs.list, { guildId }),
    upsertMethodConfig: (record) => writable(ctx).runMutation(loot.configs.upsert, record),
    listAwards: (guildId, filter = {}) => ctx.runQuery(loot.awards.list, { guildId, ...filter }),
    insertAward: (award) => writable(ctx).runMutation(loot.awards.insert, award),
    listGargulAwards: (guildId, { from, to } = {}) =>
      ctx.runQuery(loot.gargulAwards.list, {
        guildId,
        ...(from === undefined ? {} : { from }),
        ...(to === undefined ? {} : { to }),
      }),
    getGargulAwards: (guildId, refs) =>
      ctx.runQuery(loot.gargulAwards.get, { guildId, refs: [...refs] }),
    saveGargulAwards: async (guildId, awards) => {
      await writable(ctx).runMutation(loot.gargulAwards.save, { guildId, awards });
    },
    listTiers: (guildId) => ctx.runQuery(loot.tiers.list, { guildId }),
    insertTier: (guildId, tier) =>
      writable(ctx).runMutation(loot.tiers.insert, { guildId, ...tier }),
    updateTier: (guildId, tier) =>
      writable(ctx).runMutation(loot.tiers.update, { guildId, ...tier }),
    listImportedAwards: (guildId, filter = {}) =>
      ctx.runQuery(loot.importedAwards.list, { guildId, ...filter }),
    replaceImportedAwards: (guildId, eventId, awards, subRaid = null) =>
      writable(ctx).runMutation(loot.importedAwards.replace, { guildId, eventId, subRaid, awards }),
    // The component keeps slot names as plain text; loot-items-record only writes table slots.
    listItems: async (guildId) =>
      (await ctx.runQuery(loot.items.list, { guildId })) as LootItemDetails[],
    putItems: async (guildId, items) => {
      await writable(ctx).runMutation(loot.items.put, { guildId, items });
    },
  };
}

const wishlist = components.wishlist;

export function wishlistStore(ctx: Ctx): WishlistStore {
  return {
    listByCharacter: (guildId, characterId) =>
      ctx.runQuery(wishlist.entries.listByCharacter, { guildId, characterId }),
    listByItem: (guildId, itemId) => ctx.runQuery(wishlist.entries.listByItem, { guildId, itemId }),
    listAll: (guildId, filter = {}) =>
      ctx.runQuery(wishlist.entries.listAll, { guildId, ...filter }),
    replaceForCharacter: (guildId, characterId, entries) =>
      writable(ctx).runMutation(wishlist.entries.replaceForCharacter, {
        guildId,
        characterId,
        entries,
      }),
    // The component keeps slot names as plain text; gear-set only ever writes GEAR_SLOTS ones.
    getGearList: async (guildId, characterId) =>
      (await ctx.runQuery(wishlist.gearLists.get, { guildId, characterId })) as GearList | null,
    listGearListsWith: async (guildId, itemIds) =>
      (await ctx.runQuery(wishlist.gearLists.listWith, {
        guildId,
        itemIds: [...itemIds],
      })) as GearList[],
    putGearList: async (list) =>
      (await writable(ctx).runMutation(wishlist.gearLists.put, list)) as GearList,
  };
}

export function wishlistDeps(ctx: Ctx): WishlistDeps {
  const people = identityStore(ctx);
  return {
    wishlist: wishlistStore(ctx),
    wishlistCharacters: {
      getCharacter: async (guildId, characterId) => {
        const c = await people.getCharacter(guildId, characterId);
        return c && { id: c.id, memberId: c.memberId, name: c.name, class: c.class };
      },
      listCharacters: async (guildId, filter) =>
        (await people.listCharacters(guildId, filter)).map((c) => ({
          id: c.id,
          memberId: c.memberId,
          name: c.name,
          class: c.class,
        })),
    },
  };
}

const syncLootItems = makeFunctionReference<'action'>('lootItems:sync');

export function lootDeps(ctx: Ctx): LootDeps {
  return {
    loot: lootStore(ctx),
    lootRaids: createLootRaidReader({
      raids: raidsStore(ctx),
      identity: identityStore(ctx),
    }),
    lootPeople: createLootPeople(identityStore(ctx), armoryStore(ctx), rosterStore(ctx)),
    lootItems: {
      lookUp: async () => {
        await writable(ctx).scheduler.runAfter(0, syncLootItems, {});
      },
    },
    lootWishlist: createWishlistReader(wishlistStore(ctx)),
  };
}

const armory = components.armory;

export function armoryStore(ctx: Ctx): ArmoryStore {
  return {
    listLinks: (guildId) => ctx.runQuery(armory.links.list, { guildId }),
    getLink: (guildId, linkId) => ctx.runQuery(armory.links.get, { guildId, linkId }),
    getLinkByCharacter: (guildId, characterId) =>
      ctx.runQuery(armory.links.byCharacter, { guildId, characterId }),
    getLinkBySlug: (guildId, slug) => ctx.runQuery(armory.links.bySlug, { guildId, slug }),
    insertLink: (link) => writable(ctx).runMutation(armory.links.insert, link),
    updateLink: (guildId, linkId, patch) =>
      writable(ctx).runMutation(armory.links.update, { guildId, linkId, patch }),
    deleteLink: async (guildId, linkId) => {
      await writable(ctx).runMutation(armory.links.remove, { guildId, linkId });
    },
  };
}

// Referenced by name to avoid a type cycle between this file and the generated api.
const refreshArmory = makeFunctionReference<'action', { linkIds: string[] }>('armory:refresh');
const syncRoster = makeFunctionReference<'action', { guildId: string }>('armory:rosterSync');
const syncCatalog = makeFunctionReference<'action', { guildId: string }>('armory:catalogSync');

export function catalogStore(ctx: Ctx): CatalogStore {
  return {
    listCatalog: async (guildId) => {
      const rows: ProfessionCatalog[] = await ctx.runQuery(armory.catalog.list, { guildId });
      return rows.sort((a, b) =>
        a.profession < b.profession ? -1 : a.profession > b.profession ? 1 : 0,
      );
    },
    putCatalog: async (catalog) => {
      await writable(ctx).runMutation(armory.catalog.put, catalog);
    },
    listRecipeItems: (guildId) => ctx.runQuery(armory.catalog.listRecipeItems, { guildId }),
    getRecipeDetail: (guildId, recipeId) =>
      ctx.runQuery(armory.catalog.getRecipeDetail, { guildId, recipeId }),
    putRecipeDetails: async (details) => {
      await writable(ctx).runMutation(armory.catalog.putRecipeDetails, { details });
    },
  };
}

export function battleNetStore(ctx: Ctx): BattleNetStore {
  return {
    getLink: (guildId, memberId) => ctx.runQuery(armory.battlenet.get, { guildId, memberId }),
    listLinksByAccount: (guildId, bnetAccountId) =>
      ctx.runQuery(armory.battlenet.byAccount, { guildId, bnetAccountId }),
    putLink: (link) => writable(ctx).runMutation(armory.battlenet.put, link),
    deleteLink: async (guildId, memberId) => {
      await writable(ctx).runMutation(armory.battlenet.remove, { guildId, memberId });
    },
    holdPending: async (pending, now) => {
      await writable(ctx).runMutation(armory.battlenet.hold, { pending, now });
    },
    takePending: (guildId, claimId) =>
      writable(ctx).runMutation(armory.battlenet.take, { guildId, claimId }),
    putRefusal: async (refusal, now) => {
      await writable(ctx).runMutation(armory.battlenet.refuse, { refusal, now });
    },
    getRefusal: (guildId, memberId, now) =>
      ctx.runQuery(armory.battlenet.refusal, { guildId, memberId, now }),
    deleteRefusal: async (guildId, memberId) => {
      await writable(ctx).runMutation(armory.battlenet.forgetRefusal, { guildId, memberId });
    },
  };
}

/** Battle.net's sign-in URL for a member, with a short-lived signed state (src/battlenet-oauth.ts). */
export function battleNetAuth(): ArmoryBattleNetAuth {
  return {
    async authorizeUrl(guildId, memberId) {
      const env = battleNetAuthEnv(process.env);
      if (typeof env === 'string') return { ok: false, error: env };
      return { ok: true, url: await buildAuthorizeUrl(env, { memberId, guildId }, Date.now()) };
    },
  };
}

export function rosterStore(ctx: Ctx): RosterStore {
  return {
    listEntries: (guildId) => ctx.runQuery(armory.roster.list, { guildId }),
    getEntryBySlug: (guildId, slug) => ctx.runQuery(armory.roster.bySlug, { guildId, slug }),
    insertEntry: (entry) => writable(ctx).runMutation(armory.roster.insert, entry),
    updateEntry: (guildId, entryId, patch) =>
      writable(ctx).runMutation(armory.roster.update, { guildId, entryId, patch }),
    deleteEntry: async (guildId, entryId) => {
      await writable(ctx).runMutation(armory.roster.remove, { guildId, entryId });
    },
    listRecipes: (guildId) => ctx.runQuery(armory.roster.listRecipes, { guildId }),
    setRecipes: async (guildId, entryId, recipes) => {
      await writable(ctx).runMutation(armory.roster.setRecipes, { guildId, entryId, recipes });
    },
  };
}

/**
 * Identity's characters, as armory reads them; fetches run as a scheduled action (armory.ts).
 * `run` is the registry: armory-battlenet-add registers through identity's own character-add,
 * run as the member, so identity keeps its checks.
 */
export function armoryDeps(ctx: Ctx, run: RunCommand): ArmoryDeps {
  const asArmoryCharacter = ({
    id,
    memberId,
    name,
    class: cls,
    role,
    alsoRoles,
    realm,
  }: Character) => ({
    id,
    memberId,
    name,
    class: cls,
    role,
    alsoRoles,
    ...(realm ? { realm } : {}),
  });
  return {
    armory: armoryStore(ctx),
    armoryCharacters: {
      getCharacter: async (guildId, characterId) => {
        const character = await identityStore(ctx).getCharacter(guildId, characterId);
        return character && asArmoryCharacter(character);
      },
      listCharacters: async (guildId) =>
        (await identityStore(ctx).listCharacters(guildId)).map(asArmoryCharacter),
    },
    armoryCharacterAdd: {
      add: async (caller, character) => {
        const result = (await run(caller, 'character-add', character)) as CommandResult<Character>;
        if (result.success && result.data) {
          return { ok: true, character: asArmoryCharacter(result.data) };
        }
        return {
          ok: false,
          code: result.error?.code ?? 'CHARACTER_ADD_FAILED',
          message: result.error?.message ?? 'character-add failed',
          ...(result.error?.suggestion ? { suggestion: result.error.suggestion } : {}),
        };
      },
    },
    armoryMembers: {
      listMembers: async (guildId) =>
        (await identityStore(ctx).listMembers(guildId)).map(
          ({ id, discordId, displayName, rank, tier, inServer }) => ({
            id,
            discordId,
            displayName,
            rank,
            tier,
            inServer,
          }),
        ),
    },
    armoryEffects: {
      fetch: async (_guildId, linkIds) => {
        await writable(ctx).scheduler.runAfter(0, refreshArmory, { linkIds: [...linkIds] });
      },
    },
    armoryRoster: rosterStore(ctx),
    armoryRosterEffects: {
      sync: async (guildId) => {
        await writable(ctx).scheduler.runAfter(0, syncRoster, { guildId });
      },
    },
    armoryCatalog: catalogStore(ctx),
    armoryCatalogEffects: {
      sync: async (guildId) => {
        await writable(ctx).scheduler.runAfter(0, syncCatalog, { guildId });
      },
    },
    armoryBattleNet: battleNetStore(ctx),
    armoryBattleNetAuth: battleNetAuth(),
  };
}

const polls = components.polls;

export function pollsStore(ctx: Ctx): PollsStore {
  return {
    listPolls: (guildId, filter = {}) => ctx.runQuery(polls.polls.list, { guildId, ...filter }),
    getPoll: (guildId, pollId) => ctx.runQuery(polls.polls.get, { guildId, pollId }),
    insertPoll: (poll) => writable(ctx).runMutation(polls.polls.insert, poll),
    updatePoll: (guildId, pollId, patch) =>
      writable(ctx).runMutation(polls.polls.update, { guildId, pollId, patch }),

    listVotes: (guildId, pollId) => ctx.runQuery(polls.votes.list, { guildId, pollId }),
    countVotes: (guildId, pollId) => ctx.runQuery(polls.votes.count, { guildId, pollId }),
    getVoteByMember: (guildId, pollId, memberId) =>
      ctx.runQuery(polls.votes.byMember, { guildId, pollId, memberId }),
    insertVote: (vote) => writable(ctx).runMutation(polls.votes.insert, vote),
    updateVote: (guildId, voteId, patch) =>
      writable(ctx).runMutation(polls.votes.update, { guildId, voteId, patch }),
    deleteVote: async (guildId, voteId) => {
      await writable(ctx).runMutation(polls.votes.remove, { guildId, voteId });
    },

    listPosts: (guildId, pollId) => ctx.runQuery(polls.posts.list, { guildId, pollId }),
    insertPost: (post) => writable(ctx).runMutation(polls.posts.insert, post),
    updatePost: (guildId, postId, patch) =>
      writable(ctx).runMutation(polls.posts.update, { guildId, postId, patch }),

    listSurveys: (guildId, filter = {}) => ctx.runQuery(polls.surveys.list, { guildId, ...filter }),
    getSurvey: (guildId, surveyId) => ctx.runQuery(polls.surveys.get, { guildId, surveyId }),
    insertSurvey: (survey) => writable(ctx).runMutation(polls.surveys.insert, survey),
    updateSurvey: (guildId, surveyId, patch) =>
      writable(ctx).runMutation(polls.surveys.update, { guildId, surveyId, patch }),

    listSurveyResponses: (guildId, surveyId) =>
      ctx.runQuery(polls.surveys.listResponses, { guildId, surveyId }),
    countSurveyResponses: (guildId, surveyId) =>
      ctx.runQuery(polls.surveys.countResponses, { guildId, surveyId }),
    getSurveyResponseByMember: (guildId, surveyId, memberId) =>
      ctx.runQuery(polls.surveys.responseByMember, { guildId, surveyId, memberId }),
    upsertSurveyResponse: (response) =>
      writable(ctx).runMutation(polls.surveys.upsertResponse, response),

    listSurveyPosts: (guildId, surveyId) =>
      ctx.runQuery(polls.surveys.listPosts, { guildId, surveyId }),
    insertSurveyPost: (post) => writable(ctx).runMutation(polls.surveys.insertPost, post),
    updateSurveyPost: (guildId, postId, patch) =>
      writable(ctx).runMutation(polls.surveys.updatePost, { guildId, postId, patch }),
  };
}

export function pollsDeps(ctx: Ctx): PollsDeps {
  const people = identityStore(ctx);
  const coord = coordinatorStore(ctx);
  return {
    polls: pollsStore(ctx),
    pollMembers: {
      getMember: (guildId, memberId) => people.getMember(guildId, memberId),
      listMembers: (guildId) => people.listMembers(guildId),
    },
    pollEvents: eventSink(),
    pollChannels: {
      getRestrictedChannels: async (guildId) => {
        const { opsChannelId, leadsChannelId } = await coord.getConfig(guildId);
        return { opsChannelId, leadsChannelId };
      },
    },
  };
}

const logs = components.logs;

export function logsStore(ctx: Ctx): LogsStore {
  return {
    // The component keeps class names as plain text; log-report-record only writes known classes.
    listReports: async (guildId, range) =>
      (await ctx.runQuery(logs.reports.list, { guildId, ...range })) as LogReport[],
    putReports: async (guildId, reports) => {
      await writable(ctx).runMutation(logs.reports.put, { guildId, reports });
    },
    listFirstKills: (guildId) => ctx.runQuery(logs.reports.firstKills, { guildId }),
    listBestParses: (guildId, names, before) =>
      ctx.runQuery(logs.reports.bestParses, { guildId, names, before }),
  };
}

export function logsDeps(ctx: Ctx): LogsDeps {
  return { logs: logsStore(ctx) };
}

const progress = components.progress;

export function progressStore(ctx: Ctx): ProgressStore {
  return {
    listKills: (guildId, filter = {}) => ctx.runQuery(progress.kills.list, { guildId, ...filter }),
    getKill: (guildId, killId) => ctx.runQuery(progress.kills.get, { guildId, killId }),
    insertKill: (kill) => writable(ctx).runMutation(progress.kills.insert, kill),
    deleteKill: async (guildId, killId) => {
      await writable(ctx).runMutation(progress.kills.remove, { guildId, killId });
    },
  };
}

export function progressDeps(ctx: Ctx): ProgressDeps {
  return { progress: progressStore(ctx) };
}

const site = components.site;

export function siteStore(ctx: Ctx): SiteStore {
  return {
    getRecruiting: (guildId) => ctx.runQuery(site.recruiting.get, { guildId }),
    putRecruiting: (record) => writable(ctx).runMutation(site.recruiting.put, record),
    getProfile: (guildId) => ctx.runQuery(site.profile.get, { guildId }),
    putProfile: (record) => writable(ctx).runMutation(site.profile.put, record),
    getTheme: (guildId) => ctx.runQuery(site.theme.get, { guildId }),
    putTheme: (record) => writable(ctx).runMutation(site.theme.put, record),
  };
}

export function siteDeps(ctx: Ctx): SiteDeps {
  return { site: siteStore(ctx) };
}

const coordinator = components.coordinator;

export function coordinatorStore(ctx: Ctx): CoordinatorStore {
  // Merged over the defaults: rows saved before a field existed (serverEvents) read as its default.
  const getConfig = async (guildId: string): Promise<CoordinatorConfig> => ({
    ...defaultConfig(guildId),
    ...(await ctx.runQuery(coordinator.config.get, { guildId })),
  });
  return {
    getConfig,
    setConfig: async (guildId, patch, now) => {
      const { guildId: _g, updatedAt: _u, ...current } = await getConfig(guildId);
      return writable(ctx).runMutation(coordinator.config.put, {
        guildId,
        config: { ...current, ...patch },
        updatedAt: now,
      });
    },
    listActions: (guildId, filter = {}) =>
      ctx.runQuery(coordinator.actions.list, { guildId, ...filter }),
    claimAction: (key, now, staleMs) =>
      writable(ctx).runMutation(coordinator.actions.claim, { ...key, now, staleMs }),
    completeAction: (guildId, actionId, result, now) =>
      writable(ctx).runMutation(coordinator.actions.complete, {
        guildId,
        actionId,
        status: result.status,
        discordMessageId: result.discordMessageId ?? null,
        detail: result.detail ?? null,
        renderHash: result.renderHash ?? null,
        now,
      }),
    setRenderHash: async (guildId, actionId, renderHash) => {
      await writable(ctx).runMutation(coordinator.actions.setRenderHash, {
        guildId,
        actionId,
        renderHash,
      });
    },
    listRaidNights: (guildId, filter = {}) =>
      ctx.runQuery(coordinator.raidNights.list, { guildId, ...filter }),
    insertRaidNight: (raidNight) =>
      writable(ctx).runMutation(coordinator.raidNights.insert, raidNight),
    updateRaidNight: (guildId, raidNightId, patch) =>
      writable(ctx).runMutation(coordinator.raidNights.update, { guildId, raidNightId, patch }),
    listWeeklyPlans: (guildId, filter = {}) =>
      ctx.runQuery(coordinator.weeklyPlans.list, { guildId, ...filter }),
    setWeeklyPlan: (guildId, week, text, updatedBy, now) =>
      writable(ctx).runMutation(coordinator.weeklyPlans.set, {
        guildId,
        week,
        text,
        updatedBy,
        updatedAt: now,
      }),
    listAnnouncedState: (guildId, eventIds) =>
      ctx.runQuery(coordinator.announcedState.listByEvents, { guildId, eventIds }),
    upsertAnnouncedState: async (rows) => {
      if (rows.length === 0) return;
      await writable(ctx).runMutation(coordinator.announcedState.upsertMany, { rows });
    },
  };
}

/** Reads raids, identity, and the action log for one tick (or coordinator-status). */
export function tickSource(ctx: Ctx) {
  return createTickSource({
    raids: raidsStore(ctx),
    identity: identityStore(ctx),
    coordinator: coordinatorStore(ctx),
    loot: lootStore(ctx),
    recap: {
      // Monday's Barrow Deeps make-up, 2026-12-28.
      leftOut: new Set(['j571treqtvsqktgp8kewm6256h8mk37t']),
      people: createLootPeople(identityStore(ctx), armoryStore(ctx), rosterStore(ctx)),
      progress: progressStore(ctx),
      logs: logsStore(ctx),
      gameFlavor: gameFlavor(),
    },
  });
}

// Referenced by name to avoid a type cycle between this file and the generated api.
const tickNow = makeFunctionReference<'action', Record<string, never>>('coordinator:tick');
const testDm = makeFunctionReference<'action', { memberId: string }>('coordinator:testDm');
const reminderNow = makeFunctionReference<'action', { eventId: string; memberId: string }>(
  'coordinator:reminderNow',
);
const postPoll = makeFunctionReference<'action', { pollId: string; channelId: string }>(
  'pollPosts:post',
);

/** Runs a command through the registry as a caller; commands.ts passes it in (no import cycle). */
export type RunCommand = (
  caller: Caller,
  name: string,
  input: unknown,
) => Promise<CommandResult<unknown>>;

/** Coalesce immediate ticks over ~12 seconds so batch moves on the site arrive as one `#leads` post. */
export const TICK_COALESCE_MS = 12_000;

export async function scheduleCoalescedTick(
  ctx: Ctx,
  guildId: string,
  delayMs = TICK_COALESCE_MS,
): Promise<void> {
  const m = writable(ctx);
  const now = Date.now();
  const existing = await m.db
    .query('tickSchedules')
    .withIndex('by_guild', (q) => q.eq('guildId', guildId))
    .first();
  if (existing && existing.scheduledFor > now) return;
  const scheduledFor = now + delayMs;
  if (existing) {
    await m.db.patch(existing._id, { scheduledFor });
  } else {
    await m.db.insert('tickSchedules', { guildId, scheduledFor });
  }
  await m.scheduler.runAfter(delayMs, tickNow, {});
}

/** Starts a coordinator tick outside the current transaction. */
export function coordinatorScheduler(ctx: Ctx): CoordinatorDeps['scheduler'] {
  return {
    runTickNow: async () => {
      await writable(ctx).scheduler.runAfter(0, tickNow, {});
    },
    sendTestDms: async (_guildId, memberId) => {
      await writable(ctx).scheduler.runAfter(0, testDm, { memberId });
    },
    sendReminderNow: async (_guildId, eventId, memberId) => {
      await writable(ctx).scheduler.runAfter(0, reminderNow, { eventId, memberId });
    },
  };
}

/**
 * Polls as the coordinator sees them: `create` runs poll-create as the leader through the
 * registry and puts the post up; `get` reads the poll like tickSource reads raids.
 */
export function coordinatorPolls(ctx: Ctx, run: RunCommand): CoordinatorDeps['coordinatorPolls'] {
  return {
    create: async (caller, input, channelId) => {
      const result = (await run(caller, 'poll-create', {
        ...input,
        ...(channelId ? { channelId } : {}),
      })) as CommandResult<Poll>;
      if (result.success && channelId) {
        await writable(ctx).scheduler.runAfter(0, postPoll, { pollId: result.data!.id, channelId });
      }
      return result;
    },
    get: (guildId, pollId) => pollsStore(ctx).getPoll(guildId, pollId),
  };
}

export function coordinatorDeps(ctx: Ctx, run: RunCommand): CoordinatorDeps {
  return {
    coordinator: coordinatorStore(ctx),
    tickSource: tickSource(ctx),
    scheduler: coordinatorScheduler(ctx),
    coordinatorPolls: coordinatorPolls(ctx, run),
  };
}

const agent = components.agent;

/** The agent component, mapped to the module's port. Unsaved config answers the defaults. */
export function agentStore(ctx: Ctx): AgentStore {
  return {
    getConfig: async (guildId) =>
      (await ctx.runQuery(agent.config.get, { guildId })) ?? defaultAgentConfig(guildId),
    setConfig: async (guildId, patch, now, updatedBy) => {
      const current =
        (await ctx.runQuery(agent.config.get, { guildId })) ?? defaultAgentConfig(guildId);
      const next = { ...current, ...patch, guildId, updatedAt: now, updatedBy };
      return writable(ctx).runMutation(agent.config.put, next) as Promise<AgentConfig>;
    },
    insertRun: (run) => writable(ctx).runMutation(agent.runs.insert, run) as Promise<AgentRun>,
    getRun: (guildId, runId) =>
      ctx.runQuery(agent.runs.get, { guildId, runId }) as Promise<AgentRun | null>,
    updateRun: (guildId, runId, patch) =>
      writable(ctx).runMutation(agent.runs.update, { guildId, runId, patch }) as Promise<AgentRun>,
    listRuns: (guildId, filter = {}) =>
      ctx.runQuery(agent.runs.list, { guildId, ...filter }) as Promise<AgentRun[]>,
    countRuns: (guildId, { limit: _limit, ...filter }) =>
      ctx.runQuery(agent.runs.count, { guildId, ...filter }),
    getSession: (guildId, threadKey) => ctx.runQuery(agent.sessions.get, { guildId, threadKey }),
    putSession: (record) => writable(ctx).runMutation(agent.sessions.put, record),
    deleteSession: (guildId, threadKey) =>
      writable(ctx).runMutation(agent.sessions.remove, { guildId, threadKey }),
    listIdleSessions: (guildId, before) => ctx.runQuery(agent.sessions.idle, { guildId, before }),
    insertConfirmation: (confirmation) =>
      writable(ctx).runMutation(agent.confirmations.insert, {
        ...confirmation,
        input: toJson(confirmation.input),
        preview: toJson(confirmation.preview),
        result: toJson(confirmation.result),
      }) as Promise<AgentConfirmation>,
    getConfirmation: (guildId, confirmationId) =>
      ctx.runQuery(agent.confirmations.get, {
        guildId,
        confirmationId,
      }) as Promise<AgentConfirmation | null>,
    updateConfirmation: (guildId, confirmationId, patch) =>
      writable(ctx).runMutation(agent.confirmations.update, {
        guildId,
        confirmationId,
        patch: {
          ...patch,
          ...(patch.result === undefined ? {} : { result: toJson(patch.result) }),
        },
      }) as Promise<AgentConfirmation>,
    listConfirmations: (guildId, runId) =>
      ctx.runQuery(agent.confirmations.byRun, { guildId, runId }) as Promise<AgentConfirmation[]>,
    listExpiredConfirmations: (guildId, now) =>
      ctx.runQuery(agent.confirmations.expired, { guildId, now }) as Promise<AgentConfirmation[]>,
    getUsage: (guildId, key) => ctx.runQuery(agent.usage.get, { guildId, key }),
    bumpUsage: (guildId, key) => writable(ctx).runMutation(agent.usage.bump, { guildId, key }),
    getToolResult: (guildId, runId, callId) =>
      ctx.runQuery(agent.confirmations.getToolResult, { guildId, runId, callId }),
    putToolResult: (result) => writable(ctx).runMutation(agent.confirmations.putToolResult, result),
  };
}

/** Convex values can't hold `undefined`; command results are JSON-shaped, so round-trip them. */
const toJson = (value: unknown) => (value === undefined ? null : JSON.parse(JSON.stringify(value)));

// Referenced by name to avoid a type cycle between this file and the generated api.
const answerRun = makeFunctionReference<'action', { runId: string; delivery?: AgentDelivery }>(
  'agent:answer',
);

/** Runs a command as a caller, with a confirm token for destructive ones (agent-confirm). */
export type RunConfirmedCommand = (
  caller: Caller,
  name: string,
  input: unknown,
  confirmToken?: string,
) => Promise<CommandResult<unknown>>;

/** `delivery`: where the answer goes too (the Discord interaction that asked), when there is one. */
export function agentDeps(ctx: Ctx, run: RunConfirmedCommand, delivery?: AgentDelivery): AgentDeps {
  return {
    agent: agentStore(ctx),
    agentQueue: {
      enqueue: async (_guildId, runId) => {
        await writable(ctx).scheduler.runAfter(0, answerRun, {
          runId,
          ...(delivery ? { delivery } : {}),
        });
      },
    },
    agentRunner: { run },
  };
}

const applications = components.applications;

// Component rows store class as a plain string; the module's commands only write valid classes.
const asApplication = (row: unknown) => row as Application;

export function applicationsStore(ctx: Ctx): ApplicationsStore {
  return {
    insert: async (application) =>
      asApplication(await writable(ctx).runMutation(applications.applications.insert, application)),
    get: async (guildId, applicationId) => {
      const row = await ctx.runQuery(applications.applications.get, { guildId, applicationId });
      return row && asApplication(row);
    },
    update: async (guildId, applicationId, patch) =>
      asApplication(
        await writable(ctx).runMutation(applications.applications.update, {
          guildId,
          applicationId,
          patch,
        }),
      ),
    list: async (guildId, { statuses, ...filter } = {}) =>
      (
        await ctx.runQuery(applications.applications.list, {
          guildId,
          ...filter,
          ...(statuses ? { statuses: [...statuses] } : {}),
        })
      ).map(asApplication),
    // Rows from before a field existed (the rolling limit, #145) read as its default.
    getConfig: async (guildId) => ({
      ...defaultApplicationsConfig(guildId),
      ...((await ctx.runQuery(applications.applications.getConfig, {
        guildId,
      })) as Partial<ApplicationsConfig> | null),
    }),
    setConfig: async (guildId, patch, now) => {
      const current = {
        ...defaultApplicationsConfig(guildId),
        ...((await ctx.runQuery(applications.applications.getConfig, {
          guildId,
        })) as Partial<ApplicationsConfig> | null),
      };
      return (await writable(ctx).runMutation(applications.applications.putConfig, {
        ...current,
        ...patch,
        guildId,
        updatedAt: now,
      })) as ApplicationsConfig;
    },
  };
}

// Referenced by name to avoid a type cycle between this file and the generated api.
const applicationAction = (name: string) =>
  makeFunctionReference<'action', { applicationId: string }>(`applications:${name}`);
const onboardIfPromoted = makeFunctionReference<'mutation', { applicationId: string }>(
  'applications:onboardIfPromoted',
);
const limitAlert = makeFunctionReference<'action', { retryAt: number }>('applications:limitAlert');

/**
 * Effects run as scheduled functions (convex/applications.ts): label and post; after an accept,
 * onboard them if they already hold the role; the onboarding DM; the reply DM; the post refresh.
 */
export function applicationsDeps(ctx: Ctx): ApplicationsDeps {
  const later = (name: string) => async (_guildId: string, applicationId: string) => {
    await writable(ctx).scheduler.runAfter(0, applicationAction(name), { applicationId });
  };
  return {
    applications: applicationsStore(ctx),
    applicationEffects: {
      submitted: later('afterSubmit'),
      accepted: async (_guildId, applicationId) => {
        await writable(ctx).scheduler.runAfter(0, onboardIfPromoted, { applicationId });
      },
      onboard: later('sendOnboarding'),
      replied: later('sendReply'),
      changed: later('refreshPost'),
      limitReached: async (_guildId, retryAt) => {
        await writable(ctx).scheduler.runAfter(0, limitAlert, { retryAt });
      },
    },
    // In the Vintage Discord server, from identity's last sync (#145).
    applicationMembers: {
      inServer: async (guildId, discordId) =>
        (await identityStore(ctx).getMemberByDiscordId(guildId, discordId))?.inServer ?? false,
    },
    applicationRoles: {
      recruitRoleId: async (guildId) =>
        Object.entries(await identityStore(ctx).getRoleRankMap(guildId)).find(
          ([, rank]) => rank === 'recruit',
        )?.[0] ?? null,
    },
  };
}

const insights = components.insights;

export function insightsStore(ctx: Ctx): InsightsStore {
  return {
    insertRun: (run) =>
      writable(ctx).runMutation(insights.insights.insertRun, run) as Promise<InsightRun>,
    getRun: (guildId, runId) =>
      ctx.runQuery(insights.insights.getRun, { guildId, runId }) as Promise<InsightRun | null>,
    getRunByKey: (guildId, runKey) =>
      ctx.runQuery(insights.insights.getRunByKey, {
        guildId,
        runKey,
      }) as Promise<InsightRun | null>,
    listRuns: (guildId, limit) =>
      ctx.runQuery(insights.insights.listRuns, { guildId, limit }) as Promise<InsightRun[]>,
    markSent: (guildId, runId, at) =>
      writable(ctx).runMutation(insights.insights.markSent, {
        guildId,
        runId,
        at,
      }) as Promise<InsightRun>,
    deleteRun: (guildId, runId) =>
      writable(ctx).runMutation(insights.insights.deleteRun, {
        guildId,
        runId,
      }) as Promise<{ run: InsightRun; deletedFindings: number } | null>,
    insertFindings: async (findings) => {
      await writable(ctx).runMutation(insights.insights.insertFindings, { findings });
    },
    listFindings: (guildId, runId) =>
      ctx.runQuery(insights.insights.listFindings, { guildId, runId }) as Promise<InsightFinding[]>,
    getOptIn: (guildId, memberId) =>
      ctx.runQuery(insights.insights.getOptIn, { guildId, memberId }),
    setOptIn: (optIn) => writable(ctx).runMutation(insights.insights.setOptIn, optIn),
    listOptedIn: (guildId) => ctx.runQuery(insights.insights.listOptedIn, { guildId }),
  };
}

// Referenced by name to avoid a type cycle between this file and the generated api.
const sendInsights = makeFunctionReference<'action', { runId: string }>('insights:send');

/**
 * Characters match identity's characters by name; on retail, also by realm when the log gives one
 * (`ownersByName`). WoW: Forever has no realms.
 */
export function insightsDeps(ctx: Ctx): InsightsDeps {
  return {
    insights: insightsStore(ctx),
    gameFlavor: gameFlavor(),
    characterOwners: {
      ownersOf: async (guildId, players) =>
        ownersByName(
          players,
          await identityStore(ctx).listCharacters(guildId),
          gameFlavor() === 'retail' ? { guildRealm: guildRealm() } : null,
        ),
    },
    insightsEffects: {
      send: async (_guildId, runId) => {
        await writable(ctx).scheduler.runAfter(0, sendInsights, { runId });
      },
    },
  };
}
