// The weekly plan post's commands (second-guild plan, D5): officers save a week's plan text, and
// leaders (or agents) preview the post the tick would send for a week.
import { error, success } from '@vintage/guild-kit';
import { parseCalendarDate } from '@vintage/raids/contract';
import { z } from 'zod';
import { PLAN_POST_EVENT_ID, PLAN_TEXT_MAX, planPostRule } from '../contract';
import {
  outOf,
  planClock,
  planRaids,
  renderPlanPost,
  resolvePlanWeek,
  weekLabel,
} from '../domain/plan-post';
import { command } from '../store';

/** `this` (the default), `next`, or any date in the week, `YYYY-MM-DD`. */
const weekSchema = z
  .union([
    z.enum(['this', 'next']),
    z.string().refine((d) => parseCalendarDate(d) !== null, { message: 'a date, YYYY-MM-DD' }),
  ])
  .default('this');

const WEEK_HELP =
  'week: this (the default: the week today is in, counted from the plan post day), next, or ' +
  'any date in the week (YYYY-MM-DD)';

export const coordinatorPlanSet = command({
  name: 'coordinator-plan-set',
  description:
    "Save the officers' plan for a week, shown in that week's plan post above who's out of each " +
    `guild raid. text: up to ${PLAN_TEXT_MAX} characters, posted as written (it never pings); ` +
    `null clears it. ${WEEK_HELP}. A plan post already up is edited within seconds.`,
  tier: 'officer',
  mutation: true,
  input: z.object({
    text: z.string().trim().min(1).max(PLAN_TEXT_MAX).nullable(),
    week: weekSchema,
  }),
  handler: async ({ text, week: choice }, { caller, guildId, deps, now, brand }) => {
    const at = now();
    const config = await deps.coordinator.getConfig(guildId);
    const week = resolvePlanWeek(choice, at, planClock(config, brand.defaultTimeZone));
    const label = weekLabel(week.week);
    if (week.endsAt <= at) {
      return error('WEEK_PASSED', `The week of ${label} is over`, {
        suggestion: 'Give week: this or next, or a date from this week on',
        retryable: false,
      });
    }
    const plan = await deps.coordinator.setWeeklyPlan(
      guildId,
      week.week,
      text,
      caller.memberId ?? null,
      at,
    );
    // The week's post is up (or due): edit it now rather than at the next scheduled tick.
    const live = config.planPost && !config.paused && at >= week.startsAt;
    if (live) await deps.scheduler.runTickNow(guildId);
    const saved =
      text === null
        ? `Plan cleared for the week of ${label}`
        : `Plan saved for the week of ${label}`;
    const reasoning = !config.planPost
      ? `${saved}; the weekly plan post is off (coordinator-config-set planPost: true turns it on)`
      : live
        ? `${saved}; the post updates in a few seconds`
        : `${saved}; it goes out with the week's plan post`;
    return success(
      {
        week: week.week,
        postsAt: week.startsAt,
        endsAt: week.endsAt,
        planPost: config.planPost,
        plan,
      },
      { reasoning },
    );
  },
});

export const coordinatorPlanPreview = command({
  name: 'coordinator-plan-preview',
  description:
    "Preview a week's plan post without sending it: when it goes out and where, whether it's up, " +
    "the officers' plan text, who's out of each guild raid left in the week, and the message " +
    '(links to the raid posts are added when the tick sends it). Raids show once the ' +
    `coordinator sees them (their schedule's lead days before). ${WEEK_HELP}.`,
  tier: 'leader',
  input: z.object({ week: weekSchema }),
  handler: async ({ week: choice }, { guildId, deps, now, brand }) => {
    const at = now();
    const state = await deps.tickSource.load(guildId, at);
    const { config } = state;
    const week = resolvePlanWeek(choice, at, planClock(config, brand.defaultTimeZone));
    const plan =
      (await deps.coordinator.listWeeklyPlans(guildId, { from: week.week })).find(
        (p) => p.week === week.week,
      ) ?? null;
    const channelId = config.planPostChannelId ?? config.signupChannelId;
    const sent = state.actions.find(
      (a) =>
        a.eventId === PLAN_POST_EVENT_ID &&
        a.rule === planPostRule(week.week) &&
        a.status === 'sent' &&
        a.discordMessageId,
    );
    const raids = planRaids(state, week, at).map((tick) => ({
      eventId: tick.event.id,
      name: tick.event.name,
      startsAt: tick.event.startsAt,
      out: outOf(tick),
    }));
    const message = renderPlanPost({ week, plan, state, now: at });
    const label = weekLabel(week.week);
    const reasoning = !config.planPost
      ? `The weekly plan post is off; coordinator-config-set planPost: true turns it on`
      : !channelId
        ? 'No channel to post in: set planPostChannelId or signupChannelId'
        : sent
          ? `The plan post for the week of ${label} is up`
          : `The plan post for the week of ${label} isn't up yet`;
    return success(
      {
        week: week.week,
        postsAt: week.startsAt,
        endsAt: week.endsAt,
        planPost: config.planPost,
        channelId,
        posted: sent ? { channelId: sent.target, messageId: sent.discordMessageId } : null,
        plan,
        raids,
        message,
      },
      { reasoning },
    );
  },
});
