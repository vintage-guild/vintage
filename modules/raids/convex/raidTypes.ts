// Component functions for raid types (#418). Called only by apps/api through `components.raids`.
import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { mutation, query } from './_generated/server';
import { raidTypeFields } from './schema';

const toRaidType = (doc: Doc<'raidTypes'>) => {
  const { _id, _creationTime, ...rest } = doc;
  return { id: _id as string, ...rest };
};

export const list = query({
  args: { guildId: v.string() },
  handler: async (ctx, { guildId }) => {
    const docs = await ctx.db
      .query('raidTypes')
      .withIndex('by_guild', (q) => q.eq('guildId', guildId))
      .collect();
    return docs.map(toRaidType).sort((a, b) => a.name.localeCompare(b.name));
  },
});

export const insert = mutation({
  args: raidTypeFields,
  handler: async (ctx, args) => {
    const id = await ctx.db.insert('raidTypes', args);
    return toRaidType((await ctx.db.get(id))!);
  },
});
