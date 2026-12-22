// Component functions for awards made in Gargul. Called only by apps/api through
// `components.loot`.
import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { mutation, type QueryCtx, query } from './_generated/server';
import { gargulAwardFields } from './schema';

const toAward = ({ _id, _creationTime, ...award }: Doc<'gargulAwards'>) => award;

const byRef = (ctx: QueryCtx, guildId: string, ref: string) =>
  ctx.db
    .query('gargulAwards')
    .withIndex('by_guild_ref', (q) => q.eq('guildId', guildId).eq('ref', ref))
    .unique();

/** Awards made in [from, to), oldest first. */
export const list = query({
  args: { guildId: v.string(), from: v.optional(v.number()), to: v.optional(v.number()) },
  handler: async (ctx, { guildId, from = 0, to = Number.MAX_SAFE_INTEGER }) => {
    const docs = await ctx.db
      .query('gargulAwards')
      .withIndex('by_guild_awarded', (q) =>
        q.eq('guildId', guildId).gte('awardedAt', from).lt('awardedAt', to),
      )
      .collect();
    return docs
      .map(toAward)
      .sort((a, b) => a.awardedAt - b.awardedAt || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
  },
});

export const get = query({
  args: { guildId: v.string(), refs: v.array(v.string()) },
  handler: async (ctx, { guildId, refs }) => {
    const docs = await Promise.all(refs.map((ref) => byRef(ctx, guildId, ref)));
    return docs.filter((doc) => doc !== null).map(toAward);
  },
});

/** Writes awards whole in one transaction, replacing any with the same ref. */
export const save = mutation({
  args: { guildId: v.string(), awards: v.array(v.object(gargulAwardFields)) },
  returns: v.null(),
  handler: async (ctx, { guildId, awards }) => {
    for (const award of awards) {
      const existing = await byRef(ctx, guildId, award.ref);
      if (existing) await ctx.db.replace(existing._id, { ...award, guildId });
      else await ctx.db.insert('gargulAwards', { ...award, guildId });
    }
    return null;
  },
});
