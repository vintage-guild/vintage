// The upcoming raids post (`weekPost`, its name from when it covered a week): one message in the
// signup channel listing every raid whose signup card is up and that hasn't started, kept up to
// date in place, with a My signups button. And that button's private reply, which lists one
// member's answer for each of those raids. Pure: data in, MessageData or text out.
import { discordColor } from '@vintage/design-tokens';
import {
  actionRow,
  ButtonStyle,
  button,
  discordTimestamp,
  embed,
  type MessageData,
  TimestampStyle,
} from '@vintage/discord-kit';
import {
  instanceLabel,
  type LateMinutes,
  type RaidEvent,
  type SignupStatus,
} from '@vintage/raids/contract';
import type { CoordinatorAction } from '../contract';
import { MY_SIGNUPS_ID, UPCOMING_POST_DAYS } from '../contract';
import type { TickEvent, TickMember, TickState } from '../store';
import { emoji } from './card';
import { cardTitle, countOf, eventTitle } from './kind-words';
import { visibleRoster } from './render';
import { type ServerEventLinks, signupLink } from './server-event';

const DAY = 24 * 60 * 60 * 1000;
const DESCRIPTION_MAX = 4096;
const NONE = 'No upcoming raids.';

/** The window the post and the reply read: from now to UPCOMING_POST_DAYS ahead. */
export const upcomingWindow = (now: number) => ({
  from: now,
  to: now + UPCOMING_POST_DAYS * DAY,
});

/** The bot's sent signup card for a raid, if it has one. */
const sentCard = (eventId: string, actions: readonly CoordinatorAction[]) =>
  actions.find(
    (a) => a.eventId === eventId && a.rule === 'post' && a.status === 'sent' && a.discordMessageId,
  );

/** Raids whose signup card is up, by id, from the coordinator's log. */
export function withCards(actions: readonly CoordinatorAction[]): Set<string> {
  return new Set(
    actions
      .filter((a) => a.rule === 'post' && a.status === 'sent' && a.discordMessageId)
      .map((a) => a.eventId),
  );
}

const when = (ms: number) => discordTimestamp(ms, TimestampStyle.LONG_DATE_TIME);

/** A raid's signup card in Discord, or the site when the card isn't up yet; null with neither. */
export function cardLink(
  links: ServerEventLinks | undefined,
  eventId: string,
  actions: readonly CoordinatorAction[],
): string | null {
  const post = sentCard(eventId, actions);
  return signupLink(links, {
    channelId: post?.target ?? '',
    messageId: post?.discordMessageId ?? null,
  });
}

/** "26/40 going · 4 tentative · signups locked". */
function countsLine(tick: TickEvent, members: TickMember[]): string {
  const going = visibleRoster(tick, members).going.length;
  const tentative = tick.signups.filter(
    (s) => s.status === 'tentative' && s.roster !== 'rostered',
  ).length;
  return [
    `${countOf(going, tick.event)} going`,
    ...(tentative ? [`${tentative} tentative`] : []),
    ...(tick.event.status === 'locked' ? ['signups locked'] : []),
  ].join(' · ');
}

function liveBlock(tick: TickEvent, state: TickState, links?: ServerEventLinks): string {
  const link = cardLink(links, tick.event.id, state.actions);
  const counts = countsLine(tick, state.members);
  return [
    `**${when(tick.event.startsAt)}** · ${cardTitle(tick.event)}`,
    `-# ${counts}${link ? ` · [Signup card](${link})` : ''}`,
  ].join('\n');
}

/**
 * "Upcoming raids": every open or locked raid whose signup card is up and that hasn't started,
 * soonest first, with its counts and a link to its card. Cancelled raids aren't listed. No signup
 * buttons; My signups replies privately.
 */
export function renderWeekPost(
  state: TickState,
  now: number,
  links?: ServerEventLinks,
): MessageData {
  const carded = withCards(state.actions);
  const blocks = state.events
    .filter(
      (t) =>
        t.event.startsAt >= now &&
        (t.event.status === 'open' || t.event.status === 'locked') &&
        carded.has(t.event.id),
    )
    .sort((a, b) => a.event.startsAt - b.event.startsAt)
    .map((t) => liveBlock(t, state, links));
  const description = blocks.length ? blocks.join('\n\n') : NONE;
  return {
    embeds: [
      embed({
        title: 'Upcoming raids',
        description:
          description.length <= DESCRIPTION_MAX
            ? description
            : `${description.slice(0, DESCRIPTION_MAX - 1)}…`,
        color: discordColor('color.accent.secondary'),
      }),
    ],
    components: [actionRow(button(MY_SIGNUPS_ID, 'My signups', ButtonStyle.SECONDARY))],
    allowed_mentions: { parse: [] },
  };
}

/** One raid in the My signups reply: the caller's answer to it. */
export interface MySignupRow {
  event: Pick<
    RaidEvent,
    'name' | 'instance' | 'size' | 'startsAt' | 'difficulty' | 'keystoneLevel'
  > & {
    kind?: RaidEvent['kind'];
  };
  /** The caller's answer, or null when they haven't answered. */
  status: SignupStatus | null;
  characterName: string | null;
  lateMinutes: LateMinutes | null;
  /** No answer, but an absence on their calendar covers the raid. */
  away: boolean;
  /** Where to answer: the signup card, else the site. */
  link: string | null;
}

/** Each answer's word and the status icon the signup card uses for it. */
const ANSWER: Record<SignupStatus, readonly [icon: string, word: string]> = {
  accepted: ['status_going', 'Going'],
  late: ['status_late', 'Late'],
  tentative: ['status_tentative', 'Tentative'],
  bench: ['status_standby', 'Standby'],
  declined: ['status_out', 'Absent'],
};

/** "<icon> **Late 15 min**", "<icon> **Not answered**". */
function answer(row: MySignupRow): string {
  const [icon, word] = row.status
    ? ANSWER[row.status]
    : row.away
      ? ANSWER.declined
      : (['status_queued', 'Not answered'] as const);
  const late = row.status === 'late' && row.lateMinutes ? ` ${row.lateMinutes} min` : '';
  return `${emoji(icon)} **${word}${late}**`.trim();
}

/**
 * One raid in the reply: the answer, the instance linked to its card, and their character on top
 * ("<icon> **Going** · [Molten Core](card) · Bloodfen"), then when and the event's own title
 * ("<t:…> · Raid night"). An event with no instance puts its title on top instead.
 */
function signupBlock(row: MySignupRow): string {
  const title = eventTitle(row.event);
  const place = instanceLabel(row.event) || title;
  const top = [
    answer(row),
    row.link ? `[${place}](${row.link})` : place,
    ...(row.status && row.characterName ? [row.characterName] : []),
  ];
  const below = [when(row.event.startsAt), ...(row.event.instance ? [title] : [])];
  return [top.join(' · '), below.join(' · ')].join('\n');
}

/** Whole blocks up to the embed's limit, then how many more didn't fit. */
function packBlocks(blocks: readonly string[]): string {
  const kept: string[] = [];
  let length = 0;
  for (const [i, block] of blocks.entries()) {
    const next = length + (kept.length ? 2 : 0) + block.length;
    const rest = blocks.length - i - 1;
    const room = rest ? `\n\n+${rest} more`.length : 0;
    if (next + room > DESCRIPTION_MAX) {
      return [...kept, `+${blocks.length - i} more`].join('\n\n');
    }
    kept.push(block);
    length = next;
  }
  return kept.join('\n\n');
}

/** The private reply to My signups: each upcoming raid, the caller's answer, and its card. */
export function renderMySignups(rows: readonly MySignupRow[]): MessageData {
  if (!rows.length) return { content: NONE, allowed_mentions: { parse: [] } };
  const blocks = [...rows].sort((a, b) => a.event.startsAt - b.event.startsAt).map(signupBlock);
  return {
    embeds: [
      embed({
        title: 'Your upcoming signups',
        description: packBlocks(blocks),
        color: discordColor('color.accent.secondary'),
      }),
    ],
    allowed_mentions: { parse: [] },
  };
}
