// Component functions for Battle.net sign-ins. Called only by apps/api through
// `components.armory`.
import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { mutation, query } from './_generated/server';
import { battleNetLinkFields } from './schema';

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
