// Decides what the coordinator should do right now (PLAN §6.1). Pure: given the state and the
// clock it lists actions; the executor (tick.ts) performs and logs them. Rules per raid:
//   post           once, as soon as the raid exists (events exist only inside the lead window)
//   refresh        edit the post when what it would show has changed (not logged as an action)
//   promoted-…     when someone moves up from the queue, tell them in the signup channel
//   remind-<h>h    at each reminder offset before the roster is due, ping only the non-responders,
//                  as a reply to the signup post
//   tidy-reminder  delete a sent reminder once a newer one is out, and the last one once the
//                  roster is due or the raid locks, so the signup channel keeps only the posts
//   dm-<h>h        at the last reminder, DM non-responders who haven't opted out (if enabled)
//   digest         at the last reminder, comp gaps and non-responders to the officer channel
//   (opt-out)      with `attendance: 'opt-out'` nobody is chased: no reminders or reminder DMs,
//                  and the digest lists only who the bot couldn't count in (no main character)
//   tentative-check  if `tentativeCheck`, once the party draft is out and before the roster is
//                  due: DM each member who was Tentative when it went out, asking if they can
//                  make it
//   (no lock)      the coordinator never locks anything. A raid locks when a leader approves its
//                  roster (roster-approve); other kinds never lock (TJ, 2026-12-05)
//   approval-hold  a raid at its roster due time (`lockHours`) with no approved roster: one
//                  notice to the leads
//   spec-unseat-<signup>-<at>  a seated player's own spec change took them off the roster: one
//                  notice to the ops channel per change (#412)
//   raid-type-changed-<event>-<at>  a raid's type changed, converted, or split (#418): one
//                  notice to the signup channel per change, with no pings
//   final-roster   at the roster due time, a non-raid's roster to the signup channel
//   import-string  at the roster due time once approved, the addon import string to the leads
//   server-event   if `serverEvents`, once the post is up: a Discord server event for the raid;
//                  edited when the raid moves or is renamed (not logged, like refresh)
//   server-event-cancel  the raid was cancelled: its server event is set to CANCELED. A finished
//                  raid's event is left alone; Discord completes EXTERNAL events at their end time.
//   raid-summary   once an officer records the addon's export: how the bosses went, who came, and
//                  what dropped, to the signup channel; edited when a different export replaces
//                  it (not logged, like refresh)
import {
  accessOf,
  isRosterOverCap,
  isRosterOvercommitted,
  kindOf,
  overSizeGroups,
  type RaidEvent,
  type Signup,
  takesImplicit,
} from '@vintage/raids/contract';
import {
  type AnnouncedMemberState,
  type CoordinatorAction,
  type CoordinatorConfig,
  isOptOut,
} from '../contract';
import type { TickEvent, TickMember, TickRecorded, TickState } from '../store';
import { type DropoutAlert, diffEventChanges } from './changes';
import { runsWhole } from './kind-words';
import { approvedRoster, finalRoster, hashJson } from './render';
import { MAX_SERVER_EVENTS } from './server-event';

const HOUR = 60 * 60 * 1000;

/** Channel for an event's signup post, mentions, and summary, and a non-raid's final roster. */
export function signupChannelFor(
  config: CoordinatorConfig,
  event: Pick<RaidEvent, 'access'>,
): string | null {
  return accessOf(event) === 'open'
    ? (config.openSignupChannelId ?? config.signupChannelId)
    : config.signupChannelId;
}

/**
 * Channel for a raid's approved roster (the party post): `rosterChannelId`, else its signup
 * channel. An open raid with its own signup channel keeps its roster there, where pugs can see it.
 */
export function rosterChannelFor(
  config: CoordinatorConfig,
  event: Pick<RaidEvent, 'access'>,
): string | null {
  if (accessOf(event) === 'open' && config.openSignupChannelId) return config.openSignupChannelId;
  return config.rosterChannelId ?? signupChannelFor(config, event);
}

/** Channel for raid-lead messages (digest, party draft, change alerts, import string). */
export function leadsChannelFor(config: CoordinatorConfig): string | null {
  return config.leadsChannelId ?? config.opsChannelId;
}

export type PlannedAction =
  | { kind: 'post'; tick: TickEvent; rule: 'post'; target: string }
  | { kind: 'refresh'; tick: TickEvent; post: CoordinatorAction }
  | { kind: 'promote'; tick: TickEvent; rule: string; target: string; signup: Signup }
  | {
      kind: 'remind';
      tick: TickEvent;
      rule: string;
      target: string;
      waiting: TickMember[];
      /** The signup post the reminder replies to. */
      post: CoordinatorAction;
    }
  | {
      kind: 'tidy-reminder';
      tick: TickEvent;
      rule: 'tidy-reminder';
      /** The reminder's message id. */
      target: string;
      reminder: CoordinatorAction;
      /** The reminder that replaced it; null when signups closed. */
      replacedBy: CoordinatorAction | null;
    }
  | {
      kind: 'dm';
      tick: TickEvent;
      rule: string;
      target: string;
      member: TickMember;
      /** The signup post, so the DM can link straight to it. */
      post: CoordinatorAction;
    }
  | { kind: 'digest'; tick: TickEvent; rule: string; target: string; waiting: TickMember[] }
  | {
      kind: 'tentative-check';
      tick: TickEvent;
      rule: 'tentative-check';
      /** The member's id, like reminder DMs. */
      target: string;
      member: TickMember;
      signup: Signup;
    }
  | {
      kind: 'dropout';
      tick: TickEvent;
      rule: string;
      target: string;
      dropout: DropoutAlert;
    }
  | {
      kind: 'change-feed';
      tick: TickEvent;
      rule: string;
      target: string;
      lines: string[];
      changedRows: AnnouncedMemberState[];
    }
  /** Leader and automatic roster changes: recorded as announced, never posted or logged. */
  | { kind: 'quiet-changes'; tick: TickEvent; rows: AnnouncedMemberState[] }
  | { kind: 'party-draft'; tick: TickEvent; rule: 'party-draft'; target: string; locked: boolean }
  | { kind: 'party-draft-update'; tick: TickEvent; draft: CoordinatorAction; locked: boolean }
  | { kind: 'party-post'; tick: TickEvent; rule: 'party-post'; target: string; locked: boolean }
  | {
      kind: 'party-post-update';
      tick: TickEvent;
      partyPost: CoordinatorAction;
      locked: boolean;
    }
  | { kind: 'approval-hold'; tick: TickEvent; rule: string; target: string }
  | { kind: 'spec-unseat'; tick: TickEvent; rule: string; target: string; signup: Signup }
  | { kind: 'raid-type-changed'; tick: TickEvent; rule: string; target: string }
  | { kind: 'overcap-approval'; tick: TickEvent; rule: string; target: string }
  | { kind: 'overcommitted-notice'; tick: TickEvent; rule: string; target: string }
  | {
      kind: 'open-seats';
      tick: TickEvent;
      rule: string;
      target: string;
      reason?: 'lock' | 'grew';
    }
  | { kind: 'final-roster'; tick: TickEvent; rule: string; target: string }
  | {
      kind: 'import-string';
      tick: TickEvent;
      rule: string;
      target: string;
      /** Which sub-raid (#418) this import string is for; null for an unsplit raid. */
      subRaid: number | null;
    }
  | {
      kind: 'server-event';
      tick: TickEvent;
      rule: 'server-event';
      target: string;
      post: CoordinatorAction;
    }
  /** Edit the server event in place; like refresh, not logged as an action. */
  | {
      kind: 'server-event-update';
      tick: TickEvent;
      serverEvent: CoordinatorAction;
      post: CoordinatorAction;
    }
  | {
      kind: 'server-event-cancel';
      tick: TickEvent;
      rule: 'server-event-cancel';
      target: string;
      serverEvent: CoordinatorAction;
    }
  | {
      kind: 'summary';
      tick: TickEvent;
      rule: 'raid-summary';
      target: string;
      recorded: TickRecorded;
    }
  /** Redraw a cancelled raid's signup post as cancelled (no buttons); like refresh, not logged. */
  | { kind: 'cancelled-card'; tick: TickEvent; post: CoordinatorAction }
  /** Edit the summary in place when the record changed; like refresh, not logged. */
  | { kind: 'summary-update'; tick: TickEvent; summary: CoordinatorAction; recorded: TickRecorded }
  /** Logged without sending: a reminder overtaken by a later one, or nothing to say. */
  | { kind: 'skip'; tick: TickEvent; rule: string; target: string; reason: string };

/** Actions already settled (sent or skipped) for an event, keyed `rule|target`. */
function settled(actions: CoordinatorAction[], eventId: string): Set<string> {
  return new Set(
    actions
      .filter((a) => a.eventId === eventId && (a.status === 'sent' || a.status === 'skipped'))
      .map((a) => `${a.rule}|${a.target}`),
  );
}

/**
 * The rule to claim for a timed step (a reminder, DM, digest, or a roster-due step), or null when it
 * already went out for the raid's current start. A record claimed before the step's due time
 * was for an earlier start: the raid was rescheduled later after it went out, so the step goes
 * out again for the new time. The plain rule is taken by then, so it's claimed as
 * `<rule>@<startsAt>`. A raid moved earlier keeps what went out.
 */
export function timedRule(
  actions: CoordinatorAction[],
  tick: TickEvent,
  rule: string,
  target: string,
  dueAt: number,
): string | null {
  const records = actions.filter(
    (a) =>
      a.eventId === tick.event.id &&
      a.target === target &&
      (a.rule === rule || a.rule.startsWith(`${rule}@`)) &&
      (a.status === 'sent' || a.status === 'skipped'),
  );
  if (records.some((a) => a.claimedAt >= dueAt)) return null;
  return records.some((a) => a.rule === rule) ? `${rule}@${tick.event.startsAt}` : rule;
}

/** `remind-72h` or a rescheduled raid's `remind-72h@<startsAt>`. */
export const REMIND_RULE = /^remind-\d+h(?:@\d+)?$/;

/**
 * Whether this raid runs opt-out: the guild takes attendance that way and the raid counts the
 * expected ranks in (a guild raid; dungeons, other events, and open raids stay opt-in).
 */
export const optOutFor = (config: Pick<CoordinatorConfig, 'attendance'>, event: RaidEvent) =>
  isOptOut(config) && takesImplicit(event);

/**
 * Expected members with no signup (and not covered as away by an absence) for the raid. An
 * opt-out guild chases nobody, so it has none: the expected ranks are in unless they're out.
 */
export function nonResponders(state: TickState, tick: TickEvent): TickMember[] {
  return isOptOut(state.config) ? [] : unanswered(state, tick);
}

/**
 * Opt-out: expected members the bot couldn't count in for an opt-out raid (no main character, or
 * no character at all), for the officer digest. Empty otherwise.
 */
export function notCountedIn(state: TickState, tick: TickEvent): TickMember[] {
  return optOutFor(state.config, tick.event) ? unanswered(state, tick) : [];
}

function unanswered(state: TickState, tick: TickEvent): TickMember[] {
  const answered = new Set(tick.signups.map((s) => s.memberId));
  const away = new Set((tick.away ?? []).map((a) => a.memberId));
  const expected = new Set(state.config.expectedRanks);
  return state.members
    .filter(
      (m) =>
        m.rank !== null &&
        expected.has(m.rank) &&
        !answered.has(m.memberId) &&
        !away.has(m.memberId),
    )
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/** The smallest reminder offset; digests and DMs go out then. Defaults to 24h. */
const lastReminderHours = (tick: TickEvent) =>
  tick.timings.reminderHours.length ? Math.min(...tick.timings.reminderHours) : 24;

function planReminders(
  state: TickState,
  tick: TickEvent,
  now: number,
  post: CoordinatorAction,
): PlannedAction[] {
  // Open raids expect nobody and send no reminders or DMs (signup-improvements row 26), and an
  // opt-out guild chases nobody (second-guild plan, D2).
  if (accessOf(tick.event) === 'open' || isOptOut(state.config)) return [];
  const channel = signupChannelFor(state.config, tick.event);
  if (!channel) return [];
  const { startsAt } = tick.event;
  const lockAt = startsAt - tick.timings.lockHours * HOUR;
  if (now >= lockAt) return [];
  const due = tick.timings.reminderHours
    .filter((h) => now >= startsAt - h * HOUR)
    .map((h) => ({
      h,
      rule: timedRule(state.actions, tick, `remind-${h}h`, channel, startsAt - h * HOUR),
    }))
    .filter((r): r is { h: number; rule: string } => r.rule !== null)
    .sort((a, b) => a.h - b.h);
  if (!due.length) return [];

  // Only the most recent due reminder goes out; earlier ones it overtook are logged as skipped.
  const [current, ...overtaken] = due as [(typeof due)[number], ...typeof due];
  const waiting = nonResponders(state, tick);
  const out: PlannedAction[] = overtaken.map(({ rule }) => ({
    kind: 'skip',
    tick,
    rule,
    target: channel,
    reason: `overtaken by the ${current.h}h reminder`,
  }));
  out.push(
    waiting.length
      ? { kind: 'remind', tick, rule: current.rule, target: channel, waiting, post }
      : { kind: 'skip', tick, rule: current.rule, target: channel, reason: 'everyone answered' },
  );
  if (state.config.dmReminders && current.h === lastReminderHours(tick)) {
    out.push(...planDms(state, tick, current.h, waiting, post));
  }
  return out;
}

/**
 * Sent reminders come down so the signup channel keeps only the posts: each once a newer one is
 * out, and the last once signups close (locked, or past the lock time while a roster waits for
 * approval). Logged, so the Bot tab shows what was removed and why.
 */
function planReminderCleanup(
  tick: TickEvent,
  actions: CoordinatorAction[],
  done: Set<string>,
  now: number,
): PlannedAction[] {
  const sent = actions
    .filter(
      (a) =>
        a.eventId === tick.event.id &&
        REMIND_RULE.test(a.rule) &&
        a.status === 'sent' &&
        a.discordMessageId,
    )
    .sort((a, b) => a.claimedAt - b.claimedAt);
  const closed =
    approvedRoster(tick.event) || now >= tick.event.startsAt - tick.timings.lockHours * HOUR;
  const out: PlannedAction[] = [];
  sent.forEach((reminder, i) => {
    const replacedBy = sent[i + 1] ?? null;
    const messageId = reminder.discordMessageId as string;
    if ((!replacedBy && !closed) || done.has(`tidy-reminder|${messageId}`)) return;
    out.push({
      kind: 'tidy-reminder',
      tick,
      rule: 'tidy-reminder',
      target: messageId,
      reminder,
      replacedBy,
    });
  });
  return out;
}

/** Reminder DMs at the last reminder: non-responders who allow DMs and pass the rank filter. */
function planDms(
  state: TickState,
  tick: TickEvent,
  hours: number,
  waiting: TickMember[],
  post: CoordinatorAction,
): PlannedAction[] {
  // A DM rank filter (e.g. officers only while testing) leaves everyone else un-DMed.
  const ranks = state.config.dmRanks ? new Set(state.config.dmRanks) : null;
  const dueAt = tick.event.startsAt - hours * HOUR;
  const out: PlannedAction[] = [];
  for (const member of waiting) {
    if (member.dmOptOut || (ranks && (member.rank === null || !ranks.has(member.rank)))) continue;
    const rule = timedRule(state.actions, tick, `dm-${hours}h`, member.memberId, dueAt);
    if (rule) out.push({ kind: 'dm', tick, rule, target: member.memberId, member, post });
  }
  return out;
}

/** Queue auto-promotion was retired in favor of comp-based seating and leader Standby picks. */
function planPromotions(_state: TickState, _tick: TickEvent, _done: Set<string>): PlannedAction[] {
  return [];
}

function planDigest(state: TickState, tick: TickEvent, now: number): PlannedAction[] {
  const leads = leadsChannelFor(state.config);
  const digestHours = tick.timings.digestHours ?? 12;
  const dueAt = tick.event.startsAt - digestHours * HOUR;
  if (!leads || now < dueAt) return [];
  const rule = timedRule(state.actions, tick, 'digest', leads, dueAt);
  if (!rule) return [];
  const waiting = optOutFor(state.config, tick.event)
    ? notCountedIn(state, tick)
    : nonResponders(state, tick);
  return [{ kind: 'digest', tick, rule, target: leads, waiting }];
}

/**
 * One ops-channel notice per seated player whose own spec change took them off the roster
 * (#412), keyed by the signup and when it happened, so a later change is told again.
 */
function planSpecUnseats(state: TickState, tick: TickEvent, done: Set<string>): PlannedAction[] {
  const ops = state.config.opsChannelId;
  if (!ops) return [];
  const out: PlannedAction[] = [];
  for (const signup of tick.signups) {
    if (!signup.specUnseat) continue;
    const rule = `spec-unseat-${signup.id}-${signup.specUnseat.at}`;
    if (done.has(`${rule}|${ops}`)) continue;
    out.push({ kind: 'spec-unseat', tick, rule, target: ops, signup });
  }
  return out;
}

/**
 * One signup-channel notice per raid-type change, convert, or split (#418), keyed by the event
 * and when it happened, with no pings: everyone in the channel, not just the leads.
 */
function planRaidTypeChange(state: TickState, tick: TickEvent, done: Set<string>): PlannedAction[] {
  const change = tick.event.raidTypeChange;
  if (!change) return [];
  const channel = signupChannelFor(state.config, tick.event);
  if (!channel) return [];
  const rule = `raid-type-changed-${tick.event.id}-${change.at}`;
  if (done.has(`${rule}|${channel}`)) return [];
  return [{ kind: 'raid-type-changed', tick, rule, target: channel }];
}

function dropoutRule(dropout: DropoutAlert, previous: AnnouncedMemberState[]): string {
  const key = hashJson({
    m: dropout.memberId,
    r: dropout.role,
    s: dropout.nextState.status,
    // An absence snapshot is stamped at tick time. Deduplicate by the seat it replaces.
    u:
      dropout.nextState.absenceSummary !== null
        ? previous.find((row) => row.memberId === dropout.memberId)?.announcedAt
        : dropout.nextState.updatedAt,
  });
  return `dropout-${dropout.memberId}-${key}`;
}

function planChanges(
  state: TickState,
  tick: TickEvent,
  done: Set<string>,
  now: number,
): PlannedAction[] {
  // Change feed runs only for raids, after the T-24h digest has posted (signup-improvements §4).
  if (kindOf(tick.event) !== 'raid' || state.announced === undefined) return [];
  const leads = leadsChannelFor(state.config);
  if (!leads || !sentAction(state, tick.event.id, 'digest')) return [];
  const previous = state.announced.filter((r) => r.eventId === tick.event.id);
  const diff = diffEventChanges(state.guildId, tick, state.members, previous, now);
  const out: PlannedAction[] = [];
  if (diff.quietRows.length > 0) {
    out.push({ kind: 'quiet-changes', tick, rows: diff.quietRows });
  }
  const dropoutMembers = new Set<string>();
  for (const dropout of diff.dropouts) {
    dropoutMembers.add(dropout.memberId);
    const rule = dropoutRule(dropout, previous);
    if (!done.has(`${rule}|${leads}`)) {
      out.push({ kind: 'dropout', tick, rule, target: leads, dropout });
    }
  }
  if (diff.lines.length > 0) {
    const rule = `changes-${hashJson(diff.lines)}`;
    if (!done.has(`${rule}|${leads}`)) {
      out.push({
        kind: 'change-feed',
        tick,
        rule,
        target: leads,
        lines: diff.lines,
        changedRows: diff.changedRows.filter((r) => !dropoutMembers.has(r.memberId)),
      });
    }
  }
  if (diff.openSeatsOpened) {
    const rule = `open-seats-${hashJson({ size: tick.event.size, u: tick.event.updatedAt ?? 0 })}`;
    if (!done.has(`${rule}|${leads}`)) {
      out.push({ kind: 'open-seats', tick, rule, target: leads, reason: 'grew' });
    }
  }
  return out;
}

/**
 * True when explicitly rostered players or `finalRoster` going count exceed `event.size`, or a
 * party group holds more than five (#410): the public party post and final roster hold either way.
 */
function isOvercommitted(state: TickState, tick: TickEvent): boolean {
  if (overSizeGroups(tick.signups).length > 0) return true;
  if (tick.event.size === null) return false;
  if (isRosterOvercommitted(tick.event, tick.signups)) return true;
  return finalRoster(tick, state.members).going.length > tick.event.size;
}

/**
 * True when an unapproved event has more Going signups competing for seats than `event.size`,
 * so posting automatically at lock would force the bot to sit someone without officer approval.
 */
function needsApprovalAtLock(tick: TickEvent): boolean {
  return tick.event.rosterApprovedAt === null && isRosterOverCap(tick.event, tick.signups);
}

function planPartyDraft(
  state: TickState,
  tick: TickEvent,
  done: Set<string>,
  now: number,
  locked: boolean,
  pastLock: boolean,
  partyDraftHash?: (tick: TickEvent, locked: boolean) => string,
): PlannedAction[] {
  const leads = leadsChannelFor(state.config);
  if (!leads) return [];
  const draft = sentAction(state, tick.event.id, 'party-draft');
  const isRaid = kindOf(tick.event) === 'raid';
  // Past lock with no approved roster, the leads need a draft to approve: always for a raid
  // (it waits for approval), and for anything else when the roster is over its size.
  const heldForApproval =
    pastLock &&
    tick.event.rosterApprovedAt === null &&
    (isRaid || needsApprovalAtLock(tick) || isOvercommitted(state, tick));
  if (!draft) {
    if (done.has(`party-draft|${leads}`) || tick.event.rosterApprovedAt !== null) {
      return [];
    }
    const dueAt = tick.event.startsAt - (tick.timings.digestHours ?? 12) * HOUR;
    const dueForRaid = isRaid && now >= dueAt && !locked;
    if (!dueForRaid && !heldForApproval) return [];
    return [{ kind: 'party-draft', tick, rule: 'party-draft', target: leads, locked }];
  }
  if (partyDraftHash && draft.renderHash !== partyDraftHash(tick, locked)) {
    return [{ kind: 'party-draft-update', tick, draft, locked }];
  }
  return [];
}

function planPartyPost(
  state: TickState,
  tick: TickEvent,
  done: Set<string>,
  locked: boolean,
  partyPostHash?: (tick: TickEvent, locked: boolean) => string,
): PlannedAction[] {
  if (kindOf(tick.event) !== 'raid') return [];
  const channel = rosterChannelFor(state.config, tick.event);
  if (!channel || tick.event.rosterApprovedAt === null) return [];
  // Never post or promote a public party post while seated count exceeds event.size or a group
  // holds more than five.
  if (isOvercommitted(state, tick)) return [];
  const partyPost = sentAction(state, tick.event.id, 'party-post');
  if (!partyPost) {
    return done.has(`party-post|${channel}`)
      ? []
      : [{ kind: 'party-post', tick, rule: 'party-post', target: channel, locked }];
  }
  if (partyPostHash && partyPost.renderHash !== partyPostHash(tick, locked)) {
    return [{ kind: 'party-post-update', tick, partyPost, locked }];
  }
  return [];
}

function planParties(
  state: TickState,
  tick: TickEvent,
  done: Set<string>,
  now: number,
  partyDraftHash?: (tick: TickEvent, locked: boolean) => string,
  partyPostHash?: (tick: TickEvent, locked: boolean) => string,
): PlannedAction[] {
  const pastLock = now >= tick.event.startsAt - tick.timings.lockHours * HOUR;
  // The party side locks when a leader approves the roster (TJ, 2026-12-05); never on a timer.
  // The signup post itself never locks (2026-12-06), so approval is tracked here, not in status.
  const locked = approvedRoster(tick.event);
  return [
    ...planPartyDraft(state, tick, done, now, locked, pastLock, partyDraftHash),
    ...planPartyPost(state, tick, done, locked, partyPostHash),
  ];
}

/**
 * The member changed their own answer after `at`. A leader seating or benching them also moves
 * `updatedAt`, but that isn't an answer.
 */
const answeredSince = (signup: Signup, at: number) =>
  signup.updatedAt > at && signup.updatedBy === signup.memberId;

/** Whether a member takes coordinator DMs: not opted out, and in `dmRanks` when it's set. */
function canDm(config: CoordinatorConfig, member: TickMember): boolean {
  if (member.dmOptOut) return false;
  return !config.dmRanks || (member.rank !== null && config.dmRanks.includes(member.rank));
}

/**
 * After the leads get the party draft, ask each member who was Tentative then whether they can
 * make it (`tentativeCheck`). Only while signups are open and before the roster is due. Someone
 * who answers Tentative after the draft isn't asked: they just answered. Members who opted out of
 * DMs, and ranks outside `dmRanks` when it's set, are left alone, as with reminder DMs.
 */
function planTentativeChecks(
  state: TickState,
  tick: TickEvent,
  done: Set<string>,
  now: number,
): PlannedAction[] {
  if (!state.config.tentativeCheck) return [];
  const { event } = tick;
  if (event.status !== 'open' || now >= event.startsAt - tick.timings.lockHours * HOUR) return [];
  const draft = sentAction(state, event.id, 'party-draft');
  if (!draft) return [];
  const draftedAt = draft.finishedAt ?? draft.claimedAt;
  const byId = new Map(state.members.map((m) => [m.memberId, m]));
  const out: PlannedAction[] = [];
  for (const signup of tick.signups) {
    if (signup.status !== 'tentative' || answeredSince(signup, draftedAt)) continue;
    const member = byId.get(signup.memberId);
    if (!member || !canDm(state.config, member)) continue;
    if (done.has(`tentative-check|${member.memberId}`)) continue;
    out.push({
      kind: 'tentative-check',
      tick,
      rule: 'tentative-check',
      target: member.memberId,
      member,
      signup,
    });
  }
  return out;
}

/** A roster-due step's rule to claim, or null when it went out for this start (`timedRule`). */
type DueRule = (rule: string, target: string) => string | null;

function planLockHold(
  state: TickState,
  tick: TickEvent,
  dueRule: DueRule,
  leads: string | null,
): PlannedAction[] | null {
  if (isOvercommitted(state, tick)) {
    const rule = leads && dueRule('overcommitted-notice', leads);
    return leads && rule ? [{ kind: 'overcommitted-notice', tick, rule, target: leads }] : [];
  }
  if (needsApprovalAtLock(tick)) {
    const rule = leads && dueRule('overcap-approval', leads);
    return leads && rule ? [{ kind: 'overcap-approval', tick, rule, target: leads }] : [];
  }
  return null;
}

function planLockLeadsFollowups(
  state: TickState,
  tick: TickEvent,
  dueRule: DueRule,
  leads: string,
): PlannedAction[] {
  const { event } = tick;
  const out: PlannedAction[] = [];
  const openSeats = event.size !== null && dueRule('lock-open-seats', leads);
  if (event.size !== null && openSeats) {
    const { going, bench } = finalRoster(tick, state.members);
    if (going.length < event.size && bench.length > 0) {
      out.push({ kind: 'open-seats', tick, rule: openSeats, target: leads });
    }
  }
  const imports: [string, number | null][] = [];
  for (let subRaid = 1; subRaid <= (event.subRaidCount ?? 0); subRaid++) {
    imports.push([`import-string-${subRaid}`, subRaid]);
  }
  // A night that also runs a raid with everyone together (Onyxia, then Barrow Deeps ×2) needs
  // the whole roster's import as well as each split raid's.
  if (!event.subRaidCount || runsWhole(event)) imports.push(['import-string', null]);
  for (const [name, subRaid] of imports) {
    const rule = dueRule(name, leads);
    if (rule) out.push({ kind: 'import-string', tick, rule, target: leads, subRaid });
  }
  return out;
}

/**
 * What goes out at the roster due time (`lockHours` before the start). Nothing locks here: a raid
 * locks when a leader approves its roster, and other kinds never lock (TJ, 2026-12-05).
 */
function planRosterDue(state: TickState, tick: TickEvent, now: number): PlannedAction[] {
  const { event, timings } = tick;
  const dueAt = event.startsAt - timings.lockHours * HOUR;
  if (now < dueAt) return [];
  const dueRule: DueRule = (rule, target) => timedRule(state.actions, tick, rule, target, dueAt);
  const leads = leadsChannelFor(state.config);
  // A raid posts its roster only once a raid leader or officer approves it (TJ, 2026-11-27).
  // Until then signups stay open and the leads get one notice.
  if (kindOf(event) === 'raid' && event.rosterApprovedAt === null) {
    const rule = leads && dueRule('approval-hold', leads);
    return leads && rule ? [{ kind: 'approval-hold', tick, rule, target: leads }] : [];
  }
  const out: PlannedAction[] = [];
  const held = planLockHold(state, tick, dueRule, leads);
  if (held !== null) {
    out.push(...held);
    return out;
  }
  const channel = signupChannelFor(state.config, event);
  const approvedRaid = kindOf(event) === 'raid' && event.rosterApprovedAt !== null;
  // An approved raid's party post becomes the final roster in place; otherwise post 4-column roster.
  const finalRule = channel && !approvedRaid && dueRule('final-roster', channel);
  if (channel && finalRule) {
    out.push({ kind: 'final-roster', tick, rule: finalRule, target: channel });
  }
  if (leads) out.push(...planLockLeadsFollowups(state, tick, dueRule, leads));
  return out;
}

const sentAction = (state: TickState, eventId: string, rule: string) =>
  state.actions.find((a) => a.eventId === eventId && a.rule === rule && a.status === 'sent');

/**
 * Server events (`serverEvents`): create one per posted raid, edit it when the raid changes, and
 * cancel it when the raid is cancelled. At most MAX_SERVER_EVENTS exist at once, well under
 * Discord's 100; raids past the cap get theirs as earlier ones finish.
 */
function planServerEvents(
  state: TickState,
  now: number,
  serverEventHash: (tick: TickEvent, post: CoordinatorAction) => string,
): PlannedAction[] {
  const out: PlannedAction[] = [];
  const live = state.events.filter(
    (t) => now < t.event.startsAt && (t.event.status === 'open' || t.event.status === 'locked'),
  );
  let held = live.filter((t) => sentAction(state, t.event.id, 'server-event')).length;
  for (const tick of live) {
    const post = sentAction(state, tick.event.id, 'post');
    if (!post) continue; // the event links to the post; it follows on the next tick
    const serverEvent = sentAction(state, tick.event.id, 'server-event');
    if (!serverEvent) {
      if (held >= MAX_SERVER_EVENTS) continue;
      held++;
      out.push({ kind: 'server-event', tick, rule: 'server-event', target: tick.event.id, post });
    } else if (serverEvent.renderHash !== serverEventHash(tick, post)) {
      out.push({ kind: 'server-event-update', tick, serverEvent, post });
    }
  }
  for (const tick of state.cancelled ?? []) {
    const serverEvent = sentAction(state, tick.event.id, 'server-event');
    if (
      !serverEvent ||
      settled(state.actions, tick.event.id).has(`server-event-cancel|${tick.event.id}`)
    ) {
      continue;
    }
    out.push({
      kind: 'server-event-cancel',
      tick,
      rule: 'server-event-cancel',
      target: tick.event.id,
      serverEvent,
    });
  }
  return out;
}

/** A summary per recorded raid, posted once and edited when what it would show changes. */
function planSummaries(
  state: TickState,
  summaryHash: (recorded: TickRecorded) => string,
): PlannedAction[] {
  const out: PlannedAction[] = [];
  for (const recorded of state.recorded ?? []) {
    const { tick } = recorded;
    const channel = signupChannelFor(state.config, tick.event);
    if (!channel) continue;
    const summary = sentAction(state, tick.event.id, 'raid-summary');
    if (!summary) {
      out.push({ kind: 'summary', tick, rule: 'raid-summary', target: channel, recorded });
    } else if (summary.renderHash !== summaryHash(recorded)) {
      out.push({ kind: 'summary-update', tick, summary, recorded });
    }
  }
  return out;
}

function planEvent(
  state: TickState,
  tick: TickEvent,
  now: number,
  renderHash: (tick: TickEvent) => string,
  partyDraftHash?: (tick: TickEvent, locked: boolean) => string,
  partyPostHash?: (tick: TickEvent, locked: boolean) => string,
): PlannedAction[] {
  if (
    now >= tick.event.startsAt ||
    (tick.event.status !== 'open' && tick.event.status !== 'locked')
  ) {
    return [];
  }
  const channel = signupChannelFor(state.config, tick.event);
  if (!channel) return [];
  const post = sentAction(state, tick.event.id, 'post');
  if (!post) {
    return [{ kind: 'post', tick, rule: 'post', target: channel }]; // reminders reference the post; they wait for the next tick
  }
  const done = settled(state.actions, tick.event.id);
  const out: PlannedAction[] = [];
  if (post.renderHash !== renderHash(tick)) out.push({ kind: 'refresh', tick, post });
  out.push(
    ...planPromotions(state, tick, done),
    ...planReminders(state, tick, now, post),
    ...planReminderCleanup(tick, state.actions, done, now),
    ...planDigest(state, tick, now),
    ...planChanges(state, tick, done, now),
    ...planSpecUnseats(state, tick, done),
    ...planRaidTypeChange(state, tick, done),
    ...planParties(state, tick, done, now, partyDraftHash, partyPostHash),
    ...planTentativeChecks(state, tick, done, now),
    ...planRosterDue(state, tick, now),
  );
  return out;
}

/** Every action due now, in the order they should happen. Nothing for a paused or unconfigured guild. */
export function planTick(
  state: TickState,
  now: number,
  renderHash: (tick: TickEvent) => string,
  /** Hash of the server event a raid should have; needed only when `serverEvents` is on. */
  serverEventHash?: (tick: TickEvent, post: CoordinatorAction) => string,
  /** Hash of the summary a recorded raid should have; needed only when `recorded` has raids. */
  summaryHash?: (recorded: TickRecorded) => string,
  partyDraftHash?: (tick: TickEvent, locked: boolean) => string,
  partyPostHash?: (tick: TickEvent, locked: boolean) => string,
  /** Hash of a cancelled raid's post; needed only when `cancelled` has raids. */
  cancelledHash?: (tick: TickEvent) => string,
): PlannedAction[] {
  if (state.config.paused || !state.config.signupChannelId) return [];
  const out: PlannedAction[] = [];
  for (const tick of state.events) {
    out.push(...planEvent(state, tick, now, renderHash, partyDraftHash, partyPostHash));
  }
  if (state.config.serverEvents && serverEventHash) {
    out.push(...planServerEvents(state, now, serverEventHash));
  }
  if (summaryHash) out.push(...planSummaries(state, summaryHash));
  if (cancelledHash) out.push(...planCancelledCards(state, cancelledHash));
  return out;
}

/** A cancelled raid's signup post loses its buttons and says so, once (its hash then matches). */
function planCancelledCards(
  state: TickState,
  cancelledHash: (tick: TickEvent) => string,
): PlannedAction[] {
  const out: PlannedAction[] = [];
  for (const tick of state.cancelled ?? []) {
    const post = sentAction(state, tick.event.id, 'post');
    if (post && post.renderHash !== cancelledHash(tick)) {
      out.push({ kind: 'cancelled-card', tick, post });
    }
  }
  return out;
}
