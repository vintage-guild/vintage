import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

const slug = v.union(v.string(), v.null());

const maybe = v.union(v.number(), v.null());
const raiderTotals = v.object({
  player: v.number(),
  bossDamage: v.number(),
  addDamage: v.number(),
  healing: v.number(),
  damageTaken: v.number(),
  avoidable: maybe,
  casts: v.number(),
  potions: v.number(),
  healingItems: v.number(),
  bombs: v.number(),
  consumables: v.number(),
  consumablesAtOnce: v.number(),
  deaths: v.number(),
  earlyDeaths: v.number(),
  dispels: v.number(),
  interrupts: v.number(),
  dealtToRaiders: maybe,
  takenFromRaiders: maybe,
});

/** A report from the guild's Warcraft Logs page: its boss fights and who was in them. */
export const reportFields = {
  code: v.string(),
  title: v.string(),
  startAt: v.number(),
  endAt: v.number(),
  // The command checks classes; the component keeps them as text.
  players: v.array(v.object({ name: v.string(), class: v.union(v.string(), v.null()) })),
  fights: v.array(
    v.object({
      fight: v.number(),
      encounterId: v.number(),
      name: v.string(),
      raidId: slug,
      bossId: slug,
      kill: v.boolean(),
      left: v.union(v.number(), v.null()),
      killers: v.array(v.string()),
      parses: v.array(v.object({ player: v.number(), spec: v.string(), percent: v.number() })),
      startAt: v.number(),
      endAt: v.number(),
      players: v.array(v.number()),
    }),
  ),
  totals: v.optional(v.array(v.object({ raidId: v.string(), raiders: v.array(raiderTotals) }))),
};

/** A boss's earliest kill in any report, so finding a first kill never reads every report. */
export const killFields = { raidId: v.string(), bossId: v.string(), killedAt: v.number() };

/** Someone's parses on one boss in one spec, by when, so a personal best never reads every report. */
export const parseFields = {
  name: v.string(),
  spec: v.string(),
  raidId: v.string(),
  bossId: v.string(),
  marks: v.array(v.object({ at: v.number(), percent: v.number() })),
};

export default defineSchema({
  reports: defineTable({ guildId: v.string(), ...reportFields })
    .index('by_guild_end', ['guildId', 'endAt'])
    .index('by_guild_code', ['guildId', 'code']),
  parses: defineTable({ guildId: v.string(), ...parseFields }).index('by_guild_name', [
    'guildId',
    'name',
  ]),
  firstKills: defineTable({ guildId: v.string(), ...killFields }).index('by_guild_boss', [
    'guildId',
    'raidId',
    'bossId',
  ]),
});
