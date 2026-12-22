// Component functions for raid tiers. Called only by apps/api through `components.loot`.
import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { mutation, query } from './_generated/server';
import { tierFields } from './schema';

const toTier = ({ _id, name, startsOn, startsAt }: Doc<'tiers'>) => ({
  id: _id as string,
  name,
  startsOn,
  startsAt,
});

/** Oldest first. */
export const list = query({
  args: { guildId: v.string() },
  handler: async (ctx, { guildId }) => {
    const docs = await ctx.db
      .query('tiers')
      .withIndex('by_guild_starts', (q) => q.eq('guildId', guildId))
      .collect();
    return docs.map(toTier);
  },
});

export const insert = mutation({
  args: tierFields,
  handler: async (ctx, tier) => ({
    id: (await ctx.db.insert('tiers', tier)) as string,
    name: tier.name,
    startsOn: tier.startsOn,
    startsAt: tier.startsAt,
  }),
});

export const update = mutation({
  args: { ...tierFields, id: v.string() },
  handler: async (ctx, { id, guildId, ...tier }) => {
    const tierId = ctx.db.normalizeId('tiers', id);
    const existing = tierId && (await ctx.db.get(tierId));
    if (!existing || existing.guildId !== guildId) throw new Error(`No tier ${id}`);
    await ctx.db.patch(existing._id, tier);
    return { id, ...tier };
  },
});
