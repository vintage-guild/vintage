// How the weekly raid recap looks in Discord: a card with each raid's art and results, first kills
// with the boss's portrait, and a line per BIS winner, tagged, with what they won. The OnO Raiders
// get a card of their own. The draft officers approve is the same post with its status under it.
import { discordColor } from '@vintage/design-tokens';
import {
  actionRow,
  ButtonStyle,
  button,
  type ContainerChild,
  container,
  countComponents,
  discordTimestamp,
  LAYOUT_LIMITS,
  type LayoutComponent,
  layoutText,
  linkButton,
  type MessageData,
  MessageFlags,
  mediaGallery,
  section,
  TimestampStyle,
  textDisplay,
  thumbnail,
} from '@vintage/discord-kit';
import { RECAP_APPROVE_PREFIX } from '../contract';
import type {
  RecapData,
  RecapKill,
  RecapMissing,
  RecapPerson,
  RecapRaid,
  RecapWin,
} from '../store';
import { emoji } from './card';
import { RECAP_ART, type RecapWeek, recapDates, recapEmpty, recapUngrouped } from './recap';
import { nameKey } from './recap-logs';
import { isFaster } from './recap-takeaways';
import { durationText } from './summary';

/** How much of each list a card has room for. */
interface Room {
  /** Lines of BIS winners. */
  winners: number;
  /** First kills with a portrait; the rest are one line each. */
  kills: number;
  /** Of each raid's faster kills, and of its personal bests. */
  highlights: number;
  /** Of each raid's lessons. */
  lessons: number;
}
/** Cut down until the message is within Discord's limits. */
const ROOMS: readonly Room[] = [
  { winners: 25, kills: 3, highlights: 3, lessons: 3 },
  { winners: 25, kills: 2, highlights: 3, lessons: 3 },
  { winners: 25, kills: 1, highlights: 3, lessons: 3 },
  { winners: 25, kills: 0, highlights: 3, lessons: 3 },
  { winners: 25, kills: 0, highlights: 2, lessons: 2 },
  { winners: 25, kills: 0, highlights: 2, lessons: 1 },
  { winners: 25, kills: 0, highlights: 1, lessons: 1 },
  { winners: 12, kills: 0, highlights: 1, lessons: 1 },
  { winners: 6, kills: 0, highlights: 0, lessons: 0 },
];
/** The most raiders tagged under a first kill: a full raid, or none when there's no space. */
const TAGS = [40, 0] as const;
/** Lines of raids or of anything else listed as text in one block. */
const LINES_MAX = 12;
/** Discord takes at most this many user ids in `allowed_mentions`. */
const PINGS_MAX = 100;

const count = (n: number, one: string, many: string) => `**${n}** ${n === 1 ? one : many}`;
const tag = (person: Pick<RecapPerson, 'discordId'>) =>
  person.discordId ? `<@${person.discordId}>` : '';

const baseOf = (siteUrl: string | null | undefined): string | null =>
  siteUrl ? siteUrl.trim().replace(/\/$/, '') : null;

/** The recap's page on the site. */
export const recapPath = (week: string) => `/recaps/${week}`;

/** Whole lines, then "+N more". */
function capped(lines: readonly string[], max = LINES_MAX): string[] {
  return lines.length <= max ? [...lines] : [...lines.slice(0, max), `+${lines.length - max} more`];
}

/** "**Group 1** · **8/8, full clear** · 4 wipes · 1h 55m" */
export function recapRaidLine(raid: RecapRaid): string {
  const who = raid.group?.name ?? raid.half ?? raid.name;
  // An unplanned stop has only its place for a name, which is already the heading.
  const parts = who === raid.place ? [] : [`**${who}**`];
  const { bosses } = raid;
  if (bosses) {
    const cleared = bosses.total !== null && bosses.killed >= bosses.total;
    if (cleared) parts.push(`**${bosses.killed}/${bosses.total}, full clear**`);
    else if (bosses.total === null) parts.push(`${bosses.killed} bosses`);
    else parts.push(`${bosses.killed}/${bosses.total} bosses`);
    if (bosses.wipes) parts.push(`${bosses.wipes} ${bosses.wipes === 1 ? 'wipe' : 'wipes'}`);
    parts.push(durationText(bosses.lastEndAt - bosses.firstPullAt));
  }
  if (raid.unlogged) parts.push('no log');
  if (raid.logUrl) parts.push(`[Logs](${raid.logUrl})`);
  return parts.join(' · ');
}

/** Each place's art, name, and the groups that ran it. */
function placeBlocks(raids: readonly RecapRaid[], base: string | null): ContainerChild[] {
  const places = new Map<string, RecapRaid[]>();
  for (const raid of raids) places.set(raid.place, [...(places.get(raid.place) ?? []), raid]);
  return [...places].flatMap(([place, runs]) => {
    const art = base === null ? undefined : runs.find((r) => r.art)?.art;
    return [
      ...(art && base !== null
        ? [mediaGallery({ url: `${base}/art/${art}.webp`, alt: place })]
        : []),
      textDisplay([`## ${place}`, ...capped(runs.map(recapRaidLine))].join('\n')),
    ];
  });
}

/** A heading and rows with pictures; whatever has no room for one goes in a line under them. */
function rows<T>(
  heading: string,
  items: readonly T[],
  shown: number,
  row: (item: T) => { lines: string[]; picture: { url: string; alt: string } | null },
  line: (item: T) => string,
): ContainerChild[] {
  if (!items.length) return [];
  const rest = items.slice(shown).map(line);
  return [
    ...items.slice(0, shown).map((item, i) => {
      const { lines, picture } = row(item);
      const text = textDisplay([...(i === 0 ? [`## ${heading}`] : []), ...lines].join('\n'));
      return picture ? section(thumbnail(picture.url, picture.alt), text) : text;
    }),
    ...(rest.length
      ? [textDisplay([...(shown ? [] : [`## ${heading}`]), ...capped(rest)].join('\n'))]
      : []),
  ];
}

/** "2:04" */
const clockText = (ms: number) => {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/** "Barrow Deeps · Team 1", or just the place when one team went. */
const raidTitle = (raid: RecapRaid, raids: readonly RecapRaid[]) => {
  const who = raid.group?.name ?? raid.half;
  const alone = raids.filter((r) => r.place === raid.place).length === 1;
  return alone || !who ? raid.place : `${raid.place} · ${who}`;
};

const isSplit = (raids: readonly RecapRaid[]) => raids.some((r) => r.half !== null);

/** What went well, by raid: its progress, the most time saved, and personal bests, tagged. */
function highlightBlocks(raids: readonly RecapRaid[], max: number): ContainerChild[] {
  const lines = raids.flatMap((raid) => {
    const { lines: progress, times, parses } = raid.highlights;
    const faster = times.filter(isFaster);
    if (!max || !(progress.length || faster.length || parses.length)) return [];
    return [
      `### ${raidTitle(raid, raids)}`,
      ...(progress.length ? [progress.join(' ')] : []),
      ...faster
        .slice(0, max)
        .map((k) => `**${k.boss}** · ${clockText(k.ms)}, down from ${clockText(k.lastMs)}`),
      ...parses.slice(0, max).map((person) => {
        const icon = person.class ? emoji(`class_${person.class}`) : '';
        const who = [icon, `**${person.name}**`, tag(person)].filter(Boolean).join(' ');
        return `${who} · **${person.percent}** parse on ${person.boss}, up from ${person.before}`;
      }),
    ];
  });
  return lines.length ? [textDisplay(['## Highlights', ...lines].join('\n'))] : [];
}

/** The bosses that wiped each raid, by team when one was split. */
function lessonBlocks(raids: readonly RecapRaid[], max: number): ContainerChild[] {
  const lines = raids.flatMap((raid) => {
    const lessons = raid.lessons.slice(0, max).map(({ boss, text }) => `**${boss}** · ${text}`);
    return lessons.length && isSplit(raids)
      ? [`### ${raidTitle(raid, raids)}`, ...lessons]
      : lessons;
  });
  return lines.length ? [textDisplay(['## Lessons learned', ...lines].join('\n'))] : [];
}

/** Lines beside the picture of the first item: about as tall as it is. */
const BESIDE_PICTURE = 3;

/** A line per winner with everything they won. */
function winnerLines(bis: readonly RecapWin[]): string[] {
  const winners = new Map<string, RecapWin[]>();
  for (const win of bis) {
    const key = nameKey(win.winner);
    winners.set(key, [...(winners.get(key) ?? []), win]);
  }
  return [...winners.values()].map((wins) => {
    const [win] = wins as [RecapWin, ...RecapWin[]];
    const who = [win.class ? emoji(`class_${win.class}`) : '', `**${win.winner}**`, tag(win)];
    return `${who.filter(Boolean).join(' ')} · ${wins.map((w) => w.itemName).join(', ')}`;
  });
}

/** The wins under a heading per raid when one was split, else all together. */
function lootParts(bis: readonly RecapWin[], raids: readonly RecapRaid[]) {
  if (!isSplit(raids)) return [{ heading: null, wins: bis }];
  const raidOf = ({ run }: RecapWin) =>
    raids.find(
      (r) => r.eventId === run?.eventId && r.subRaid === run.subRaid && r.place === run.place,
    );
  return [
    ...raids.map((raid) => ({
      heading: `### ${raidTitle(raid, raids)}`,
      wins: bis.filter((w) => raidOf(w) === raid),
    })),
    // From a raid nobody logged, or that two teams could have won it in.
    { heading: '### Other loot', wins: bis.filter((w) => !raidOf(w)) },
  ].filter((part) => part.wins.length);
}

/** Who won what, beside a picture of the first item. */
function lootBlocks(
  bis: readonly RecapWin[],
  raids: readonly RecapRaid[],
  max: number,
): ContainerChild[] {
  const parts = lootParts(bis, raids);
  const lead = parts[0]?.wins[0];
  if (!lead) return [];
  const lines: string[] = [];
  let left = max;
  let over = 0;
  for (const { heading, wins } of parts) {
    const all = winnerLines(wins);
    const shown = all.slice(0, left);
    if (heading && shown.length) lines.push(heading);
    lines.push(...shown);
    left -= shown.length;
    over += all.length - shown.length;
  }
  if (over) lines.push(`+${over} more`);
  if (!lead.iconUrl) return [textDisplay(['## BIS loot', ...lines].join('\n'))];
  const rest = lines.slice(BESIDE_PICTURE);
  return [
    section(
      thumbnail(lead.iconUrl, lead.itemName),
      textDisplay(['## BIS loot', ...lines.slice(0, BESIDE_PICTURE)].join('\n')),
    ),
    ...(rest.length ? [textDisplay(rest.join('\n'))] : []),
  ];
}

/** One team's card: `# title`, its totals, its raids, first kills, highlights, lessons, and BIS loot. */
function card(
  title: string,
  data: Pick<RecapData, 'raids' | 'firstKills' | 'bis'>,
  color: number,
  base: string | null,
  room: Room,
  tags: number,
): LayoutComponent[] {
  const { raids, firstKills, bis } = data;
  if (!raids.length && !firstKills.length && !bis.length) return [];
  const down = raids.reduce((n, r) => n + (r.bosses?.killed ?? 0), 0);
  const totals = [
    ...(down ? [count(down, 'boss down', 'bosses down')] : []),
    ...(firstKills.length ? [count(firstKills.length, 'first kill', 'first kills')] : []),
    ...(bis.length ? [count(bis.length, 'BIS win', 'BIS wins')] : []),
  ].join('  ·  ');
  // The newest first kill is the furthest boss, so it leads.
  const kills = [...firstKills].reverse();
  const teamOf = (kill: RecapKill) =>
    raids.find(
      (r) =>
        r.eventId === kill.run?.eventId &&
        r.subRaid === kill.run.subRaid &&
        r.place === kill.run.place,
    );
  const killRow = (kill: RecapKill) => {
    const raid = teamOf(kill);
    // One group's kills tag it once, under the first of them.
    const first = kills.find((k) => teamOf(k) === raid) === kill;
    const raiders = first ? (raid?.team ?? []).map(tag).filter(Boolean) : [];
    return {
      lines: [
        `### ${kill.boss}`,
        kill.raid,
        ...(raiders.length && raiders.length <= tags ? [raiders.join(' ')] : []),
      ],
      picture:
        base !== null && RECAP_ART.has(kill.raidId)
          ? { url: `${base}/art/bosses/${kill.bossId}.webp`, alt: kill.boss }
          : null,
    };
  };
  return [
    container(
      { accentColor: color },
      textDisplay([title, ...(totals ? [totals] : [])].join('\n')),
      ...placeBlocks(raids, base),
      ...rows('First kills', kills, room.kills, killRow, (k) => `**${k.boss}** · ${k.raid}`),
      ...highlightBlocks(raids, room.highlights),
      ...lessonBlocks(raids, room.lessons),
      ...lootBlocks(bis, raids, room.winners),
    ),
  ];
}

function teams(data: RecapData, ono: boolean) {
  return {
    raids: data.raids.filter((r) => r.ono === ono),
    firstKills: data.firstKills.filter((k) => k.ono === ono),
    bis: data.bis.filter((w) => w.ono === ono),
  };
}

/** The recap's cards and its link, cut down until they and `rest` fit in one message. */
function recapLayout(
  week: Pick<RecapWeek, 'week'>,
  data: RecapData,
  siteUrl: string | null | undefined,
  rest: readonly LayoutComponent[] = [],
): LayoutComponent[] {
  const base = baseOf(siteUrl);
  const build = (room: Room, tags: number): LayoutComponent[] => [
    ...card(
      `# Weekly Raid Recap\n${recapDates(week)}`,
      teams(data, false),
      discordColor('color.accent.secondary'),
      base,
      room,
      tags,
    ),
    ...card(
      '# OnO Raiders',
      teams(data, true),
      discordColor('color.accent.primary'),
      base,
      room,
      tags,
    ),
    ...(base === null
      ? []
      : [actionRow(linkButton(`${base}${recapPath(week.week)}`, 'Read the full recap'))]),
    ...rest,
  ];
  const fits = (layout: LayoutComponent[]) =>
    countComponents(layout) <= LAYOUT_LIMITS.components &&
    layoutText(layout).length <= LAYOUT_LIMITS.text;
  for (const room of ROOMS) {
    for (const tags of TAGS) {
      const layout = build(room, tags);
      if (fits(layout)) return layout;
    }
  }
  return build(ROOMS.at(-1)!, 0);
}

/** The people a message tags, so each gets a ping. */
function tagged(layout: LayoutComponent[]): string[] {
  const ids = [...layoutText(layout).matchAll(/<@(\d+)>/g)].map((m) => m[1]!);
  return [...new Set(ids)].slice(0, PINGS_MAX);
}

/** The announcement. It pings the BIS winners, personal bests, and the raiders of a first kill. */
export function renderRecap(
  week: Pick<RecapWeek, 'week'>,
  data: RecapData,
  siteUrl?: string | null,
): MessageData {
  const components = recapLayout(week, data, siteUrl);
  return {
    flags: MessageFlags.IS_COMPONENTS_V2,
    components,
    allowed_mentions: { parse: [], users: tagged(components) },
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

/** The leads channel's draft: the recap as it stands, what's missing, and Approve. No pings. */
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
    ...(base === null ? [] : [linkButton(`${base}/officers/bot`, 'Open on the website')]),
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
    components: empty ? [note] : recapLayout(week, data, siteUrl, [note]),
    allowed_mentions: { parse: [] },
  };
}
