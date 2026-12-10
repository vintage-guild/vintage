// Component functions for the officers' weekly plan text (D5). Called only by apps/api.
import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { mutation, query } from './_generated/server';

const toPlan = (doc: Doc<'weeklyPlans'>) => {
  const { _id, _creationTime, ...rest } = doc;
  return rest;
};

/** The guild's plans for weeks on or after `from` (`YYYY-MM-DD`), oldest first; all without it. */
export const list = query({
  args: { guildId: v.string(), from: v.optional(v.string()) },
  handler: async (ctx, { guildId, from }) => {
    const docs = await ctx.db
      .query('weeklyPlans')
      .withIndex('by_guild_week', (q) =>
        from === undefined ? q.eq('guildId', guildId) : q.eq('guildId', guildId).gte('week', from),
      )
      .collect();
    return docs.map(toPlan);
  },
});

/** Save one week's plan text, or clear it with `text: null`. Returns the plan, or null once cleared. */
export const set = mutation({
  args: {
    guildId: v.string(),
    week: v.string(),
    text: v.union(v.string(), v.null()),
    updatedBy: v.union(v.string(), v.null()),
    updatedAt: v.number(),
  },
  handler: async (ctx, { guildId, week, text, updatedBy, updatedAt }) => {
    const existing = await ctx.db
      .query('weeklyPlans')
      .withIndex('by_guild_week', (q) => q.eq('guildId', guildId).eq('week', week))
      .first();
    if (text === null) {
      if (existing) await ctx.db.delete(existing._id);
      return null;
    }
    const row = { guildId, week, text, updatedBy, updatedAt };
    if (existing) await ctx.db.replace(existing._id, row);
    else await ctx.db.insert('weeklyPlans', row);
    return row;
  },
});
