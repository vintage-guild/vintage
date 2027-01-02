export {
  type Assessment,
  assessmentFacts,
  assessmentRule,
  assessmentSlot,
  buildAssessment,
  parseRaiseNeedCustomId,
  raiseNeedCustomId,
  renderAssessment,
  roleClasses,
  WORDING_INSTRUCTIONS,
} from '../domain/assessment';

import { error, success, tierAllows } from '@vintage/guild-kit';
import { GUILD_RANKS } from '@vintage/identity/contract';
import { WEEKDAYS } from '@vintage/raids/contract';
import { z } from 'zod';
import { ATTENDANCE_MODES, isOptOut, LOG_BATCH_SIZE, TEST_RULE_PREFIX } from '../contract';
import { renderSignupPost } from '../domain/card';
import { runsWhole } from '../domain/kind-words';
import { nonResponders, planTick } from '../domain/plan';
import { buildImportString, hashMessage } from '../domain/render';
import { command } from '../store';
import { importBisSlots, loadTickState } from '../tick';
import { coordinatorPlanPreview, coordinatorPlanSet } from './plan-post';
import { raidNightPoll } from './raid-night';
import { coordinatorRecapApprove, coordinatorRecapGet, coordinatorRecapPreview } from './recap';

export { type AppEmojiIds, appEmojiId, parseAppEmoji, useAppEmoji } from '../domain/app-emoji';
export { renderRosterReply } from '../domain/card';
export {
  type DropoutAlert,
  diffEventChanges,
  type EventChangeDiff,
  renderChangeBatch,
  renderDropoutAlert,
  type SeatCandidate,
  seatCandidatesFor,
  snapshotForEvent,
} from '../domain/changes';
export { leadsChannelFor, signupChannelFor } from '../domain/plan';
export {
  livePlanWeek,
  type PlanClock,
  type PlanWeek,
  planClock,
  renderPlanPost,
  resolvePlanWeek,
} from '../domain/plan-post';
export { loadRecap, openRecapWeek, recapClock, recapEmpty } from '../domain/recap';
export { type RecapCard, recapCard } from '../domain/recap-card';
export { renderRecap, renderRecapDraft } from '../domain/recap-post';
export { renderStepFailure } from '../domain/render';
export {
  cardLink,
  type MySignupRow,
  renderMySignups,
  renderWeekPost,
  upcomingWindow,
  withCards,
} from '../domain/week-post';
export type {
  CoordinatorDeps,
  CoordinatorDiscord,
  CoordinatorPolls,
  CoordinatorRaids,
  CoordinatorStore,
  OpsAlertPort,
  RecapData,
  RecapLogs,
  RecapReads,
  TickAway,
  TickDrop,
  TickEvent,
  TickFailure,
  TickMember,
  TickPorts,
  TickRecorded,
  TickSource,
  TickState,
  TickUsuallyLate,
} from '../store';
export { runTick, sendReminderNow, sendTestDms, type TickReport } from '../tick';

/** A Discord snowflake id (channel, user, role). */
const snowflake = z.string().regex(/^\d{17,20}$/, 'a Discord id: 17–20 digits');

/** An IANA time zone, e.g. America/Los_Angeles. */
const timeZone = z.string().refine(
  (tz) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  },
  { message: 'an IANA time zone, e.g. America/Los_Angeles' },
);

export const coordinatorStatus = command({
  name: 'coordinator-status',
  description:
    'Whether the coordinator is running, its settings, and for each upcoming raid what it has ' +
    'done, what it will do next, and who among the expected ranks has not answered. ' +
    'Pass eventId to include only that upcoming raid.',
  tier: 'leader',
  input: z.object({ eventId: z.string().min(1).optional() }),
  handler: async (input, { guildId, deps, now }) => {
    const at = now();
    const state = await loadTickState(
      deps.tickSource,
      guildId,
      at,
      deps.gameFlavor,
      undefined,
      input,
    );
    const due = planTick(state, at, (tick) =>
      hashMessage(renderSignupPost(tick, state.members, { attendance: state.config.attendance })),
    );
    const upcoming = state.events.map((tick) => ({
      eventId: tick.event.id,
      name: tick.event.name,
      startsAt: tick.event.startsAt,
      status: tick.event.status,
      // The Bot tab's test DMs aren't part of a raid's progress.
      done: state.actions
        .filter(
          (a) =>
            a.eventId === tick.event.id &&
            a.status !== 'pending' &&
            !a.rule.startsWith(TEST_RULE_PREFIX),
        )
        .map((a) => ({ rule: a.rule, status: a.status, at: a.finishedAt })),
      dueNow: due
        .filter((a) => a.tick.event.id === tick.event.id)
        .map((a) => ('rule' in a ? a.rule : a.kind)),
      // The same rule the reminders and the officer digest use, so the site and Discord agree.
      waiting: nonResponders(state, tick).map((m) => ({
        memberId: m.memberId,
        displayName: m.displayName,
      })),
    }));
    const { config } = state;
    const reasoning = config.paused
      ? 'Paused: run coordinator-resume to restart it'
      : !config.signupChannelId
        ? 'Not configured: set signupChannelId with coordinator-config-set'
        : `Running; ${upcoming.length} upcoming raid${upcoming.length === 1 ? '' : 's'}`;
    return success({ config, upcoming }, { reasoning });
  },
});

export const coordinatorPause = command({
  name: 'coordinator-pause',
  description: 'Stop the coordinator: no posts, reminders, or locks until coordinator-resume.',
  tier: 'leader',
  mutation: true,
  input: z.object({}),
  handler: async (_input, { guildId, deps, now }) =>
    success(await deps.coordinator.setConfig(guildId, { paused: true }, now()), {
      reasoning: 'Coordinator paused',
    }),
});

export const coordinatorResume = command({
  name: 'coordinator-resume',
  description:
    'Restart a paused coordinator. Anything that came due while paused goes out on the next tick.',
  tier: 'leader',
  mutation: true,
  input: z.object({}),
  handler: async (_input, { guildId, deps, now }) =>
    success(await deps.coordinator.setConfig(guildId, { paused: false }, now()), {
      reasoning: 'Coordinator running',
    }),
});

export const coordinatorRun = command({
  name: 'coordinator-run',
  description:
    'Run a coordinator tick now instead of waiting for the schedule (it runs every few minutes). ' +
    'Safe to repeat: nothing is sent twice.',
  tier: 'leader',
  mutation: true,
  input: z.object({}),
  handler: async (_input, { guildId, deps }) => {
    const config = await deps.coordinator.getConfig(guildId);
    if (config.paused) {
      return error('COORDINATOR_PAUSED', 'The coordinator is paused', {
        suggestion: 'Run coordinator-resume first',
        retryable: false,
      });
    }
    await deps.scheduler.runTickNow(guildId);
    return success(
      { scheduled: true },
      { reasoning: 'Tick started; check coordinator-status shortly' },
    );
  },
});

export const coordinatorConfigSet = command({
  name: 'coordinator-config-set',
  description:
    'Set where the coordinator posts (signup and officer channels, and rosterChannelId for ' +
    "approved raid rosters; null: the raid's signup channel), whose answers it chases " +
    '(expectedRanks), whether it DMs non-responders (dmReminders) and which ranks get the DM ' +
    '(dmRanks; null for every rank), whether it posts the weekly roster ' +
    'and recruitment check (weeklyAssessment), whether each posted raid also gets a ' +
    'Discord server event (serverEvents; the bot needs the Create Events permission), ' +
    'whether Tentative signups get a DM asking if they can make it once the leads get the ' +
    'party draft (tentativeCheck), and whether the signup channel keeps an "Upcoming raids" ' +
    'post (every raid whose signup card is up and that has not started, cancelled ones left ' +
    'out) with a My signups button (weekPost). attendance: signup (members answer each raid; ' +
    'the default) or opt-out (the expected ranks are in for every guild raid unless an absence ' +
    'or their own answer says they are out; no reminders, reminder DMs, or Not answered list). ' +
    'The weekly plan post (planPost, off by default): on planPostDay (default wed) at ' +
    'planPostTime (HH:MM, default 18:00) in planPostTimeZone (null: the guild default zone), ' +
    "post the officers' plan for the week (coordinator-plan-set) and who's out of each guild " +
    'raid that week to planPostChannelId (null: the signup channel), kept up to date until the ' +
    "next week's. The weekly raid recap (recapPost, off by default): on recapPostDay (default " +
    'fri) at recapPostTime (default 09:00) in recapPostTimeZone (null: the guild default zone), ' +
    "post the last seven days' raids, first kills, and BIS loot to recapChannelId (required). A " +
    'draft goes to the leads channel a day earlier; recapApproval (default true) holds the post ' +
    'until an officer approves it (coordinator-recap-approve).',
  tier: 'officer',
  mutation: true,
  input: z.object({
    signupChannelId: snowflake.nullable().optional(),
    openSignupChannelId: snowflake.nullable().optional(),
    rosterChannelId: snowflake.nullable().optional(),
    leadsChannelId: snowflake.nullable().optional(),
    opsChannelId: snowflake.nullable().optional(),
    expectedRanks: z.array(z.enum(GUILD_RANKS)).min(1).optional(),
    dmReminders: z.boolean().optional(),
    dmRanks: z.array(z.enum(GUILD_RANKS)).min(1).nullable().optional(),
    serverEvents: z.boolean().optional(),
    weeklyAssessment: z.boolean().optional(),
    postRaidFeedbackSurvey: z.boolean().optional(),
    tentativeCheck: z.boolean().optional(),
    weekPost: z.boolean().optional(),
    attendance: z.enum(ATTENDANCE_MODES).optional(),
    planPost: z.boolean().optional(),
    planPostDay: z.enum(WEEKDAYS).optional(),
    planPostTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'a 24h time, HH:MM')
      .optional(),
    planPostTimeZone: timeZone.nullable().optional(),
    planPostChannelId: snowflake.nullable().optional(),
    recapPost: z.boolean().optional(),
    recapPostDay: z.enum(WEEKDAYS).optional(),
    recapPostTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'a 24h time, HH:MM')
      .optional(),
    recapPostTimeZone: timeZone.nullable().optional(),
    recapChannelId: snowflake.nullable().optional(),
    recapApproval: z.boolean().optional(),
  }),
  handler: async (input, { guildId, deps, now }) => {
    const patch = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
    const config = await deps.coordinator.setConfig(guildId, patch, now());
    return success(config, { reasoning: 'Coordinator settings saved' });
  },
});

export const coordinatorAttendanceGet = command({
  name: 'coordinator-attendance-get',
  description:
    'How the guild takes attendance: signup (members answer each raid) or opt-out (the expected ' +
    'ranks are in for every guild raid unless an absence or their own answer says they are out). ' +
    'The site words the raid card by it.',
  tier: 'friend',
  input: z.object({}),
  handler: async (_input, { guildId, deps }) => {
    const { attendance } = await deps.coordinator.getConfig(guildId);
    return success(
      { attendance },
      {
        reasoning:
          attendance === 'opt-out'
            ? "Opt-out: everyone expected is in unless they say they're out"
            : 'Signups: members answer each raid',
      },
    );
  },
});

export const coordinatorLog = command({
  name: 'coordinator-log',
  description:
    'Read coordinator actions for one eventId or a list of eventIds. The limit applies per raid, newest first.',
  tier: 'member',
  input: z
    .object({
      eventId: z.string().min(1).optional(),
      eventIds: z.array(z.string().min(1)).min(1).max(LOG_BATCH_SIZE).optional(),
      limit: z.number().int().min(1).max(200).default(50),
    })
    .refine(({ eventId, eventIds }) => (eventId === undefined) !== (eventIds === undefined), {
      message: 'Supply either eventId or eventIds.',
    }),
  handler: async ({ eventId, eventIds, limit }, { caller, guildId, deps }) => {
    const ids = eventId === undefined ? [...new Set(eventIds)] : [eventId];
    // The store sorts newest first, but its limit is global. Cap each raid before hiding tests.
    const rows = await deps.coordinator.listActions(guildId, {
      eventIds: ids,
      ...(ids.length === 1 ? { limit } : {}),
    });
    const counts = new Map<string, number>();
    const actions = rows.filter(({ eventId }) => {
      const count = counts.get(eventId) ?? 0;
      if (count >= limit) return false;
      counts.set(eventId, count + 1);
      return true;
    });
    // Test DMs (coordinator-test-dm) are for the leads on the Bot tab, not members' feeds.
    return success(
      tierAllows(caller.tier, 'leader')
        ? actions
        : actions.filter((a) => !a.rule.startsWith(TEST_RULE_PREFIX)),
    );
  },
});

export const coordinatorTestDm = command({
  name: 'coordinator-test-dm',
  description:
    "DM yourself the next raid's reminder DM and Tentative check, marked as a test with the " +
    'buttons off, to see what members get. Both show in the coordinator log on that raid.',
  tier: 'leader',
  mutation: true,
  input: z.object({}),
  handler: async (_input, { caller, guildId, deps, now, brand }) => {
    const state = await loadTickState(deps.tickSource, guildId, now(), deps.gameFlavor);
    const member = caller.memberId
      ? state.members.find((m) => m.memberId === caller.memberId)
      : undefined;
    if (!member) {
      return error('NOT_ON_DISCORD', `${brand.guildName} has no Discord account for you`, {
        suggestion: 'Sign in to the site with Discord, then try again',
        retryable: false,
      });
    }
    const [next] = state.events;
    if (!next) {
      return error('NO_UPCOMING_RAID', 'There is no upcoming raid to word the DMs from', {
        suggestion: 'Create a raid with raid-create, or wait for the schedule to make one',
        retryable: false,
      });
    }
    await deps.scheduler.sendTestDms(guildId, member.memberId);
    return success(
      { eventId: next.event.id, raidName: next.event.name, to: member.displayName },
      { reasoning: `Test DMs for ${next.event.name} are on their way to ${member.displayName}` },
    );
  },
});

/** How long a manual reminder (`coordinator-remind-now`) holds off a repeat to the same member. */
const REMIND_NOW_COOLDOWN_MS = 10 * 60 * 1000;

export const coordinatorRemindNow = command({
  name: 'coordinator-remind-now',
  description:
    'DM one non-responder the reminder to answer an upcoming raid, outside the schedule. Refused ' +
    "if they've already answered, or if they were reminded this way in the last 10 minutes.",
  tier: 'leader',
  mutation: true,
  input: z.object({ eventId: z.string().min(1), memberId: z.string().min(1) }),
  handler: async ({ eventId, memberId }, { guildId, deps, now }) => {
    const at = now();
    const state = await loadTickState(deps.tickSource, guildId, at, deps.gameFlavor);
    const tick = state.events.find((t) => t.event.id === eventId);
    if (!tick) {
      return error('RAID_NOT_UPCOMING', `No upcoming open or locked raid ${eventId}`, {
        suggestion: 'Pick a raid from raid-list that has not started, been completed, or cancelled',
        retryable: false,
      });
    }
    const member = state.members.find((m) => m.memberId === memberId);
    if (!member) {
      return error('MEMBER_NOT_FOUND', 'No such guild member', {
        suggestion: 'Check the member id against coordinator-status',
        retryable: false,
      });
    }
    if (isOptOut(state.config)) {
      return error(
        'OPT_OUT_ATTENDANCE',
        'This guild takes attendance opt-out: everyone expected is in unless they say they are out',
        {
          suggestion: 'Nobody needs a reminder; coordinator-config-set attendance changes the mode',
          retryable: false,
        },
      );
    }
    if (!nonResponders(state, tick).some((m) => m.memberId === memberId)) {
      return error(
        'ALREADY_ANSWERED',
        `${member.displayName} has already answered ${tick.event.name}`,
        {
          suggestion: 'coordinator-status lists who is still waiting',
          retryable: false,
        },
      );
    }
    const recent = (await deps.coordinator.listActions(guildId, { eventIds: [eventId] })).find(
      (a) =>
        a.rule === 'remind-now' &&
        a.target.startsWith(`${memberId}:`) &&
        a.status === 'sent' &&
        at - a.claimedAt < REMIND_NOW_COOLDOWN_MS,
    );
    if (recent) {
      return error(
        'REMINDER_COOLING',
        `${member.displayName} was reminded in the last 10 minutes`,
        {
          suggestion: 'Wait for the cooldown to pass before reminding them again',
          retryable: true,
        },
      );
    }
    await deps.scheduler.sendReminderNow(guildId, eventId, memberId);
    return success(
      { eventId, memberId, to: member.displayName },
      { reasoning: `Reminder for ${tick.event.name} is on its way to ${member.displayName}` },
    );
  },
});

export const coordinatorRepost = command({
  name: 'coordinator-repost',
  description:
    "Replace a raid's signup post with a fresh one (the old message is deleted). Use it after the " +
    'post was deleted or its layout changed.',
  tier: 'leader',
  mutation: true,
  input: z.object({ eventId: z.string().min(1) }),
  handler: async ({ eventId }, { guildId, deps, now }) => {
    const [post] = (await deps.coordinator.listActions(guildId, { eventIds: [eventId] })).filter(
      (a) => a.rule === 'post' && a.status === 'sent',
    );
    if (!post) {
      return error('NO_POST', 'That raid has no signup post yet', {
        suggestion: 'The next coordinator tick posts it; run coordinator-run to post it now',
        retryable: false,
      });
    }
    await deps.coordinator.completeAction(
      guildId,
      post.id,
      { status: 'failed', detail: 'repost requested' },
      now(),
    );
    await deps.scheduler.runTickNow(guildId);
    return success({ eventId }, { reasoning: 'A fresh post goes out on the next tick' });
  },
});

/** Every coordinator command, registered by apps/api through guild-kit. */
export const addonImportGet = command({
  name: 'addon-import-get',
  description:
    'The addon import string for an upcoming raid, or one sub-raid of a split raid (#418; a ' +
    'night of several raids that runs one with everyone also takes no subRaid): who ' +
    'goes by the comp, with their groups, ready to paste into the Vintage addon. The same ' +
    'string the coordinator posts to the officer channel when the roster is due.',
  tier: 'leader',
  input: z.object({ eventId: z.string().min(1), subRaid: z.number().int().min(1).optional() }),
  handler: async ({ eventId, subRaid }, { guildId, deps, now }) => {
    const at = now();
    const state = await loadTickState(deps.tickSource, guildId, at, deps.gameFlavor);
    const tick = state.events.find((t) => t.event.id === eventId);
    if (!tick) {
      return error('RAID_NOT_UPCOMING', `No upcoming open or locked raid ${eventId}`, {
        suggestion: 'Pick a raid from raid-list that has not started, been completed, or cancelled',
        retryable: false,
      });
    }
    // A night that also runs a raid with everyone together (Onyxia, then Barrow Deeps ×2) has a
    // whole-roster import as well as one per split raid.
    if (tick.event.subRaidCount && !subRaid && !runsWhole(tick.event)) {
      return error('SUBRAID_REQUIRED', `${tick.event.name} is split; give which sub-raid`, {
        suggestion: `Give a subRaid from 1 to ${tick.event.subRaidCount}`,
        retryable: false,
      });
    }
    if (subRaid && (!tick.event.subRaidCount || subRaid > tick.event.subRaidCount)) {
      return error('SUBRAID_NOT_FOUND', `${tick.event.name} has no such sub-raid`, {
        suggestion: tick.event.subRaidCount
          ? `Give a subRaid from 1 to ${tick.event.subRaidCount}`
          : "This raid isn't split",
        retryable: false,
      });
    }
    const { characters, encoded } = buildImportString(tick, state.members, guildId, at, {
      subRaid: subRaid ?? null,
      bis: await importBisSlots(deps.tickSource, guildId, tick.event.startsAt),
    });
    if (!encoded.ok) {
      return error('IMPORT_BUILD_FAILED', `Could not build the import: ${encoded.error.message}`, {
        suggestion: 'Check the signups for missing characters, then try again',
        retryable: false,
      });
    }
    return success(
      { eventId, name: tick.event.name, characters, importString: encoded.value },
      { reasoning: `${characters} characters for ${tick.event.name}` },
    );
  },
});

export const coordinatorCommands = [
  coordinatorStatus,
  coordinatorPause,
  coordinatorResume,
  coordinatorRun,
  coordinatorConfigSet,
  coordinatorAttendanceGet,
  coordinatorPlanSet,
  coordinatorPlanPreview,
  coordinatorRecapGet,
  coordinatorRecapPreview,
  coordinatorRecapApprove,
  coordinatorLog,
  coordinatorRepost,
  coordinatorTestDm,
  coordinatorRemindNow,
  raidNightPoll,
  addonImportGet,
] as const;
