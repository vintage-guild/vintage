// The weekly raid recap's commands: everyone in the server reads a posted one on the site, raiders
// a draft too, leaders see it as it stands, with what's missing, and an officer approves it before
// it goes out.
import { error, success, tierAllows } from '@vintage/guild-kit';
import { z } from 'zod';
import {
  type CoordinatorAction,
  type CoordinatorConfig,
  RECAP_EVENT_ID,
  recapApprovedRule,
  recapPostRule,
} from '../contract';
import {
  isWeekBy,
  RECAP_DRAFT_LEAD_MS,
  RECAP_EDIT_MS,
  type RecapWeek,
  recapClock,
  recapDates,
  recapEmpty,
  recapUngrouped,
  recapWeekOn,
  recapWeeks,
} from '../domain/recap';
import { renderRecap } from '../domain/recap-post';
import { command, type RecapData } from '../store';

const WEEK_HELP =
  'week: next (the default: the recap due next), last (the one whose post time came last), or ' +
  "either one's post day (YYYY-MM-DD)";
const weekSchema = z.string().trim().min(1).default('next');

/** Two approvals at once settle on one; there's nothing slow between claim and complete. */
const CLAIM_STALE_MS = 60_000;

function weekFor(choice: string, now: number, config: CoordinatorConfig, zone: string) {
  const weeks = recapWeeks(now, recapClock(config, zone));
  if (choice === 'next' || choice === 'last') return weeks[choice];
  return [weeks.last, weeks.next].find((w) => w.week === choice) ?? null;
}

const weekNotFound = () =>
  error('RECAP_NOT_FOUND', 'That recap is no longer open', {
    suggestion: 'Give week: next or last',
    retryable: false,
  });

const recapNotFound = () =>
  error('RECAP_NOT_FOUND', 'There’s no recap for that week', {
    suggestion: 'Leave week out for the newest one',
    retryable: false,
  });

/** Earlier recaps a page links to. */
const OTHERS_MAX = 12;

const sent = (actions: readonly CoordinatorAction[], rule: string) =>
  actions.find((a) => a.eventId === RECAP_EVENT_ID && a.rule === rule && a.status === 'sent');

function stateWords(
  config: CoordinatorConfig,
  week: RecapWeek,
  now: number,
  { posted, approved, empty }: { posted: boolean; approved: boolean; empty: boolean },
): string {
  if (posted) return 'This recap is up';
  if (!config.recapPost) return 'The weekly raid recap is off (coordinator-config-set recapPost)';
  if (!config.recapChannelId) return 'No channel to post in: set recapChannelId';
  if (empty) return 'Nothing recorded yet, so there is nothing to post';
  if (config.recapApproval && !approved) return 'Waiting for an officer to approve it';
  return now >= week.postsAt ? 'It goes out with the next check' : 'It goes out at its post time';
}

/** Who each tag in the post is, for a page to draw it. */
function tagNames(data: RecapData): Record<string, string> {
  const people = [...data.raids.flatMap((r) => r.team), ...data.bis];
  return Object.fromEntries(
    people.flatMap((p) => (p.discordId && p.displayName ? [[p.discordId, p.displayName]] : [])),
  );
}

const POSTED = /^recap-post-(\d{4}-\d{2}-\d{2})$/;

/** The weeks whose recap went out, newest first. */
const postedWeeks = (actions: readonly CoordinatorAction[]): string[] =>
  [
    ...new Set(
      actions
        .filter((a) => a.eventId === RECAP_EVENT_ID && a.status === 'sent')
        .flatMap((a) => POSTED.exec(a.rule)?.[1] ?? []),
    ),
  ].sort((a, b) => b.localeCompare(a));

export const coordinatorRecapGet = command({
  name: 'coordinator-recap-get',
  description:
    "Read a posted week's raid recap: each raid with its team and results, first kills, " +
    "standouts, highlights, and lessons from the raid's log, BIS loot, and items disenchanted. week: its post day (YYYY-MM-DD); without one, the newest. " +
    'Raiders and up also get the next one before it posts, and past weeks that never posted. Characters only, never who plays them; the teams are for recruits up.',
  tier: 'friend',
  input: z.object({ week: z.iso.date().optional() }),
  handler: async ({ week: asked }, { caller, guildId, deps, now, brand }) => {
    const at = now();
    const [config, actions] = await Promise.all([
      deps.coordinator.getConfig(guildId),
      deps.coordinator.listActions(guildId, { eventIds: [RECAP_EVENT_ID] }),
    ]);
    const clock = recapClock(config, brand.defaultTimeZone);
    const posted = postedWeeks(actions);
    const { next } = recapWeeks(at, clock);
    const seesDrafts = tierAllows(caller.tier, 'raider');
    const name = asked ?? posted[0] ?? (seesDrafts ? next.week : undefined);
    if (!name || !(posted.includes(name) || (seesDrafts && isWeekBy(name, next.week)))) {
      return recapNotFound();
    }
    const week = recapWeekOn(name, clock);
    const data = await deps.tickSource.recap?.(guildId, { from: week.from, to: week.postsAt }, at);
    if (!data) return recapNotFound();
    // Who raided is for recruits and up, as in attendance-list.
    const seesTeams = tierAllows(caller.tier, 'recruit');
    return success(
      {
        week: name,
        dates: recapDates(week),
        postsAt: week.postsAt,
        posted: posted.includes(name),
        raids: data.raids.map(({ group, team, highlights, standouts, ...raid }) => ({
          ...raid,
          group: group?.name ?? null,
          highlights: {
            ...highlights,
            parses: highlights.parses.map(
              ({ memberId: _m, discordId: _id, displayName: _name, ...parse }) => parse,
            ),
          },
          standouts: standouts.map(({ scores, ...standout }) => ({
            ...standout,
            scores: scores.map(({ value, who }) => ({
              value,
              who: who.map((p) => ({ name: p.name, class: p.class })),
            })),
          })),
          team: seesTeams ? team.map((p) => ({ name: p.name, class: p.class })) : [],
        })),
        firstKills: data.firstKills,
        bis: data.bis.map(({ discordId: _id, displayName: _name, ...win }) => win),
        disenchanted: data.disenchanted,
        others: posted
          .filter((w) => w !== name)
          .slice(0, OTHERS_MAX)
          .map((w) => ({ week: w, dates: recapDates({ week: w }) })),
      },
      { reasoning: `The raid recap for ${recapDates(week)}` },
    );
  },
});

export const coordinatorRecapPreview = command({
  name: 'coordinator-recap-preview',
  description:
    "See a week's raid recap without sending it: when it goes out and where, whether it's " +
    'approved or up, the raids by raid group, first kills, BIS loot, what is missing (addon ' +
    'exports and Gargul loot), which raids need a raid group (raid-group-pick), and the ' +
    `message. ${WEEK_HELP}.`,
  tier: 'leader',
  input: z.object({ week: weekSchema }),
  handler: async ({ week: choice }, { guildId, deps, now, brand }) => {
    const at = now();
    const config = await deps.coordinator.getConfig(guildId);
    const week = weekFor(choice, at, config, brand.defaultTimeZone);
    if (!week) return weekNotFound();
    const [data, actions] = await Promise.all([
      deps.tickSource.recap?.(guildId, { from: week.from, to: week.postsAt }, at),
      deps.coordinator.listActions(guildId, { eventIds: [RECAP_EVENT_ID] }),
    ]);
    if (!data) {
      return error('RECAP_UNAVAILABLE', 'The raid recap can’t be read here', {
        suggestion: 'Use the site or the guild server',
        retryable: false,
      });
    }
    const approval = sent(actions, recapApprovedRule(week.week));
    const post = sent(actions, recapPostRule(week.week));
    const empty = recapEmpty(data);
    const open = at < week.postsAt + RECAP_EDIT_MS;
    return success(
      {
        week: week.week,
        dates: recapDates(week),
        from: week.from,
        postsAt: week.postsAt,
        recapPost: config.recapPost,
        channelId: config.recapChannelId,
        needsApproval: config.recapApproval,
        approved: approval ? { by: approval.detail, at: approval.claimedAt } : null,
        posted: post ? { channelId: post.target, messageId: post.discordMessageId } : null,
        canApprove:
          config.recapPost &&
          config.recapChannelId !== null &&
          config.recapApproval &&
          open &&
          !approval &&
          !post &&
          !empty &&
          at >= week.postsAt - RECAP_DRAFT_LEAD_MS,
        ...data,
        ungrouped: recapUngrouped(data).map(({ eventId, subRaid }) => ({ eventId, subRaid })),
        // The site shows the post itself, with its own copy of the art.
        message: empty ? null : renderRecap(week, data, '/'),
        names: tagNames(data),
      },
      { reasoning: stateWords(config, week, at, { posted: !!post, approved: !!approval, empty }) },
    );
  },
});

export const coordinatorRecapApprove = command({
  name: 'coordinator-recap-approve',
  description:
    "Approve a week's raid recap, so it goes out at its post time, or within seconds when that " +
    `has passed. It can be approved from a day before. ${WEEK_HELP}. Officers.`,
  tier: 'officer',
  mutation: true,
  input: z.object({ week: weekSchema }),
  handler: async ({ week: choice }, { caller, guildId, deps, now, brand }) => {
    const at = now();
    const config = await deps.coordinator.getConfig(guildId);
    const week = weekFor(choice, at, config, brand.defaultTimeZone);
    if (!week || at >= week.postsAt + RECAP_EDIT_MS) return weekNotFound();
    if (!config.recapPost || !config.recapChannelId) {
      return error('RECAP_OFF', 'The weekly raid recap is off, or has no channel', {
        suggestion: 'Set recapPost and recapChannelId with coordinator-config-set',
        retryable: false,
      });
    }
    if (at < week.postsAt - RECAP_DRAFT_LEAD_MS) {
      return error('RECAP_NOT_READY', 'That recap’s draft isn’t out yet', {
        suggestion: 'Approve it from a day before it posts',
        retryable: false,
      });
    }
    const claimed = await deps.coordinator.claimAction(
      {
        guildId,
        eventId: RECAP_EVENT_ID,
        rule: recapApprovedRule(week.week),
        target: week.week,
      },
      at,
      CLAIM_STALE_MS,
    );
    // Already approved: say so rather than fail, since two officers often press it together.
    if (claimed) {
      await deps.coordinator.completeAction(
        guildId,
        claimed.action.id,
        { status: 'sent', detail: caller.memberId ?? null },
        at,
      );
      if (!config.paused) await deps.scheduler.runTickNow(guildId);
    }
    const due = at >= week.postsAt;
    return success(
      { week: week.week, postsAt: week.postsAt, alreadyApproved: !claimed },
      { reasoning: due ? 'Approved; it goes out in a few seconds' : 'Approved' },
    );
  },
});
