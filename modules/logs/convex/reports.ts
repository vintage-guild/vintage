// Component functions for Warcraft Logs reports. Called only by apps/api through
// `components.logs`.
import { v } from 'convex/values';
import { firstKillsIn } from '../src/domain/first-kills';
import { keepTotals } from '../src/domain/keep-totals';
import { grouped, type ParseMark, parseKey, parsesIn } from '../src/domain/parses';
import { type MutationCtx, mutation, query } from './_generated/server';
import { reportFields } from './schema';

export const list = query({
  args: { guildId: v.string(), from: v.number(), to: v.number() },
  handler: async (ctx, { guildId, from, to }) => {
    const docs = await ctx.db
      .query('reports')
      .withIndex('by_guild_end', (q) => q.eq('guildId', guildId).gte('endAt', from))
      .collect();
    return docs
      .filter((doc) => doc.startAt < to)
      .map(({ _id, _creationTime, guildId: _guildId, ...report }) => report);
  },
});

/** Adds one character's parses. A kill read again replaces what it said before. */
async function keepParses(ctx: MutationCtx, guildId: string, name: string, found: ParseMark[]) {
  const rows = await ctx.db
    .query('parses')
    .withIndex('by_guild_name', (q) => q.eq('guildId', guildId).eq('name', name))
    .collect();
  const rowOf = new Map(rows.map((row) => [parseKey(row), row]));
  for (const [key, marks] of grouped(found, parseKey)) {
    const row = rowOf.get(key);
    const merged = new Map((row?.marks ?? []).map((m) => [m.at, m.percent]));
    for (const { at, percent } of marks) merged.set(at, percent);
    const next = [...merged].map(([at, percent]) => ({ at, percent }));
    const { spec, raidId, bossId } = marks[0]!;
    if (row) await ctx.db.patch(row._id, { marks: next });
    else await ctx.db.insert('parses', { guildId, name, spec, raidId, bossId, marks: next });
  }
}

export const put = mutation({
  args: { guildId: v.string(), reports: v.array(v.object(reportFields)) },
  returns: v.null(),
  handler: async (ctx, { guildId, reports }) => {
    for (const report of reports) {
      const existing = await ctx.db
        .query('reports')
        .withIndex('by_guild_code', (q) => q.eq('guildId', guildId).eq('code', report.code))
        .unique();
      if (existing)
        await ctx.db.replace(existing._id, { ...keepTotals(report, existing), guildId });
      else await ctx.db.insert('reports', { ...report, guildId });
    }
    for (const [name, found] of grouped(parsesIn(reports), (m) => m.name)) {
      await keepParses(ctx, guildId, name, found);
    }
    for (const kill of firstKillsIn(reports)) {
      const before = await ctx.db
        .query('firstKills')
        .withIndex('by_guild_boss', (q) =>
          q.eq('guildId', guildId).eq('raidId', kill.raidId).eq('bossId', kill.bossId),
        )
        .unique();
      if (!before) await ctx.db.insert('firstKills', { ...kill, guildId });
      else if (kill.killedAt < before.killedAt) {
        await ctx.db.patch(before._id, { killedAt: kill.killedAt });
      }
    }
    return null;
  },
});

export const bestParses = query({
  args: { guildId: v.string(), names: v.array(v.string()), before: v.number() },
  handler: async (ctx, { guildId, names, before }) => {
    const rows = await Promise.all(
      names.map((name) =>
        ctx.db
          .query('parses')
          .withIndex('by_guild_name', (q) => q.eq('guildId', guildId).eq('name', name))
          .collect(),
      ),
    );
    return rows.flat().flatMap(({ name, spec, raidId, bossId, marks }) => {
      const earlier = marks.filter((m) => m.at < before).map((m) => m.percent);
      return earlier.length ? [{ name, spec, raidId, bossId, percent: Math.max(...earlier) }] : [];
    });
  },
});

export const firstKills = query({
  args: { guildId: v.string() },
  handler: async (ctx, { guildId }) => {
    const docs = await ctx.db
      .query('firstKills')
      .withIndex('by_guild_boss', (q) => q.eq('guildId', guildId))
      .collect();
    return docs.map(({ raidId, bossId, killedAt }) => ({ raidId, bossId, killedAt }));
  },
});
