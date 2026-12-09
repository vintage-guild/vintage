// Component functions for imported awards (loot-council plan, Part A). Called only by apps/api
// through `components.loot`.
import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { mutation, query } from './_generated/server';
import { importedAwardFields } from './schema';

const toImported = (doc: Doc<'importedAwards'>) => {
  const { _id, _creationTime, subRaid, ...rest } = doc;
  return { id: _id as string, ...rest, subRaid: subRaid ?? null };
};

const { guildId: _g, eventId: _e, subRaid: _s, ...inputFields } = importedAwardFields;

/** Newest first; by raid, by character, or the guild's latest. */
export const list = query({
  args: {
    guildId: v.string(),
    eventId: v.optional(v.string()),
    characterId: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { guildId, eventId, characterId, limit }) => {
    const cap = limit ?? 50;
    if (eventId) {
      const docs = await ctx.db
        .query('importedAwards')
        .withIndex('by_guild_event', (q) => q.eq('guildId', guildId).eq('eventId', eventId))
        .order('desc')
        .collect();
      const filtered = characterId ? docs.filter((d) => d.characterId === characterId) : docs;
      return filtered.slice(0, cap).map(toImported);
    }
    if (characterId) {
      const docs = await ctx.db
        .query('importedAwards')
        .withIndex('by_guild_character', (q) =>
          q.eq('guildId', guildId).eq('characterId', characterId),
        )
        .order('desc')
        .take(cap);
      return docs.map(toImported);
    }
    const docs = await ctx.db
      .query('importedAwards')
      .withIndex('by_guild_awarded', (q) => q.eq('guildId', guildId))
      .order('desc')
      .take(cap);
    return docs.map(toImported);
  },
});

/**
 * Replaces a raid's imported awards in one transaction, so a re-recorded export never doubles
 * them. For a split raid (#430) it replaces only `subRaid`'s; null is an unsplit raid's. Returns
 * how many the raid has afterwards.
 */
export const replace = mutation({
  args: {
    guildId: v.string(),
    eventId: v.string(),
    subRaid: v.optional(v.union(v.number(), v.null())),
    awards: v.array(v.object(inputFields)),
  },
  handler: async (ctx, { guildId, eventId, subRaid = null, awards }) => {
    const old = await ctx.db
      .query('importedAwards')
      .withIndex('by_guild_event', (q) => q.eq('guildId', guildId).eq('eventId', eventId))
      .collect();
    let kept = 0;
    for (const doc of old) {
      if ((doc.subRaid ?? null) === subRaid) await ctx.db.delete(doc._id);
      else kept++;
    }
    for (const award of awards) {
      await ctx.db.insert('importedAwards', {
        ...award,
        guildId,
        eventId,
        ...(subRaid === null ? {} : { subRaid }),
      });
    }
    return kept + awards.length;
  },
});
