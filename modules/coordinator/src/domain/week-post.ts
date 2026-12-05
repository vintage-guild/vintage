// The week post: one message in the signup channel listing the next WEEK_POST_DAYS of raids, kept
// up to date in place, with a My signups button. And that button's private reply, which lists one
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
import type { LateMinutes, RaidEvent, SignupStatus } from '@vintage/raids/contract';
import type { CoordinatorAction } from '../contract';
import { MY_SIGNUPS_ID, WEEK_POST_DAYS } from '../contract';
import type { TickEvent, TickMember, TickState } from '../store';
import { cardTitle, countOf } from './kind-words';
import { visibleRoster } from './render';
import { type ServerEventLinks, signupLink } from './server-event';

const DAY = 24 * 60 * 60 * 1000;
const DESCRIPTION_MAX = 4096;
const NONE = `No raids in the next ${WEEK_POST_DAYS} days.`;

/** The window the week post and the reply cover: from now to WEEK_POST_DAYS ahead. */
export const weekWindow = (now: number) => ({ from: now, to: now + WEEK_POST_DAYS * DAY });

const when = (ms: number) => discordTimestamp(ms, TimestampStyle.LONG_DATE_TIME);

/** A raid's signup card in Discord, or the site when the card isn't up yet; null with neither. */
export function cardLink(
  links: ServerEventLinks | undefined,
  eventId: string,
  actions: readonly CoordinatorAction[],
): string | null {
  const post = actions.find(
    (a) => a.eventId === eventId && a.rule === 'post' && a.status === 'sent' && a.discordMessageId,
  );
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

const cancelledBlock = (event: RaidEvent) =>
  `~~${when(event.startsAt)} · ${cardTitle(event)}~~\n-# Cancelled`;

/**
 * "This week's raids": each raid in the window, soonest first, with its counts and a link to its
 * signup card, and cancelled ones crossed out. No signup buttons; My signups replies privately.
 */
export function renderWeekPost(
  state: TickState,
  now: number,
  links?: ServerEventLinks,
): MessageData {
  const { to } = weekWindow(now);
  const inWeek = (t: TickEvent) => t.event.startsAt >= now && t.event.startsAt < to;
  const blocks = [
    ...state.events.filter(inWeek).map((t) => ({
      at: t.event.startsAt,
      text: liveBlock(t, state, links),
    })),
    ...(state.cancelled ?? [])
      .filter(inWeek)
      .map((t) => ({ at: t.event.startsAt, text: cancelledBlock(t.event) })),
  ].sort((a, b) => a.at - b.at);
  const description = blocks.length ? blocks.map((b) => b.text).join('\n\n') : NONE;
  return {
    embeds: [
      embed({
        title: 'This week’s raids',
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
  event: Pick<RaidEvent, 'name' | 'instance' | 'size' | 'startsAt'> & { kind?: RaidEvent['kind'] };
  /** The caller's answer, or null when they haven't answered. */
  status: SignupStatus | null;
  characterName: string | null;
  lateMinutes: LateMinutes | null;
  /** No answer, but an absence on their calendar covers the raid. */
  away: boolean;
  /** Where to answer: the signup card, else the site. */
  link: string | null;
}

const ANSWER: Record<SignupStatus, string> = {
  accepted: 'Going',
  late: 'Late',
  tentative: 'Tentative',
  bench: 'Standby',
  declined: 'Absent',
};

function answer(row: MySignupRow): string {
  if (row.status) {
    const late = row.status === 'late' && row.lateMinutes ? ` ${row.lateMinutes} min` : '';
    const who = row.characterName ? ` · ${row.characterName}` : '';
    return `${ANSWER[row.status]}${late}${who}`;
  }
  if (row.away) return 'Absent';
  return row.link ? `[Not answered](${row.link})` : 'Not answered';
}

/** The private reply to My signups: each raid in the window and the caller's answer to it. */
export function renderMySignups(rows: readonly MySignupRow[]): string {
  if (!rows.length) return NONE;
  return [
    `**Your signups for the next ${WEEK_POST_DAYS} days**`,
    ...[...rows]
      .sort((a, b) => a.event.startsAt - b.event.startsAt)
      .map((r) => `${when(r.event.startsAt)} · ${cardTitle(r.event)} · ${answer(r)}`),
  ].join('\n');
}
