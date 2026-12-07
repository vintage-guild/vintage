// Component functions for schedules. Called only by apps/api through `components.raids`.
import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { mutation, query } from './_generated/server';
import { scheduleFields } from './schema';

const toSchedule = (doc: Doc<'schedules'>) => {
  const { _id, _creationTime, kind, access, notes, timings, active: _legacy, ...rest } = doc;
  return {
    id: _id as string,
    ...rest,
    kind: kind ?? ('raid' as const),
    access: access ?? ('guild' as const),
    notes: notes ?? null,
    timings: { ...timings, digestHours: timings.digestHours ?? 12 },
  };
};

const { guildId: _guildId, ...patchable } = scheduleFields;
const schedulePatch = v.object(patchable).partial();

export const list = query({
  args: { guildId: v.string() },
  handler: async (ctx, { guildId }) => {
    const docs = await ctx.db
      .query('schedules')
      .withIndex('by_guild', (q) => q.eq('guildId', guildId))
      .collect();
    return docs.sort((a, b) => a.name.localeCompare(b.name)).map(toSchedule);
  },
});

const DAY_MS = 24 * 60 * 60 * 1000;

/** `YYYY-MM-DD` of an instant in an IANA zone. */
const dateIn = (instant: number, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);

/**
 * Pausing a schedule was removed (2026-12-05). A schedule still paused ends the day before `now`
 * in its own zone instead, so it makes no new raids, and every row loses the old flag. The
 * coordinator runs this before it materializes; once no row has `active`, remove this and the
 * schema field. Returns how many paused schedules it ended.
 */
export const endPaused = mutation({
  args: { guildId: v.string(), now: v.number() },
  handler: async (ctx, { guildId, now }) => {
    const docs = await ctx.db
      .query('schedules')
      .withIndex('by_guild', (q) => q.eq('guildId', guildId))
      .collect();
    let ended = 0;
    for (const doc of docs) {
      if (doc.active === undefined) continue;
      if (doc.active) {
        await ctx.db.patch(doc._id, { active: undefined });
        continue;
      }
      const yesterday = dateIn(now - DAY_MS, doc.recurrence.timeZone);
      const endDate =
        doc.recurrence.endDate && doc.recurrence.endDate < yesterday
          ? doc.recurrence.endDate
          : yesterday;
      const startDate =
        doc.recurrence.startDate && doc.recurrence.startDate > endDate
          ? endDate
          : doc.recurrence.startDate;
      await ctx.db.patch(doc._id, {
        active: undefined,
        recurrence: { ...doc.recurrence, startDate, endDate },
        configVersion: doc.configVersion + 1,
      });
      ended += 1;
    }
    return ended;
  },
});

export const get = query({
  args: { guildId: v.string(), scheduleId: v.string() },
  handler: async (ctx, { guildId, scheduleId }) => {
    const id = ctx.db.normalizeId('schedules', scheduleId);
    const doc = id ? await ctx.db.get(id) : null;
    return doc && doc.guildId === guildId ? toSchedule(doc) : null;
  },
});

export const insert = mutation({
  args: scheduleFields,
  handler: async (ctx, args) => {
    const id = await ctx.db.insert('schedules', args);
    return toSchedule((await ctx.db.get(id))!);
  },
});

export const update = mutation({
  args: { guildId: v.string(), scheduleId: v.string(), patch: schedulePatch },
  handler: async (ctx, { guildId, scheduleId, patch }) => {
    const id = ctx.db.normalizeId('schedules', scheduleId);
    const doc = id ? await ctx.db.get(id) : null;
    if (!doc || doc.guildId !== guildId) throw new Error('schedule not found');
    await ctx.db.patch(doc._id, patch);
    return toSchedule({ ...doc, ...patch });
  },
});

export const remove = mutation({
  args: { guildId: v.string(), scheduleId: v.string() },
  handler: async (ctx, { guildId, scheduleId }) => {
    const id = ctx.db.normalizeId('schedules', scheduleId);
    const doc = id ? await ctx.db.get(id) : null;
    if (!doc || doc.guildId !== guildId) throw new Error('schedule not found');
    await ctx.db.delete(doc._id);
  },
});
