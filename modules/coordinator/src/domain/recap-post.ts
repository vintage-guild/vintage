// How the weekly raid recap looks in Discord: its title, linked to the recap page, over a picture
// with the week's totals. The draft officers approve is the same post with its status under it.
import { discordColor } from '@vintage/design-tokens';
import {
  actionRow,
  ButtonStyle,
  button,
  container,
  discordTimestamp,
  type LayoutComponent,
  linkButton,
  type MessageData,
  MessageFlags,
  mediaGallery,
  TimestampStyle,
  textDisplay,
} from '@vintage/discord-kit';
import { RECAP_APPROVE_PREFIX } from '../contract';
import type { RecapData, RecapMissing } from '../store';
import { type RecapWeek, recapDates, recapEmpty, recapUngrouped } from './recap';
import { recapCard, recapCardVersion, recapTotals } from './recap-card';

/** Lines of raids listed as text in one block. */
const LINES_MAX = 12;

const baseOf = (siteUrl: string | null | undefined): string | null =>
  siteUrl ? siteUrl.trim().replace(/\/$/, '') : null;

/** The recap's page on the site. */
export const recapPath = (week: string) => `/recaps/${week}`;

/** Whole lines, then "+N more". */
function capped(lines: readonly string[], max = LINES_MAX): string[] {
  return lines.length <= max ? [...lines] : [...lines.slice(0, max), `+${lines.length - max} more`];
}

/** The title and the picture. Without a site to draw it, the totals are text. */
function recapLayout(
  week: Pick<RecapWeek, 'week'>,
  data: RecapData,
  siteUrl: string | null | undefined,
): LayoutComponent {
  const card = recapCard(week, data);
  const title = `Weekly Raid Recap, ${card.dates}`;
  const base = baseOf(siteUrl);
  const accent = { accentColor: discordColor('color.accent.secondary') };
  if (base === null) return container(accent, textDisplay(`## ${title}\n${recapTotals(card)}`));
  const page = `${base}${recapPath(week.week)}`;
  return container(
    accent,
    textDisplay(`## [${title}](${page})`),
    mediaGallery({
      url: `${page}/card.png?v=${recapCardVersion(card)}`,
      alt: recapTotals(card) || title,
    }),
  );
}

/** The announcement. It pings nobody. */
export function renderRecap(
  week: Pick<RecapWeek, 'week'>,
  data: RecapData,
  siteUrl?: string | null,
): MessageData {
  return {
    flags: MessageFlags.IS_COMPONENTS_V2,
    components: [recapLayout(week, data, siteUrl)],
    allowed_mentions: { parse: [] },
  };
}

export interface RecapDraftStatus {
  channelId: string;
  needsApproval: boolean;
  /** Who approved it, once someone has. */
  approvedBy: string | null;
  posted: boolean;
}

function missingLine(m: RecapMissing): string {
  const halves = m.exports.filter(Boolean).join(', ');
  const what = [
    ...(m.exports.length ? [`addon export${halves ? ` (${halves})` : ''}`] : []),
    ...(m.loot ? ['Gargul loot'] : []),
  ].join(', ');
  return `**${m.name}** ${discordTimestamp(m.startsAt, TimestampStyle.SHORT_DATE)} · ${what}`;
}

function draftStatus(week: RecapWeek, status: RecapDraftStatus, empty: boolean): string {
  const channel = `<#${status.channelId}>`;
  if (status.posted) return `Posted in ${channel}.`;
  if (empty) return 'Nothing recorded yet, so nothing will be posted.';
  const when = discordTimestamp(week.postsAt, TimestampStyle.LONG_DATE_TIME);
  if (!status.needsApproval) return `Posts in ${channel} on ${when}.`;
  if (status.approvedBy) return `Approved by ${status.approvedBy}. Posts in ${channel} on ${when}.`;
  return `Posts in ${channel} on ${when} once an officer approves it.`;
}

/** The leads channel's draft: the recap as it stands, what's missing, and Approve. */
export function renderRecapDraft(
  week: RecapWeek,
  data: RecapData,
  status: RecapDraftStatus,
  siteUrl?: string | null,
): MessageData {
  const empty = recapEmpty(data);
  const base = baseOf(siteUrl);
  const waiting = status.needsApproval && !status.approvedBy && !status.posted && !empty;
  const buttons = [
    ...(waiting
      ? [button(`${RECAP_APPROVE_PREFIX}:${week.week}`, 'Approve', ButtonStyle.SUCCESS)]
      : []),
    ...(base === null ? [] : [linkButton(`${base}${recapPath(week.week)}`, 'Open on the website')]),
  ];
  const block = (heading: string, lines: readonly string[]) =>
    lines.length ? [textDisplay([`**${heading}**`, ...capped(lines)].join('\n'))] : [];
  const note = container(
    { accentColor: discordColor('color.border.strong') },
    textDisplay(`### Recap draft · ${recapDates(week)}\n${draftStatus(week, status, empty)}`),
    ...block('Missing', data.missing.map(missingLine)),
    ...block(
      'Needs a raid group',
      recapUngrouped(data).map(
        (r) =>
          `**${r.name}**${r.half ? ` · ${r.half}` : ''} ${discordTimestamp(r.startsAt, TimestampStyle.SHORT_DATE)}`,
      ),
    ),
    ...(buttons.length ? [actionRow(...buttons)] : []),
  );
  return {
    flags: MessageFlags.IS_COMPONENTS_V2,
    components: empty ? [note] : [recapLayout(week, data, siteUrl), note],
    allowed_mentions: { parse: [] },
  };
}
