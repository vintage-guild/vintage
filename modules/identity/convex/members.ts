// Component functions for members. Called only by apps/api through `components.identity`,
// never by clients: the app layer authenticates and authorizes first (PLAN §4.3).
import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { mutation, query } from './_generated/server';
import { prefs, rank, tier } from './schema';

const toMember = (doc: Doc<'members'>) => {
  const { _id, _creationTime, rank, rankSince, inServer, prefs, ...rest } = doc;
  // defaultCharacterId was dropped (#149); older rows may still carry it.
  const { defaultCharacterId: _dropped, ...kept } = prefs;
  return {
    id: _id as string,
    rank: rank ?? null,
    rankSince: rankSince ?? null,
    // Rows from before inServer was stored: a rank means they were in; none means unknown, read
    // as out until the next sync (at most 15 minutes) writes it.
    inServer: inServer ?? (rank !== undefined && rank !== null),
    prefs: kept,
    ...rest,
  };
};

export const get = query({
  args: { guildId: v.string(), memberId: v.string() },
  handler: async (ctx, { guildId, memberId }) => {
    const id = ctx.db.normalizeId('members', memberId);
    const doc = id ? await ctx.db.get(id) : null;
    return doc && doc.guildId === guildId ? toMember(doc) : null;
  },
});

export const getMany = query({
  args: { guildId: v.string(), memberIds: v.array(v.string()) },
  handler: async (ctx, { guildId, memberIds }) => {
    const unique = [...new Set(memberIds)];
    const docs = await Promise.all(
      unique.map(async (memberId) => {
        const id = ctx.db.normalizeId('members', memberId);
        const doc = id ? await ctx.db.get(id) : null;
        return doc && doc.guildId === guildId ? toMember(doc) : null;
      }),
    );
    return docs.filter((m): m is ReturnType<typeof toMember> => m !== null);
  },
});

export const byDiscordId = query({
  args: { guildId: v.string(), discordId: v.string() },
  handler: async (ctx, { guildId, discordId }) => {
    const doc = await ctx.db
      .query('members')
      .withIndex('by_guild_discord', (q) => q.eq('guildId', guildId).eq('discordId', discordId))
      .unique();
    return doc ? toMember(doc) : null;
  },
});

export const list = query({
  args: { guildId: v.string() },
  handler: async (ctx, { guildId }) => {
    const docs = await ctx.db
      .query('members')
      .withIndex('by_guild', (q) => q.eq('guildId', guildId))
      .collect();
    return docs.map(toMember);
  },
});

export const upsert = mutation({
  args: {
    guildId: v.string(),
    discordId: v.string(),
    displayName: v.string(),
    roleIds: v.array(v.string()),
    inServer: v.boolean(),
    rank,
    tier,
    syncedAt: v.number(),
    rankSince: v.union(v.number(), v.null()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query('members')
      .withIndex('by_guild_discord', (q) =>
        q.eq('guildId', args.guildId).eq('discordId', args.discordId),
      )
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, args);
      return toMember({ ...existing, ...args });
    }
    const id = await ctx.db.insert('members', { ...args, prefs: { dmOptOut: false } });
    return toMember((await ctx.db.get(id))!);
  },
});

export const setPrefs = mutation({
  args: { guildId: v.string(), memberId: v.string(), prefs },
  handler: async (ctx, { guildId, memberId, prefs: next }) => {
    const id = ctx.db.normalizeId('members', memberId);
    const doc = id ? await ctx.db.get(id) : null;
    if (!doc || doc.guildId !== guildId) throw new Error('member not found');
    await ctx.db.patch(doc._id, { prefs: next });
    return toMember({ ...doc, prefs: next });
  },
});
