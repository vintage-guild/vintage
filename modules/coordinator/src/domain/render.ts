// Discord messages the coordinator sends. Pure: data in, discord-kit MessageData out. Times use
// Discord timestamp markup so everyone sees their own local time (PLAN §6.2).
import {
  BENCH_MAX,
  type BenchReason,
  BIS_CORRECTED_MAX,
  BIS_RAIDERS_MAX,
  BIS_WINS_MAX,
  encodeBridge,
} from '@vintage/bridge-format';
import { type CompResult, compRoleOf } from '@vintage/comp-solver';
import {
  actionRow,
  ButtonStyle,
  button,
  ComponentType,
  discordTimestamp,
  type MessageData,
  TimestampStyle,
} from '@vintage/discord-kit';
import {
  competingGoingSignups,
  describeOverSizeGroups,
  hasRosterDecision,
  localGroupOf,
  overSizeGroups,
  PARTY_SIZE,
  type RaidEvent,
  rosteredSignups,
  rosterRoleOf,
  rosterSpecOf,
  type Signup,
  signupsInSubRaid,
  solveEventComp,
} from '@vintage/raids/contract';
import { TENTATIVE_CHECK_PREFIX } from '../contract';
import type { TickBisSlots, TickEvent, TickMember } from '../store';
import { countOf, eventTitle, noun, subRaidTitle } from './kind-words';
import type { NoteInput, NoteLabel } from './notes';

/** Discord's message content limit. */
const MAX_CONTENT = 2000;

const when = (ms: number) =>
  `${discordTimestamp(ms, TimestampStyle.LONG_DATE_TIME)} (${discordTimestamp(ms, TimestampStyle.RELATIVE)})`;

const mention = (m: TickMember) => `<@${m.discordId}>`;

const GOING = new Set(['accepted', 'late']);

/** A leader approved the roster: the party draft and post lock on it (the signup post never does). */
export const approvedRoster = (event: { rosterApprovedAt: number | null }): boolean =>
  event.rosterApprovedAt !== null;

/** Going and not explicitly placed on Standby by a leader. */
const inRaid = (s: Signup) => GOING.has(s.status) && s.roster !== 'benched';

type CompRoleName = 'tank' | 'healer' | 'dps';

/** "Tanks 4 · Healers 9 · DPS 25": who's in, per role. */
export function roleCounters(signups: Signup[]): string {
  const n = (role: CompRoleName) =>
    signups.filter((s) => inRaid(s) && compRoleOf(s.role) === role).length;
  return `Tanks ${n('tank')} · Healers ${n('healer')} · DPS ${n('dps')}`;
}

/** The comp for a raid's signups, ranked like comp-suggest (going-only by default). */
export function compFor(
  tick: TickEvent,
  members: TickMember[],
  { goingOnly = true }: { goingOnly?: boolean } = {},
): CompResult {
  const ranks = new Map(members.map((m) => [m.memberId, m.rank]));
  return solveEventComp(tick.event, tick.signups, ranks, {
    goingOnly,
    ...(tick.flavor ? { flavor: tick.flavor } : {}),
  });
}

const gapLine = (comp: CompResult) =>
  comp.gaps.length ? comp.gaps.map((g) => g.reason).join(' · ') : 'No gaps';

/** Stable hash of what the post would show, so it's edited only when it changes. */
export function hashMessage(message: MessageData): string {
  return hashJson(message);
}

/** djb2 over the JSON: stable and cheap, for render hashes. */
export function hashJson(value: unknown): string {
  const text = JSON.stringify(value);
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/**
 * Channel reminder: pings only the people who haven't answered, as a reply to the signup post so
 * Discord shows the post above it and one click jumps there.
 */
export function renderReminder(
  tick: TickEvent,
  waiting: TickMember[],
  post: { channelId: string; messageId: string | null },
): MessageData {
  const head = `**${eventTitle(tick.event)}** starts ${when(tick.event.startsAt)}.`;
  const foot = 'Answer on the signup post.';
  const names = waiting.map(mention).join(' ');
  return {
    content: fit(`${head} Still waiting on: ${names}\n${foot}`, foot),
    allowed_mentions: { users: waiting.map((m) => m.discordId), replied_user: false },
    ...(post.messageId
      ? {
          message_reference: {
            message_id: post.messageId,
            channel_id: post.channelId,
            fail_if_not_exists: false,
          },
        }
      : {}),
  };
}

/** How many names a log line lists before "and N more". */
const LOG_NAMES = 30;

/** "Bram, Cade and Pip", or "… and 12 more" past `LOG_NAMES`. */
function nameList(names: string[]): string {
  if (names.length <= 1) return names.join('');
  if (names.length > LOG_NAMES) {
    return `${names.slice(0, LOG_NAMES).join(', ')} and ${names.length - LOG_NAMES} more`;
  }
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/**
 * The log's note for a sent reminder: who it pinged and where. "Pinged Bram and Cade in
 * #raid-signups, as a reply to the signup post." A channel Discord wouldn't name reads as "the
 * signup channel".
 */
export function reminderDetail(
  waiting: TickMember[],
  channelName: string | null,
  replied: boolean,
): string {
  const where = channelName ? `#${channelName}` : 'the signup channel';
  const names = nameList(waiting.map((m) => m.displayName));
  return `Pinged ${names} in ${where}${replied ? ', as a reply to the signup post' : ''}.`;
}

/** The log's note for a reminder DM: who got it, and whether it links to the signup post. */
export function dmDetail(member: TickMember, linked: boolean): string {
  return `Sent to ${member.displayName} ${linked ? 'with' : 'without'} a link to the signup post.`;
}

/** The log's note for a reminder taken down: which one, and why. */
export function tidyDetail(
  reminder: { rule: string },
  replacedBy: { rule: string } | null,
): string {
  const hours = (rule: string) => /^remind-(\d+)h(?:@\d+)?$/.exec(rule)?.[1] ?? '?';
  const which = `the ${hours(reminder.rule)}h reminder`;
  return replacedBy
    ? `Deleted ${which} because the ${hours(replacedBy.rule)}h one went out.`
    : `Deleted ${which} because signups closed.`;
}

/** Trim to Discord's limit, keeping the closing line. */
function fit(content: string, foot: string): string {
  if (content.length <= MAX_CONTENT) return content;
  return `${content.slice(0, MAX_CONTENT - foot.length - 2)}…\n${foot}`;
}

/** Tells someone from the queue that a spot opened and they're in. */
export function renderPromotion(
  tick: TickEvent,
  signup: Signup,
  member: TickMember | undefined,
): MessageData {
  const who = member ? `<@${member.discordId}>` : `**${signup.characterName}**`;
  return {
    content:
      `${who} a spot opened up: ${signup.characterName} is in for **${eventTitle(tick.event)}** ` +
      `${when(tick.event.startsAt)}. Can't make it after all? Change your answer on the signup post.`,
    allowed_mentions: { users: member ? [member.discordId] : [] },
  };
}

/**
 * The last-reminder DM. `signupLink` jumps to the signup post (a discord.com/channels link
 * opens the message), or the site when the post can't be linked.
 */
export function renderDm(
  tick: TickEvent,
  member: TickMember,
  signupLink: string | null = null,
): MessageData {
  const where = signupLink
    ? `Answer on the ${noun(tick.event)} signup post: ${signupLink}`
    : `Use the buttons on the ${noun(tick.event)} signup post in Discord.`;
  return {
    content:
      `Hi ${member.displayName}, **${eventTitle(tick.event)}** starts ${when(tick.event.startsAt)} and you ` +
      `haven't answered yet. ${where} ` +
      'You can turn these DMs off in your profile on the guild site.',
    allowed_mentions: { parse: [] },
  };
}

/**
 * The tentative-check DM (`tentativeCheck`): sent once the leads have the party draft, with three
 * buttons that answer for the member (apps/api/src/discord-tentative.ts).
 */
export function renderTentativeCheck(
  tick: TickEvent,
  member: TickMember,
  signup: Pick<Signup, 'characterName'>,
): MessageData {
  const id = (answer: string) => `${TENTATIVE_CHECK_PREFIX}:${tick.event.id}:${answer}`;
  return {
    content:
      `Hi ${member.displayName}, you're Tentative on ${signup.characterName} for ` +
      `**${eventTitle(tick.event)}** ${when(tick.event.startsAt)}. The raid leaders are setting ` +
      'the groups now. Can you make it?\n' +
      '-# You can turn these DMs off in your profile on the guild site.',
    allowed_mentions: { parse: [] },
    components: [
      actionRow(
        button(id('yes'), 'I can make it', ButtonStyle.SUCCESS),
        button(id('no'), "I can't make it", ButtonStyle.DANGER),
        button(id('unsure'), "Still don't know", ButtonStyle.SECONDARY),
      ),
    ],
  };
}

/**
 * A DM marked as a test from the Bot tab (`coordinator-test-dm`), with its buttons turned off so
 * clicking one can't answer for the member.
 */
export function asTestDm(message: MessageData): MessageData {
  return {
    ...message,
    content: `-# Test from the Bot tab\n${message.content ?? ''}`,
    ...(message.components
      ? {
          components: message.components.map((row) =>
            row.type === ComponentType.ACTION_ROW
              ? { ...row, components: row.components.map((c) => ({ ...c, disabled: true })) }
              : row,
          ),
        }
      : {}),
  };
}

/** Officer digest: confirmed count, comp gaps, and who hasn't answered. */
/** The signups' notes as note-triage input, keyed by signup id. */
export function digestNotes(tick: TickEvent): NoteInput[] {
  return tick.signups
    .filter((s) => s.note?.trim())
    .map((s) => ({ id: s.id, who: s.characterName, note: s.note as string }));
}

/**
 * The officer digest. With note labels (#132), notes that ask an officer for something lead, and
 * offers to swap characters or roles get their own line; every other note reads as before. Without
 * labels (no key, paused, failed, unsure) the digest is exactly the old one.
 */
const FLEX_VERB: Record<string, string> = {
  tank: 'tank',
  healer: 'heal',
  melee: 'melee',
  ranged: 'ranged',
};

function flexGapHints(comp: CompResult, signups: readonly Signup[]): string[] {
  const hints: string[] = [];
  const gapRoles = new Set<Signup['role']>();
  for (const g of comp.gaps) {
    if (g.kind !== 'role' || g.role === 'dps') continue;
    gapRoles.add(g.role);
  }
  for (const role of gapRoles) {
    const names = signups
      .filter((s) => s.status !== 'declined' && s.role !== role && s.alsoRoles.includes(role))
      .map((s) => s.characterName)
      .sort((a, b) => a.localeCompare(b));
    if (names.length) hints.push(`Can also ${FLEX_VERB[role] ?? role}: ${names.join(', ')}.`);
  }
  return hints;
}

function digestGapLine(comp: CompResult, signups: readonly Signup[]): string {
  const base = gapLine(comp);
  if (!comp.gaps.length) return base;
  const hints = flexGapHints(comp, signups);
  return hints.length ? `${base}. ${hints.join(' ')}` : base;
}

function formatWaitingLine(
  tick: TickEvent,
  waiting: TickMember[],
  optOut: boolean,
  chases: boolean,
): string | null {
  // Opt-out (second-guild plan, D2): nobody answers, so there's no "Not answered". The only ones
  // left are expected members the bot couldn't count in for want of a main character.
  if (optOut) {
    if (!waiting.length) return null;
    const names = waiting.map((m) => m.displayName).join(', ');
    return `Not counted in, no main character (${waiting.length}): ${names}`;
  }
  // An opt-out guild chases nobody, even for an event it doesn't count people in for (a
  // dungeon): no list was made, so saying everyone answered would be wrong.
  if (!chases) return null;
  if (!waiting.length) return 'Everyone expected has answered.';
  const lateByMember = new Map((tick.usuallyLate ?? []).map((u) => [u.memberId, u.lateMinutes]));
  const names = waiting.map((m) => {
    const mins = lateByMember.get(m.memberId);
    return mins ? `${m.displayName} (usually ${mins}m late)` : m.displayName;
  });
  return `Not answered (${waiting.length}): ${names.join(', ')}`;
}

function formatAbsentLine(tick: TickEvent): string | null {
  const away = tick.away ?? [];
  if (!away.length) return null;
  const names = away.map((a) => (a.reason ? `${a.displayName} (${a.reason})` : a.displayName));
  return `Absent (${away.length}): ${names.join(', ')}`;
}

export function renderDigest(
  tick: TickEvent,
  members: TickMember[],
  waiting: TickMember[],
  labels: Map<string, NoteLabel> | null = null,
  /**
   * `optOut`: the raid takes attendance opt-out, so the digest lists nobody as not answered.
   * `chases`: false in an opt-out guild, which never chases answers, so there's no waiting line.
   */
  { optOut = false, chases = true }: { optOut?: boolean; chases?: boolean } = {},
): MessageData {
  const comp = compFor(tick, members);
  const waitingLine = formatWaitingLine(tick, waiting, optOut, chases);
  const absentLine = formatAbsentLine(tick);
  const label = (s: Signup) => labels?.get(s.id);
  const flagged = tick.signups.filter((s) => s.note && label(s)?.needsOfficer);
  const swaps = tick.signups.filter(
    (s) => s.note && !label(s)?.needsOfficer && label(s)?.kind === 'swap',
  );
  const lifted = new Set([...flagged, ...swaps].map((s) => s.id));
  const listed = (title: string, people: Signup[]) =>
    people.length
      ? `${title} (${people.length}): ${people.map((s) => `${s.characterName} (${s.note})`).join(', ')}`
      : null;
  const withReasons = (status: Signup['status'], title: string) => {
    const people = tick.signups.filter((s) => s.status === status);
    if (!people.length) return null;
    const names = people.map((s) => {
      const mins = status === 'late' && s.lateMinutes ? ` ${s.lateMinutes}m` : '';
      const note = s.note && !lifted.has(s.id) ? ` (${s.note})` : '';
      return `${s.characterName}${mins}${note}`;
    });
    return `${title} (${people.length}): ${names.join(', ')}`;
  };
  const queued = tick.signups.filter((s) => s.queued).length;
  return {
    content: [
      `**${eventTitle(tick.event)}** ${when(tick.event.startsAt)}`,
      `${countOf(comp.counts.confirmed, tick.event)} confirmed · ${roleCounters(tick.signups)}` +
        `${queued ? ` · ${queued} queued` : ''}`,
      digestGapLine(comp, tick.signups),
      listed('**Needs an officer**', flagged),
      listed('Offers to swap', swaps),
      withReasons('late', 'Late'),
      withReasons('tentative', 'Tentative'),
      withReasons('bench', 'Bench'),
      waitingLine,
      absentLine,
    ]
      .filter((line): line is string => line !== null)
      .join('\n')
      .slice(0, MAX_CONTENT),
    allowed_mentions: { parse: [] },
  };
}

/**
 * Who's in and who's on Standby, using `compFor` (`goingOnly: true`): leader-rostered players get
 * top priority (100), leader-benched and Standby players stay on Standby, and `pending` going
 * signups fill remaining seats by comp and rank.
 */
export function finalRoster(
  tick: TickEvent,
  members: TickMember[],
): { going: Signup[]; bench: Signup[] } {
  const rostered = tick.signups.filter((s) => s.roster === 'rostered' && s.status !== 'declined');
  const approved = tick.event.rosterApprovedAt !== null;
  const fullByRoster = tick.event.size !== null && rostered.length >= tick.event.size;
  // Once leaders approved the roster (with materialized rostered seats), explicitly filled or
  // exceeded the cap, or rostered everyone going, keep every non-declined rostered seat even if it
  // exceeds event.size so shrinking a raid never silently unseats anyone.
  if (hasRosterDecision(tick.event, tick.signups)) {
    return {
      going: rostered,
      bench: tick.signups.filter(
        (s) =>
          s.roster === 'benched' ||
          (s.roster === 'pending' && s.status === 'bench') ||
          ((approved || fullByRoster) && s.roster === 'pending' && GOING.has(s.status)),
      ),
    };
  }
  const comp = compFor(tick, members);
  const byId = new Map(tick.signups.map((s) => [s.id, s]));
  const pick = (ids: string[]) => ids.map((id) => byId.get(id)).filter((s): s is Signup => !!s);
  return {
    going: pick(comp.selected.map((d) => d.signup.id)),
    bench: pick(comp.bench.map((d) => d.signup.id)),
  };
}

/**
 * Going and Standby for the public signup card and private replies: a sign-up has no cap until an
 * officer reviews and approves the roster. Before `finalRoster`'s real decision applies (an
 * officer has rostered, approved, or filled the raid), nobody sits out for capacity alone here —
 * only a self-selected Standby (`status: 'bench'`) or an explicit leader bench
 * (`roster: 'benched'`) does. Once a real decision applies, this matches `finalRoster` exactly
 * (2026-11-27, reversing signup-improvements row 23's capacity-based card Standby).
 */
export function visibleRoster(
  tick: TickEvent,
  members: TickMember[],
): { going: Signup[]; bench: Signup[] } {
  if (hasRosterDecision(tick.event, tick.signups)) return finalRoster(tick, members);
  const bench = tick.signups.filter(
    (s) => s.roster === 'benched' || (s.roster === 'pending' && s.status === 'bench'),
  );
  const benchIds = new Set(bench.map((s) => s.id));
  const going = tick.signups.filter((s) => GOING.has(s.status) && !benchIds.has(s.id));
  return { going, bench };
}

/**
 * Going signups (`accepted` / `late`) that `finalRoster` placed on Standby before officer
 * approval. Excludes voluntary Standby (`status: 'bench'`) and leader-benched (`roster: 'benched'`).
 */
export function recommendedSitsFromBench(
  event: Pick<RaidEvent, 'rosterApprovedAt'>,
  bench: readonly Signup[],
): Signup[] {
  if (event.rosterApprovedAt !== null) return [];
  return bench.filter((s) => s.roster === 'pending' && GOING.has(s.status));
}

/**
 * Leads-channel notice at the roster due time when an unapproved event has more Going than seats:
 * the public final roster is held until an officer reviews and approves the recommendation.
 */
export function renderOvercapApprovalNotice(tick: TickEvent, members: TickMember[]): MessageData {
  const { bench } = finalRoster(tick, members);
  const recSit = recommendedSitsFromBench(tick.event, bench);
  const goingTotal = competingGoingSignups(tick.signups).length;
  const sitNames = recSit.map((s) => `**${s.characterName}**`).join(', ');
  const sitLine = sitNames ? ` Recommended to sit: ${sitNames}.` : '';
  return {
    content: (
      `**${eventTitle(tick.event)}** locked with **${goingTotal} going** for **${tick.event.size} seats**. ` +
      `The public final roster is held so no one is sat without officer approval.${sitLine} ` +
      'Review the party draft and click **Approve and post**, or adjust in the quarters.'
    ).slice(0, MAX_CONTENT),
    allowed_mentions: { parse: [] },
  };
}

/**
 * Leads-channel notice when a raid reaches its lock time with no approved roster. The bot leaves
 * signups open and posts nothing final until a raid leader or officer approves the party draft.
 */
export function renderApprovalHoldNotice(tick: TickEvent, members: TickMember[]): MessageData {
  const { event } = tick;
  const { going, bench } = finalRoster(tick, members);
  const seated = Math.max(rosteredSignups(tick.signups).length, going.length);
  let next = '';
  if (event.size !== null && seated > event.size) {
    const over = seated - event.size;
    next = ` ${seated} are seated for ${event.size} seats, so move ${over} to Standby first.`;
  } else {
    const sits = recommendedSitsFromBench(event, bench).map((s) => `**${s.characterName}**`);
    if (sits.length) next = ` Recommended to sit: ${sits.join(', ')}.`;
  }
  return {
    content: (
      `**${eventTitle(event)}** is at its lock time without an approved roster. Signups stay open ` +
      'and nothing goes out to the raid until a raid leader or officer clicks **Approve and post** ' +
      `on the party draft.${next}`
    ).slice(0, MAX_CONTENT),
    allowed_mentions: { parse: [] },
  };
}

/** "restoration" → "Restoration", "feral-tank" → "Feral (tank)". */
function specWords(spec: string): string {
  const name = spec
    .replace(/-tank$/, '')
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
  return spec.endsWith('-tank') ? `${name} (tank)` : name;
}

/**
 * Ops-channel notice when a seated player's own spec change took them off the roster (#412):
 * who, from and to which spec, the group they left, and that they're back in Unassigned.
 */
export function renderSpecUnseatNotice(tick: TickEvent, signup: Signup): MessageData {
  const change = signup.specUnseat;
  const from = change ? specWords(change.from) : 'their spec';
  const to = specWords(change?.to ?? signup.spec);
  const left = change?.group ? ` (was in Group ${change.group})` : '';
  return {
    content: (
      `**${signup.characterName}** changed their spec from ${from} to ${to} for ` +
      `**${eventTitle(tick.event)}**, ${when(tick.event.startsAt)}, and is off the roster${left}. ` +
      "They're back in Unassigned until a raid leader places them again."
    ).slice(0, MAX_CONTENT),
    allowed_mentions: { parse: [] },
  };
}

/**
 * Signup-channel notice when a raid's type changed, converted, or split (#418): what it is now,
 * for everyone in the channel, with no pings.
 */
export function renderRaidTypeChangeNotice(tick: TickEvent): MessageData {
  const change = tick.event.raidTypeChange ?? {
    name: tick.event.instance,
    size: tick.event.size ?? 0,
    raidsCount: 1,
  };
  const what =
    change.raidsCount > 1
      ? `split into ${change.raidsCount} × ${change.name}, ${change.size}-player`
      : `now ${change.name}, ${change.size}-player`;
  return {
    content: `**${eventTitle(tick.event)}** is ${what}.`.slice(0, MAX_CONTENT),
    allowed_mentions: { parse: [] },
  };
}

/**
 * Leads-channel notice at the roster due time when seated players exceed `event.size`:
 * the public final roster is held until seated count fits the cap.
 */
export function renderOvercommittedNotice(tick: TickEvent, members: TickMember[]): MessageData {
  const explicitSeated = rosteredSignups(tick.signups).length;
  const seated = Math.max(explicitSeated, finalRoster(tick, members).going.length);
  const overGroups = overSizeGroups(tick.signups);
  const reasons: string[] = [];
  if (tick.event.size !== null && seated > tick.event.size) {
    const over = seated - tick.event.size;
    const word = over === 1 ? 'player' : 'players';
    reasons.push(
      `${over} seated ${word} ${over === 1 ? 'is' : 'are'} moved to Standby (or the event size is increased)`,
    );
  }
  if (overGroups.length > 0) {
    reasons.push(
      `every party group has ${PARTY_SIZE} or fewer (${describeOverSizeGroups(overGroups)})`,
    );
  }
  const size = tick.event.size ?? seated;
  return {
    content: (
      `**${eventTitle(tick.event)}** locked with **${seated} seated** for **${size} seats**. ` +
      `The public final roster is held until ${reasons.join(', and ') || 'the roster fits'}.`
    ).slice(0, MAX_CONTENT),
    allowed_mentions: { parse: [] },
  };
}

/**
 * Why a bench signup sits out: they answered Standby (or were put on Standby by rank), or the
 * leader / comp benched them. Keeps v1 bridge-format names (`standby` | `benched`).
 */
export function benchReason(s: Signup): BenchReason {
  if (s.status === 'bench') return 'standby';
  return 'benched';
}

/** One spelling per person: Gargul may write "First-Last" for the character "First Last". */
const nameKey = (name: string) => name.trim().toLowerCase().replaceAll('-', ' ');
const seconds = (ms: number) => Math.floor(ms / 1000);

/** The names an import accepts (bridge-format's `unitName`): one it doesn't would fail the string. */
const isUnitName = (name: string) => name.length >= 2 && name.length <= 48;

/**
 * Everyone's BIS wins this tier, not only the raid's: someone who never signed up may be brought
 * in. The raid's own characters come first, so they are the last a full list would lose.
 */
function importedBis(bis: TickBisSlots | null, raiders: readonly Signup[]) {
  if (!bis) return {};
  type Wins = TickBisSlots['wins'];
  const used = new Map<string, { name: string; wins: Wins }>(
    raiders.map(({ characterName: name }) => [nameKey(name), { name, wins: [] }]),
  );
  for (const win of bis.wins) {
    const key = nameKey(win.name);
    const raider = used.get(key) ?? { name: win.name.trim(), wins: [] };
    raider.wins.push(win);
    used.set(key, raider);
  }
  return {
    bis: {
      tierStartsAt: seconds(bis.tierStartsAt),
      used: [...used.values()]
        .filter(({ name, wins }) => wins.length > 0 && isUnitName(name))
        .slice(0, BIS_RAIDERS_MAX)
        .map(({ name, wins }) => ({
          name,
          wins: wins
            .slice(-BIS_WINS_MAX)
            .map(({ slot, itemId, at }) => ({ slot, itemId, at: seconds(at) })),
        })),
      corrected: bis.corrected
        .slice(-BIS_CORRECTED_MAX)
        .map(({ itemId, at }) => ({ itemId, at: seconds(at) })),
    },
  };
}

/**
 * The addon import string (libs/bridge-format) for a raid, or for one sub-raid (#418): who goes
 * by the comp, with their groups renumbered from 1 within that sub-raid, and the bench the leader
 * can fill in from (shared across sub-raids: Standby isn't assigned to one yet). Shared by the
 * officer-channel post and `addon-import-get`, so both give the same string. `withBench: false`
 * leaves the bench out, for a post that would otherwise be too long. `bis` adds who in
 * the guild has used which gear slots with a BIS win this tier.
 */
export function buildImportString(
  tick: TickEvent,
  members: TickMember[],
  guildId: string,
  now: number,
  {
    withBench = true,
    subRaid = null,
    bis = null,
  }: { withBench?: boolean; subRaid?: number | null; bis?: TickBisSlots | null } = {},
): { characters: number; encoded: ReturnType<typeof encodeBridge> } {
  const { going: allGoing, bench } = finalRoster(tick, members);
  const { subRaidCount } = tick.event;
  const going =
    subRaid !== null && subRaidCount
      ? signupsInSubRaid(allGoing, tick.event.size ?? 0, subRaidCount, subRaid)
      : allGoing;
  const groups = new Map<number, string[]>();
  for (const s of going) {
    if (s.group === null) continue;
    const g =
      subRaid !== null && subRaidCount
        ? localGroupOf(s.group, tick.event.size ?? 0, subRaidCount)
        : s.group;
    groups.set(g, [...(groups.get(g) ?? []), s.characterId]);
  }
  const title =
    subRaid !== null && subRaidCount
      ? `${tick.event.name} (${subRaidTitle(tick.event, subRaid)})`
      : tick.event.name;
  // In pick order; past the cap, the last ones are left out rather than failing the import.
  const listedBench = withBench ? bench.slice(0, BENCH_MAX) : [];
  const encoded = encodeBridge({
    v: 1,
    kind: 'raid-import',
    guildId,
    generatedAt: Math.floor(now / 1000),
    raid: {
      eventId: tick.event.id,
      title,
      startsAt: Math.floor(tick.event.startsAt / 1000),
    },
    // The roster plays a leader's roster spec and role when set (#411).
    roster: going.map((s) => ({
      characterId: s.characterId,
      name: s.characterName,
      class: s.class,
      spec: rosterSpecOf(s),
      role: rosterRoleOf(s),
    })),
    bench: listedBench.map((s) => ({
      characterId: s.characterId,
      name: s.characterName,
      class: s.class,
      spec: s.spec,
      role: s.role,
      reason: benchReason(s),
    })),
    groups: [...groups].map(([group, characterIds]) => ({ group, characterIds })),
    // Loot methods arrive with the loot module (Phase 2); until then the addon leaves loot alone.
    loot: {
      methodId: tick.event.lootMethodId ?? 'unset',
      methodVersion: 1,
      configVersion: tick.event.configVersion,
      mode: 'group',
    },
    candidates: [],
    ...importedBis(bis, [...going, ...listedBench]),
  });
  return { characters: going.length, encoded };
}

/** "Barrow Deeps, Raid 1 of 2": which raid an import post is for. */
const importLabel = (tick: TickEvent, subRaid: number | null) =>
  subRaid !== null && tick.event.subRaidCount
    ? `**${tick.event.name}**, ${subRaidTitle(tick.event, subRaid)}`
    : `**${tick.event.name}**`;

/**
 * The addon import string as a text file on the officer-channel message, always whole: the bench
 * and everyone's BIS wins rarely fit in a message. Null when the string can't be built.
 */
export function renderImportFile(
  tick: TickEvent,
  members: TickMember[],
  guildId: string,
  now: number,
  subRaid: number | null = null,
  bis: TickBisSlots | null = null,
): MessageData | null {
  const { characters, encoded } = buildImportString(tick, members, guildId, now, { subRaid, bis });
  if (!encoded.ok) return null;
  return {
    content:
      `Addon import for ${importLabel(tick, subRaid)} (${characters} characters). ` +
      'Open the file, copy all of it, and paste it into the Vintage addon.',
    files: [
      {
        name: `addon-import${subRaid === null ? '' : `-raid-${subRaid}`}.txt`,
        text: encoded.value,
      },
    ],
    allowed_mentions: { parse: [] },
  };
}

/**
 * The addon import string in the message's text, for a channel where the bot may not attach files:
 * trimmed to fit one message. `renderImportFile` is the usual post.
 */
export function renderImportString(
  tick: TickEvent,
  members: TickMember[],
  guildId: string,
  now: number,
  subRaid: number | null = null,
  bis: TickBisSlots | null = null,
): MessageData {
  const { characters, encoded } = buildImportString(tick, members, guildId, now, { subRaid, bis });
  const header = `Addon import for ${importLabel(tick, subRaid)} (${characters} characters). Paste it into the Vintage addon:`;
  if (!encoded.ok) {
    return {
      content: `${header}\nCould not build it: ${encoded.error.message}`,
      allowed_mentions: { parse: [] },
    };
  }
  const block = (text: string) => `\n\`\`\`\n${text}\n\`\`\``;
  const content = header + block(encoded.value);
  if (content.length <= MAX_CONTENT) return { content, allowed_mentions: { parse: [] } };
  // The bench goes first, then the BIS wins: a string without them still forms the raid.
  const leaner = [
    { bis, note: "The bench is left out to fit; the website's import string has it." },
    ...(bis
      ? [
          {
            bis: null,
            note: "The bench and earlier BIS wins are left out to fit; the website's import string has them.",
          },
        ]
      : []),
  ];
  for (const { bis: kept, note } of leaner) {
    const lean = buildImportString(tick, members, guildId, now, {
      withBench: false,
      subRaid,
      bis: kept,
    }).encoded;
    if (!lean.ok) continue;
    const leanContent = `${header}${block(lean.value)}\n${note}`;
    if (leanContent.length <= MAX_CONTENT) {
      return { content: leanContent, allowed_mentions: { parse: [] } };
    }
  }
  return {
    content: `${header}\nIt is too long for one message (${encoded.value.length} characters); use the website export.`,
    allowed_mentions: { parse: [] },
  };
}

export function renderFailure(tick: TickEvent, rule: string, error: string): MessageData {
  return {
    content:
      `Coordinator could not do \`${rule}\` for **${tick.event.name}** (${when(tick.event.startsAt)}): ${error}`.slice(
        0,
        MAX_CONTENT,
      ),
    allowed_mentions: { parse: [] },
  };
}

/** Ops-channel alert for a coordinator step that isn't tied to a TickEvent (e.g. materialize, raid-night). */
export function renderStepFailure(step: string, error: string, subject?: string): MessageData {
  const target = subject ? ` for ${subject}` : '';
  return {
    content: `Coordinator could not do \`${step}\`${target}: ${error}`.slice(0, MAX_CONTENT),
    allowed_mentions: { parse: [] },
  };
}
