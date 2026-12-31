// Component functions for raid groups (weekly recap). Called only by apps/api through
// `components.raids`.
import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { mutation, type QueryCtx, query } from './_generated/server';
import { raidGroupFields } from './schema';

const toRaidGroup = (doc: Doc<'raidGroups'>) => {
  const { _id, _creationTime, ...rest } = doc;
  return { id: _id as string, ...rest };
};

async function find(ctx: QueryCtx, guildId: string, groupId: string) {
  const id = ctx.db.normalizeId('raidGroups', groupId);
  const doc = id ? await ctx.db.get(id) : null;
  return doc && doc.guildId === guildId ? doc : null;
}

export const list = query({
  args: { guildId: v.string() },
  handler: async (ctx, { guildId }) => {
    const docs = await ctx.db
      .query('raidGroups')
      .withIndex('by_guild', (q) => q.eq('guildId', guildId))
      .collect();
    return docs.map(toRaidGroup).sort((a, b) => a.name.localeCompare(b.name));
  },
});

export const insert = mutation({
  args: raidGroupFields,
  handler: async (ctx, args) => {
    const id = await ctx.db.insert('raidGroups', args);
    return toRaidGroup((await ctx.db.get(id))!);
  },
});

export const update = mutation({
  args: { ...raidGroupFields, id: v.string() },
  handler: async (ctx, { id, ...fields }) => {
    const doc = await find(ctx, fields.guildId, id);
    if (!doc) throw new Error('raid group not found');
    await ctx.db.replace(doc._id, fields);
    return { id: doc._id as string, ...fields };
  },
});

export const remove = mutation({
  args: { guildId: v.string(), groupId: v.string() },
  handler: async (ctx, { guildId, groupId }) => {
    const doc = await find(ctx, guildId, groupId);
    if (doc) await ctx.db.delete(doc._id);
  },
});
