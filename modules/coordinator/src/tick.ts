// One coordinator tick (PLAN §6.1): create upcoming raids, read the state, plan, then perform each
// action. Every action is claimed in the store before it is sent, so two overlapping ticks can't
// both send it, and re-running a tick sends nothing twice.
import {
  actionRow,
  DiscordRestError,
  discordTimestamp,
  linkButton,
  type MessageData,
  ScheduledEventStatus,
  TimestampStyle,
  UNKNOWN_SCHEDULED_EVENT,
} from '@vintage/discord-kit';
import { tierAllows } from '@vintage/guild-kit';
import { RANK_TIER } from '@vintage/identity/contract';
import type { Poll, Survey } from '@vintage/polls/contract';
import type { GameFlavor } from '@vintage/wow-data';
import {
  type CoordinatorAction,
  type CoordinatorConfig,
  isOptOut,
  PLAN_POST_EVENT_ID,
  planPostRule,
  type RaidNight,
  RECAP_EVENT_ID,
  recapApprovedRule,
  recapDraftRule,
  recapPostRule,
  TEST_RULE_PREFIX,
  WEEK_POST_EVENT_ID,
  WEEK_POST_MOVE_RULE,
  WEEK_POST_RULE,
} from './contract';
import {
  assessmentFacts,
  assessmentRule,
  buildAssessment,
  renderAssessment,
  WORDING_INSTRUCTIONS,
} from './domain/assessment';
import {
  raidSiteLink,
  renderCancelledPost,
  renderFinalRoster,
  renderPartyDraft,
  renderPartyPost,
  renderSignupPost,
} from './domain/card';
import {
  renderChangeBatch,
  renderDropoutAlert,
  renderLockOpenSeats,
  snapshotForEvent,
} from './domain/changes';
import { triageNotes } from './domain/notes';
import { leadsChannelFor, optOutFor, type PlannedAction, planTick } from './domain/plan';
import { livePlanWeek, planClock, renderPlanPost } from './domain/plan-post';
import {
  decideRaidNight,
  type RaidNightDecision,
  renderRaidNightUnresolved,
} from './domain/raid-night';
import {
  RECAP_DRAFT_LEAD_MS,
  RECAP_EDIT_MS,
  type RecapWeek,
  recapClock,
  recapEmpty,
  recapWeeks,
} from './domain/recap';
import { renderRecap, renderRecapDraft } from './domain/recap-post';
import {
  asTestDm,
  digestNotes,
  dmDetail,
  hashMessage,
  reminderDetail,
  renderApprovalHoldNotice,
  renderDigest,
  renderDm,
  renderFailure,
  renderImportFile,
  renderImportString,
  renderOvercapApprovalNotice,
  renderOvercommittedNotice,
  renderPromotion,
  renderRaidTypeChangeNotice,
  renderReminder,
  renderSpecUnseatNotice,
  renderStepFailure,
  renderTentativeCheck,
  tidyDetail,
} from './domain/render';
import { hashServerEvent, renderServerEvent, signupLink } from './domain/server-event';
import { renderRaidSummary } from './domain/summary';
import { renderWeekPost } from './domain/week-post';
import type {
  TickBisSlots,
  TickEvent,
  TickFailure,
  TickMember,
  TickPorts,
  TickSource,
  TickState,
} from './store';

/** A claim older than this is treated as abandoned (the tick that took it crashed). */
export const CLAIM_STALE_MS = 10 * 60 * 1000;

export interface TickOutcome {
  eventId: string;
  rule: string;
  target: string;
  status: 'sent' | 'skipped' | 'failed' | 'edited' | 'busy';
  detail?: string;
}

export interface TickReport {
  skipped?: string;
  outcomes: TickOutcome[];
}

type Performed = {
  status: 'sent' | 'skipped';
  messageId?: string | null;
  detail?: string;
  renderHash?: string;
};

/** Planned actions that edit in place and are never logged. */
type Unlogged = {
  kind:
    | 'refresh'
    | 'cancelled-card'
    | 'server-event-update'
    | 'summary-update'
    | 'party-draft-update'
    | 'party-post-update'
    | 'quiet-changes';
};
type Logged = Exclude<PlannedAction, Unlogged>;

/** Discord 50013: the bot lacks a permission. For server events that is CREATE_EVENTS. */
const MISSING_PERMISSIONS = 50013;

/** Why a member a leader removed reads as out (#508), in the digest and the change lines. */
export const REMOVED_BY_LEADER = 'removed by a leader';

/**
 * Opt-out attendance (#508): a member a leader took off a raid (`roster-remove`) isn't counted
 * back in, so they read as out like an absence: Out on the post, in the digest's Absent line,
 * and never "couldn't count in". A signup guild's raids are unchanged.
 */
function withRemovedAway(state: TickState): TickState {
  const marked = (tick: TickEvent) =>
    Boolean(tick.event.removedMembers?.length) && optOutFor(state.config, tick.event);
  if (!state.events.some(marked)) return state;
  const byId = new Map(state.members.map((m) => [m.memberId, m]));
  const events = state.events.map((tick) => {
    if (!marked(tick)) return tick;
    const removed = tick.event.removedMembers ?? [];
    const listed = new Set([
      ...tick.signups.map((s) => s.memberId),
      ...(tick.away ?? []).map((a) => a.memberId),
    ]);
    const away = [...(tick.away ?? [])];
    for (const { memberId } of removed) {
      const member = byId.get(memberId);
      if (!member || listed.has(memberId)) continue;
      away.push({
        memberId,
        displayName: member.displayName,
        reason: REMOVED_BY_LEADER,
        summary: 'this raid',
      });
    }
    away.sort((a, b) => a.displayName.localeCompare(b.displayName));
    const out = new Set(removed.map((r) => r.memberId));
    const usuallyLate = tick.usuallyLate?.filter((u) => !out.has(u.memberId));
    return { ...tick, away, ...(usuallyLate ? { usuallyLate } : {}) };
  });
  return { ...state, events };
}

/**
 * The tick's state with the deployment's game stamped on every raid (`TickEvent.flavor`), so
 * comps, cards, and change lines use its role targets and raid buffs. Forever leaves it unset.
 * Members a leader removed from an opt-out raid read as away (`withRemovedAway`).
 */
/** The BIS wins an import carries, or null: the raid still needs its import when they can't be read. */
export async function importBisSlots(
  source: TickSource,
  guildId: string,
  at: number,
): Promise<TickBisSlots | null> {
  return (await source.bisSlots?.(guildId, at).catch(() => null)) ?? null;
}

export async function loadTickState(
  source: Pick<TickSource, 'load'>,
  guildId: string,
  now: number,
  flavor: GameFlavor | undefined,
  config?: CoordinatorConfig,
  status?: { eventId?: string },
): Promise<TickState> {
  const loaded = await source.load(guildId, now, config, status);
  const state = withRemovedAway(
    status?.eventId
      ? { ...loaded, events: loaded.events.filter((t) => t.event.id === status.eventId) }
      : loaded,
  );
  if (!flavor || flavor === 'forever') return state;
  const stamp = (tick: TickEvent): TickEvent => ({ ...tick, flavor });
  return {
    ...state,
    events: state.events.map(stamp),
    ...(state.cancelled ? { cancelled: state.cancelled.map(stamp) } : {}),
    ...(state.recorded
      ? { recorded: state.recorded.map((r) => ({ ...r, tick: stamp(r.tick) })) }
      : {}),
  };
}

/** Card options shared across signup, party draft, party post, and final roster renders. */
const cardOptions = (ports: TickPorts) => ({ siteUrl: ports.links?.siteUrl ?? null });

/** The signup post's options: the site link, and how the guild takes attendance. */
const signupCardOptions = (ports: TickPorts, state: Pick<TickState, 'config'>) => ({
  ...cardOptions(ports),
  attendance: state.config.attendance,
});

/**
 * Opt-out attendance (second-guild plan, D1): count the expected ranks in for every upcoming
 * guild raid before planning, so the card, digest, and roster read them as in. Absences and
 * members' own answers still win (signup-implicit-sync). Once a guild switches back to signups,
 * the same sync clears the rows it made. Nothing for a paused
 * coordinator, or a port without the sync. True when any raid's signups changed.
 */
async function syncOptOut(
  state: TickState,
  ports: TickPorts,
  now: number,
  outcomes: TickOutcome[],
): Promise<boolean> {
  const { config } = state;
  if (config.paused || !ports.raids.syncImplicit) return false;
  const expected = new Set(config.expectedRanks);
  const memberIds = state.members
    .filter((m) => m.rank !== null && expected.has(m.rank))
    .map((m) => m.memberId);
  let changed = false;
  for (const { event, signups } of state.events) {
    if (now >= event.startsAt) continue;
    // A raid that isn't opt-out (the guild switched back to signups) keeps no implicit rows: an
    // empty sync clears them, so absences and roster removals work again. A signup guild never
    // has any, so Vintage's tick never makes this call.
    const optOut = optOutFor(config, event);
    if (!optOut && !signups.some((s) => s.implicit)) continue;
    try {
      const result = await ports.raids.syncImplicit(
        state.guildId,
        event.id,
        optOut ? memberIds : [],
      );
      changed ||= result.changed;
    } catch (err) {
      const detail = describe(err);
      outcomes.push({
        eventId: event.id,
        rule: 'signup-implicit-sync',
        target: event.id,
        status: 'failed',
        detail,
      });
      await reportTickFailure(
        config,
        ports,
        {
          key: 'coordinator:signup-implicit-sync',
          step: 'signup-implicit-sync',
          subject: event.name,
          error: detail,
        },
        now,
      );
    }
  }
  return changed;
}

/** The server event a raid should have, using its short site link when VINTAGE_SITE_URL is set. */
function serverEventFor(tick: TickEvent, ports: TickPorts) {
  return renderServerEvent(tick, raidSiteLink(ports.links?.siteUrl, tick.event)?.url ?? null);
}

/** Name the missing permission instead of Discord's bare "Missing Permissions". */
function explainEventError(err: unknown): never {
  if (err instanceof DiscordRestError && err.code === MISSING_PERMISSIONS) {
    throw new Error(
      'the bot lacks the Create Events permission in Discord (see SETUP.md); turn serverEvents off or grant it',
    );
  }
  throw err;
}

/** Set a cancelled raid's server event to CANCELED; one already deleted in Discord is skipped. */
async function cancelServerEvent(
  serverEvent: CoordinatorAction,
  ports: TickPorts,
): Promise<Performed> {
  const id = serverEvent.discordMessageId;
  if (!id) return { status: 'skipped', detail: 'the server event has no Discord id' };
  try {
    await ports.discord.editEvent(id, { status: ScheduledEventStatus.CANCELED });
  } catch (err) {
    if (err instanceof DiscordRestError && err.code === UNKNOWN_SCHEDULED_EVENT) {
      return { status: 'skipped', detail: 'the server event was already deleted in Discord' };
    }
    explainEventError(err);
  }
  return { status: 'sent', messageId: id };
}

async function perform(
  action: Logged,
  state: TickState,
  ports: TickPorts,
  now: number,
  /** The message an earlier attempt of this action sent (a post being reposted). */
  previousMessageId: string | null,
): Promise<Performed> {
  const { tick } = action;
  const send = async (message: MessageData) =>
    ({ status: 'sent', messageId: (await ports.discord.post(action.target, message)).id }) as const;
  switch (action.kind) {
    case 'post': {
      const message = renderSignupPost(tick, state.members, signupCardOptions(ports, state));
      const sent = await send(message);
      if (previousMessageId) {
        // A repost: clear the old card so the channel has one live post per raid.
        await ports.discord.remove(action.target, previousMessageId).catch(() => undefined);
      }
      return { ...sent, renderHash: hashMessage(message) };
    }
    case 'promote':
      return send(
        renderPromotion(
          tick,
          action.signup,
          state.members.find((m) => m.memberId === action.signup.memberId),
        ),
      );
    case 'remind':
      return sendReminder(action, ports);
    case 'tidy-reminder':
      return tidyReminder(action, ports);
    case 'dm': {
      const link = await postLink(ports, action.post);
      return dmMember(
        ports,
        action.member,
        renderDm(tick, action.member, link),
        dmDetail(action.member, !!link?.startsWith(DISCORD_MESSAGE_LINK)),
      );
    }
    case 'tentative-check':
      return dmMember(
        ports,
        action.member,
        renderTentativeCheck(tick, action.member, action.signup),
        `Sent to ${action.member.displayName}.`,
      );
    case 'digest': {
      const labels = await triageNotes(ports.decisions, state.guildId, digestNotes(tick));
      const sent = await send(
        renderDigest(tick, state.members, action.waiting, labels, {
          optOut: optOutFor(state.config, tick.event),
          chases: !isOptOut(state.config),
        }),
      );
      await ports.store.upsertAnnouncedState?.(
        snapshotForEvent(state.guildId, tick, state.members, now),
      );
      return sent;
    }
    case 'dropout': {
      const sent = await send(renderDropoutAlert(tick, action.dropout, state.members));
      await ports.store.upsertAnnouncedState?.([action.dropout.nextState]);
      return sent;
    }
    case 'change-feed': {
      const sent = await send(renderChangeBatch(tick, action.lines));
      await ports.store.upsertAnnouncedState?.(action.changedRows);
      return sent;
    }
    case 'party-draft': {
      // The website's Tonight board starts from this draft (#416). A failed save never holds the
      // draft back: leaders can still Generate groups there.
      await ports.raids.draft(state.guildId, tick.event.id).catch(() => undefined);
      const message = renderPartyDraft(tick, state.members, {
        ...cardOptions(ports),
        locked: action.locked,
      });
      return { ...(await send(message)), renderHash: hashMessage(message) };
    }
    case 'party-post': {
      const message = renderPartyPost(tick, state.members, {
        locked: action.locked,
        ...cardOptions(ports),
      });
      return { ...(await send(message)), renderHash: hashMessage(message) };
    }
    case 'approval-hold':
      return send(renderApprovalHoldNotice(tick, state.members));
    case 'spec-unseat':
      return send(renderSpecUnseatNotice(tick, action.signup));
    case 'raid-type-changed':
      return send(renderRaidTypeChangeNotice(tick));
    case 'overcap-approval':
      return send(renderOvercapApprovalNotice(tick, state.members));
    case 'overcommitted-notice':
      return send(renderOvercommittedNotice(tick, state.members));
    case 'open-seats':
      return send(renderLockOpenSeats(tick, state.members, { reason: action.reason }));
    case 'final-roster':
      return send(renderFinalRoster(tick, state.members, cardOptions(ports)));
    case 'import-string': {
      const bis = await importBisSlots(ports.source, state.guildId, tick.event.startsAt);
      const parts = [tick, state.members, state.guildId, now, action.subRaid, bis] as const;
      const file = renderImportFile(...parts);
      if (!file) return send(renderImportString(...parts));
      try {
        return await send(file);
      } catch (err) {
        // Without Attach Files in this channel, the raid still gets what fits in a message.
        if (!(err instanceof DiscordRestError && err.code === MISSING_PERMISSIONS)) throw err;
        return send(renderImportString(...parts));
      }
    }
    case 'server-event': {
      // The Discord event id is stored where posts keep their message id.
      const data = serverEventFor(tick, ports);
      const { id } = await ports.discord.createEvent(data).catch(explainEventError);
      return { status: 'sent', messageId: id, renderHash: hashServerEvent(data) };
    }
    case 'server-event-cancel':
      return cancelServerEvent(action.serverEvent, ports);
    case 'summary': {
      const message = renderRaidSummary(action.recorded);
      return { ...(await send(message)), renderHash: hashMessage(message) };
    }
    case 'skip':
      return { status: 'skipped', detail: action.reason };
  }
}

/** The channel reminder, as a reply to the signup post; its log note says who and where. */
async function sendReminder(
  action: Extract<PlannedAction, { kind: 'remind' }>,
  ports: TickPorts,
): Promise<Performed> {
  const post = { channelId: action.post.target, messageId: action.post.discordMessageId };
  const { id } = await ports.discord.post(
    action.target,
    renderReminder(action.tick, action.waiting, post),
  );
  const channel = await channelOf(ports, action.target);
  return {
    status: 'sent',
    messageId: id,
    detail: reminderDetail(action.waiting, channel?.name ?? null, !!post.messageId),
  };
}

/** Delete a reminder that's done its job. One someone already deleted is skipped. */
async function tidyReminder(
  action: Extract<PlannedAction, { kind: 'tidy-reminder' }>,
  ports: TickPorts,
): Promise<Performed> {
  try {
    await ports.discord.remove(action.reminder.target, action.target);
  } catch (err) {
    // 10008: someone already deleted it in Discord.
    if (err instanceof DiscordRestError && err.code === 10008) {
      return { status: 'skipped', detail: 'it was already deleted in Discord' };
    }
    throw err;
  }
  return { status: 'sent', detail: tidyDetail(action.reminder, action.replacedBy) };
}

/** DM a member, with the log's note. 50007 (they don't accept DMs here) is skipped, not retried. */
async function dmMember(
  ports: TickPorts,
  member: TickMember,
  message: MessageData,
  detail: string,
): Promise<Performed> {
  try {
    const { id } = await ports.discord.dm(member.discordId, message);
    return { status: 'sent', messageId: id, detail };
  } catch (err) {
    if (err instanceof DiscordRestError && err.code === 50007) {
      return { status: 'skipped', detail: 'member does not accept DMs' };
    }
    throw err;
  }
}

const DISCORD_MESSAGE_LINK = 'https://discord.com/channels/';

type ChannelInfo = { name: string | null; guildId: string | null };
const channelLookups = new WeakMap<TickPorts, Map<string, Promise<ChannelInfo | null>>>();

/**
 * A channel's name and server, asked once per channel per set of ports (a tick's DMs share one
 * lookup). A failed lookup is null: it only costs the log a name or a DM its link, and never
 * fails (and so resends) a message that already went out.
 */
function channelOf(ports: TickPorts, channelId: string): Promise<ChannelInfo | null> {
  const { discord } = ports;
  if (!discord.channel) return Promise.resolve(null);
  let byId = channelLookups.get(ports);
  if (!byId) {
    byId = new Map();
    channelLookups.set(ports, byId);
  }
  let found = byId.get(channelId);
  if (!found) {
    found = discord.channel(channelId).catch(() => null);
    byId.set(channelId, found);
  }
  return found;
}

/**
 * A link straight to the signup post. The server comes from `links.discordGuildId`, else from
 * the post's channel; with neither, the site (or null).
 */
async function postLink(ports: TickPorts, post: CoordinatorAction): Promise<string | null> {
  const guildId =
    ports.links?.discordGuildId ?? (await channelOf(ports, post.target))?.guildId ?? null;
  return signupLink(
    { discordGuildId: guildId, siteUrl: ports.links?.siteUrl ?? null },
    { channelId: post.target, messageId: post.discordMessageId },
  );
}

/**
 * The Bot tab's test (`coordinator-test-dm`): DM one member the next raid's reminder DM and its
 * Tentative check, worded as the raid would send them, marked as a test with the buttons off.
 * Both are logged on that raid so the Bot tab shows them. Each press logs new rows, and it runs
 * whether or not the coordinator is paused or the member turned DMs off: they asked for it.
 */
export async function sendTestDms(
  ports: TickPorts,
  guildId: string,
  memberId: string,
  now: number,
): Promise<TickOutcome[]> {
  const state = await loadTickState(ports.source, guildId, now, ports.gameFlavor);
  const member = state.members.find((m) => m.memberId === memberId);
  const [tick] = state.events;
  // coordinator-test-dm checked both; the raid or the member may have gone since.
  if (!member || !tick) return [];
  const post = state.actions.find(
    (a) => a.eventId === tick.event.id && a.rule === 'post' && a.status === 'sent',
  );
  const link = post ? await postLink(ports, post) : null;
  const signup = tick.signups.find((s) => s.memberId === memberId) ?? {
    characterName: member.displayName,
  };
  const tests = [
    {
      rule: `${TEST_RULE_PREFIX}dm`,
      message: renderDm(tick, member, link),
      detail: dmDetail(member, !!link?.startsWith(DISCORD_MESSAGE_LINK)),
    },
    {
      rule: `${TEST_RULE_PREFIX}tentative-check`,
      message: renderTentativeCheck(tick, member, signup),
      detail: `Sent to ${member.displayName}.`,
    },
  ];
  const outcomes: TickOutcome[] = [];
  for (const test of tests) {
    const key = { guildId, eventId: tick.event.id, rule: test.rule, target: `${memberId}:${now}` };
    const claimed = await ports.store.claimAction(key, now, CLAIM_STALE_MS);
    if (!claimed) {
      outcomes.push({ ...key, status: 'busy' });
      continue;
    }
    let done: Omit<Performed, 'status'> & { status: Performed['status'] | 'failed' };
    try {
      done = await dmMember(ports, member, asTestDm(test.message), test.detail);
    } catch (err) {
      done = { status: 'failed', detail: describe(err) };
    }
    await ports.store.completeAction(
      guildId,
      claimed.action.id,
      {
        status: done.status,
        discordMessageId: done.messageId ?? null,
        detail: done.detail ?? null,
      },
      now,
    );
    outcomes.push({ ...key, status: done.status, ...(done.detail ? { detail: done.detail } : {}) });
  }
  return outcomes;
}

/**
 * A leader's manual, one-off reminder DM (`coordinator-remind-now`): the real reminder DM,
 * outside the schedule, for one non-responder. The command handler checks they haven't answered
 * and aren't in the 10-minute cooldown before calling this; here it's just the send, logged under
 * its own `remind-now` rule so it never collides with a scheduled `dm-<h>h`.
 */
export async function sendReminderNow(
  ports: TickPorts,
  guildId: string,
  eventId: string,
  memberId: string,
  now: number,
): Promise<TickOutcome> {
  const state = await loadTickState(ports.source, guildId, now, ports.gameFlavor);
  const tick = state.events.find((t) => t.event.id === eventId);
  const member = state.members.find((m) => m.memberId === memberId);
  const key = { guildId, eventId, rule: 'remind-now', target: `${memberId}:${now}` };
  if (!tick || !member)
    return { ...key, status: 'failed', detail: 'raid or member no longer exists' };
  const post = state.actions.find(
    (a) => a.eventId === eventId && a.rule === 'post' && a.status === 'sent',
  );
  const link = post ? await postLink(ports, post) : null;
  const claimed = await ports.store.claimAction(key, now, CLAIM_STALE_MS);
  if (!claimed) return { ...key, status: 'busy' };
  let done: Omit<Performed, 'status'> & { status: Performed['status'] | 'failed' };
  try {
    done = await dmMember(
      ports,
      member,
      renderDm(tick, member, link),
      dmDetail(member, !!link?.startsWith(DISCORD_MESSAGE_LINK)),
    );
  } catch (err) {
    done = { status: 'failed', detail: describe(err) };
  }
  await ports.store.completeAction(
    guildId,
    claimed.action.id,
    { status: done.status, discordMessageId: done.messageId ?? null, detail: done.detail ?? null },
    now,
  );
  return { ...key, status: done.status, ...(done.detail ? { detail: done.detail } : {}) };
}

/** Edit the signup post in place; failures are retried next tick and never logged as actions. */
function refresh(
  action: Extract<PlannedAction, { kind: 'refresh' }>,
  state: TickState,
  ports: TickPorts,
  now: number,
): Promise<TickOutcome> {
  const { tick, post } = action;
  return editPost(
    'refresh',
    tick,
    post,
    renderSignupPost(tick, state.members, signupCardOptions(ports, state)),
    state,
    ports,
    now,
  );
}

/** Edit a raid's summary when a different export replaced its record. */
function updateSummary(
  action: Extract<PlannedAction, { kind: 'summary-update' }>,
  state: TickState,
  ports: TickPorts,
  now: number,
): Promise<TickOutcome> {
  return editPost(
    'summary-update',
    action.tick,
    action.summary,
    renderRaidSummary(action.recorded),
    state,
    ports,
    now,
  );
}

/**
 * Edit a logged message in place and keep its hash. One deleted in Discord is marked failed, so
 * the next tick posts it again.
 */
async function editPost(
  rule: string,
  tick: TickEvent,
  post: CoordinatorAction,
  message: MessageData,
  state: TickState,
  ports: TickPorts,
  now: number,
): Promise<TickOutcome> {
  const base = { eventId: post.eventId, rule, target: post.target };
  if (!post.discordMessageId)
    return { ...base, status: 'skipped', detail: 'post has no message id' };
  try {
    await ports.discord.edit(post.target, post.discordMessageId, message);
    await ports.store.setRenderHash(state.guildId, post.id, hashMessage(message));
    return { ...base, status: 'edited' };
  } catch (err) {
    // 10008: someone deleted the post in Discord. Mark it so the next tick posts a fresh one.
    if (err instanceof DiscordRestError && err.code === 10008) {
      await ports.store.completeAction(
        state.guildId,
        post.id,
        { status: 'failed', detail: 'the post was deleted in Discord; reposting' },
        now,
      );
      return { ...base, status: 'failed', detail: 'post deleted; it will be reposted' };
    }
    const detail = describe(err);
    if (post.target !== state.config.opsChannelId) {
      await reportTickFailure(
        state.config,
        ports,
        {
          key: `coordinator:${rule}:${post.eventId}`,
          step: rule,
          subject: tick.event.name,
          error: detail,
          message: renderFailure(tick, rule, detail),
        },
        now,
      );
    }
    return { ...base, status: 'failed', detail };
  }
}

/** Edit a raid's server event when the raid moved or was renamed; retried next tick on failure. */
async function updateServerEvent(
  action: Extract<PlannedAction, { kind: 'server-event-update' }>,
  state: TickState,
  ports: TickPorts,
  now: number,
): Promise<TickOutcome> {
  const { tick, serverEvent } = action;
  const base = { eventId: tick.event.id, rule: 'server-event-update', target: serverEvent.target };
  if (!serverEvent.discordMessageId) {
    return { ...base, status: 'skipped', detail: 'server event has no Discord id' };
  }
  const data = serverEventFor(tick, ports);
  try {
    await ports.discord.editEvent(serverEvent.discordMessageId, data);
    await ports.store.setRenderHash(state.guildId, serverEvent.id, hashServerEvent(data));
    return { ...base, status: 'edited' };
  } catch (err) {
    // 10070: someone deleted the event in Discord. Mark it so the next tick makes a fresh one.
    if (err instanceof DiscordRestError && err.code === UNKNOWN_SCHEDULED_EVENT) {
      await ports.store.completeAction(
        state.guildId,
        serverEvent.id,
        { status: 'failed', detail: 'the server event was deleted in Discord; recreating' },
        now,
      );
      return { ...base, status: 'failed', detail: 'server event deleted; it will be recreated' };
    }
    const detail = describe(err);
    await reportTickFailure(
      state.config,
      ports,
      {
        key: `coordinator:server-event-update:${tick.event.id}`,
        step: 'server-event-update',
        subject: tick.event.name,
        error: detail,
        message: renderFailure(tick, 'server-event-update', detail),
      },
      now,
    );
    return { ...base, status: 'failed', detail };
  }
}

const describe = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function reportTickFailure(
  config: CoordinatorConfig,
  ports: TickPorts,
  failure: TickFailure,
  now: number,
) {
  if (ports.opsAlert) {
    try {
      await ports.opsAlert.report(failure, now);
    } catch {
      // Never let error reporting abort the tick.
    }
    return;
  }
  const ops = config.opsChannelId;
  if (!ops) return;
  try {
    await ports.discord.post(
      ops,
      failure.message ?? renderStepFailure(failure.step, failure.error, failure.subject),
    );
  } catch {
    // The ops channel itself is failing; the action log still records the failure.
  }
}

/** Claim, perform, and record one action. */
async function execute(
  action: Logged,
  state: TickState,
  ports: TickPorts,
  now: number,
): Promise<TickOutcome> {
  const { guildId } = state;
  const key = { guildId, eventId: action.tick.event.id, rule: action.rule, target: action.target };
  const claimed = await ports.store.claimAction(key, now, CLAIM_STALE_MS);
  if (!claimed) return { ...key, status: 'busy' };
  try {
    const done = await perform(action, state, ports, now, claimed.action.discordMessageId);
    await ports.store.completeAction(
      guildId,
      claimed.action.id,
      {
        status: done.status,
        discordMessageId: done.messageId ?? null,
        detail: done.detail ?? null,
        renderHash: done.renderHash ?? null,
      },
      now,
    );
    return { ...key, status: done.status, ...(done.detail ? { detail: done.detail } : {}) };
  } catch (err) {
    const detail = describe(err);
    await ports.store.completeAction(guildId, claimed.action.id, { status: 'failed', detail }, now);
    // With opsAlert, hourly deduplication decides when to re-report; without it, report the first failure only.
    if (action.target !== state.config.opsChannelId && (ports.opsAlert || !claimed.retry)) {
      await reportTickFailure(
        state.config,
        ports,
        {
          key: `coordinator:${action.rule}:${action.tick.event.id}`,
          step: action.rule,
          subject: action.tick.event.name,
          error: detail,
          message: renderFailure(action.tick, action.rule, detail),
        },
        now,
      );
    }
    return { ...key, status: 'failed', detail };
  }
}

type Settled = { status: 'sent' | 'skipped'; detail: string; messageId?: string | null };

/** Act on one closed raid-night poll: make the raid, or tell officers why there isn't one. */
async function settleRaidNight(
  ports: TickPorts,
  config: CoordinatorConfig,
  night: RaidNight,
  poll: Poll | null,
  decision: Extract<RaidNightDecision, { kind: 'create' | 'unresolved' }>,
): Promise<Settled> {
  const { guildId } = config;
  if (decision.kind === 'create') {
    const raid = await ports.raids.createForRaidNight(
      guildId,
      night.id,
      {
        name: night.name,
        instance: night.instance,
        kind: night.kind,
        access: night.access,
        size: night.size,
        ...(night.difficulty ? { difficulty: night.difficulty } : {}),
        ...(night.keystoneLevel ? { keystoneLevel: night.keystoneLevel } : {}),
        roleTargets: night.roleTargets,
        startsAt: decision.startsAt,
        durationMinutes: night.durationMinutes,
      },
      `created from the poll for ${decision.label}`,
    );
    return { status: 'sent', detail: `created raid ${raid.id} for ${decision.label}` };
  }
  const ops = config.opsChannelId;
  const message = ops
    ? await ports.discord.post(ops, renderRaidNightUnresolved(night, poll, decision.reason))
    : null;
  await ports.store.updateRaidNight(guildId, night.id, {
    outcome: 'unresolved',
    detail: decision.reason,
  });
  return message
    ? { status: 'sent', detail: decision.reason, messageId: message.id }
    : { status: 'skipped', detail: `${decision.reason}; no ops channel to tell` };
}

/**
 * Settle raid-night polls that have closed: the winner becomes a raid, anything else is reported
 * to the ops channel. Claimed per poll like every action, so a raid is never created twice.
 */
async function resolveRaidNights(
  ports: TickPorts,
  config: CoordinatorConfig,
  now: number,
): Promise<TickOutcome[]> {
  const { guildId } = config;
  const outcomes: TickOutcome[] = [];
  for (const night of await ports.store.listRaidNights(guildId, { outcome: 'pending' })) {
    const poll = await ports.polls.get(guildId, night.pollId);
    const decision = decideRaidNight(poll, now);
    if (decision.kind === 'wait') continue;
    if (decision.kind === 'cancelled') {
      await ports.store.updateRaidNight(guildId, night.id, {
        outcome: 'cancelled',
        detail: 'the poll was cancelled',
      });
      continue;
    }
    const key = { guildId, eventId: night.pollId, rule: 'raid-night', target: night.pollId };
    const claimed = await ports.store.claimAction(key, now, CLAIM_STALE_MS);
    if (!claimed) {
      outcomes.push({ ...key, status: 'busy' });
      continue;
    }
    try {
      const done = await settleRaidNight(ports, config, night, poll, decision);
      await ports.store.completeAction(
        guildId,
        claimed.action.id,
        { status: done.status, discordMessageId: done.messageId ?? null, detail: done.detail },
        now,
      );
      outcomes.push({ ...key, status: done.status, detail: done.detail });
    } catch (err) {
      const detail = describe(err);
      await ports.store.completeAction(
        guildId,
        claimed.action.id,
        { status: 'failed', detail },
        now,
      );
      if (ports.opsAlert || !claimed.retry) {
        await reportTickFailure(
          config,
          ports,
          {
            key: `coordinator:raid-night:${night.pollId}`,
            step: 'raid-night',
            subject: `**${night.name}**`,
            error: detail,
          },
          now,
        );
      }
      outcomes.push({ ...key, status: 'failed', detail });
    }
  }
  return outcomes;
}

export async function runTick(ports: TickPorts, guildId: string, now: number): Promise<TickReport> {
  const config = await ports.store.getConfig(guildId);
  if (config.paused) return { skipped: 'paused', outcomes: [] };
  if (!config.signupChannelId) return { skipped: 'no signup channel configured', outcomes: [] };

  const outcomes: TickOutcome[] = [];
  // Raid nights first, so a raid made from a poll gets its signup post in this same tick.
  try {
    outcomes.push(...(await resolveRaidNights(ports, config, now)));
  } catch (err) {
    const detail = describe(err);
    outcomes.push({
      eventId: 'raid-nights',
      rule: 'raid-night',
      target: guildId,
      status: 'failed',
      detail,
    });
    await reportTickFailure(
      config,
      ports,
      { key: 'coordinator:raid-nights', step: 'raid-night', error: detail },
      now,
    );
  }
  try {
    await ports.raids.materialize(guildId);
  } catch (err) {
    const detail = describe(err);
    outcomes.push({
      eventId: 'materialize',
      rule: 'schedule-materialize',
      target: guildId,
      status: 'failed',
      detail,
    });
    await reportTickFailure(
      config,
      ports,
      { key: 'coordinator:schedule-materialize', step: 'schedule-materialize', error: detail },
      now,
    );
  }
  let state: TickState;
  try {
    state = await loadTickState(ports.source, guildId, now, ports.gameFlavor, config);
  } catch (err) {
    const detail = describe(err);
    outcomes.push({
      eventId: 'tick',
      rule: 'source-load',
      target: guildId,
      status: 'failed',
      detail,
    });
    await reportTickFailure(
      config,
      ports,
      { key: 'coordinator:source-load', step: 'source-load', error: detail },
      now,
    );
    return { outcomes };
  }
  if (await syncOptOut(state, ports, now, outcomes)) {
    // A signup was added, changed, or removed: plan from what raids holds now.
    try {
      state = await loadTickState(ports.source, guildId, now, ports.gameFlavor, config);
    } catch (err) {
      const detail = describe(err);
      outcomes.push({
        eventId: 'tick',
        rule: 'source-load',
        target: guildId,
        status: 'failed',
        detail,
      });
      await reportTickFailure(
        config,
        ports,
        { key: 'coordinator:source-load', step: 'source-load', error: detail },
        now,
      );
      return { outcomes };
    }
  }
  const plan = planTick(
    state,
    now,
    (tick) => hashMessage(renderSignupPost(tick, state.members, signupCardOptions(ports, state))),
    (tick) => hashServerEvent(serverEventFor(tick, ports)),
    (recorded) => hashMessage(renderRaidSummary(recorded)),
    (tick, locked) =>
      hashMessage(renderPartyDraft(tick, state.members, { ...cardOptions(ports), locked })),
    (tick, locked) =>
      hashMessage(renderPartyPost(tick, state.members, { locked, ...cardOptions(ports) })),
    (tick) => hashMessage(renderCancelledPost(tick.event)),
  );
  // In order: a raid's post goes out before its reminders, and before its final roster.
  for (const action of plan) {
    outcomes.push(await runPlannedAction(action, state, ports, now));
  }
  const postedCard = outcomes.some((o) => o.rule === 'post' && o.status === 'sent');
  outcomes.push(...(await runWeekPost(ports, state, config, now, postedCard)));
  outcomes.push(...(await runPlanPost(ports, state, now)));
  outcomes.push(...(await runRecap(ports, state, now)));
  outcomes.push(...(await runAssessment(ports, state, config, now)));
  outcomes.push(...(await runSurveys(ports, state, config, now)));
  return { outcomes };
}

function runPlannedAction(
  action: PlannedAction,
  state: TickState,
  ports: TickPorts,
  now: number,
): Promise<TickOutcome> {
  switch (action.kind) {
    case 'refresh':
      return refresh(action, state, ports, now);
    case 'cancelled-card':
      return editPost(
        'cancelled-card',
        action.tick,
        action.post,
        renderCancelledPost(action.tick.event),
        state,
        ports,
        now,
      );
    case 'server-event-update':
      return updateServerEvent(action, state, ports, now);
    case 'summary-update':
      return updateSummary(action, state, ports, now);
    case 'party-draft-update':
      return editPost(
        'party-draft-update',
        action.tick,
        action.draft,
        renderPartyDraft(action.tick, state.members, {
          ...cardOptions(ports),
          locked: action.locked,
        }),
        state,
        ports,
        now,
      );
    case 'party-post-update':
      return editPost(
        'party-post-update',
        action.tick,
        action.partyPost,
        renderPartyPost(action.tick, state.members, {
          locked: action.locked,
          ...cardOptions(ports),
        }),
        state,
        ports,
        now,
      );
    case 'quiet-changes':
      return recordQuietChanges(action, ports);
    default:
      return execute(action, state, ports, now);
  }
}

/** Save leader and automatic roster changes as announced; a failed save is retried next tick. */
async function recordQuietChanges(
  action: Extract<PlannedAction, { kind: 'quiet-changes' }>,
  ports: TickPorts,
): Promise<TickOutcome> {
  const outcome = { eventId: action.tick.event.id, rule: action.kind, target: 'announced-state' };
  try {
    await ports.store.upsertAnnouncedState?.(action.rows);
    return { ...outcome, status: 'sent' };
  } catch (err) {
    return { ...outcome, status: 'failed', detail: describe(err) };
  }
}

/** The newest signup card the bot posted in the channel after the week post, which pushed it up. */
function cardAfter(
  state: TickState,
  channel: string,
  weekPost: CoordinatorAction,
): CoordinatorAction | undefined {
  const eventIds = new Set(state.events.map((t) => t.event.id));
  const sentAt = (a: CoordinatorAction) => a.finishedAt ?? a.claimedAt;
  return state.actions
    .filter(
      (a) =>
        eventIds.has(a.eventId) &&
        a.rule === 'post' &&
        a.status === 'sent' &&
        a.target === channel &&
        sentAt(a) > sentAt(weekPost),
    )
    .sort((a, b) => sentAt(b) - sentAt(a))[0];
}

/**
 * Posts the week post again at the bottom of the channel, points its action at the new message,
 * then deletes the old one. A bot can delete its own messages without Manage Messages. The move is
 * claimed once per card message because reposts reuse the card action. Two overlapping ticks
 * can't both post a copy. False when another tick has the claim.
 */
async function moveWeekPost(
  ports: TickPorts,
  state: TickState,
  weekPost: CoordinatorAction & { discordMessageId: string },
  card: CoordinatorAction,
  message: MessageData,
  renderHash: string,
  now: number,
): Promise<boolean> {
  const claimed = await ports.store.claimAction(
    {
      guildId: state.guildId,
      eventId: WEEK_POST_EVENT_ID,
      rule: WEEK_POST_MOVE_RULE,
      target: `${card.id}:${card.discordMessageId}`,
    },
    now,
    CLAIM_STALE_MS,
  );
  if (!claimed) return false;
  try {
    const sent = await ports.discord.post(weekPost.target, message);
    await ports.store.completeAction(
      state.guildId,
      weekPost.id,
      { status: 'sent', discordMessageId: sent.id, renderHash },
      now,
    );
    await ports.store.completeAction(
      state.guildId,
      claimed.action.id,
      { status: 'sent', discordMessageId: sent.id },
      now,
    );
  } catch (err) {
    await ports.store.completeAction(
      state.guildId,
      claimed.action.id,
      { status: 'failed', detail: describe(err) },
      now,
    );
    throw err;
  }
  try {
    await ports.discord.remove(weekPost.target, weekPost.discordMessageId);
  } catch (err) {
    if (!(err instanceof DiscordRestError && err.code === 10008)) throw err;
  }
  return true;
}

/** An existing week post: moved below a newer signup card, else edited when its content changed. */
async function updateWeekPost(
  ports: TickPorts,
  state: TickState,
  current: CoordinatorAction & { discordMessageId: string },
  message: MessageData,
  renderHash: string,
  now: number,
): Promise<TickOutcome[]> {
  const key = {
    guildId: state.guildId,
    eventId: WEEK_POST_EVENT_ID,
    rule: WEEK_POST_RULE,
    target: current.target,
  };
  const card = cardAfter(state, current.target, current);
  if (card) {
    const moved = await moveWeekPost(ports, state, current, card, message, renderHash, now);
    if (moved) return [{ ...key, status: 'sent', detail: 'moved below the newest signup card' }];
  }
  if (current.renderHash === renderHash) return [];
  await ports.discord.edit(current.target, current.discordMessageId, message);
  // After losing a move claim, the action may already point at a different message.
  if (!card) await ports.store.setRenderHash(state.guildId, current.id, renderHash);
  return [{ ...key, status: 'edited' }];
}

/**
 * The week post (`weekPost`): posted once in the signup channel, then edited whenever what it
 * shows changes. When the bot posts a new signup card below it, it moves back to the bottom. One
 * deleted in Discord is marked failed, so the next tick posts it again.
 *
 * Its own log rows come with the tick's state (every tick source loads `WEEK_POST_EVENT_ID`):
 * in production a tick can't list actions itself. `postedCard` (this tick posted a signup card)
 * loads the state again, so the post moves below that card in the same tick.
 */
async function runWeekPost(
  ports: TickPorts,
  loaded: TickState,
  config: CoordinatorConfig,
  now: number,
  postedCard: boolean,
): Promise<TickOutcome[]> {
  const channel = config.signupChannelId;
  if (!config.weekPost || !channel) return [];
  const key = {
    guildId: loaded.guildId,
    eventId: WEEK_POST_EVENT_ID,
    rule: WEEK_POST_RULE,
    target: channel,
  };
  let current: CoordinatorAction | undefined;
  try {
    const state = postedCard
      ? await loadTickState(ports.source, loaded.guildId, now, ports.gameFlavor, config)
      : loaded;
    const message = renderWeekPost(state, now, ports.links);
    const renderHash = hashMessage(message);
    current = state.actions.find(
      (a) =>
        a.eventId === WEEK_POST_EVENT_ID &&
        a.rule === WEEK_POST_RULE &&
        a.target === channel &&
        a.status === 'sent' &&
        a.discordMessageId,
    );
    if (current?.discordMessageId) {
      const old = { ...current, discordMessageId: current.discordMessageId };
      return await updateWeekPost(ports, state, old, message, renderHash, now);
    }
    const claimed = await ports.store.claimAction(key, now, CLAIM_STALE_MS);
    if (!claimed) return [];
    try {
      const sent = await ports.discord.post(channel, message);
      await ports.store.completeAction(
        state.guildId,
        claimed.action.id,
        { status: 'sent', discordMessageId: sent.id, renderHash },
        now,
      );
      return [{ ...key, status: 'sent' }];
    } catch (err) {
      await ports.store.completeAction(
        state.guildId,
        claimed.action.id,
        { status: 'failed', detail: describe(err) },
        now,
      );
      throw err;
    }
  } catch (err) {
    if (current && err instanceof DiscordRestError && err.code === 10008) {
      // A competing move records the replacement before deleting the message we tried to edit.
      const latest = await loadTickState(
        ports.source,
        loaded.guildId,
        now,
        ports.gameFlavor,
        config,
      );
      const post = latest.actions.find((a) => a.id === current?.id);
      if (post?.discordMessageId !== current.discordMessageId) return [];
      await ports.store.completeAction(
        loaded.guildId,
        current.id,
        { status: 'failed', detail: 'the post was deleted in Discord; reposting' },
        now,
      );
      return [{ ...key, status: 'failed', detail: 'post deleted; it will be reposted' }];
    }
    const detail = describe(err);
    await reportTickFailure(
      config,
      ports,
      { key: 'coordinator:week-post', step: WEEK_POST_RULE, error: detail },
      now,
    );
    return [{ ...key, status: 'failed', detail }];
  }
}

/**
 * The weekly plan post (`planPost`, D5): from the week's post time, one message in the plan
 * channel with the officers' plan and who's out of each guild raid left in the week, claimed once
 * per week (`plan-post-<week>`), then edited whenever what it shows changes, until the next
 * week's post time. One deleted in Discord is marked failed, so the next tick posts it again.
 */
async function runPlanPost(
  ports: TickPorts,
  state: TickState,
  now: number,
): Promise<TickOutcome[]> {
  const { config } = state;
  const channel = config.planPostChannelId ?? config.signupChannelId;
  if (!config.planPost || !channel) return [];
  const week = livePlanWeek(now, planClock(config, ports.timeZone));
  const key = {
    guildId: state.guildId,
    eventId: PLAN_POST_EVENT_ID,
    rule: planPostRule(week.week),
    target: channel,
  };
  const plan = state.plans?.find((p) => p.week === week.week) ?? null;
  const message = renderPlanPost({ week, plan, state, now, links: ports.links });
  const detail = plan ? 'with the plan' : 'no plan saved yet';
  return keepPosted(ports, state, key, message, { step: 'plan-post', detail }, now);
}

type PostKey = { guildId: string; eventId: string; rule: string; target: string };

const sentAction = (state: TickState, key: Omit<PostKey, 'guildId'>) =>
  state.actions.find(
    (a) =>
      a.eventId === key.eventId &&
      a.rule === key.rule &&
      a.target === key.target &&
      a.status === 'sent',
  );

/**
 * Keep one message up in a channel: claimed and posted once per key, then edited whenever what it
 * shows changes. One deleted in Discord is marked failed, so the next tick posts it again.
 */
async function keepPosted(
  ports: TickPorts,
  state: TickState,
  key: PostKey,
  message: MessageData,
  { step, detail }: { step: string; detail: string },
  now: number,
): Promise<TickOutcome[]> {
  const renderHash = hashMessage(message);
  const sentRow = sentAction(state, key);
  const current = sentRow?.discordMessageId ? sentRow : undefined;
  try {
    if (current?.discordMessageId) {
      if (current.renderHash === renderHash) return [];
      await ports.discord.edit(key.target, current.discordMessageId, message);
      await ports.store.setRenderHash(state.guildId, current.id, renderHash);
      return [{ ...key, status: 'edited' }];
    }
    const claimed = await ports.store.claimAction(key, now, CLAIM_STALE_MS);
    if (!claimed) return [];
    try {
      const sent = await ports.discord.post(key.target, message);
      await ports.store.completeAction(
        state.guildId,
        claimed.action.id,
        { status: 'sent', discordMessageId: sent.id, renderHash, detail },
        now,
      );
      return [{ ...key, status: 'sent', detail }];
    } catch (err) {
      await ports.store.completeAction(
        state.guildId,
        claimed.action.id,
        { status: 'failed', detail: describe(err) },
        now,
      );
      throw err;
    }
  } catch (err) {
    if (current && err instanceof DiscordRestError && err.code === 10008) {
      await ports.store.completeAction(
        state.guildId,
        current.id,
        { status: 'failed', detail: 'the post was deleted in Discord; reposting' },
        now,
      );
      return [{ ...key, status: 'failed', detail: 'post deleted; it will be reposted' }];
    }
    const problem = describe(err);
    await reportTickFailure(
      state.config,
      ports,
      { key: `coordinator:${step}`, step, error: problem },
      now,
    );
    return [{ ...key, status: 'failed', detail: problem }];
  }
}

/** One week's recap: the post once it's due and approved, then its draft, which says so. */
async function runRecapWeek(
  ports: TickPorts,
  state: TickState,
  week: RecapWeek,
  channel: string,
  now: number,
): Promise<TickOutcome[]> {
  const { config, guildId } = state;
  const base = { guildId, eventId: RECAP_EVENT_ID };
  const post = { ...base, rule: recapPostRule(week.week), target: channel };
  const approval = sentAction(state, {
    ...base,
    rule: recapApprovedRule(week.week),
    target: week.week,
  });
  const posted = Boolean(sentAction(state, post));
  // Settled: up and past its edits, or old and never approved. A recap turned on days after its
  // post time waits for the next one.
  if (now >= week.postsAt + RECAP_EDIT_MS && (posted || !approval)) return [];
  const data = await ports.source.recap?.(guildId, { from: week.from, to: week.postsAt }, now);
  if (!data) return [];

  const outcomes: TickOutcome[] = [];
  const cleared = !config.recapApproval || Boolean(approval);
  if (now >= week.postsAt && (posted || (cleared && !recapEmpty(data)))) {
    const message = renderRecap(week, data, ports.links?.siteUrl);
    const detail = `${data.raids.length} raid${data.raids.length === 1 ? '' : 's'}`;
    outcomes.push(
      ...(await keepPosted(ports, state, post, message, { step: 'raid-recap', detail }, now)),
    );
  }
  const leads = leadsChannelFor(config);
  if (!leads) return outcomes;
  const approver = state.members.find((m) => m.memberId === approval?.detail);
  const draft = renderRecapDraft(
    week,
    data,
    {
      channelId: channel,
      needsApproval: config.recapApproval,
      approvedBy: approval ? (approver?.displayName ?? 'an officer') : null,
      posted: posted || outcomes.some((o) => o.status === 'sent'),
    },
    ports.links?.siteUrl,
  );
  const key = { ...base, rule: recapDraftRule(week.week), target: leads };
  const options = { step: 'raid-recap-draft', detail: `${data.missing.length} missing` };
  return [...outcomes, ...(await keepPosted(ports, state, key, draft, options, now))];
}

/**
 * The weekly raid recap (`recapPost`): from a day before its post time a draft in the leads
 * channel, kept up to date; at the post time, once approved, the announcement.
 */
async function runRecap(ports: TickPorts, state: TickState, now: number): Promise<TickOutcome[]> {
  const { config } = state;
  const channel = config.recapChannelId;
  if (!config.recapPost || !channel || !ports.source.recap) return [];
  const { last, next } = recapWeeks(now, recapClock(config, ports.timeZone));
  const due = now >= next.postsAt - RECAP_DRAFT_LEAD_MS ? [last, next] : [last];
  const outcomes: TickOutcome[] = [];
  for (const week of due) {
    try {
      outcomes.push(...(await runRecapWeek(ports, state, week, channel, now)));
    } catch (err) {
      const detail = describe(err);
      await reportTickFailure(
        config,
        ports,
        { key: 'coordinator:raid-recap', step: 'raid-recap', error: detail },
        now,
      );
      outcomes.push({
        eventId: RECAP_EVENT_ID,
        rule: recapPostRule(week.week),
        target: channel,
        status: 'failed',
        detail,
      });
    }
  }
  return outcomes;
}

/** The weekly roster and recruitment check (#130), claimed once per week like any action. */
async function runAssessment(
  ports: TickPorts,
  state: TickState,
  config: CoordinatorConfig,
  now: number,
): Promise<TickOutcome[]> {
  const rule = assessmentRule(now);
  const ops = config.opsChannelId;
  if (!config.weeklyAssessment || !ops || !rule) return [];
  const key = { guildId: state.guildId, eventId: 'assessment', rule, target: ops };
  const claimed = await ports.store.claimAction(key, now, CLAIM_STALE_MS);
  if (!claimed) return [];
  try {
    const needs = (await ports.recruiting?.needs(state.guildId)) ?? [];
    const assessment = buildAssessment(state.events, state.members, needs, ports.gameFlavor);
    const wording = await (
      ports.wording?.write(WORDING_INSTRUCTIONS, assessmentFacts(assessment)) ??
      Promise.resolve(null)
    ).catch(() => null);
    const sent = await ports.discord.post(ops, renderAssessment(assessment, wording));
    const detail = `${assessment.gaps.length} gaps, ${assessment.suggestions.length} suggestions${wording ? ', worded' : ''}`;
    await ports.store.completeAction(
      state.guildId,
      claimed.action.id,
      { status: 'sent', discordMessageId: sent.id, detail },
      now,
    );
    return [{ ...key, status: 'sent', detail }];
  } catch (err) {
    const detail = describe(err);
    await ports.store.completeAction(
      state.guildId,
      claimed.action.id,
      { status: 'failed', detail },
      now,
    );
    return [{ ...key, status: 'failed', detail }];
  }
}

const FEEDBACK_SURVEY_WINDOW_MS = 48 * 60 * 60 * 1000;
const SURVEY_NUDGE_WINDOW_MS = 24 * 60 * 60 * 1000;

function surveyLinkFor(siteUrl: string | null | undefined, surveyId: string): string | null {
  return siteUrl ? `${siteUrl.replace(/\/$/, '')}/surveys/${surveyId}` : null;
}

function buildSurveyNudgeMessage(survey: Survey, surveyUrl: string | null): MessageData {
  const closeNote =
    survey.closesAt !== null
      ? ` — closes ${discordTimestamp(survey.closesAt, TimestampStyle.RELATIVE)}`
      : '';
  const linkLine = surveyUrl ? `\n${surveyUrl}` : '';
  return {
    content: `Quick reminder: **${survey.title}** is still open${closeNote}. Answer on the website.${linkLine}`,
    components: surveyUrl ? [actionRow(linkButton('Answer survey', surveyUrl))] : [],
  };
}

async function openFeedbackSurveyForRaid(
  ports: TickPorts,
  state: TickState,
  config: CoordinatorConfig,
  raid: { id: string; name: string },
  now: number,
): Promise<TickOutcome | null> {
  const target = config.signupChannelId ?? raid.id;
  const key = { guildId: state.guildId, eventId: raid.id, rule: 'feedback-survey', target };
  const claimed = await ports.store.claimAction(key, now, CLAIM_STALE_MS);
  if (!claimed || !ports.surveys) return null;
  try {
    const created = await ports.surveys.createFeedback(
      state.guildId,
      {
        title: `Feedback: ${raid.name}`,
        description: `Quick post-raid check-in for ${raid.name}. Responses are anonymous.`,
        questions: [
          {
            prompt: 'How did the raid feel?',
            kind: 'single',
            required: true,
            options: ['Smooth', 'Good', 'Rough'],
          },
          {
            prompt: 'Anything we should change next week?',
            kind: 'text',
            required: false,
          },
        ],
        eligibleTier: 'raider',
        anonymous: true,
        closesAt: now + FEEDBACK_SURVEY_WINDOW_MS,
        tags: ['raid-feedback'],
      },
      config.signupChannelId,
    );
    const detail = `survey ${created.id}`;
    await ports.store.completeAction(
      state.guildId,
      claimed.action.id,
      { status: 'sent', detail },
      now,
    );
    return { ...key, status: 'sent', detail };
  } catch (err) {
    const detail = describe(err);
    await ports.store.completeAction(
      state.guildId,
      claimed.action.id,
      { status: 'failed', detail },
      now,
    );
    return { ...key, status: 'failed', detail };
  }
}

async function nudgeSurveyMember(
  ports: TickPorts,
  guildId: string,
  survey: Survey,
  member: TickState['members'][number],
  url: string | null,
  now: number,
): Promise<TickOutcome | null> {
  const key = { guildId, eventId: survey.id, rule: 'survey-dm', target: member.memberId };
  const claimed = await ports.store.claimAction(key, now, CLAIM_STALE_MS);
  if (!claimed) return null;
  if (member.dmOptOut) {
    await ports.store.completeAction(
      guildId,
      claimed.action.id,
      { status: 'skipped', detail: 'opted out of DMs' },
      now,
    );
    return { ...key, status: 'skipped', detail: 'opted out of DMs' };
  }
  try {
    const done = await dmMember(ports, member, buildSurveyNudgeMessage(survey, url), '');
    await ports.store.completeAction(
      guildId,
      claimed.action.id,
      done.status === 'sent'
        ? { status: 'sent', discordMessageId: done.messageId }
        : { status: 'skipped', detail: done.detail },
      now,
    );
    return { ...key, status: done.status, ...(done.detail ? { detail: done.detail } : {}) };
  } catch (err) {
    const detail = describe(err);
    await ports.store.completeAction(guildId, claimed.action.id, { status: 'failed', detail }, now);
    return { ...key, status: 'failed', detail };
  }
}

async function nudgeSurveyNonResponders(
  ports: TickPorts,
  state: TickState,
  survey: Survey,
  respondedMemberIds: readonly string[],
  now: number,
): Promise<TickOutcome[]> {
  if (survey.closesAt === null) return [];
  const remaining = survey.closesAt - now;
  if (remaining <= 0 || remaining > SURVEY_NUDGE_WINDOW_MS) return [];
  const answered = new Set(respondedMemberIds);
  const url = surveyLinkFor(ports.links?.siteUrl, survey.id);
  const outcomes: TickOutcome[] = [];
  for (const m of state.members) {
    const memberTier = m.tier ?? (m.rank ? RANK_TIER[m.rank] : 'public');
    if (!tierAllows(memberTier, survey.eligibleTier) || answered.has(m.memberId)) continue;
    const outcome = await nudgeSurveyMember(ports, state.guildId, survey, m, url, now);
    if (outcome) outcomes.push(outcome);
  }
  return outcomes;
}

/** Post-raid feedback surveys (off by default) and non-responder nudges respecting DM opt-out (#65). */
async function runSurveys(
  ports: TickPorts,
  state: TickState,
  config: CoordinatorConfig,
  now: number,
): Promise<TickOutcome[]> {
  if (!ports.surveys) return [];
  const outcomes: TickOutcome[] = [];

  if (config.postRaidFeedbackSurvey) {
    for (const raid of state.completed ?? []) {
      const outcome = await openFeedbackSurveyForRaid(ports, state, config, raid, now);
      if (outcome) outcomes.push(outcome);
    }
  }

  if (config.dmReminders) {
    for (const { survey, respondedMemberIds } of await ports.surveys.listOpen(state.guildId)) {
      outcomes.push(
        ...(await nudgeSurveyNonResponders(ports, state, survey, respondedMemberIds, now)),
      );
    }
  }

  return outcomes;
}
