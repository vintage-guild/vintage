// Component functions for Battle.net sign-ins. Called only by apps/api through
// `components.armory`.
import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { mutation, query } from './_generated/server';
import { battleNetLinkFields, battleNetPendingFields } from './schema';

const toLink = (doc: Doc<'battleNetLinks'>) => {
  const { _id, _creationTime, ...rest } = doc;
  return { id: _id as string, ...rest };
};

export const get = query({
  args: { guildId: v.string(), memberId: v.string() },
  handler: async (ctx, { guildId, memberId }) => {
    const doc = await ctx.db
      .query('battleNetLinks')
      .withIndex('by_guild_member', (q) => q.eq('guildId', guildId).eq('memberId', memberId))
      .first();
    return doc && toLink(doc);
  },
});

export const byAccount = query({
  args: { guildId: v.string(), bnetAccountId: v.number() },
  handler: async (ctx, { guildId, bnetAccountId }) => {
    const docs = await ctx.db
      .query('battleNetLinks')
      .withIndex('by_guild_account', (q) =>
        q.eq('guildId', guildId).eq('bnetAccountId', bnetAccountId),
      )
      .take(10);
    return docs.map(toLink);
  },
});

/** Expired holds dropped per hold: plenty for a guild, and bounds the write. */
const EXPIRED_SWEEP = 25;

export const hold = mutation({
  args: { pending: v.object(battleNetPendingFields), now: v.number() },
  handler: async (ctx, { pending, now }) => {
    const expired = await ctx.db
      .query('battleNetPending')
      .withIndex('by_guild_expires', (q) => q.eq('guildId', pending.guildId).lte('expiresAt', now))
      .take(EXPIRED_SWEEP);
    for (const doc of expired) await ctx.db.delete(doc._id);
    await ctx.db.insert('battleNetPending', pending);
  },
});

/** Single-use: removes the held sign-in and answers it, or null. */
export const take = mutation({
  args: { guildId: v.string(), claimId: v.string() },
  handler: async (ctx, { guildId, claimId }) => {
    const doc = await ctx.db
      .query('battleNetPending')
      .withIndex('by_guild_claim', (q) => q.eq('guildId', guildId).eq('claimId', claimId))
      .first();
    if (!doc) return null;
    await ctx.db.delete(doc._id);
    const { _id, _creationTime, ...rest } = doc;
    return { id: _id as string, ...rest };
  },
});

export const put = mutation({
  args: battleNetLinkFields,
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query('battleNetLinks')
      .withIndex('by_guild_member', (q) =>
        q.eq('guildId', args.guildId).eq('memberId', args.memberId),
      )
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, args);
      return toLink((await ctx.db.get(existing._id))!);
    }
    const id = await ctx.db.insert('battleNetLinks', args);
    return toLink((await ctx.db.get(id))!);
  },
});

export const remove = mutation({
  args: { guildId: v.string(), memberId: v.string() },
  handler: async (ctx, { guildId, memberId }) => {
    const doc = await ctx.db
      .query('battleNetLinks')
      .withIndex('by_guild_member', (q) => q.eq('guildId', guildId).eq('memberId', memberId))
      .first();
    if (doc) await ctx.db.delete(doc._id);
  },
});
