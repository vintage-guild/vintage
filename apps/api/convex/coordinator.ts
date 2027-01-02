// The coordinator tick (PLAN §6.1, #16): runs from crons.ts every 5 minutes, or on demand via
// `coordinator-run`. Planning and idempotency live in @vintage/coordinator (runTick); this file
// adapts its ports to Convex and the Discord REST API.
//   npx convex run coordinator:tick
import {
  type CoordinatorDiscord,
  openRecapWeek,
  recapCard,
  recapClock,
  recapEmpty,
  renderStepFailure,
  runTick,
  sendReminderNow,
  sendTestDms,
  type TickPorts,
  type TickReport,
} from '@vintage/coordinator/commands';
import { createDiscordRest } from '@vintage/discord-kit';
import { starterRecruiting } from '@vintage/site/contract';
import { v } from 'convex/values';
import { brand } from '../src/brand';
import { gameFlavor } from '../src/game-flavor';
import { describeError } from '../src/ops-alerts';
import { components, internal } from './_generated/api';
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
} from './_generated/server';
import { GUILD_ID, runSystemCommand } from './commands';
import { decisionsFor } from './decisions';
import { reportCronFailure } from './opsAlerts';
import { coordinatorStore, pollsStore, raidsStore, siteStore, tickSource } from './stores';
import { writeWording } from './wording';

/**
 * One-time migration (signup-improvements rows 49 and 62): saved schedules on an old default move
 * to the new ones. Reminders `[72, 30]` or `[72, 24]` become `[24]`, and a 24h roster to the leads
 * becomes 12h. Custom values stay as they are.
 *   npx convex run coordinator:migrateReminderHours
 */
export const migrateReminderHours = internalMutation({
  args: {},
  handler: async (ctx) => {
    const store = raidsStore(ctx);
    const schedules = await store.listSchedules(GUILD_ID);
    let updated = 0;
    for (const s of schedules) {
      const hours = s.timings.reminderHours;
      const oldReminders =
        hours.length === 2 && hours[0] === 72 && (hours[1] === 30 || hours[1] === 24);
      const oldRoster = s.timings.digestHours === 24;
      if (!oldReminders && !oldRoster) continue;
      await store.updateSchedule(GUILD_ID, s.id, {
        timings: {
          ...s.timings,
          ...(oldReminders ? { reminderHours: [24] } : {}),
          ...(oldRoster ? { digestHours: 12 } : {}),
        },
      });
      updated += 1;
    }
    return { scanned: schedules.length, updated };
  },
});

/** One-time backfill (raid-scheduling plan §3): assign shortCode to older raids that lack one. */
export const backfillRaidShortCodes = internalMutation({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) =>
    ctx.runMutation(components.raids.raidEvents.backfillShortCodes, {
      guildId: GUILD_ID,
      ...(limit === undefined ? {} : { limit }),
    }),
});

export const state = internalQuery({
  args: { guildId: v.string(), now: v.number() },
  handler: (ctx, { guildId, now }) => tickSource(ctx).loadData(guildId, now),
});

/** BIS wins in the raid tier running at `at`, for the addon import. */
export const bisSlots = internalQuery({
  args: { guildId: v.string(), at: v.number() },
  handler: async (ctx, { guildId, at }) => (await tickSource(ctx).bisSlots?.(guildId, at)) ?? null,
});

/** A week's raids, loot, and first kills, for the weekly raid recap. */
export const recap = internalQuery({
  args: { guildId: v.string(), from: v.number(), to: v.number(), now: v.number() },
  handler: async (ctx, { guildId, from, to, now }) =>
    (await tickSource(ctx).recap?.(guildId, { from, to }, now)) ?? null,
});

/**
 * A week's totals for the picture on its link card (`GET /gateway/recap-card`). Anyone can open the
 * picture, so this has no names in it; null before the week's draft is out, or with nothing recorded.
 */
export const recapCardFor = internalQuery({
  args: { week: v.string(), now: v.number() },
  handler: async (ctx, { week, now }) => {
    const settings = await coordinatorStore(ctx).getConfig(GUILD_ID);
    const open = openRecapWeek(week, now, recapClock(settings, brand().defaultTimeZone));
    if (!open) return null;
    const range = { from: open.from, to: open.postsAt };
    const data = await tickSource(ctx).recap?.(GUILD_ID, range, now);
    return data && !recapEmpty(data) ? recapCard(open, data) : null;
  },
});

/** The recruiting band's needs, for the weekly assessment (#130). */
export const recruitingNeeds = internalQuery({
  args: {},
  // Until an officer saves the band, the site shows the starter needs; assess against the same.
  handler: async (ctx) =>
    (await siteStore(ctx).getRecruiting(GUILD_ID))?.needs ?? starterRecruiting(gameFlavor()).needs,
});

export const config = internalQuery({
  args: { guildId: v.string() },
  handler: (ctx, { guildId }) => coordinatorStore(ctx).getConfig(guildId),
});

/**
 * Raids work runs as raids commands with the system caller, through the same registry. A
 * schedule paused before pausing was removed ends first, so it never makes raids again.
 */
export const materialize = internalMutation({
  args: {},
  handler: async (ctx) => {
    await ctx.runMutation(components.raids.schedules.endPaused, {
      guildId: GUILD_ID,
      now: Date.now(),
    });
    const result = await runSystemCommand(ctx, 'schedule-materialize', {});
    if (!result.success) throw new Error(`schedule-materialize failed: ${result.error?.message}`);
  },
});

/**
 * A raid night's poll picked a time: create the raid as the system caller and mark the night
 * `created` in the same transaction, so a retried tick can never create it twice.
 */
export const createForRaidNight = internalMutation({
  args: {
    guildId: v.string(),
    raidNightId: v.string(),
    raid: v.object({
      name: v.string(),
      instance: v.string(),
      kind: v.union(
        v.literal('raid'),
        v.literal('dungeon'),
        v.literal('battleground'),
        v.literal('other'),
        v.literal('mythic-plus'),
      ),
      access: v.optional(v.union(v.literal('guild'), v.literal('open'))),
      // raid-create checks the size against the kind.
      size: v.union(v.number(), v.null()),
      difficulty: v.optional(
        v.union(
          v.literal('lfr'),
          v.literal('normal'),
          v.literal('heroic'),
          v.literal('mythic'),
          v.null(),
        ),
      ),
      keystoneLevel: v.optional(v.union(v.number(), v.null())),
      roleTargets: v.union(
        v.object({ tank: v.number(), healer: v.number(), melee: v.number(), ranged: v.number() }),
        v.object({ tank: v.number(), healer: v.number(), dps: v.number() }),
        v.null(),
      ),
      startsAt: v.number(),
      durationMinutes: v.number(),
    }),
    detail: v.string(),
  },
  handler: async (ctx, { guildId, raidNightId, raid, detail }) => {
    const result = await runSystemCommand(ctx, 'raid-create', raid);
    if (!result.success) throw new Error(`raid-create failed: ${result.error?.message}`);
    const { id } = result.data as { id: string };
    await coordinatorStore(ctx).updateRaidNight(guildId, raidNightId, {
      outcome: 'created',
      raidEventId: id,
      detail,
    });
    return { id };
  },
});

export const raidNights = internalQuery({
  args: { guildId: v.string() },
  handler: (ctx, { guildId }) =>
    coordinatorStore(ctx).listRaidNights(guildId, { outcome: 'pending' }),
});

export const updateRaidNight = internalMutation({
  args: {
    guildId: v.string(),
    raidNightId: v.string(),
    outcome: v.union(v.literal('cancelled'), v.literal('unresolved')),
    detail: v.string(),
  },
  handler: (ctx, { guildId, raidNightId, outcome, detail }) =>
    coordinatorStore(ctx).updateRaidNight(guildId, raidNightId, { outcome, detail }),
});

export const poll = internalQuery({
  args: { guildId: v.string(), pollId: v.string() },
  handler: (ctx, { guildId, pollId }) => pollsStore(ctx).getPoll(guildId, pollId),
});

export const openSurveys = internalQuery({
  args: { guildId: v.string() },
  handler: async (ctx, { guildId }) => {
    const store = pollsStore(ctx);
    const list = await store.listSurveys(guildId, { statuses: ['open'] });
    return Promise.all(
      list.map(async (survey) => ({
        survey,
        respondedMemberIds: (await store.listSurveyResponses(guildId, survey.id)).map(
          (r) => r.memberId,
        ),
      })),
    );
  },
});

export const createFeedbackSurvey = internalMutation({
  args: {
    input: v.any(),
    channelId: v.union(v.string(), v.null()),
  },
  handler: async (ctx, { input, channelId }) => {
    const result = await runSystemCommand(ctx, 'survey-create', input);
    if (!result.success) throw new Error(`survey-create failed: ${result.error?.message}`);
    const { id } = result.data as { id: string };
    if (channelId) {
      await ctx.scheduler.runAfter(0, internal.pollPosts.postSurvey, { surveyId: id, channelId });
    }
    return { id };
  },
});

/** Save the party draft's seats and groups for the Tonight board (#416). */
export const draft = internalMutation({
  args: { eventId: v.string() },
  handler: async (ctx, { eventId }) => {
    const result = await runSystemCommand(ctx, 'roster-draft', { eventId });
    if (!result.success) throw new Error(`roster-draft failed: ${result.error?.message}`);
  },
});

/**
 * Opt-out attendance: signup-implicit-sync as the system caller for one guild raid, counting the
 * expected members in. `changed` tells the tick to read the raid again before planning.
 */
export const syncImplicit = internalMutation({
  args: { eventId: v.string(), memberIds: v.array(v.string()) },
  handler: async (ctx, { eventId, memberIds }) => {
    const result = await runSystemCommand(ctx, 'signup-implicit-sync', { eventId, memberIds });
    if (!result.success) throw new Error(`signup-implicit-sync failed: ${result.error?.message}`);
    const { added, updated, removed } = result.data as {
      added: string[];
      updated: string[];
      removed: string[];
    };
    return { changed: added.length + updated.length + removed.length > 0 };
  },
});

export const claim = internalMutation({
  args: {
    guildId: v.string(),
    eventId: v.string(),
    rule: v.string(),
    target: v.string(),
    now: v.number(),
    staleMs: v.number(),
  },
  handler: (ctx, { now, staleMs, ...key }) => coordinatorStore(ctx).claimAction(key, now, staleMs),
});

export const complete = internalMutation({
  args: {
    guildId: v.string(),
    actionId: v.string(),
    status: v.union(v.literal('sent'), v.literal('skipped'), v.literal('failed')),
    discordMessageId: v.union(v.string(), v.null()),
    detail: v.union(v.string(), v.null()),
    renderHash: v.union(v.string(), v.null()),
    now: v.number(),
  },
  handler: (ctx, { guildId, actionId, now, ...result }) =>
    coordinatorStore(ctx).completeAction(guildId, actionId, result, now),
});

export const setRenderHash = internalMutation({
  args: { guildId: v.string(), actionId: v.string(), renderHash: v.string() },
  handler: (ctx, { guildId, actionId, renderHash }) =>
    coordinatorStore(ctx).setRenderHash(guildId, actionId, renderHash),
});

export const upsertAnnouncedState = internalMutation({
  args: { rows: v.array(v.any()) },
  handler: async (ctx, { rows }) => {
    await coordinatorStore(ctx).upsertAnnouncedState?.(rows);
  },
});

/** Post a single Discord message to a channel (e.g. one-time mention when `[Seat X]` seats someone). */
export const postChannelMessage = internalAction({
  args: {
    channelId: v.string(),
    content: v.string(),
    mentionUserId: v.optional(v.string()),
  },
  handler: async (_ctx, { channelId, content, mentionUserId }) => {
    const token = process.env.DISCORD_BOT_TOKEN;
    if (!token) return;
    const rest = createDiscordRest({ token });
    await rest.createMessage(channelId, {
      content,
      allowed_mentions: mentionUserId ? { users: [mentionUserId] } : { parse: [] },
    });
  },
});

/** Server events go to the Discord server DISCORD_GUILD_ID names; without it they fail clearly. */
function discordPorts(token: string, discordGuildId: string | undefined): CoordinatorDiscord {
  const rest = createDiscordRest({ token });
  const guild = () => {
    if (!discordGuildId) throw new Error('set DISCORD_GUILD_ID to create server events');
    return discordGuildId;
  };
  const created = (message: unknown) => ({ id: (message as { id: string }).id });
  return {
    post: async (channelId, message) => created(await rest.createMessage(channelId, message)),
    edit: async (channelId, messageId, message) => {
      await rest.request('PATCH', `/channels/${channelId}/messages/${messageId}`, {
        body: message,
      });
    },
    remove: async (channelId, messageId) => {
      await rest.request('DELETE', `/channels/${channelId}/messages/${messageId}`);
    },
    dm: async (discordUserId, message) => {
      const channel = created(
        await rest.request('POST', '/users/@me/channels', {
          body: { recipient_id: discordUserId },
        }),
      );
      return created(await rest.createMessage(channel.id, message));
    },
    createEvent: (event) => rest.createScheduledEvent(guild(), event),
    editEvent: async (discordEventId, patch) => {
      await rest.editScheduledEvent(guild(), discordEventId, patch);
    },
    channel: async (channelId) => {
      const channel = await rest.getChannel(channelId);
      return { name: channel.name ?? null, guildId: channel.guild_id ?? null };
    },
  };
}

/** The tick's ports over Convex and the Discord REST API; the test DMs share them. */
function tickPorts(ctx: ActionCtx, token: string): TickPorts {
  return {
    gameFlavor: gameFlavor(),
    // The weekly plan post's clock when its config names no zone.
    timeZone: brand().defaultTimeZone,
    store: {
      getConfig: (guildId) => ctx.runQuery(internal.coordinator.config, { guildId }),
      setConfig: () => Promise.reject(new Error('a tick never changes config')),
      listActions: () => Promise.reject(new Error('a tick reads actions through state')),
      claimAction: (key, at, staleMs) =>
        ctx.runMutation(internal.coordinator.claim, { ...key, now: at, staleMs }),
      completeAction: (guildId, actionId, result, at) =>
        ctx.runMutation(internal.coordinator.complete, {
          guildId,
          actionId,
          status: result.status,
          discordMessageId: result.discordMessageId ?? null,
          detail: result.detail ?? null,
          renderHash: result.renderHash ?? null,
          now: at,
        }),
      setRenderHash: async (guildId, actionId, renderHash) => {
        await ctx.runMutation(internal.coordinator.setRenderHash, {
          guildId,
          actionId,
          renderHash,
        });
      },
      listRaidNights: (guildId) => ctx.runQuery(internal.coordinator.raidNights, { guildId }),
      insertRaidNight: () => Promise.reject(new Error('a tick never starts a raid-night poll')),
      updateRaidNight: (guildId, raidNightId, patch) => {
        if (patch.outcome !== 'cancelled' && patch.outcome !== 'unresolved') {
          return Promise.reject(new Error('a tick only cancels or unresolves a raid night'));
        }
        return ctx.runMutation(internal.coordinator.updateRaidNight, {
          guildId,
          raidNightId,
          outcome: patch.outcome,
          detail: patch.detail ?? '',
        });
      },
      upsertAnnouncedState: async (rows) => {
        if (rows.length === 0) return;
        await ctx.runMutation(internal.coordinator.upsertAnnouncedState, { rows });
      },
      listWeeklyPlans: () => Promise.reject(new Error('a tick reads plans through state')),
      setWeeklyPlan: () => Promise.reject(new Error('a tick never changes a plan')),
    },
    polls: {
      get: (guildId, pollId) => ctx.runQuery(internal.coordinator.poll, { guildId, pollId }),
    },
    surveys: {
      createFeedback: (_guildId, input, channelId) =>
        ctx.runMutation(internal.coordinator.createFeedbackSurvey, { input, channelId }),
      listOpen: (guildId) => ctx.runQuery(internal.coordinator.openSurveys, { guildId }),
    },
    source: {
      load: async (guildId, at, config) => ({
        config: config ?? (await ctx.runQuery(internal.coordinator.config, { guildId })),
        ...(await ctx.runQuery(internal.coordinator.state, { guildId, now: at })),
      }),
      bisSlots: (guildId, at) => ctx.runQuery(internal.coordinator.bisSlots, { guildId, at }),
      recap: async (guildId, range, at) => {
        const data = await ctx.runQuery(internal.coordinator.recap, { guildId, ...range, now: at });
        if (!data) throw new Error('the recap could not be read');
        return data;
      },
    },
    raids: {
      materialize: async () => {
        await ctx.runMutation(internal.coordinator.materialize, {});
      },
      draft: async (_guildId, eventId) => {
        await ctx.runMutation(internal.coordinator.draft, { eventId });
      },
      syncImplicit: (_guildId, eventId, memberIds) =>
        ctx.runMutation(internal.coordinator.syncImplicit, { eventId, memberIds }),
      createForRaidNight: (guildId, raidNightId, raid, detail) =>
        ctx.runMutation(internal.coordinator.createForRaidNight, {
          guildId,
          raidNightId,
          raid,
          detail,
        }),
    },
    discord: discordPorts(token, process.env.DISCORD_GUILD_ID),
    // Server events and reminder DMs link to the signup card, or to the site without a
    // Discord server id.
    links: {
      discordGuildId: process.env.DISCORD_GUILD_ID ?? null,
      siteUrl: process.env.VINTAGE_SITE_URL ?? null,
    },
    // Signup-note labels for the digest (#132); null without a key, and the digest prints notes raw.
    decisions: decisionsFor(ctx, 'note-triage'),
    // The weekly assessment (#130): the site's needs, and Terra (low) to word the facts.
    recruiting: {
      needs: async () => (await ctx.runQuery(internal.coordinator.recruitingNeeds, {})) ?? [],
    },
    wording: {
      write: (instructions, facts) => writeWording(ctx, 'weekly-assessment', instructions, facts),
    },
    // Hourly-deduplicated ops alerts for every tick step and action failure (#262).
    opsAlert: {
      report: async (failure, at) => {
        await reportCronFailure(
          ctx,
          {
            job: 'coordinator',
            step: failure.step,
            subject: failure.subject,
            error: failure.error,
            key: failure.key,
            message:
              failure.message ?? renderStepFailure(failure.step, failure.error, failure.subject),
          },
          at,
        );
      },
    },
  };
}

/** The Bot tab's test DMs (coordinator-test-dm): the next raid's reminder DM and Tentative check. */
export const testDm = internalAction({
  args: { memberId: v.string() },
  handler: async (ctx, { memberId }) => {
    const token = process.env.DISCORD_BOT_TOKEN;
    if (!token) {
      console.error('Test DMs: DISCORD_BOT_TOKEN is not set');
      return [];
    }
    return sendTestDms(tickPorts(ctx, token), GUILD_ID, memberId, Date.now());
  },
});

/** A leader's manual, one-off reminder DM (coordinator-remind-now), outside the schedule. */
export const reminderNow = internalAction({
  args: { eventId: v.string(), memberId: v.string() },
  handler: async (ctx, { eventId, memberId }) => {
    const token = process.env.DISCORD_BOT_TOKEN;
    if (!token) {
      console.error('Reminder: DISCORD_BOT_TOKEN is not set');
      return;
    }
    return sendReminderNow(tickPorts(ctx, token), GUILD_ID, eventId, memberId, Date.now());
  },
});

export const tick = internalAction({
  args: {},
  handler: async (ctx): Promise<TickReport> => {
    const token = process.env.DISCORD_BOT_TOKEN;
    if (!token) return { skipped: 'DISCORD_BOT_TOKEN is not set', outcomes: [] };
    const now = Date.now();
    try {
      const report = await runTick(tickPorts(ctx, token), GUILD_ID, now);
      const counts: Record<string, number> = {};
      for (const o of report.outcomes) counts[o.status] = (counts[o.status] ?? 0) + 1;
      console.log(`Coordinator tick: ${report.skipped ?? JSON.stringify(counts)}`);
      return report;
    } catch (err) {
      const error = describeError(err);
      console.error(`Coordinator tick failed: ${error}`);
      await reportCronFailure(
        ctx,
        {
          job: 'coordinator',
          step: 'tick',
          error,
          key: 'coordinator:tick',
          message: renderStepFailure('tick', error),
        },
        now,
      );
      return {
        outcomes: [
          { eventId: 'tick', rule: 'tick', target: GUILD_ID, status: 'failed', detail: error },
        ],
      };
    }
  },
});
