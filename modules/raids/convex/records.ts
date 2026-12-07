// Component functions for recorded exports and attendance. Called only by apps/api through
// `components.raids`.
import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { mutation, query } from './_generated/server';
import { attendanceFields, recordFields } from './schema';

const toRecord = (doc: Doc<'raidRecords'>) => {
  const { _id, _creationTime, ...rest } = doc;
  return { id: _id as string, ...rest, bosses: rest.bosses ?? null };
};

const toAttendance = (doc: Doc<'attendance'>) => {
  const { _id, _creationTime, ...rest } = doc;
  return { id: _id as string, ...rest };
};

const { guildId: _g, eventId: _e, ...personFields } = attendanceFields;

export const get = query({
  args: {
    guildId: v.string(),
    eventId: v.string(),
    subRaid: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, { guildId, eventId, subRaid = null }) => {
    const docs = await ctx.db
      .query('raidRecords')
      .withIndex('by_guild_event', (q) => q.eq('guildId', guildId).eq('eventId', eventId))
      .collect();
    const doc = docs.find((d) => (d.subRaid ?? null) === subRaid);
    return doc ? toRecord(doc) : null;
  },
});

/** Every record for a raid: one, or one per recorded sub-raid (#418) once it's split. */
export const list = query({
  args: { guildId: v.string(), eventId: v.string() },
  handler: async (ctx, { guildId, eventId }) => {
    const docs = await ctx.db
      .query('raidRecords')
      .withIndex('by_guild_event', (q) => q.eq('guildId', guildId).eq('eventId', eventId))
      .collect();
    return docs.sort((a, b) => (a.subRaid ?? 0) - (b.subRaid ?? 0)).map(toRecord);
  },
});

export const attendance = query({
  args: { guildId: v.string(), eventId: v.string() },
  handler: async (ctx, { guildId, eventId }) => {
    const docs = await ctx.db
      .query('attendance')
      .withIndex('by_guild_event', (q) => q.eq('guildId', guildId).eq('eventId', eventId))
      .collect();
    return docs.sort((a, b) => a.name.localeCompare(b.name)).map(toAttendance);
  },
});

/** One member's recorded attendance across raids, latest lastSeenAt first, at most `limit`. */
export const attendanceByMember = query({
  args: { guildId: v.string(), memberId: v.string(), limit: v.number() },
  handler: async (ctx, { guildId, memberId, limit }) => {
    const docs = await ctx.db
      .query('attendance')
      .withIndex('by_guild_member', (q) => q.eq('guildId', guildId).eq('memberId', memberId))
      .order('desc')
      .take(Math.max(0, Math.floor(limit)));
    return docs.map(toAttendance);
  },
});

/**
 * Records an export for a raid (or one sub-raid, #418) in one transaction, replacing only the
 * earlier record and attendance for that same raid or sub-raid.
 */
export const put = mutation({
  args: { record: v.object(recordFields), attendance: v.array(v.object(personFields)) },
  handler: async (ctx, { record, attendance }) => {
    const { guildId, eventId, subRaid = null } = record;
    const sameSubRaid = <T extends { subRaid?: number | null }>(d: T) =>
      (d.subRaid ?? null) === subRaid;
    const records = (
      await ctx.db
        .query('raidRecords')
        .withIndex('by_guild_event', (q) => q.eq('guildId', guildId).eq('eventId', eventId))
        .collect()
    ).filter(sameSubRaid);
    const people = (
      await ctx.db
        .query('attendance')
        .withIndex('by_guild_event', (q) => q.eq('guildId', guildId).eq('eventId', eventId))
        .collect()
    ).filter(sameSubRaid);
    for (const doc of [...records, ...people]) await ctx.db.delete(doc._id);
    for (const person of attendance) {
      await ctx.db.insert('attendance', { ...person, guildId, eventId });
    }
    const id = await ctx.db.insert('raidRecords', record);
    return toRecord((await ctx.db.get(id))!);
  },
});
