import type { DecisionsPort } from '@vintage/decisions';
import type { MessageData, ScheduledEventData } from '@vintage/discord-kit';
import { type Caller, type CommandResult, commandsFor, type Tier } from '@vintage/guild-kit';
import type { GuildRank } from '@vintage/identity/contract';
import type { LogParse, LogReport } from '@vintage/logs/contract';
import type { Poll, Survey } from '@vintage/polls/contract';
import type {
  LateMinutes,
  RaidAccess,
  RaidAttendance,
  RaidEvent,
  RaidGroup,
  RaidRecord,
  RecordBosses,
  RoleTargets,
  ScheduleTimings,
  Signup,
} from '@vintage/raids/contract';
import type { ClassNeed } from '@vintage/site/contract';
import type { GameFlavor, RaidDifficulty } from '@vintage/wow-data';
import type {
  ActionStatus,
  AnnouncedMemberState,
  CoordinatorAction,
  CoordinatorConfig,
  RaidNight,
  RaidNightKind,
  RaidNightOutcome,
  WeeklyPlan,
} from './contract';

export interface ActionKey {
  guildId: string;
  eventId: string;
  rule: string;
  target: string;
}

/** The coordinator's own data: config and the action log. */
export interface CoordinatorStore {
  /** The guild's config, or the defaults when none was saved. */
  getConfig(guildId: string): Promise<CoordinatorConfig>;
  setConfig(
    guildId: string,
    patch: Partial<Omit<CoordinatorConfig, 'guildId' | 'updatedAt'>>,
    now: number,
  ): Promise<CoordinatorConfig>;
  /** Newest first. */
  listActions(
    guildId: string,
    filter?: { eventIds?: string[]; limit?: number },
  ): Promise<CoordinatorAction[]>;
  /**
   * Atomically take the right to perform an action. Returns null when it was already sent or
   * skipped, or another tick claimed it in the last `staleMs`. A failed or stale claim is retaken
   * (`retry: true`).
   */
  claimAction(
    key: ActionKey,
    now: number,
    staleMs: number,
  ): Promise<{ action: CoordinatorAction; retry: boolean } | null>;
  completeAction(
    guildId: string,
    actionId: string,
    result: {
      status: Exclude<ActionStatus, 'pending'>;
      discordMessageId?: string | null;
      detail?: string | null;
      renderHash?: string | null;
    },
    now: number,
  ): Promise<CoordinatorAction>;
  setRenderHash(guildId: string, actionId: string, renderHash: string): Promise<void>;

  /** Oldest first. */
  listRaidNights(guildId: string, filter?: { outcome?: RaidNightOutcome }): Promise<RaidNight[]>;
  insertRaidNight(raidNight: Omit<RaidNight, 'id'>): Promise<RaidNight>;
  updateRaidNight(
    guildId: string,
    raidNightId: string,
    patch: Partial<Pick<RaidNight, 'outcome' | 'raidEventId' | 'detail'>>,
  ): Promise<RaidNight>;

  /** The officers' weekly plans for weeks on or after `from` (`YYYY-MM-DD`), oldest first. */
  listWeeklyPlans(guildId: string, filter?: { from?: string }): Promise<WeeklyPlan[]>;
  /** Save one week's plan text, or clear it with null (then it returns null). */
  setWeeklyPlan(
    guildId: string,
    week: string,
    text: string | null,
    updatedBy: string | null,
    now: number,
  ): Promise<WeeklyPlan | null>;

  /** Last announced member state for `#leads` change-feed diffing (optional on legacy stores). */
  listAnnouncedState?(guildId: string, eventIds: string[]): Promise<AnnouncedMemberState[]>;
  upsertAnnouncedState?(rows: AnnouncedMemberState[]): Promise<void>;
}

/** A guild member as the coordinator sees them. */
export interface TickMember {
  memberId: string;
  discordId: string;
  displayName: string;
  rank: GuildRank | null;
  /** Permission tier; can be above the rank's own (an officer who raids as OnO). */
  tier?: Tier;
  dmOptOut: boolean;
}

/** A member covered as away by an active absence for a guild raid (no signup on that raid). */
export interface TickAway {
  memberId: string;
  displayName: string;
  reason: string | null;
  /** Human-readable dates/weekly summary, e.g. "Dec 3 to Dec 7" or "Wednesdays". */
  summary: string;
}

/** A member whose weekly rule makes a guild raid a late night (no signup on that raid). */
export interface TickUsuallyLate {
  memberId: string;
  displayName: string;
  lateMinutes: LateMinutes;
}

export interface TickEvent {
  event: RaidEvent;
  /** The schedule's timings, or the raids defaults for one-off raids. */
  timings: ScheduleTimings;
  signups: Signup[];
  /**
   * Guild-raid members covered as away by an active absence (no signup yet), and in an opt-out
   * guild, members a leader removed from the raid (`roster-remove`, reason "removed by a leader").
   */
  away?: TickAway[];
  /** Guild-raid members whose weekly rule marks this night as late (no signup yet). */
  usuallyLate?: TickUsuallyLate[];
  /**
   * The deployment's game, stamped from `gameFlavor` when the state loads (`loadTickState`), so
   * every comp and card reads its role targets, raid buffs, and spec roles. Absent: `forever`.
   */
  flavor?: GameFlavor;
}

/** A drop as the raid summary shows it; apps/api reads it from the loot module. */
export interface TickDrop {
  itemId: number;
  itemName: string | null;
  count: number;
  looter: string;
}

/** A raid with a recorded addon export (raid-export-record), for its summary post (#221). */
export interface TickRecorded {
  /** The raid; its signups and timings don't matter to the summary. */
  tick: TickEvent;
  record: RaidRecord;
  /**
   * Every recorded export for this raid, ordered by sub-raid (#418). When present with sub-raid
   * records, the summary renders each recorded sub-raid; absent falls back to `record`.
   */
  records?: RaidRecord[];
  /** Who came, as the game named them, sorted by name. */
  attended: string[];
  /** Who stood by on the bench and was credited for it (#222), sorted by name. */
  stoodBy: string[];
  /** What dropped, in the order it was looted. */
  drops: TickDrop[];
}

/** Everything one tick needs, read in one go. */
export interface TickState {
  guildId: string;
  config: CoordinatorConfig;
  /** Upcoming open or locked raids, soonest first. */
  events: TickEvent[];
  members: TickMember[];
  /** Actions logged for those raids (and for `cancelled`). */
  actions: CoordinatorAction[];
  /**
   * Upcoming raids that were cancelled, so their Discord server events can be cancelled too.
   * Absent means none (sources that predate server events).
   */
  cancelled?: TickEvent[];
  /**
   * Raids that started in the last `SUMMARY_WINDOW_MS` and need a recorded export checked for their
   * summary posts. Absent means none (sources that predate the summary).
   */
  recorded?: TickRecorded[];
  /**
   * Recently completed raids within `SUMMARY_WINDOW_MS`, for optional post-raid feedback surveys
   * (`config.postRaidFeedbackSurvey`, #65). Absent means none.
   */
  completed?: RaidEvent[];
  /**
   * Last announced per-member state for upcoming raids, for `#leads` post-digest change alerts.
   * Absent on legacy sources; empty array means no rows seeded yet.
   */
  announced?: AnnouncedMemberState[];
  /**
   * The officers' weekly plans from about a week back on (`PLAN_LOOKBACK_DAYS`), for the weekly
   * plan post. Absent means none (sources that predate it).
   */
  plans?: WeeklyPlan[];
}

/** Reads raids, identity, and the coordinator's log. apps/api adapts this over the stores. */
export interface TickSource {
  /** Status needs only upcoming raids. Sources may ignore the hint and return a full tick. */
  load(
    guildId: string,
    now: number,
    config?: CoordinatorConfig,
    status?: { eventId?: string },
  ): Promise<TickState>;
  /** BIS wins in the raid tier running at `at`, for the addon import. Read only when one is made. */
  bisSlots?(guildId: string, at: number): Promise<TickBisSlots | null>;
  /** A week's raids, loot, and first kills for the weekly recap. Read only when one is due. */
  recap?(guildId: string, range: { from: number; to: number }, now: number): Promise<RecapData>;
}

/** Someone in the recap: their character, and who to tag. */
export interface RecapPerson {
  /** The character's name. */
  name: string;
  class: string | null;
  memberId: string | null;
  discordId: string | null;
  /** The member's name in Discord. */
  displayName: string | null;
}

/** Which raid, or half of one, something happened in. */
export interface RecapRun {
  eventId: string;
  subRaid: number | null;
  /** Tells apart two raids of one night that weren't both on the event. */
  place: string;
}

/** A boss that wiped a raid. Names abilities, never who died. */
export interface RecapLesson {
  boss: string;
  text: string;
  raidId: string | null;
  bossId: string | null;
}

/** How long a boss took to kill. */
export interface RecapKillTime {
  boss: string;
  ms: number;
  /** The same group's kill a week before; null without one. */
  lastMs: number | null;
}

/** A parse that beat every earlier one of theirs on that boss. */
export interface RecapBest {
  boss: string;
  percent: number;
  /** Their best before this week. */
  before: number;
  /** Everyone's parses on that kill, on Warcraft Logs. */
  url: string;
}

/** Someone's highest personal best of the night, and the others they set. */
export interface RecapParse extends RecapPerson, RecapBest {
  others: RecapBest[];
}

/** One thing somebody did far more of, or better, than the rest of the raid. */
export interface RecapStandout {
  title: string;
  /** A game icon's name. */
  icon: string;
  /** Each number shown, with everyone who got it. */
  scores: { value: string; who: RecapPerson[] }[];
  /** What to hold it against: "Average for the raid was 1.8m." */
  detail: string;
}

/** What went well in a raid, from its log. */
export interface RecapHighlights {
  /** How the night compares with last week's, a sentence each. */
  lines: string[];
  /** Every boss killed: the most time saved first, the slower ones after, then those with no last week. */
  times: RecapKillTime[];
  /** One per raider, the highest first. */
  parses: RecapParse[];
}

/** One raid in the recap, or one half of a split one. A half is there even when nobody logged it. */
export interface RecapRaid {
  eventId: string;
  name: string;
  /** Where: "Hyjal Summit". */
  place: string;
  /** It wasn't on the event: the logs show the same people there that night. */
  unplanned: boolean;
  /** "Team 1" for a half; null for a whole raid. */
  half: string | null;
  subRaid: number | null;
  startsAt: number;
  group: { id: string; name: string } | null;
  /** Goes under the OnO Raiders heading. */
  ono: boolean;
  bosses: RecordBosses | null;
  /** The raid's art on the site (`RECAP_ART`); null for a raid without any. */
  art: string | null;
  /** Everyone who raided, by name. */
  team: RecapPerson[];
  /** Nobody logged or exported this half, so its team is who the groups had in it. */
  unlogged: boolean;
  /** Its Warcraft Logs report; null when nobody uploaded one. */
  logUrl: string | null;
  /** From its log; empty without one. */
  highlights: RecapHighlights;
  lessons: RecapLesson[];
  /** Empty until the log's totals are read. */
  standouts: RecapStandout[];
}

/** An ended raid still missing its addon export or its Gargul loot. */
export interface RecapMissing {
  eventId: string;
  name: string;
  startsAt: number;
  /** The halves without an export ("Raid 2 of 2"), or an empty string for a whole raid. */
  exports: string[];
  loot: boolean;
}

/** One item won as best in slot. */
export interface RecapWin {
  winner: string;
  class: string | null;
  discordId: string | null;
  displayName: string | null;
  /** The winner raids as an OnO Raider. */
  ono: boolean;
  itemId: number;
  itemName: string;
  quality: string | null;
  iconUrl: string | null;
  /** Who dropped it; null when that isn't known. */
  boss: string | null;
  run: RecapRun | null;
}

/** An item that was disenchanted. */
export interface RecapDisenchant {
  /** Null when two raids were on at once. */
  eventId: string | null;
  ono: boolean;
}

/** A guild first, as the progress ledger has it. */
export interface RecapFirstKill {
  raidId: string;
  raid: string;
  bossId: string;
  boss: string;
  killedAt: number;
}

export interface RecapKill extends RecapFirstKill {
  ono: boolean;
  /** The raid it happened in; null when two groups were in there and no log says whose it was. */
  run: RecapRun | null;
}

/** What an item looks like. */
export interface RecapItem {
  itemId: number;
  name: string | null;
  quality: string | null;
  iconUrl: string | null;
  boss: string | null;
  /** Where it's worn ("two-hand"); null when that isn't known. */
  slot: string | null;
}

export interface RecapData {
  /** By start time, then half. */
  raids: RecapRaid[];
  /** BIS wins: weapons first, then in the order they were won. */
  bis: RecapWin[];
  /** Items nobody wanted, each with the raid night it dropped on. */
  disenchanted: RecapDisenchant[];
  firstKills: RecapKill[];
  missing: RecapMissing[];
  /** The guild has raid groups, so a raid without one needs an officer's pick. */
  hasGroups: boolean;
}

export interface RecapLogs {
  reports: LogReport[];
  /** Each boss's earliest kill in any report. */
  firstKills: RecapFirstKill[];
  /** Every raid a boss in them can be in, with its bosses. */
  raids: { id: string; name: string; bosses: { id: string; name: string }[] }[];
  /** A report, or the parses on one of its fights. */
  url(code: string, fight?: number): string;
  /** These characters' best parse per boss and spec before a time, over every log. */
  bestParses(names: string[], before: number): Promise<LogParse[]>;
}

/** What the recap reads from the other modules; apps/api and the site's demo adapt their stores. */
export interface RecapReads {
  raids: {
    listEvents(guildId: string, range: { from?: number; to?: number }): Promise<RaidEvent[]>;
    listRecords(guildId: string, eventId: string): Promise<RaidRecord[]>;
    listAttendance(guildId: string, eventId: string): Promise<RaidAttendance[]>;
    listRaidGroups(guildId: string): Promise<RaidGroup[]>;
    listSignups(guildId: string, eventId: string): Promise<Signup[]>;
  };
  /** Raid nights the guild master wants off the recap, with their loot, by event id. */
  leftOut?: ReadonlySet<string>;
  /** The guild's Warcraft Logs reports: highlights, lessons, and raids without an addon export. Absent: none. */
  logs?(guildId: string, range: { from: number; to: number }): Promise<RecapLogs>;
  members(
    guildId: string,
  ): Promise<{ id: string; rank: GuildRank | null; discordId: string; displayName: string }[]>;
  /** Every guild character by the game's full name, and whose it is. */
  characters(
    guildId: string,
  ): Promise<{ name: string; class: string | null; memberId: string | null }[]>;
  awards(
    guildId: string,
    range: { from: number; to: number },
  ): Promise<
    {
      awardedAt: number;
      itemId: number;
      itemName: string | null;
      winner: string | null;
      rollType: string | null;
      removed: boolean;
    }[]
  >;
  /** The guild's first kill of each boss, over all time. */
  firstKills(guildId: string): Promise<RecapFirstKill[]>;
  items(guildId: string, itemIds: readonly number[]): Promise<RecapItem[]>;
}

/** Which gear slots have been used with a BIS win in one raid tier; apps/api reads it from loot. */
export interface TickBisSlots {
  tierStartsAt: number;
  wins: { name: string; slot: string; itemId: number; at: number }[];
  /** Awards an officer corrected, as Gargul recorded them. */
  corrected: { itemId: number; at: number }[];
}

/** Starts work that calls Discord outside the current transaction. */
export interface TickScheduler {
  runTickNow(guildId: string): Promise<void>;
  /** Send a member the Bot tab's test DMs (`sendTestDms`). */
  sendTestDms(guildId: string, memberId: string): Promise<void>;
  /** A leader's manual, one-off reminder DM for one raid and member (`sendReminderNow`). */
  sendReminderNow(guildId: string, eventId: string, memberId: string): Promise<void>;
}

/**
 * What the coordinator asks of polls. apps/api runs these as polls commands through the registry:
 * `create` as the leader who asked (poll-create, then the post in Discord), `get` as the system.
 * The coordinator never touches polls tables (PLAN §4.3).
 */
export interface CoordinatorPolls {
  create(
    caller: Caller,
    input: Record<string, unknown>,
    channelId: string | null,
  ): Promise<CommandResult<Poll>>;
  get(guildId: string, pollId: string): Promise<Poll | null>;
}

export interface CoordinatorDeps {
  coordinator: CoordinatorStore;
  tickSource: TickSource;
  scheduler: TickScheduler;
  coordinatorPolls: CoordinatorPolls;
  /** The deployment's game (`VINTAGE_GAME_FLAVOR`): which raid sizes a poll allows. Default forever. */
  gameFlavor?: GameFlavor;
}

/** What a tick does to Discord. */
export interface CoordinatorDiscord {
  post(channelId: string, message: MessageData): Promise<{ id: string }>;
  edit(channelId: string, messageId: string, message: MessageData): Promise<void>;
  dm(discordUserId: string, message: MessageData): Promise<{ id: string }>;
  remove(channelId: string, messageId: string): Promise<void>;
  /** Create an EXTERNAL server event in the guild's Discord server (needs CREATE_EVENTS). */
  createEvent(event: ScheduledEventData): Promise<{ id: string }>;
  /** Change a server event: new details, or `status` to cancel it. */
  editEvent(discordEventId: string, patch: Partial<ScheduledEventData>): Promise<void>;
  /**
   * A channel's name, for the log, and its server, for links to a message in it. Without it the
   * log names no channel and links need `links.discordGuildId`.
   */
  channel?(channelId: string): Promise<{ name: string | null; guildId: string | null }>;
}

/** What a tick asks raids to do; apps/api runs these as raids commands with the system caller. */
export interface CoordinatorRaids {
  materialize(guildId: string): Promise<void>;
  /**
   * roster-draft as the system caller (#416): save the party draft's comp and groups as the
   * Tonight board's starting point. Seats it places are a suggestion (`rosterDrafted`), and
   * anyone a leader placed stays.
   */
  draft(guildId: string, eventId: string): Promise<void>;
  /**
   * Opt-out attendance: signup-implicit-sync as the system caller, counting the expected members
   * in for one guild raid (absences and their own answers still win). `changed` is true when it
   * added, updated, or removed a signup. Absent: the source has no opt-out support, so no sync.
   */
  syncImplicit?(
    guildId: string,
    eventId: string,
    memberIds: string[],
  ): Promise<{ changed: boolean }>;
  /**
   * raid-create as the system caller, and mark the raid night `created` with the new raid, in one
   * transaction: a retry after a failure can never create the raid twice.
   */
  createForRaidNight(
    guildId: string,
    raidNightId: string,
    raid: {
      name: string;
      instance: string;
      kind: RaidNightKind;
      access?: RaidAccess;
      size: number | null;
      difficulty?: RaidDifficulty | null;
      keystoneLevel?: number | null;
      roleTargets: RoleTargets | null;
      startsAt: number;
      durationMinutes: number;
    },
    detail: string,
  ): Promise<{ id: string }>;
}

/** One coordinator failure to notify officers about in the ops channel (#262). */
export interface TickFailure {
  /** Deduplication key for this failure kind (e.g. `coordinator:schedule-materialize`). */
  key: string;
  /** The step or rule that failed (e.g. `schedule-materialize`, `raid-night`, `lock`). */
  step: string;
  /** Human-readable raid or poll label when one applies. */
  subject?: string;
  /** Short error description. */
  error: string;
  /** Pre-rendered Discord message when already formatted (e.g. renderFailure). */
  message?: MessageData;
}

/** Routes coordinator failures to the ops channel with deduplication (#262). */
export interface OpsAlertPort {
  report(failure: TickFailure, now: number): Promise<void>;
}

/** Everything the tick executor needs (PLAN §6.1). */
export interface TickPorts {
  store: CoordinatorStore;
  source: TickSource;
  raids: CoordinatorRaids;
  discord: CoordinatorDiscord;
  polls: Pick<CoordinatorPolls, 'get'>;
  /** Labels signup notes for the digest (#132). Absent or null: notes stay raw. */
  decisions?: DecisionsPort | null;
  /** Where server events link to: the signup card (needs the Discord server id), else the site. */
  links?: { discordGuildId: string | null; siteUrl: string | null };
  /**
   * The guild's default IANA zone (`VINTAGE_DEFAULT_TIME_ZONE`): the weekly plan post's clock
   * when its config names none. Absent: raids' fallback zone.
   */
  timeZone?: string;
  /** The deployment's game: which classes the weekly assessment suggests. Default `forever`. */
  gameFlavor?: GameFlavor;
  /** The site's recruiting needs, for the weekly assessment (#130). Absent: none listed. */
  recruiting?: { needs(guildId: string): Promise<ClassNeed[]> };
  /** Rewords the assessment's facts (AI); null or a throw keeps the facts as written. */
  wording?: { write(instructions: string, facts: string): Promise<string | null> };
  /** Deduplicated ops-channel error reporting (#262). Absent: falls back to posting once per action. */
  opsAlert?: OpsAlertPort;
  /** Optional survey port for post-raid feedback surveys and non-responder nudges (#65). */
  surveys?: {
    createFeedback(
      guildId: string,
      input: {
        title: string;
        description: string;
        questions: {
          prompt: string;
          kind: 'single' | 'multi' | 'ranked' | 'text';
          required: boolean;
          options?: string[];
        }[];
        eligibleTier: 'raider';
        anonymous: boolean;
        closesAt: number;
        tags: string[];
      },
      channelId: string | null,
    ): Promise<{ id: string }>;
    listOpen(guildId: string): Promise<{ survey: Survey; respondedMemberIds: string[] }[]>;
  };
}

export const command = commandsFor<CoordinatorDeps>();
