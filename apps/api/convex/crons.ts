import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';

const crons = cronJobs();

/** Keep ranks and tiers in step with Discord roles (PLAN §3.4, #8). */
crons.interval('role-sync', { minutes: 15 }, internal.roleSync.syncAllMembers);

/** The raid coordinator: post, remind, digest, lock (PLAN §6.1, #16). Idempotent per run. */
crons.interval('coordinator', { minutes: 5 }, internal.coordinator.tick);

/** Open due draft polls and close due open ones (#61). Idempotent per run. */
crons.cron('poll-sweep', '5,10,15,20,25,30,35,40,45,50,55 * * * *', internal.polls.sweep, {});
crons.hourly('poll-sweep-full', { minuteUTC: 0 }, internal.polls.sweep, { full: true });

/** Delete idle Agents API sessions and close expired confirmations (PLAN §3.10, #129). */
crons.interval('agent-sweep', { hours: 1 }, internal.agent.sweep);

/** Ask the Forever armory again about linked characters not checked in 12 hours (armory.ts). */
crons.interval('armory-sweep', { hours: 1 }, internal.armory.sweep);

/** Guild roster: Blizzard's current membership, plus a stale enrichment batch (armory.ts). */
crons.interval('armory-roster-sync', { minutes: 30 }, internal.armory.rosterSweep);

/**
 * Every profession's recipe catalog from Blizzard's game data; it rarely changes (armory.ts).
 * An interval's first run is when its name is first deployed, so a change that needs the
 * catalog fetched again right away renames this (last: no Season of Discovery, 2026-12-31).
 */
crons.interval('armory-forever-catalog-sync', { hours: 24 }, internal.armory.catalogSweep);

/** Loot log items the item table doesn't have: icon, tooltip and slot (lootItems.ts). */
crons.interval('loot-items-sync', { hours: 1 }, internal.lootItems.sync);

/**
 * New reports on the guild's Warcraft Logs page, for the raid recap (raidLogs.ts). Four times a day,
 * since a recap goes out once a week. 13:30 UTC is an hour or two before its 9 a.m. Central draft and
 * post, summer or winter.
 */
crons.cron('raid-logs-sync', '30 1,7,13,19 * * *', internal.raidLogs.sync, {});
/**
 * The same check as soon as this is deployed, then once a week. Rename it to read the logs right away
 * (last: the first raid totals, 2027-01-01).
 */
crons.interval('raid-logs-now-2027-01-01', { hours: 168 }, internal.raidLogs.sync, {});

export default crons;
