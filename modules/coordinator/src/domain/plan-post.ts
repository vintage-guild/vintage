// The weekly plan post (second-guild plan, D5): once a week, on the guild's post day and time, one
// message with the officers' plan for the week and who's out of each guild raid that week, kept up
// to date until the next week's. Pure: the week's clock and the message, from data.
import { discordColor } from '@vintage/design-tokens';
import {
  discordTimestamp,
  EMBED_LIMITS,
  type EmbedField,
  embed,
  type MessageData,
  TimestampStyle,
} from '@vintage/discord-kit';
import {
  FALLBACK_TIME_ZONE,
  localDateOf,
  parseCalendarDate,
  takesImplicit,
  WEEKDAYS,
  type Weekday,
  zonedTime,
} from '@vintage/raids/contract';
import type { CoordinatorConfig, WeeklyPlan } from '../contract';
import type { TickEvent, TickState } from '../store';
import { absentNames } from './card';
import { cardTitle, countOf } from './kind-words';
import { visibleRoster } from './render';
import type { ServerEventLinks } from './server-event';
import { cardLink } from './week-post';

const DAY = 24 * 60 * 60 * 1000;
/** Discord's cap on one embed's characters, all fields together, less a margin. */
const EMBED_TOTAL = 5800;
/** At most this many raids are listed; a week rarely has more than four guild raids. */
export const PLAN_POST_RAIDS = 10;

/** When the plan post goes out: a weekday and local time in a zone. */
export interface PlanClock {
  day: Weekday;
  /** `HH:MM`, 24h. */
  time: string;
  /** IANA zone. */
  zone: string;
}

/** The plan post's clock from the config; a config with no zone uses `fallbackZone`. */
export function planClock(
  config: Pick<CoordinatorConfig, 'planPostDay' | 'planPostTime' | 'planPostTimeZone'>,
  fallbackZone: string = FALLBACK_TIME_ZONE,
): PlanClock {
  return {
    day: config.planPostDay,
    time: config.planPostTime,
    zone: config.planPostTimeZone ?? fallbackZone,
  };
}

/** One week of plan posts: named by its post day, from its post time to the next week's. */
export interface PlanWeek {
  /** The post day in the clock's zone, `YYYY-MM-DD`. */
  week: string;
  /** When the week's post goes out. */
  startsAt: number;
  /** When the next week's post goes out; this week's raids start before it. */
  endsAt: number;
}

/** A calendar date `days` after (or before) another, both `YYYY-MM-DD`. */
export function addDays(date: string, days: number): string {
  const parsed = parseCalendarDate(date);
  if (!parsed) throw new Error(`not a calendar date: ${date}`);
  return new Date((parsed.epochDay + days) * DAY).toISOString().slice(0, 10);
}

/** The post day on or before a date: the week the date falls in. */
export function planWeekOf(date: string, day: Weekday): string {
  const parsed = parseCalendarDate(date);
  if (!parsed) throw new Error(`not a calendar date: ${date}`);
  const weekday = new Date(parsed.epochDay * DAY).getUTCDay();
  return addDays(date, -((weekday - WEEKDAYS.indexOf(day) + 7) % 7));
}

/** The local time `time` on `date` in `zone`. */
function at(date: string, time: string, zone: string): number {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  return zonedTime(
    { year: year ?? 0, month: month ?? 0, day: day ?? 0, hour: hour ?? 0, minute: minute ?? 0 },
    zone,
  );
}

/** A week by its post day (any date in it works too). */
export function planWeek(date: string, clock: PlanClock): PlanWeek {
  const week = planWeekOf(date, clock.day);
  return {
    week,
    startsAt: at(week, clock.time, clock.zone),
    endsAt: at(addDays(week, 7), clock.time, clock.zone),
  };
}

/**
 * The week whose post is live now: the latest post time at or before `now`. The tick posts it,
 * or edits it if it's already up. On the post day before the post time, that's last week's.
 */
export function livePlanWeek(now: number, clock: PlanClock): PlanWeek {
  const current = planWeek(localDateOf(now, clock.zone), clock);
  return now >= current.startsAt ? current : planWeek(addDays(current.week, -7), clock);
}

/** Which week a command means: `this` (the week today is in, by its post day), `next`, or a date in it. */
export type PlanWeekChoice = 'this' | 'next' | string;

/**
 * The week a command means. `this` is the week today falls in counting from its post day, so on
 * the post day it's the post about to go out (or just out), and the day before it's last week's.
 */
export function resolvePlanWeek(choice: PlanWeekChoice, now: number, clock: PlanClock): PlanWeek {
  const today = planWeekOf(localDateOf(now, clock.zone), clock.day);
  if (choice === 'this') return planWeek(today, clock);
  if (choice === 'next') return planWeek(addDays(today, 7), clock);
  return planWeek(choice, clock);
}

/**
 * The raids a week's plan post lists: guild raids (the ones opt-out counts everyone in for)
 * starting in the week that haven't started yet, soonest first. A raid shows once the coordinator
 * sees it (its `leadDays` before), so a lead of 7 days lists the whole week at the post time.
 */
export function planRaids(state: Pick<TickState, 'events'>, week: PlanWeek, now: number) {
  return state.events
    .filter(
      ({ event }) =>
        takesImplicit(event) &&
        (event.status === 'open' || event.status === 'locked') &&
        event.startsAt >= Math.max(now, week.startsAt) &&
        event.startsAt < week.endsAt,
    )
    .sort((a, b) => a.event.startsAt - b.event.startsAt)
    .slice(0, PLAN_POST_RAIDS);
}

/** Who's out of a raid: declined answers and absences, the same names the raid post lists. */
export const outOf = (tick: Pick<TickEvent, 'signups' | 'away'>): string[] =>
  absentNames(tick.signups, tick.away);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Dec 16" from `2026-12-16`. */
export function weekLabel(week: string): string {
  const [, month, day] = week.split('-');
  return `${MONTHS[Number(month) - 1] ?? month} ${Number(day)}`;
}

/** Names joined with commas, cut to whole names within `max` characters and "+N more". */
function namesWithin(names: readonly string[], max: number): string {
  const all = names.join(', ');
  if (all.length <= max) return all;
  for (let kept = names.length - 1; kept > 0; kept--) {
    const text = `${names.slice(0, kept).join(', ')} +${names.length - kept} more`;
    if (text.length <= max) return text;
  }
  return `${names.length} people`;
}

export interface PlanPostInput {
  week: PlanWeek;
  /** The officers' plan for the week; null before they save one. */
  plan: WeeklyPlan | null;
  state: Pick<TickState, 'events' | 'members' | 'actions' | 'config'>;
  now: number;
  links?: ServerEventLinks;
}

const NO_PLAN = '-# No plan from the officers yet.';
const NO_RAIDS = '-# No guild raids left this week.';

/** One raid's field: when, how many are in, a link to its post, and who's out by name. */
function raidField(
  tick: TickEvent,
  input: PlanPostInput,
  optOut: boolean,
  budget: number,
): EmbedField {
  const out = outOf(tick);
  const going = visibleRoster(tick, input.state.members).going.length;
  const link = cardLink(input.links, tick.event.id, input.state.actions);
  const counts = [
    `${countOf(going, tick.event)} ${optOut ? 'in' : 'going'}`,
    `${out.length} out`,
    ...(link ? [`[Raid post](${link})`] : []),
  ].join(' · ');
  const head = `${discordTimestamp(tick.event.startsAt, TimestampStyle.LONG_DATE_TIME)}\n-# ${counts}\n`;
  const outLine = out.length
    ? `**Out** ${namesWithin(out, Math.max(0, budget - head.length - '**Out** '.length))}`
    : "Nobody's out";
  return { name: cardTitle(tick.event), value: `${head}${outLine}` };
}

/**
 * The weekly plan post: the officers' plan text, then one field per guild raid left in the week
 * with who's out. Never pings: the plan text may hold mentions, and it's posted as written.
 */
export function renderPlanPost(input: PlanPostInput): MessageData {
  const { week, plan, state, now } = input;
  const raids = planRaids(state, week, now);
  const optOut = state.config.attendance === 'opt-out';
  const text = plan?.text.trim() || NO_PLAN;
  const description = raids.length ? text : `${text}\n\n${NO_RAIDS}`;
  const title = `Plan for the week of ${weekLabel(week.week)}`;
  const names = raids.reduce((n, t) => n + cardTitle(t.event).length, 0);
  // Share what's left of the embed's characters between the raids, each within a field's cap.
  const room = EMBED_TOTAL - title.length - description.length - names;
  const budget = Math.min(EMBED_LIMITS.fieldValue, Math.floor(room / Math.max(1, raids.length)));
  return {
    embeds: [
      embed({
        title,
        description,
        color: discordColor('color.accent.secondary'),
        fields: raids.map((tick) => raidField(tick, input, optOut, budget)),
      }),
    ],
    allowed_mentions: { parse: [] },
  };
}
