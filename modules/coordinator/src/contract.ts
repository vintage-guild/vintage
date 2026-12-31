// Public surface of the coordinator module. Other modules import only this file.

import type { GuildRank } from '@vintage/identity/contract';
import type {
  EventKind,
  LateMinutes,
  RaidAccess,
  RoleTargets,
  RosterState,
  SignupStatus,
  Weekday,
} from '@vintage/raids/contract';
import type { RaidDifficulty, Role } from '@vintage/wow-data';

/** Maximum number of raids per coordinator-log request. */
export const LOG_BATCH_SIZE = 50;

/** Guild-wide coordinator settings. Timings live on each raids schedule (PLAN §6.2). */
export interface CoordinatorConfig {
  guildId: string;
  /** Where guild-raid signup posts and reminders go (e.g. #raid-signups). */
  signupChannelId: string | null;
  /** Where open-raid (pug) signup posts go; falls back to signupChannelId when null. */
  openSignupChannelId: string | null;
  /**
   * Where a raid's approved roster goes (e.g. #raid-discussion); null is the raid's signup
   * channel. Open raids with their own signup channel keep their roster there.
   */
  rosterChannelId: string | null;
  /** Raid-leader and officer channel for digests, party drafts, change alerts, and import strings; falls back to opsChannelId. */
  leadsChannelId: string | null;
  /** Officer channel for errors, admin notices, and weekly assessment (e.g. #vintage-ops). */
  opsChannelId: string | null;
  /** Ranks expected to answer every raid; the non-responders among them get reminded. */
  expectedRanks: GuildRank[];
  /** DM non-responders at the last reminder. Members can still opt out in their prefs. */
  dmReminders: boolean;
  /**
   * Only non-responders with one of these ranks get the reminder DM; null DMs every
   * non-responder (the default). `['officer']` keeps DMs to officers while testing.
   */
  dmRanks: GuildRank[] | null;
  /**
   * Keep a Discord server event (the Events list) in step with each posted raid. Off by default;
   * the bot needs the CREATE_EVENTS permission first (SETUP.md).
   */
  serverEvents: boolean;
  /** Post the weekly roster and recruitment check to the ops channel (Mondays from 16:00 UTC). Off until an officer turns it on. */
  weeklyAssessment: boolean;
  /** Open a short anonymous feedback survey when a raid completes (#65). Off by default. */
  postRaidFeedbackSurvey: boolean;
  /**
   * Once the leads get the party draft, DM everyone signed up as Tentative to ask whether they
   * can make it, with buttons that update their signup. Off until an officer turns it on.
   */
  tentativeCheck: boolean;
  /**
   * Keep one "Upcoming raids" post in the signup channel (every raid whose signup card is up and
   * hasn't started), edited in place, with a My signups button. Off until an officer turns it on.
   */
  weekPost: boolean;
  /**
   * How the guild takes attendance (second-guild plan, workstream D). `signup` (the default):
   * members answer each raid's post and the bot chases whoever hasn't. `opt-out`: everyone of the
   * expected ranks is in for every guild raid unless an absence or their own answer says they're
   * out, so there are no reminders, reminder DMs, or "Not answered" list, and the raid post shows
   * the plan and who's out.
   */
  attendance: AttendanceMode;
  /**
   * The weekly plan post (second-guild plan, D5): once a week, on `planPostDay` at `planPostTime`
   * in `planPostTimeZone`, post the officers' plan for the week (`coordinator-plan-set`) and who's
   * out of each guild raid that week, then keep it up to date until the next one. Off by default.
   */
  planPost: boolean;
  /** The weekday the plan post goes out, in the plan post's zone. Default `wed`. */
  planPostDay: Weekday;
  /** The local time the plan post goes out, `HH:MM` (24h). Default `18:00`. */
  planPostTime: string;
  /** IANA zone for the plan post's day and time; null is the guild's default zone. */
  planPostTimeZone: string | null;
  /** Where the plan post goes; null is the signup channel. */
  planPostChannelId: string | null;
  /**
   * The weekly raid recap: once a week, on `recapPostDay` at `recapPostTime`, post the last seven
   * days' raids, first kills, and BIS loot to `recapChannelId`. A draft goes to the leads channel
   * a day earlier. Off by default.
   */
  recapPost: boolean;
  /** The weekday the recap goes out, in the recap's zone. Default `fri`. */
  recapPostDay: Weekday;
  /** The local time the recap goes out, `HH:MM` (24h). Default `09:00`. */
  recapPostTime: string;
  /** IANA zone for the recap's day and time; null is the guild's default zone. */
  recapPostTimeZone: string | null;
  /** The announcement channel the recap goes to; without one it isn't posted. */
  recapChannelId: string | null;
  /** Wait for an officer to approve each recap (`coordinator-recap-approve`). On by default. */
  recapApproval: boolean;
  /** Paused: ticks do nothing until resumed. */
  paused: boolean;
  updatedAt: number;
}

export const ATTENDANCE_MODES = ['signup', 'opt-out'] as const;
/** `signup`: members answer each raid. `opt-out`: the expected ranks are in unless they're out. */
export type AttendanceMode = (typeof ATTENDANCE_MODES)[number];

/** True when the guild takes attendance opt-out (everyone expected is in unless out). */
export const isOptOut = (config: Pick<CoordinatorConfig, 'attendance'>): boolean =>
  config.attendance === 'opt-out';

/** OnO (One Night Only) raiders are left out: they sign up without reminders (TJ, 2026-12-29). */
export const DEFAULT_EXPECTED_RANKS: GuildRank[] = [
  'officer',
  'raid-leader',
  'raider',
  'flex-raider',
];

export function defaultConfig(guildId: string): CoordinatorConfig {
  return {
    guildId,
    signupChannelId: null,
    openSignupChannelId: null,
    rosterChannelId: null,
    leadsChannelId: null,
    opsChannelId: null,
    expectedRanks: [...DEFAULT_EXPECTED_RANKS],
    dmReminders: true,
    dmRanks: null,
    serverEvents: false,
    weeklyAssessment: false,
    postRaidFeedbackSurvey: false,
    tentativeCheck: false,
    weekPost: false,
    attendance: 'signup',
    planPost: false,
    planPostDay: 'wed',
    planPostTime: '18:00',
    planPostTimeZone: null,
    planPostChannelId: null,
    recapPost: false,
    recapPostDay: 'fri',
    recapPostTime: '09:00',
    recapPostTimeZone: null,
    recapChannelId: null,
    recapApproval: true,
    paused: false,
    updatedAt: 0,
  };
}

/**
 * What triggered an action: `post`, `remind-72h`, `dm-24h`, `digest`, `tentative-check`,
 * `tentative-answer` (logged when the member answers that DM), `lock`, `final-roster`,
 * `import-string`, `server-event`, `server-event-cancel`, or `raid-summary`. Together with the event and target it is the idempotency key.
 */
export type CoordinatorRule = string;

/** How long after a raid starts its recorded export still gets a summary post (#221). */
export const SUMMARY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export const ACTION_STATUSES = ['pending', 'sent', 'skipped', 'failed'] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];

/** One thing the coordinator did (or decided not to do), and why: the answer to "why did the bot ping me?". */
export interface CoordinatorAction {
  id: string;
  guildId: string;
  eventId: string;
  rule: CoordinatorRule;
  /** A Discord channel id, a member id (DMs), or the event id (lock). */
  target: string;
  status: ActionStatus;
  discordMessageId: string | null;
  /** Why it was skipped or failed, or a short note. */
  detail: string | null;
  /** For the signup post: hash of what was last rendered, so edits happen only on change. */
  renderHash: string | null;
  claimedAt: number;
  finishedAt: number | null;
}

export const COORDINATOR_COMMANDS = [
  'coordinator-status',
  'coordinator-pause',
  'coordinator-resume',
  'coordinator-run',
  'coordinator-config-set',
  'coordinator-attendance-get',
  'coordinator-plan-set',
  'coordinator-plan-preview',
  'coordinator-recap-get',
  'coordinator-recap-preview',
  'coordinator-recap-approve',
  'coordinator-log',
  'coordinator-repost',
  'raid-night-poll',
  'addon-import-get',
] as const;
export type CoordinatorCommandName = (typeof COORDINATOR_COMMANDS)[number];

/**
 * The tentative-check DM's buttons: `tentative-check:<eventId>:<answer>`. `yes` answers Going,
 * `no` answers Absent, and `unsure` leaves the signup Tentative (apps/api/src/discord-tentative.ts).
 */
export const TENTATIVE_CHECK_PREFIX = 'tentative-check';
/** The log rule for a member's answer to the tentative-check DM; its detail says what they chose. */
export const TENTATIVE_ANSWER_RULE = 'tentative-answer';
/**
 * Log rules for the Bot tab's test DMs (`coordinator-test-dm`) start with this. They're logged on
 * the next raid so the Bot tab shows them, but a raid's progress and members' feeds leave them out.
 */
export const TEST_RULE_PREFIX = 'test-';
export const TENTATIVE_ANSWERS = ['yes', 'no', 'unsure'] as const;
export type TentativeAnswer = (typeof TENTATIVE_ANSWERS)[number];

/** The week post belongs to no single raid; the action log files it under this event id. */
export const WEEK_POST_EVENT_ID = 'week-post';
/** The week post's log rule; its target is the signup channel. */
export const WEEK_POST_RULE = 'week-post';
/** One move of the week post below a new signup card, claimed per card (target: its action id). */
export const WEEK_POST_MOVE_RULE = 'week-post-move';
/**
 * How many days ahead the upcoming raids post (still `weekPost` in config and the log) and the My
 * signups reply look: longer than any schedule's lead window (28 days max), like apps/api's tick
 * lookahead, so every raid with a signup card posted is in it.
 */
export const UPCOMING_POST_DAYS = 29;
/** Custom id of the week post's My signups button (apps/api/src/discord-week.ts). */
export const MY_SIGNUPS_ID = 'my-signups';

/** The weekly plan post belongs to no single raid; the action log files it under this event id. */
export const PLAN_POST_EVENT_ID = 'plan-post';
/** The weekly plan post's log rule for one week: `plan-post-2026-12-16` (the week's post day). */
export const planPostRule = (week: string) => `${PLAN_POST_EVENT_ID}-${week}`;
/**
 * How far back a tick source loads weekly plans: a week (the post in its week) plus a day, so a
 * week named in any zone is still loaded.
 */
export const PLAN_LOOKBACK_DAYS = 8;
/** The earliest week (`YYYY-MM-DD`) a tick source loads plans from. */
export const planLookback = (now: number): string =>
  new Date(now - PLAN_LOOKBACK_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
/** The weekly recap belongs to no single raid; the action log files it under this event id. */
export const RECAP_EVENT_ID = 'raid-recap';
/** Log rules for one week's recap, named by its post day: the post, its draft, its approval. */
export const recapPostRule = (week: string) => `recap-post-${week}`;
export const recapDraftRule = (week: string) => `recap-draft-${week}`;
/** An officer's approval: its detail is their member id, its target the week. */
export const recapApprovedRule = (week: string) => `recap-approved-${week}`;
/** The draft's Approve button: `recap-approve:<week>` (apps/api/src/discord-leads.ts). */
export const RECAP_APPROVE_PREFIX = 'recap-approve';
/** The longest plan text officers can save; the post's embed holds it with room for the raids. */
export const PLAN_TEXT_MAX = 2000;

/**
 * The officers' plan for one week (`coordinator-plan-set`), shown in that week's plan post. A week
 * is named by its post day: the local date (`YYYY-MM-DD`) of `planPostDay` that starts it.
 */
export interface WeeklyPlan {
  guildId: string;
  /** The week's post day in the plan post's zone, `YYYY-MM-DD`. */
  week: string;
  text: string;
  /** The member who saved it last; null for the system. */
  updatedBy: string | null;
  updatedAt: number;
}

/** The polls tag the coordinator owns: polls it opened to pick a raid night. */
export const RAID_NIGHT_TAG = 'raid-night';

export const RAID_NIGHT_OUTCOMES = ['pending', 'created', 'unresolved', 'cancelled'] as const;
/**
 * `pending` until its poll closes; then `created` (the winning time became a raid),
 * `unresolved` (a tie, no quorum, no votes, or the time had passed; officers are told), or
 * `cancelled` (the poll was cancelled).
 */
export type RaidNightOutcome = (typeof RAID_NIGHT_OUTCOMES)[number];

/**
 * A raid-night poll: the raid to create once members pick a time. The poll holds the candidate
 * start times (each option's `value`); this holds everything else about the raid.
 */
/** Every event kind a raid-night poll can schedule (`mythic-plus` is retail-only, checked by flavor). */
export const RAID_NIGHT_KINDS = [
  'raid',
  'dungeon',
  'battleground',
  'other',
  'mythic-plus',
] as const;
export type RaidNightKind = Extract<EventKind, (typeof RAID_NIGHT_KINDS)[number]>;

export interface RaidNight {
  id: string;
  guildId: string;
  pollId: string;
  name: string;
  instance: string;
  /** The kind of event the winner becomes; nights from before kinds existed are raids. */
  kind: RaidNightKind;
  /** Guild raid or open (pugs welcome); nights from before access existed are guild. */
  access: RaidAccess;
  /** Null: an open `other` event (no cap, no queue). */
  size: number | null;
  /** A retail raid's difficulty; omitted/null on Forever and older rows. */
  difficulty?: RaidDifficulty | null;
  /** A Mythic+ run's keystone level; omitted/null on every other kind and older rows. */
  keystoneLevel?: number | null;
  /** Carried to the event; null means the kind's default. */
  roleTargets: RoleTargets | null;
  durationMinutes: number;
  createdBy: string;
  createdAt: number;
  outcome: RaidNightOutcome;
  /** The raid created from the winner, once `created`. */
  raidEventId: string | null;
  /** Why it ended the way it did, in words, once resolved. */
  detail: string | null;
}

/**
 * Last announced state for one member on one raid, seeded at T-24h digest and updated after each
 * `#leads` change post (signup-improvements §4, row 9).
 */
export interface AnnouncedMemberState {
  guildId: string;
  eventId: string;
  memberId: string;
  signupId: string | null;
  characterName: string | null;
  class: string | null;
  spec: string | null;
  role: Role | null;
  status: SignupStatus | null;
  lateMinutes: LateMinutes | null;
  note: string | null;
  seated: boolean;
  group: number | null;
  roster: RosterState | null;
  updatedAt: number;
  updatedBy: string | null;
  absenceSummary: string | null;
  /** For the sentinel `__raid__` metadata row: last announced event size and comp targets. */
  eventSize?: number | null;
  eventRoleTargets?: RoleTargets | null;
  announcedAt: number;
}

/** Events the coordinator emits on the core event bus (PLAN §4.3). None yet. */
export type CoordinatorEvents = Record<never, never>;
