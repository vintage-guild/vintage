// Component functions for items looked up because libs/loot-table doesn't have them. Called only
// by apps/api through `components.loot`.
import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import { itemFields } from './schema';

export const list = query({
  args: { guildId: v.string() },
  handler: async (ctx, { guildId }) => {
    const docs = await ctx.db
      .query('items')
      .withIndex('by_guild_item', (q) => q.eq('guildId', guildId))
      .collect();
    return docs.map(({ _id, _creationTime, guildId: _guildId, ...item }) => item);
  },
});

/** Writes items whole, replacing any with the same id. */
export const put = mutation({
  args: { guildId: v.string(), items: v.array(v.object(itemFields)) },
  returns: v.null(),
  handler: async (ctx, { guildId, items }) => {
    for (const item of items) {
      const existing = await ctx.db
        .query('items')
        .withIndex('by_guild_item', (q) => q.eq('guildId', guildId).eq('itemId', item.itemId))
        .unique();
      if (existing) await ctx.db.replace(existing._id, { ...item, guildId });
      else await ctx.db.insert('items', { ...item, guildId });
    }
    return null;
  },
});
