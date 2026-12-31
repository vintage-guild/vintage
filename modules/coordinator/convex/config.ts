// Component functions for coordinator config. Called only by apps/api through `components.coordinator`.
import { v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { mutation, query } from './_generated/server';
import { configFields } from './schema';

/** The weekly recap's settings, with defaults for rows saved before it. */
const recapFields = (doc: Doc<'config'>) => ({
  recapPost: doc.recapPost ?? false,
  recapPostDay: doc.recapPostDay ?? ('fri' as const),
  recapPostTime: doc.recapPostTime ?? '09:00',
  recapPostTimeZone: doc.recapPostTimeZone ?? null,
  recapChannelId: doc.recapChannelId ?? null,
  recapApproval: doc.recapApproval ?? true,
});

const toConfig = (doc: Doc<'config'>) => {
  // reminderRoleIds is retired (reminders ping each person); old rows may still carry it.
  const { _id, _creationTime, reminderRoleIds: _retired, ...rest } = doc;
  return {
    ...rest,
    openSignupChannelId: rest.openSignupChannelId ?? null,
    rosterChannelId: rest.rosterChannelId ?? null,
    leadsChannelId: rest.leadsChannelId ?? null,
    weeklyAssessment: rest.weeklyAssessment ?? false,
    postRaidFeedbackSurvey: rest.postRaidFeedbackSurvey ?? false,
    tentativeCheck: rest.tentativeCheck ?? false,
    weekPost: rest.weekPost ?? false,
    attendance: rest.attendance ?? 'signup',
    planPost: rest.planPost ?? false,
    planPostDay: rest.planPostDay ?? 'wed',
    planPostTime: rest.planPostTime ?? '18:00',
    planPostTimeZone: rest.planPostTimeZone ?? null,
    planPostChannelId: rest.planPostChannelId ?? null,
    ...recapFields(doc),
    dmRanks: rest.dmRanks ?? null,
  };
};

const { guildId: _g, updatedAt: _u, ...patchable } = configFields;

/** The saved config, or null when the guild still uses the defaults. */
export const get = query({
  args: { guildId: v.string() },
  handler: async (ctx, { guildId }) => {
    const doc = await ctx.db
      .query('config')
      .withIndex('by_guild', (q) => q.eq('guildId', guildId))
      .first();
    return doc ? toConfig(doc) : null;
  },
});

/** Write the whole config (apps/api merges the patch onto the current or default config). */
export const put = mutation({
  args: { guildId: v.string(), config: v.object(patchable), updatedAt: v.number() },
  handler: async (ctx, { guildId, config, updatedAt }) => {
    const existing = await ctx.db
      .query('config')
      .withIndex('by_guild', (q) => q.eq('guildId', guildId))
      .first();
    const row = { ...config, guildId, updatedAt };
    if (existing) await ctx.db.replace(existing._id, row);
    else await ctx.db.insert('config', row);
    return row;
  },
});
