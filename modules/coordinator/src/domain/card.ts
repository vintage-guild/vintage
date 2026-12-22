// The coordinator's raid cards (signup-improvements §1 & §1a):
// - Four role columns (Tanks / Healers on row 1, Melee / Ranged on row 2, padded with empty inline
//   spacers so Discord renders 2x2), sorted by class then name.
// - Spec icons (`spec_<class>_<spec>`, falling back to `square_<class>`), no spec text, no place
//   numbers, late minutes icon/text, and recruit sprout mark.
// - Line-safe character-budget packing (<= 1,024 chars/field, never slicing mid-token).
// - Tentative names without public reasons (reasons stay leader-only in the digest and quarters);
//   Missing going-only + subtext if tentative or standby would change it; Absent names below Missing.
// - T-24h party draft in #leads (Approve and post / Edit on the website) and approved party
//   post, which is the Final Roster once approving locks the raid.
// Pure: data in, MessageData out.
import {
  type CompGap,
  groupDraft,
  hasSplitDpsTargets,
  type RoleTargets,
} from '@vintage/comp-solver';
import { discordColor } from '@vintage/design-tokens';
import {
  actionRow,
  ButtonStyle,
  button,
  discordTimestamp,
  type EmbedField,
  embed,
  linkButton,
  type MessageData,
  TimestampStyle,
} from '@vintage/discord-kit';
import type { GuildRank } from '@vintage/identity/contract';
import {
  asRostered,
  competingGoingSignups,
  describeOverSizeGroups,
  hasRoleTargets,
  isRosterOvercommitted,
  kindOf,
  localGroupOf,
  MAX_EVENT_SIZE,
  type OverSizeGroup,
  overSizeGroups,
  RANK_PRIORITY,
  type RaidEvent,
  rosterChanged,
  rosterRoleOf,
  rosterSpecOf,
  type Signup,
  signupsInSubRaid,
  takesImplicit,
  targetsOf,
} from '@vintage/raids/contract';
import type { GameFlavor, Role } from '@vintage/wow-data';
import type { AttendanceMode } from '../contract';
import type { TickAway, TickEvent, TickMember } from '../store';
import { appEmojiId } from './app-emoji';
import { cardTitle, countOf, eventTitle, noun, sizeWords, subRaidTitle } from './kind-words';
import { approvedRoster, compFor, finalRoster, recommendedSitsFromBench } from './render';

const ROLE_ROWS: readonly (readonly [Role, string][])[] = [
  [
    ['tank', 'Tanks'],
    ['healer', 'Healers'],
  ],
  [
    ['melee', 'Melee'],
    ['ranged', 'Ranged'],
  ],
];

const ALL_ROLES: readonly [Role, string][] = ROLE_ROWS.flat();

/** Discord collapses repeated spaces, so the status counts are spaced with em spaces. */
const GAP = String.fromCharCode(0x2003);
/** An empty line: spacing at the end of a description, or an empty field name/spacer. */
const BLANK = String.fromCharCode(0x200b);

const FIELD_MAX = 1024;
const GROUP_SIZE = 5;

/** `<:name:id>` for one of the app's emoji, or '' when it isn't uploaded. */
export function emoji(name: string): string {
  const id = appEmojiId(name);
  return id ? `<:${name}:${id}>` : '';
}

function headerIcon(role: Role): string {
  const direct = emoji(`head_${role}`);
  if (direct) return direct;
  return role === 'melee' || role === 'ranged' ? emoji('head_dps') : '';
}

/** A column header: the role's outline icon, its name, and a count (with target when set). */
function header(role: Role, label: string, count: number, targets: RoleTargets | null): string {
  let countStr = String(count);
  if (targets) {
    if (role === 'tank' || role === 'healer') {
      countStr = `${count}/${targets[role]}`;
    } else if (hasSplitDpsTargets(targets)) {
      countStr = `${count}/${targets[role]}`;
    }
  }
  return `${headerIcon(role)} ${label} ${countStr}`.trim();
}

function specIcon(s: Pick<Signup, 'class' | 'spec'>): string {
  const key = `spec_${s.class}_${s.spec.replace(/-/g, '_')}`;
  return emoji(key) || emoji(`square_${s.class}`);
}

function lateMark(s: Pick<Signup, 'status' | 'lateMinutes'>): string {
  if (s.status !== 'late' && s.lateMinutes === null) return '';
  if (s.lateMinutes) {
    const custom = emoji(`late_${s.lateMinutes}`);
    if (custom) return ` ${custom}`;
    const clock = emoji('status_late');
    return clock ? ` ${clock} ${s.lateMinutes}m` : ` ${s.lateMinutes}m`;
  }
  const clock = emoji('status_late');
  return clock ? ` ${clock}` : '';
}

function recruitMark(rank: GuildRank | null | undefined): string {
  if (rank !== 'recruit') return '';
  const sprout = emoji('recruit');
  return sprout ? ` ${sprout}` : '';
}

/** "<spec_icon> Frostwyn" plus late minutes and recruit sprout when applicable. */
function line(s: Signup, ranks?: ReadonlyMap<string, GuildRank | null>): string {
  const rank = ranks?.get(s.memberId);
  return `${specIcon(s)} ${s.characterName}${lateMark(s)}${recruitMark(rank)}`.trim();
}

/** "restoration" → "Restoration", "feral-tank" → "Feral (tank)". */
function specName(spec: string): string {
  const name = spec
    .replace(/-tank$/, '')
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
  return spec.endsWith('-tank') ? `${name} (tank)` : name;
}

/**
 * A seated player as the roster plays them (#411): the roster spec's icon, and when a leader
 * changed their spec, "🔄 Restoration healer (signed up Enhancement)" so they see it at a glance.
 * The signup card and Roster reply keep `line`, which shows what the player chose.
 */
function rosterLine(s: Signup, ranks?: ReadonlyMap<string, GuildRank | null>): string {
  if (!rosterChanged(s)) return line(s, ranks);
  const played = asRostered(s);
  const role = played.role !== s.role ? ` ${played.role}` : '';
  return `${line(played, ranks)} · 🔄 ${specName(played.spec)}${role} (signed up ${specName(s.spec)})`;
}

/**
 * A seated player on an approved, posted roster: the roster spec's icon, with no "signed up"
 * note. The note only helps leaders reviewing the draft before it's approved.
 */
function postedLine(s: Signup, ranks?: ReadonlyMap<string, GuildRank | null>): string {
  return line(asRostered(s), ranks);
}

/** Sort within a role column: class first so icons cluster, then character name. */
function byClassThenName(a: Signup, b: Signup): number {
  return a.class.localeCompare(b.class) || a.characterName.localeCompare(b.characterName);
}

/** Sort Standby by rank priority (Raider > Recruit > Flex Raider > Member > Friend), then name. */
function byStandbyOrder(ranks: ReadonlyMap<string, GuildRank | null>) {
  return (a: Signup, b: Signup) => {
    const ra = ranks.get(a.memberId);
    const rb = ranks.get(b.memberId);
    const pa = ra ? RANK_PRIORITY[ra] : 0;
    const pb = rb ? RANK_PRIORITY[rb] : 0;
    return pb - pa || a.characterName.localeCompare(b.characterName);
  };
}

/**
 * Pack whole lines within `budget` characters, ending with `+N more…` if truncated.
 * Never slices mid-line or mid-emoji token.
 */
export function fitLines(
  lines: readonly string[],
  budget = FIELD_MAX,
  sep = '\n',
  prefix = '',
): { text: string; hidden: number } {
  if (lines.length === 0) return { text: prefix ? `${prefix}—` : '—', hidden: 0 };
  const full = `${prefix}${lines.join(sep)}`;
  if (full.length <= budget) return { text: full, hidden: 0 };

  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const remaining = lines.length - (i + 1);
    const suffix = remaining > 0 ? `${sep}+${remaining} more…` : '';
    const candidate = `${prefix}${[...kept, lines[i]!].join(sep)}${suffix}`;
    if (candidate.length > budget) {
      const hidden = lines.length - kept.length;
      const out = kept.length
        ? `${prefix}${kept.join(sep)}${sep}+${hidden} more…`
        : `${prefix}+${hidden} more…`;
      return { text: out, hidden };
    }
    kept.push(lines[i]!);
  }
  return { text: `${prefix}${kept.join(sep)}`, hidden: 0 };
}

const when = (ms: number) =>
  `${discordTimestamp(ms, TimestampStyle.LONG_DATE_TIME)} · ${discordTimestamp(ms, TimestampStyle.RELATIVE)}`;

const BUFF_SHORT: Record<string, string> = {
  'Mark of the Wild': 'MotW',
  'Power Word: Fortitude': 'Fort',
  'Arcane Intellect': 'Int',
};

/** "2 tanks · 7 healers · MotW · Fort". Buffs only count for raids. */
function missing(event: RaidEvent, gaps: CompGap[]): string {
  const raid = kindOf(event) === 'raid';
  return gaps
    .filter((g) => raid || g.kind !== 'requirement')
    .map((g) =>
      g.kind === 'requirement' ? (BUFF_SHORT[g.label] ?? g.label) : g.reason.replace(/^need /, ''),
    )
    .join(' · ');
}

/** Partition the signup answer card by what members answered, not their leader-set roster spot. */
function partitionSignupAnswers(
  signups: readonly Signup[],
  ranks: ReadonlyMap<string, GuildRank | null>,
): { going: Signup[]; standby: Signup[]; maybe: Signup[] } {
  const going = signups.filter((s) => s.status === 'accepted' || s.status === 'late');
  const standby = signups.filter((s) => s.status === 'bench').sort(byStandbyOrder(ranks));
  const maybe = signups.filter((s) => s.status === 'tentative').sort(byClassThenName);
  return { going, standby, maybe };
}

/** "<icon> **12** going  <icon> **2** late  …  <icon> **1** absent". */
function statusLine(
  going: readonly Signup[],
  standby: readonly Signup[],
  maybe: readonly Signup[],
  signups: readonly Signup[],
  awayCount = 0,
  optOut = false,
): string {
  const parts = [
    [
      emoji('status_going'),
      going.filter((s) => s.status !== 'late').length,
      optOut ? 'in' : 'going',
    ],
    [emoji('status_late'), going.filter((s) => s.status === 'late').length, 'late'],
    [emoji('status_tentative'), maybe.length, 'tentative'],
    [emoji('status_standby'), standby.length, 'standby'],
    [
      emoji('status_out'),
      signups.filter((s) => s.status === 'declined').length + awayCount,
      optOut ? 'out' : 'absent',
    ],
  ] as const;
  return parts.map(([icon, count, label]) => `${icon} **${count}** ${label}`.trim()).join(GAP);
}

const SIGNUP_BUTTONS = [
  ['accepted', 'Accept', ButtonStyle.SUCCESS],
  ['late', 'Late', ButtonStyle.PRIMARY],
  ['tentative', 'Tentative', ButtonStyle.SECONDARY],
  ['bench', 'Standby', ButtonStyle.SECONDARY],
  ['declined', 'Absent', ButtonStyle.DANGER],
] as const;

/**
 * Opt-out attendance (second-guild plan, D2): everyone expected is already in, so the card asks
 * only for changes. Officers set Standby on the website; the same `signup:` ids keep the Discord
 * handler unchanged, and I'm in takes back an earlier I'm out.
 */
const OPT_OUT_BUTTONS = [
  ['accepted', "I'm in", ButtonStyle.SUCCESS],
  ['late', 'Late', ButtonStyle.PRIMARY],
  ['tentative', 'Tentative', ButtonStyle.SECONDARY],
  ['declined', "I'm out", ButtonStyle.DANGER],
] as const;

/**
 * The raid's notes as quotes, a block per paragraph (split on blank lines, as the website does),
 * after an empty line; nothing when it has none. Notes are at most 500 characters, so they fit.
 */
function notesLines(event: RaidEvent): string[] {
  const paragraphs = (event.notes ?? '')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  return paragraphs.flatMap((p) => ['', ...p.split('\n').map((l) => `> ${l.trim()}`)]);
}

export interface CardOptions {
  /** Base site URL (e.g. `https://vintageguild.gg`) for short raid links and Edit in quarters buttons. */
  siteUrl?: string | null;
  /** Override locked display state (e.g. on the lock tick before `event.status` flips to `locked`). */
  locked?: boolean;
  /**
   * How the guild takes attendance (coordinator config). `opt-out` turns a guild raid's signup
   * post into the night's plan plus who's out; absent or `signup` is the signup post.
   */
  attendance?: AttendanceMode;
}

/** Strip trailing slashes in linear time (avoids polynomial regex backtracking on untrusted input). */
function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end--;
  return value.slice(0, end);
}

/** Short site link for a raid (`vintageguild.gg/r/<code>`), or `/raids/<id>` on unbackfilled rows. */
/**
 * The website's management page for an event: the Tonight screen, with its details and roster.
 * Built here rather than imported from apps/web (module boundaries); keep it in step with
 * `officerEventHref` in apps/web/src/officer-sections.ts.
 */
export function manageSiteLink(siteUrl: string | null | undefined, eventId: string): string | null {
  const base = siteUrl ? stripTrailingSlashes(siteUrl.trim()) : '';
  if (!base) return null;
  return `${base}/officers/events/${encodeURIComponent(eventId)}`;
}

export function raidSiteLink(
  siteUrl: string | null | undefined,
  event: Pick<RaidEvent, 'id' | 'shortCode'>,
): { url: string; label: string; markdown: string } | null {
  const base = siteUrl ? stripTrailingSlashes(siteUrl.trim()) : '';
  if (!base) return null;
  const path = event.shortCode
    ? `/r/${encodeURIComponent(event.shortCode)}`
    : `/raids/${encodeURIComponent(event.id)}`;
  const url = `${base}${path}`;
  const label = `${base.replace(/^https?:\/\//i, '')}${path}`;
  return { url, label, markdown: `[${label}](${url})` };
}

function rankMap(members: readonly TickMember[]): Map<string, GuildRank | null> {
  return new Map(members.map((m) => [m.memberId, m.rank]));
}

function buildRoleColumns(
  going: readonly Signup[],
  targets: RoleTargets,
  ranks: ReadonlyMap<string, GuildRank | null>,
  event: RaidEvent,
  { roster = false }: { roster?: boolean } = {},
): { fields: EmbedField[]; hidden: number } {
  // The final roster places players by the role they play on it; the signup post by their own.
  const roleOf = roster ? rosterRoleOf : (s: Signup) => s.role;
  const show = roster ? postedLine : line;
  if (!hasRoleTargets(targets)) {
    const fitted = fitLines([...going].sort(byClassThenName).map((s) => show(s, ranks)));
    return {
      fields: [{ name: `Going ${countOf(going.length, event)}`, value: fitted.text }],
      hidden: fitted.hidden,
    };
  }
  const fields: EmbedField[] = [];
  let hidden = 0;
  for (const row of ROLE_ROWS) {
    for (const [role, label] of row) {
      const inRole = going.filter((s) => roleOf(s) === role).sort(byClassThenName);
      const fitted = fitLines(inRole.map((s) => show(s, ranks)));
      hidden += fitted.hidden;
      fields.push({
        name: header(role, label, inRole.length, targets),
        value: fitted.text,
        inline: true,
      });
    }
    // Empty inline spacer keeps Discord's 3-column grid to 2x2.
    fields.push({ name: BLANK, value: BLANK, inline: true });
  }
  return { fields, hidden };
}

function buildMissingValue(tick: TickEvent, members: TickMember[]): string {
  // The signup card describes answers. Ignore leader roster placement/spec overrides here;
  // those belong in the party and final-roster posts.
  const answerTick: TickEvent = {
    ...tick,
    signups: tick.signups.map((s) => ({
      ...s,
      roster: 'pending',
      group: null,
      rosterSpec: null,
      rosterRole: null,
      rosterDrafted: false,
    })),
  };
  const compGoing = compFor(answerTick, members, { goingOnly: true });
  const mainText = compGoing.gaps.length
    ? `${emoji('info_missing')} **Missing** ${missing(tick.event, compGoing.gaps)}`
    : '**Comp** no gaps';
  if (!compGoing.gaps.length) return mainText;
  const hasMaybeOrStandby = tick.signups.some(
    (s) => s.status === 'tentative' || s.status === 'bench',
  );
  if (!hasMaybeOrStandby) return mainText;
  const compAll = compFor(answerTick, members, { goingOnly: false });
  const goingStr = missing(tick.event, compGoing.gaps);
  const allStr = missing(tick.event, compAll.gaps);
  if (allStr === goingStr) return mainText;
  const sub = allStr
    ? `-# ${allStr} if tentative and standby come`
    : '-# no gaps if tentative and standby come';
  return `${mainText}\n${sub}`;
}

/** Plain names for everyone absent: declined signups and scheduled absences, sorted, no reasons. */
export function absentNames(
  signups: readonly Signup[],
  away: readonly Pick<TickAway, 'displayName'>[] = [],
): string[] {
  const declined = signups.filter((s) => s.status === 'declined').map((s) => s.characterName);
  const covered = away.map((a) => a.displayName);
  return [...declined, ...covered].sort((a, b) => a.localeCompare(b));
}

/** Pack bottom summary lines into as few embed fields as fit (<= 1,024 chars) to avoid blank gaps. */
function packFooterFields(blocks: readonly string[]): EmbedField[] {
  const out: EmbedField[] = [];
  let current = '';
  for (const block of blocks) {
    if (!current) {
      current = block;
    } else if (current.length + 1 + block.length <= FIELD_MAX) {
      current = `${current}\n${block}`;
    } else {
      out.push({ name: BLANK, value: current });
      current = block;
    }
  }
  if (current) out.push({ name: BLANK, value: current });
  return out;
}

/** "Signups open", or for an opt-out raid "Everyone's in unless they're out". Never locked (2026-12-06). */
function openLine(optOut: boolean): string {
  return optOut
    ? `${emoji('info_open')} Everyone's in unless they're out`
    : `${emoji('info_open')} Signups open`;
}

/**
 * The signup post (Card v2): 2x2 role columns (Tanks/Healers, Melee/Ranged), sorted by class then
 * name, spec icons, late minutes, recruit mark, Standby, Tentative (names only; reasons stay
 * leader-only), going-only Missing + tentative/standby subtext, Absent names below Missing,
 * answer buttons, and Row 2 Raid page + Roster (when anything overflows).
 */
export function renderSignupPost(
  tick: TickEvent,
  members: TickMember[],
  options: CardOptions = {},
): MessageData {
  const { event, signups } = tick;
  const targets = targetsOf(event, tick.flavor);
  const ranks = rankMap(members);
  const { going, standby, maybe } = partitionSignupAnswers(signups, ranks);
  const optOut = options.attendance === 'opt-out' && takesImplicit(event);

  // The post never locks (2026-12-06): answers stay open after approval, as they always do.
  const lock = openLine(optOut);

  const { fields, hidden: columnHidden } = buildRoleColumns(going, targets, ranks, event);
  let hidden = columnHidden;
  const footerBlocks: string[] = [];

  if (standby.length) {
    const fitted = fitLines(
      standby.map((s) => line(s, ranks)),
      FIELD_MAX,
      ' · ',
      `${emoji('status_standby')} **Standby** `,
    );
    hidden += fitted.hidden;
    footerBlocks.push(fitted.text);
  }
  if (maybe.length) {
    const fitted = fitLines(
      maybe.map((s) => line(s, ranks)),
      FIELD_MAX,
      ' · ',
      `${emoji('status_tentative')} **Tentative** `,
    );
    hidden += fitted.hidden;
    footerBlocks.push(fitted.text);
  }
  footerBlocks.push(buildMissingValue(tick, members));

  const absent = absentNames(signups, tick.away);
  if (absent.length) {
    const label = optOut ? 'Out' : 'Absent';
    const fitted = fitLines(absent, FIELD_MAX, ' · ', `${emoji('status_out')} **${label}** `);
    hidden += fitted.hidden;
    footerBlocks.push(fitted.text);
  }
  fields.push(...packFooterFields(footerBlocks));

  const awayCount = tick.away?.length ?? 0;
  const showRoster = hidden > 0;
  const siteLink = raidSiteLink(options.siteUrl, event);
  const manageUrl = manageSiteLink(options.siteUrl, event.id);
  const row2 = [
    ...(siteLink ? [linkButton(siteLink.url, 'Raid page')] : []),
    ...(showRoster ? [button(`roster:${event.id}`, 'Roster', ButtonStyle.SECONDARY)] : []),
    // Leaders and officers manage the event on the site, where its details and roster live.
    ...(manageUrl ? [linkButton(manageUrl, 'Manage')] : []),
  ];

  return {
    embeds: [
      embed({
        title: cardTitle(event),
        description: [
          `${emoji('info_calendar')} ${when(event.startsAt)}`,
          `-# ${lock} · ${sizeWords(event)}${siteLink ? ` · ${siteLink.markdown}` : ''}`,
          ...notesLines(event),
          '',
          statusLine(going, standby, maybe, signups, awayCount, optOut),
          BLANK,
        ].join('\n'),
        color: discordColor('color.accent.secondary'),
        fields,
      }),
    ],
    components: [
      actionRow(
        ...(optOut ? OPT_OUT_BUTTONS : SIGNUP_BUTTONS).map(([status, text, style]) =>
          button(`signup:${event.id}:${status}`, text, style),
        ),
      ),
      ...(row2.length ? [actionRow(...row2)] : []),
    ],
    allowed_mentions: { parse: [] },
  };
}

/** A cancelled raid's signup post: the title and time kept, no answer buttons. */
export function renderCancelledPost(event: TickEvent['event']): MessageData {
  return {
    embeds: [
      embed({
        title: `Cancelled · ${cardTitle(event)}`,
        description: `~~${when(event.startsAt)}~~
-# This ${noun(event)} was cancelled. Signups are kept for history.`,
        color: discordColor('color.border.strong'),
      }),
    ],
    components: [],
    allowed_mentions: { parse: [] },
  };
}

/** Does the card leave anyone out that the Roster reply would show? */
export function cardHidesSomeone(tick: TickEvent, members: TickMember[] = []): boolean {
  const targets = targetsOf(tick.event, tick.flavor);
  const ranks = rankMap(members);
  const { going, standby, maybe } = partitionSignupAnswers(tick.signups, ranks);
  const { hidden } = buildRoleColumns(going, targets, ranks, tick.event);
  if (hidden > 0) return true;
  if (
    standby.length &&
    fitLines(
      standby.map((s) => line(s, ranks)),
      FIELD_MAX,
      ' · ',
      `${emoji('status_standby')} **Standby** `,
    ).hidden > 0
  ) {
    return true;
  }
  if (
    maybe.length &&
    fitLines(
      maybe.map((s) => line(s, ranks)),
      FIELD_MAX,
      ' · ',
      `${emoji('status_tentative')} **Tentative** `,
    ).hidden > 0
  ) {
    return true;
  }
  const absent = absentNames(tick.signups, tick.away);
  return (
    absent.length > 0 &&
    fitLines(absent, FIELD_MAX, ' · ', `${emoji('status_out')} **Absent** `).hidden > 0
  );
}

/** Lines split into embed fields of at most 1024 characters, the first one titled. */
function chunkFields(title: string, lines: string[], inline: boolean): EmbedField[] {
  const fields: EmbedField[] = [];
  let current: string[] = [];
  for (const l of lines.length ? lines : ['—']) {
    if ([...current, l].join('\n').length > FIELD_MAX) {
      fields.push({ name: fields.length ? BLANK : title, value: current.join('\n'), inline });
      current = [];
    }
    current.push(l);
  }
  fields.push({ name: fields.length ? BLANK : title, value: current.join('\n'), inline });
  return fields;
}

/**
 * Everyone signed up, privately (the Roster button): 4 roles in full, then Standby, Tentative,
 * and Absent. Reasons stay officer-only (digest and quarters), never shown here.
 */
export function renderRosterReply(
  event: RaidEvent,
  signups: Signup[],
  members: TickMember[] = [],
  away: readonly Pick<TickAway, 'displayName'>[] = [],
): MessageData {
  const ranks = rankMap(members);
  const { going, standby, maybe } = partitionSignupAnswers(signups, ranks);
  const fields = ALL_ROLES.flatMap(([role, label]) => {
    const inRole = going.filter((s) => s.role === role).sort(byClassThenName);
    return chunkFields(
      `${headerIcon(role)} ${label} (${inRole.length})`.trim(),
      inRole.map((s) => line(s, ranks)),
      true,
    );
  });
  const group = (title: string, list: Signup[]) =>
    list.length
      ? chunkFields(
          `${title} (${list.length})`,
          list.map((s) => line(s, ranks)),
          false,
        )
      : [];
  const declinedLines = signups
    .filter((s) => s.status === 'declined')
    .sort(byClassThenName)
    .map((s) => line(s, ranks));
  // Absence reasons stay officer-only; the Roster reply shows names only (absences.plan.md §4).
  const awayLines = [...away]
    .sort((a, b) => a.displayName.localeCompare(b.displayName))
    .map((a) => a.displayName);
  const absentLines = [...declinedLines, ...awayLines];
  fields.push(
    ...group('Standby', standby),
    ...group('Tentative', maybe),
    ...(absentLines.length
      ? chunkFields(`Absent (${absentLines.length})`, absentLines, false)
      : []),
  );
  return {
    embeds: [
      embed({
        title: `Roster · ${eventTitle(event)}`,
        description: `${emoji('info_calendar')} ${when(event.startsAt)}\n\n${statusLine(going, standby, maybe, signups, away.length)}\n${BLANK}`,
        fields: fields.slice(0, 25),
      }),
    ],
    allowed_mentions: { parse: [] },
  };
}

/** Group 1..N embed fields for a raid's (or one sub-raid's, #418) drafted or approved parties. */
function groupDraftFields(
  raidSize: number,
  going: readonly Signup[],
  ranks: ReadonlyMap<string, GuildRank | null>,
  flavor: GameFlavor | undefined,
  posted: boolean,
): EmbedField[] {
  const show = posted ? postedLine : rosterLine;
  const draft = groupDraft(
    going.map((s) => ({
      id: s.id,
      role: rosterRoleOf(s),
      group: s.group,
      class: s.class,
      spec: rosterSpecOf(s),
    })),
    { raidSize, groupSize: GROUP_SIZE, ...(flavor ? { flavor } : {}) },
  );
  const byId = new Map(going.map((s) => [s.id, s]));
  const fields: EmbedField[] = draft.groups.map((g) => {
    const lines = g.ids.map((id) => show(byId.get(id)!, ranks));
    const open = GROUP_SIZE - lines.length;
    for (let i = 0; i < open; i++) lines.push('— open —');
    // A leader can overfill a group mid-swap (#410); say so instead of hiding the extra player.
    const name =
      lines.length > GROUP_SIZE
        ? `Group ${g.group} (${lines.length}/${GROUP_SIZE}, over)`
        : `Group ${g.group}`;
    return { name, value: fitLines(lines).text, inline: true };
  });
  for (const g of draft.outOfRange) {
    const lines = g.ids.map((id) => show(byId.get(id)!, ranks));
    fields.push({
      name: `Group ${g.group} (over size)`,
      value: fitLines(lines).text,
      inline: true,
    });
  }
  if (draft.overflow.length) {
    fields.push({
      name: `Over size (move to Standby) (${draft.overflow.length})`,
      value: fitLines(
        draft.overflow.map((id) => show(byId.get(id)!, ranks)),
        FIELD_MAX,
        ' · ',
      ).text,
    });
  }
  return fields;
}

/** Display name for each sub-raid's assigned leader (#418), keyed by sub-raid number. */
function subRaidLeaderNames(
  event: Pick<RaidEvent, 'subRaidLeaders'>,
  members: readonly TickMember[],
): Map<number, string> {
  const byId = new Map(members.map((m) => [m.memberId, m.displayName]));
  const out = new Map<number, string>();
  for (const { subRaid, memberId } of event.subRaidLeaders ?? []) {
    const name = byId.get(memberId);
    if (name) out.set(subRaid, name);
  }
  return out;
}

/**
 * Build Group 1..N embed fields for a raid's drafted or approved parties: one section when it
 * isn't split, or one per sub-raid (#418) with a "Raid N of M · Leader: …" header and groups
 * renumbered from 1 within that sub-raid, matching the addon import string. Standby and
 * recommended sits are shared across sub-raids (nobody's assigned to one yet), so they stay at
 * the bottom, not split per section.
 */
function partyFields(
  event: RaidEvent,
  going: readonly Signup[],
  bench: readonly Signup[],
  ranks: ReadonlyMap<string, GuildRank | null>,
  recommendedSit: readonly Signup[] = [],
  subRaidLeaders: ReadonlyMap<number, string> | null = null,
  flavor?: GameFlavor,
  posted = false,
): EmbedField[] {
  const { subRaidCount } = event;
  const size = event.size ?? MAX_EVENT_SIZE;
  const fields: EmbedField[] = subRaidCount
    ? Array.from({ length: subRaidCount }, (_, i) => i + 1).flatMap((subRaid) => {
        const subGoing = signupsInSubRaid(going, size, subRaidCount, subRaid).map((s) =>
          s.group === null ? s : { ...s, group: localGroupOf(s.group, size, subRaidCount) },
        );
        const leader = subRaidLeaders?.get(subRaid);
        return [
          {
            name: `${subRaidTitle(event, subRaid)}${leader ? ` · Leader: ${leader}` : ''}`,
            value: BLANK,
          },
          ...groupDraftFields(Math.ceil(size / subRaidCount), subGoing, ranks, flavor, posted),
        ];
      })
    : groupDraftFields(size, going, ranks, flavor, posted);
  if (recommendedSit.length) {
    const sortedSit = [...recommendedSit].sort(byStandbyOrder(ranks));
    fields.push({
      name: `Recommended to sit (${sortedSit.length})`,
      value: fitLines(
        sortedSit.map((s) => line(s, ranks)),
        FIELD_MAX,
        ' · ',
      ).text,
    });
  }
  if (bench.length) {
    const sortedBench = [...bench].sort(byStandbyOrder(ranks));
    fields.push({
      name: `Standby (${sortedBench.length})`,
      value: fitLines(
        sortedBench.map((s) => line(s, ranks)),
        FIELD_MAX,
        ' · ',
      ).text,
    });
  }
  return fields;
}

/** More seated than the raid holds, explicitly or by the drafted going count. */
function isDraftOverSize(tick: TickEvent, goingCount: number): boolean {
  const size = tick.event.size;
  return size !== null && (isRosterOvercommitted(tick.event, tick.signups) || goingCount > size);
}

/**
 * The draft's status line while a group holds more than five (#410) but the raid isn't over
 * size; an over-size raid's line says how many to move to Standby instead.
 */
function overGroupsStatusLine(
  overGroups: readonly OverSizeGroup[],
  approved: boolean,
  locked: boolean,
): string {
  const prefix = approved
    ? 'Approved · '
    : locked
      ? `${emoji('info_locked')} Signups locked · Final roster held · `
      : '';
  const suffix = approved ? '' : ' before approving';
  return `-# ${prefix}${describeOverSizeGroups(overGroups)} of ${GROUP_SIZE} — move someone out${suffix}`;
}

function partyDraftStatusLine(
  tick: TickEvent,
  goingCount: number,
  recommendedSitCount: number,
  {
    approved,
    locked,
    overcommitted,
  }: { approved: boolean; locked: boolean; overcommitted: boolean },
): string {
  const size = tick.event.size;
  if (overcommitted && size !== null) {
    const over = goingCount - size;
    const prefix = approved
      ? 'Approved · '
      : locked
        ? `${emoji('info_locked')} Signups locked · Final roster held · `
        : '';
    const suffix = approved ? '' : ' before approving';
    return `-# ${prefix}Over size: ${goingCount}/${size} seated — move ${over} to Standby${suffix}`;
  }
  if (approved) return `-# Approved · ${countOf(goingCount, tick.event)}`;
  const competing = competingGoingSignups(tick.signups).length;
  if (locked && recommendedSitCount > 0 && size !== null) {
    return `-# ${emoji('info_locked')} Signups locked · Final roster held for officer approval · ${competing} going for ${size} seats`;
  }
  if (recommendedSitCount > 0) {
    return `-# Waiting for approval · ${countOf(goingCount, tick.event)} · ${competing} going (${recommendedSitCount} recommended to sit)`;
  }
  return `-# Waiting for approval · ${countOf(goingCount, tick.event)}`;
}

/**
 * T-24h party draft in `#leads`: Group 1..N laid out by `groupDraft`, with Approve and post and
 * Edit on the website buttons. Party changes are made on the website (#416): the coordinator saves
 * this draft as the board's groups when it posts, and edits the post as leaders move people there.
 */
export function renderPartyDraft(
  tick: TickEvent,
  members: TickMember[],
  options: CardOptions = {},
): MessageData {
  const ranks = rankMap(members);
  const { going, bench } = finalRoster(tick, members);
  const approved = tick.event.rosterApprovedAt !== null;
  const locked = options.locked ?? approvedRoster(tick.event);
  const overGroups = overSizeGroups(tick.signups);
  const overcommitted = overGroups.length > 0 || isDraftOverSize(tick, going.length);
  const recSit = approved ? [] : recommendedSitsFromBench(tick.event, bench);
  const recSitIds = new Set(recSit.map((s) => s.id));
  const otherBench = bench.filter((s) => !recSitIds.has(s.id));
  const fields = partyFields(
    tick.event,
    going,
    otherBench,
    ranks,
    recSit,
    subRaidLeaderNames(tick.event, members),
    tick.flavor,
  );
  const buttons = [
    button(`party-approve:${tick.event.id}`, 'Approve and post', ButtonStyle.SUCCESS, {
      disabled: approved || overcommitted,
    }),
    ...(options.siteUrl
      ? [linkButton(`${options.siteUrl.replace(/\/$/, '')}/officers/events`, 'Edit on the website')]
      : []),
  ];
  return {
    embeds: [
      embed({
        title: `Party draft · ${eventTitle(tick.event)}`,
        description: [
          `${emoji('info_calendar')} ${when(tick.event.startsAt)}`,
          overGroups.length > 0 && !isDraftOverSize(tick, going.length)
            ? overGroupsStatusLine(overGroups, approved, locked)
            : partyDraftStatusLine(tick, going.length, recSit.length, {
                approved,
                locked,
                overcommitted,
              }),
        ].join('\n'),
        color: approved
          ? discordColor('color.border.strong')
          : discordColor('color.accent.secondary'),
        fields: fields.slice(0, 25),
      }),
    ],
    components: [actionRow(...buttons)],
    allowed_mentions: { parse: [] },
  };
}

/**
 * Approved party post in the signup channel; edited in place when leaders move people. A locked
 * raid (`locked: true`, which approving does) gets the Final Roster with Standby mentions.
 */
export function renderPartyPost(
  tick: TickEvent,
  members: TickMember[],
  { locked = false, siteUrl = null }: { locked?: boolean } & CardOptions = {},
): MessageData {
  const ranks = rankMap(members);
  const { going, bench } = finalRoster(tick, members);
  const fields = partyFields(
    tick.event,
    going,
    bench,
    ranks,
    [],
    subRaidLeaderNames(tick.event, members),
    tick.flavor,
    true,
  );
  const memberById = new Map(members.map((m) => [m.memberId, m]));
  const standbyUsers = locked
    ? bench
        .map((s) => memberById.get(s.memberId)?.discordId)
        .filter((id): id is string => Boolean(id))
    : [];
  const content =
    locked && standbyUsers.length
      ? `${standbyUsers.map((id) => `<@${id}>`).join(' ')} You're on standby tonight. Stay close in case a seat opens.`
      : undefined;
  const siteLink = raidSiteLink(siteUrl, tick.event);
  const linkSuffix = siteLink ? ` · ${siteLink.markdown}` : '';
  return {
    ...(content ? { content } : {}),
    embeds: [
      embed({
        title: locked
          ? `Final roster · ${eventTitle(tick.event)}`
          : `Parties · ${eventTitle(tick.event)}`,
        description: locked
          ? `${emoji('info_calendar')} ${when(tick.event.startsAt)}  ${emoji('info_locked')} Signups locked · ${countOf(going.length, tick.event)}${linkSuffix}`
          : `${emoji('info_calendar')} ${when(tick.event.startsAt)} · ${countOf(going.length, tick.event)}${linkSuffix}`,
        color: discordColor('color.accent.secondary'),
        fields: fields.slice(0, 25),
      }),
    ],
    allowed_mentions: standbyUsers.length ? { users: standbyUsers } : { parse: [] },
  };
}

/**
 * A non-raid event's Final Roster at its roster due time: 4 role columns, Standby, and Standby
 * mentions. Its signups stay open, since only raids lock.
 */
export function renderFinalRoster(
  tick: TickEvent,
  members: TickMember[],
  options: CardOptions = {},
): MessageData {
  const ranks = rankMap(members);
  const { going, bench } = finalRoster(tick, members);
  const { fields } = buildRoleColumns(
    going,
    targetsOf(tick.event, tick.flavor),
    ranks,
    tick.event,
    {
      roster: true,
    },
  );
  const sortedBench = [...bench].sort(byStandbyOrder(ranks));
  fields.push({
    name: 'Standby',
    value: sortedBench.length
      ? fitLines(
          sortedBench.map((s) => line(s, ranks)),
          FIELD_MAX,
          ' · ',
        ).text
      : '—',
  });
  const memberById = new Map(members.map((m) => [m.memberId, m]));
  const standbyUsers = sortedBench
    .map((s) => memberById.get(s.memberId)?.discordId)
    .filter((id): id is string => Boolean(id));
  const content = standbyUsers.length
    ? `${standbyUsers.map((id) => `<@${id}>`).join(' ')} You're on standby tonight. Stay close in case a seat opens.`
    : undefined;
  const open = tick.event.size !== null ? Math.max(0, tick.event.size - going.length) : 0;
  const openSuffix = open > 0 ? ` · ${open} open` : '';
  const siteLink = raidSiteLink(options.siteUrl, tick.event);
  const linkSuffix = siteLink ? ` · ${siteLink.markdown}` : '';
  return {
    ...(content ? { content } : {}),
    embeds: [
      embed({
        title: `Final roster · ${eventTitle(tick.event)}`,
        description: `${emoji('info_calendar')} ${when(tick.event.startsAt)} · ${countOf(going.length, tick.event)}${openSuffix}${linkSuffix}`,
        color: discordColor('color.border.strong'),
        fields,
      }),
    ],
    allowed_mentions: standbyUsers.length ? { users: standbyUsers } : { parse: [] },
  };
}
