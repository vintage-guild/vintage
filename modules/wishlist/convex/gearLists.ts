import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { mutation, type QueryCtx, query } from './_generated/server';
import { gearListFields } from './schema';

const toGearList = ({ _id, _creationTime, ...list }: Doc<'gearLists'>) => list;

const find = (ctx: QueryCtx, guildId: string, characterId: string) =>
  ctx.db
    .query('gearLists')
    .withIndex('by_guild_character', (q) => q.eq('guildId', guildId).eq('characterId', characterId))
    .unique();

export const get = query({
  args: { guildId: v.string(), characterId: v.string() },
  handler: async (ctx, { guildId, characterId }) => {
    const doc = await find(ctx, guildId, characterId);
    return doc && toGearList(doc);
  },
});

/** Lists that pick one of `itemIds`. A guild has one small row per character, so it reads them all. */
export const listWith = query({
  args: { guildId: v.string(), itemIds: v.array(v.number()) },
  handler: async (ctx, { guildId, itemIds }) => {
    const docs = await ctx.db
      .query('gearLists')
      .withIndex('by_guild_character', (q) => q.eq('guildId', guildId))
      .collect();
    return docs
      .filter((doc) => doc.picks.some((pick) => itemIds.includes(pick.itemId)))
      .map(toGearList)
      .sort((a, b) => a.updatedAt - b.updatedAt || (a.characterId < b.characterId ? -1 : 1));
  },
});

export const put = mutation({
  args: gearListFields,
  handler: async (ctx, list) => {
    const existing = await find(ctx, list.guildId, list.characterId);
    if (existing) await ctx.db.replace(existing._id, list);
    else await ctx.db.insert('gearLists', list);
    return list;
  },
});
