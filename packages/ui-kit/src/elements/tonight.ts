import {
  attr,
  css,
  type ExecutionContext,
  FASTElement,
  html,
  observable,
  repeat,
  volatile,
  when,
} from '@lushly-dev/fast-element';
import { command, failure, success } from '@lushly-dev/fast-element/command.js';
import {
  classLabel,
  classSpecs,
  isWowClass,
  PROFESSION_ICONS,
  type SpellTooltip,
  spellIconUrl,
  spellTooltip,
} from '@vintage/wow-data';
import { getCommandClient } from '../client';
import { flavorClasses, gameFlavor } from '../flavor';
import { roleLabel, titleCase } from '../labels';
import type { RaidTypePicked } from './raid-type-select';
import './raid-type-select';
import { brand } from '../brand';
import { describeError, type ElementResult, toElementResult } from '../result';

/** The raid the Tonight view is about: the slice of `raid-get` / `raid-list` it shows. */
export interface TonightRaid {
  id: string;
  name: string;
  /** Epoch ms. */
  startsAt: number;
  /** Null for an open event (kind `other` with no cap). */
  size: number | null;
  status: string;
  /** Epoch ms when drafted parties were approved, or null while unapproved. */
  rosterApprovedAt?: number | null;
  /** The raid type (#418) this raid is linked to, from raid-type-list; null for none. */
  raidTypeId?: string | null;
  /** Split into this many sub-raids (#418, 2 or 4); null or absent for one raid. */
  subRaidCount?: number | null;
  /** Who leads each sub-raid (#418); null or absent for none assigned. */
  subRaidLeaders?: { subRaid: number; memberId: string }[] | null;
  /** True for a night of several raids: its split comes from them, not the Split buttons. */
  splitByParts?: boolean;
  /** True when that night also runs a raid with everyone together, so it needs a whole import. */
  runsWhole?: boolean;
}

/** One signup as the Tonight view shows it: the slice of `signup-list`. */
export interface TonightSignup {
  id: string;
  characterName: string;
  class: string;
  spec: string;
  role: string;
  status: string;
  queued: boolean;
  note: string | null;
  roster: string;
  group: number | null;
  /** The signed-up character. */
  characterId?: string;
  /** Other roles the member said this character can play, as of when they signed up. */
  alsoRoles?: string[];
  /**
   * The roles the character's roster entry lists now (its role, then also plays), so a roster
   * edit after they signed up still reaches the spec picker. Absent when the page doesn't know.
   */
  rosterRoles?: string[];
  /**
   * What the player signed up as, when a leader plays them as another spec for this raid's
   * roster (`roster-spec`, #411). Then `spec` and `role` are the roster's; absent when unchanged.
   */
  signedUpSpec?: string;
  signedUpRole?: string;
  /** The member, and who last changed the signup and when: for the change notice (#412). */
  memberId?: string;
  updatedBy?: string | null;
  updatedAt?: number;
  lateMinutes?: number | null;
}

/** One member among the expected ranks who hasn't answered yet, from `coordinator-status`. */
export interface TonightWaiting {
  memberId: string;
  displayName: string;
  /** Their main character, for the class/role badge and to drag-seat them; null with none on file. */
  characterId: string | null;
  class: string | null;
  role: string | null;
}

/** Tank, healer, or DPS: the icon a chip shows. Melee and ranged share one; the spec says which. */
const roleKind = (role: string): 'tank' | 'healer' | 'dps' =>
  role === 'tank' || role === 'healer' ? role : 'dps';

/** The site game's spec → role table for a class, keyed by plain strings for the board's loose types. */
const classSpecsOf = (cls: string): Readonly<Record<string, string>> | undefined =>
  isWowClass(cls) ? classSpecs(cls, gameFlavor()) : undefined;

/**
 * The specs a chip can switch to for this raid's roster (#411), in the class's order: the spec
 * they signed up as, and their class's specs for the other roles they can play. Those are the
 * role they signed up as and the roles on their signup and their roster entry, less the one
 * their own spec plays (a mage has nothing to switch to). Each spec plays its own role. The
 * signup itself never changes.
 */
const specChoices = (s: TonightSignup): string[] => {
  const specs = classSpecsOf(s.class);
  const own = s.signedUpSpec ?? s.spec;
  if (!specs?.[own]) return [s.spec];
  const others = new Set([
    s.signedUpRole ?? s.role,
    ...(s.alsoRoles ?? []),
    ...(s.rosterRoles ?? []),
  ]);
  others.delete(specs[own]);
  return Object.keys(specs).filter((spec) => spec === own || others.has(specs[spec] ?? ''));
};

/** Whether the chip plays this spec in the role the spec plays. */
const playsSpec = (s: TonightSignup, spec: string): boolean =>
  s.spec === spec && s.role === specRole(s, spec);

/**
 * Whether the chip's ▾ has anything to switch to: another spec, or their own spec in its own
 * role when they're down for one it doesn't play (a Restoration Shaman signed up as DPS).
 */
const canSwitchSpec = (s: TonightSignup): boolean =>
  specChoices(s).some((spec) => !playsSpec(s, spec));

/**
 * What they signed up as, for the 🔄 note: the spec, or the spec and role when the roster plays
 * the same spec in another role ("Restoration Melee").
 */
const signedUpAs = (s: TonightSignup): string => {
  const spec = s.signedUpSpec ?? s.spec;
  return spec === s.spec
    ? `${specLabel(spec)} ${roleLabel(s.signedUpRole ?? s.role)}`
    : specLabel(spec);
};

/** The role a spec plays for a class, or the chip's own role when unknown. */
const specRole = (s: TonightSignup, spec: string): string =>
  classSpecsOf(s.class)?.[spec] ?? s.role;

/** "Restoration", "Feral (tank)": a spec as the picker and chip show it. */
const specLabel = (spec: string): string =>
  spec.endsWith('-tank') ? `${titleCase(spec.replace(/-tank$/, ''))} (tank)` : titleCase(spec);

const ROLE_ICONS = {
  tank: html`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 4 5v6c0 5.2 3.4 9.4 8 11 4.6-1.6 8-5.8 8-11V5l-8-3z"/></svg>`,
  healer: html`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 3h5v6.5H21v5h-6.5V21h-5v-6.5H3v-5h6.5z"/></svg>`,
  dps: html`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 2h4v4l-9 9-4-4zM5 11.5 6.5 10l7.5 7.5-1.5 1.5zM7.5 15 9 16.5l-4 4 .5.5L4 22.5l-2-2L3.5 19l.5.5z"/></svg>`,
};

/** A bell, for the waiting card's Remind button: a compact stand-in for its text label. */
const REMIND_ICON = html`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22c1.1 0 2-.9 2-2h-4c0 1.1.9 2 2 2zm6-6v-5c0-3.07-1.64-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5S10.5 3.17 10.5 4v.68C7.63 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z"/></svg>`;

/** Seats in a party group; a leader may go past it mid-swap, but approving waits (#410). */
const PARTY_SEATS = 5;

/** One Group 1..N column of the board, or the Unassigned / Standby lane. */
interface GroupLane {
  kind: 'unassigned' | 'group' | 'standby';
  /** The group number for a `'group'` lane; `null` for Unassigned / Standby. */
  group: number | null;
  label: string;
  rows: TonightSignup[];
  /** Empty seats drawn as drop slots: `5 - rows` for a group, 0 for the other lanes. */
  open: number[];
  /** A group holding more than 5 mid-swap (#410): drawn red, and approving waits for it. */
  over: boolean;
  /** Party-only buffs someone seated in this group can give it; empty outside groups. */
  party: PartyCluster[];
}

/**
 * One buff in a group header, or the buffs that share a slot there (a Paladin's auras): `runs`
 * of them can run at once, one per provider. `runs` is null when every one of them can.
 */
interface PartyCluster {
  key: string;
  label: string;
  buffs: BuffRow[];
  runs: number | null;
}

/** The status word worth showing on a chip: anything but a plain "going". */
const chipAnswer = (s: TonightSignup) =>
  s.status === 'accepted' && !s.queued
    ? ''
    : `${ANSWER_WORDS[s.status] ?? s.status}${s.queued ? ' · queued' : ''}`;

/** Identifies a lane for the `.drag-over` highlight, stable across re-renders. */
const laneKey = (l: Pick<GroupLane, 'kind' | 'group'>) => `${l.kind}${l.group ?? ''}`;

/** Pixels a press must move before it's a drag, so a click on a chip stays a click. */
const DRAG_THRESHOLD = 5;

/** Marks a dragged id as a waiting (non-responder) chip rather than a signup's. */
const WAITING_PREFIX = 'waiting:';
const waitingDragId = (w: TonightWaiting) => `${WAITING_PREFIX}${w.memberId}`;

/** A leader can't re-send a manual reminder to the same person within this window. */
const REMINDER_COOLDOWN_MS = 10 * 60 * 1000;

/** A raid's role targets: split into melee and ranged, or one DPS count from before the split. */
export interface TonightTargets {
  tank: number;
  healer: number;
  melee?: number;
  ranged?: number;
  dps?: number;
}

/** One role on the Comp card: seated against its target, and how many going wait in Unassigned. */
interface CompRow {
  key: string;
  label: string;
  seated: number;
  target: number;
  waiting: number;
  /** `ok` at target, `short` when Unassigned can fill it, `gap` when it can't. */
  state: 'ok' | 'short' | 'gap';
}

/** A class or profession on the Comp card's strips: its icon and who seated has it. */
interface CompIcon {
  key: string;
  label: string;
  icon: string;
  names: string[];
  /** What hovering says when nobody seated has it. */
  none: string;
  /** Shown as missing with a warning, not just dimmed (no Enchanter to disenchant loot). */
  needed: boolean;
}

/** What hovering a class or profession says: who has it, or that nobody seated does. */
const compIconTitle = (c: CompIcon) =>
  c.names.length ? `${c.label}: ${c.names.join(', ')}` : c.none;

/** A class or profession icon on the Comp card, with how many seated have it in the corner. */
const compIcon = html<CompIcon>`<span
  class="comp-icon ${(c) => (c.names.length ? '' : c.needed ? 'needed' : 'none')}"
  role="listitem"
  title="${(c) => compIconTitle(c)}"
  aria-label="${(c) => compIconTitle(c)}"
><img src="${(c) => c.icon}" alt="" width="26" height="26" loading="lazy" /><b
  >${(c) => c.names.length || (c.needed ? '✗' : '0')}</b></span>`;

/** The professions the Comp card counts: Enchanting first, since a raid needs one to disenchant. */
const COMP_PROFESSIONS = ['Enchanting', 'Engineering', 'Alchemy', 'Herbalism', 'Mining'];

const GOING = new Set(['accepted', 'late']);

/**
 * One buff from comp-solver's `buffsFor(flavor)`. The board decides covered or missing from
 * who's seated.
 */
export interface TonightBuff {
  id: string;
  label: string;
  /** `'buff'`, `'debuff'`, or `'utility'` (comp-solver's `category`); unset reads as `'buff'`. */
  category?: string;
  /** `'raid'` (the Buffs card) or `'party'` (each group's header); unset reads as `'raid'`. */
  scope?: string;
  /** Entries sharing a slot compete for one provider each (`'aura'`: one per Paladin). */
  slot?: string;
  /** Who can supply it: a class, and a spec when only one spec can. */
  providers: { class: string; spec?: string }[];
  /** Providers needed; defaults to 1. */
  count?: number;
  /** Its spell in the site's game (wow-data's `spellTooltip`), for the icon and tooltip. */
  spellId?: number;
}

/** A buff as the board shows it: covered only by providers seated in a group, not signups. */
interface BuffRow extends TonightBuff {
  covered: boolean;
  spell: SpellTooltip | null;
  /** Who seated gives it: anyone in the raid for the Buffs card, the group for a header. */
  from: string[];
  /** Where it's shown (`raid`, or `g3` for Group 3's header), so tooltip ids stay unique. */
  where: string;
  /** Why it may not all run, for a buff sharing a slot: "One aura per Paladin, so 1 of these 3 can run." */
  note?: string;
}

interface BuffGroup {
  key: string;
  label: string;
  rows: BuffRow[];
}

const BUFF_CATEGORY_LABELS: Record<string, string> = {
  buff: 'Raid buffs',
  debuff: 'Debuffs',
  utility: 'Situational',
};
const BUFF_CATEGORY_ORDER = ['buff', 'debuff', 'utility'];

const buffState = (b: BuffRow) => (b.covered ? 'Covered' : 'Missing');
const isParty = (b: TonightBuff) => b.scope === 'party';

const provides = (s: TonightSignup, b: TonightBuff) =>
  b.providers.some((p) => p.class === s.class && (p.spec === undefined || p.spec === s.spec));

/** A buff with what seated `people` give: covered when enough of them can cast it. */
const buffRow = (b: TonightBuff, people: readonly TonightSignup[], where: string): BuffRow => {
  const from = people.filter((s) => provides(s, b)).map((s) => s.characterName);
  return {
    ...b,
    covered: from.length >= (b.count ?? 1),
    spell: (b.spellId && spellTooltip(b.spellId, gameFlavor())) || null,
    from,
    where,
  };
};

const tipId = (b: BuffRow) => `tip-${b.where}-${b.id}`;

/** How a slot reads in a group header and its tooltips. */
const SLOT_WORDS: Record<string, { label: string; one: string }> = {
  aura: { label: 'Paladin auras', one: 'One aura per Paladin' },
};

/**
 * A group's party buffs, with buffs that share a slot (a Paladin's three auras) drawn as one
 * cluster: with fewer providers than buffs, only `runs` of them can run at once.
 */
function partyClusters(
  buffs: readonly TonightBuff[],
  inGroup: readonly TonightSignup[],
  where: string,
): PartyCluster[] {
  const rows = buffs.map((b) => buffRow(b, inGroup, where)).filter((b) => b.covered);
  const clusters: PartyCluster[] = [];
  for (const row of rows) {
    if (!row.slot) {
      clusters.push({ key: row.id, label: row.spell?.name ?? row.label, buffs: [row], runs: null });
      continue;
    }
    if (clusters.some((c) => c.key === `slot-${row.slot}`)) continue;
    const slot = row.slot;
    const sharing = rows.filter((r) => r.slot === slot);
    const providers = inGroup.filter((s) => sharing.some((b) => provides(s, b))).length;
    const runs = providers < sharing.length ? providers : null;
    const words = SLOT_WORDS[slot] ?? { label: slot, one: 'One at a time per provider' };
    const note =
      runs === null ? undefined : `${words.one}, so ${runs} of these ${sharing.length} can run.`;
    clusters.push({
      key: `slot-${slot}`,
      label: words.label,
      buffs: sharing.map((b) => ({ ...b, note })),
      runs,
    });
  }
  return clusters;
}

/**
 * A buff's in-game icon with a ✓ or ✗ in its corner, and its max-rank tooltip from Wowhead on
 * hover or focus. The tooltip is the icon's next sibling, positioned by the icon row
 * (`.buff-icons`), so it spans the card or the group header under the icons.
 */
const buffIcon = html<BuffRow>`
  <span
    class="buff ${(b) => (b.covered ? 'covered' : 'missing')}"
    role="img"
    tabindex="0"
    aria-label="${(b) => `${b.spell?.name ?? b.label}: ${buffState(b)}`}"
    aria-describedby="${(b) => tipId(b)}"
  >
    ${when(
      (b) => Boolean(b.spell),
      html<BuffRow>`<img src="${(b) => spellIconUrl(b.spell?.icon ?? '')}" alt="" width="28" height="28" loading="lazy" />`,
    )}
    <span class="buff-mark" aria-hidden="true">${(b) => (b.covered ? '✓' : '✗')}</span>
  </span>
  <span class="buff-tip" role="tooltip" id="${(b) => tipId(b)}">
    <span class="tip-row">
      <strong>${(b) => b.spell?.name ?? b.label}</strong>
      <span>${(b) => (b.spell?.rank ? `Rank ${b.spell.rank}` : '')}</span>
    </span>
    ${repeat(
      (b) => b.spell?.rows ?? [],
      html<
        string[]
      >`<span class="tip-row">${repeat((r) => r, html<string>`<span>${(c) => c}</span>`)}</span>`,
    )}
    ${repeat((b) => b.spell?.needs ?? [], html<string>`<span>${(l) => l}</span>`)}
    <span class="tip-desc">${(b) => b.spell?.description ?? ''}</span>
    <span class="tip-from">${(b) => (b.from.length ? `From ${b.from.join(', ')}` : 'Not in the raid')}</span>
    ${when((b) => Boolean(b.note), html<BuffRow>`<span class="tip-from">${(b) => b.note}</span>`)}
  </span>
`;

/** A raid an export can be checked against: one from the last week or the next day. */
export interface TonightRecentRaid {
  id: string;
  name: string;
  /** Epoch ms. */
  startsAt: number;
  /** Split into this many sub-raids (#418); null or absent for one raid. */
  subRaidCount?: number | null;
}

/** What `raid-export-check` returns, as far as Tonight shows it (raids' ExportCheck). */
export interface TonightExportCheck {
  event: { id: string; name: string; startsAt: number; status: string } | null;
  otherGuild: boolean;
  exporter: string;
  addonVersion: string;
  snapshots: { at: number; label: string | null; present: number; online: number }[];
  attendees: {
    name: string;
    snapshots: number;
    characterId: string | null;
    matchedWithoutRealm?: boolean;
  }[];
  loot: {
    itemId: number;
    itemName: string | null;
    looter: string;
    count: number;
    source: string | null;
  }[];
  unknownNames: string[];
  absent: { characterId: string; characterName: string; status: string }[];
  declinedButSeen?: string[];
  standby?: { characterId: string; name: string; reason: string }[];
  bosses?: { name: string; attempts: number; kills: number; wipes: number }[];
  warnings?: { code: string; message: string }[];
}

/** A boss kill matched (or not) to the progress ledger in a `raid-export-record` preview. */
export interface TonightExportKill {
  name: string;
  raidId: string | null;
  bossId: string | null;
}

/** What `raid-export-record` did with one boss kill on the progress ledger. */
export interface TonightLedgerKill extends TonightExportKill {
  outcome: 'first' | 'again' | 'duplicate' | 'unmatched' | 'refused';
  detail: string | null;
}

/** The dryRun preview `raid-export-record` returns before confirmation. */
export interface TonightExportRecordPreview {
  event: { id: string; name: string; startsAt: number; status: string };
  unchanged: boolean;
  replaces?: { exporter: string; exportedAt: number; attended: number; drops: number } | null;
  completes?: boolean;
  attendance?: { name: string; snapshots: number; stoodBy?: boolean }[];
  drops?: { itemId: number; itemName: string | null; count: number; looter: string }[];
  kills?: TonightExportKill[];
  check?: TonightExportCheck;
}

/** What `raid-export-record` returns once confirmed (or when unchanged). */
export interface TonightExportRecorded {
  event: { id: string; name: string; startsAt: number; status: string };
  unchanged: boolean;
  record: {
    attended: number;
    drops: number;
    snapshots: number;
    exporter: string;
    bosses?: {
      killed: number;
      total: number | null;
      wipes: number;
      firstPullAt: number;
      lastEndAt: number;
    } | null;
  };
  ledger?: TonightLedgerKill[];
  warnings?: { code: string; message: string }[];
}

/** A destructive command's preview, waiting for the officer to confirm or keep. */
interface PendingRemoval {
  signupId: string;
  name: string;
  token: string;
  summary: string;
}

/** A `raid-export-record` preview, waiting for the officer to confirm or cancel. */
interface PendingExportRecord {
  exportString: string;
  eventId: string;
  token: string;
  preview: TonightExportRecordPreview;
  summary: string;
}

/** A leader candidate for a sub-raid picker (#418): everyone still playing, deduped by member. */
interface SubRaidLeaderOption {
  memberId: string;
  name: string;
  selected: boolean;
}

/** One sub-raid's leader picker, its options pre-marked with who's currently assigned (#418). */
interface SubRaidLeaderRow {
  subRaid: number;
  options: SubRaidLeaderOption[];
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Summarize a `raid-export-record` dryRun preview in plain officer-facing text. */
function recordPreviewSummary(preview: TonightExportRecordPreview): string {
  const attendance = preview.attendance ?? [];
  const stoodBy = attendance.filter((a) => a.stoodBy).length;
  const drops = preview.drops?.length ?? 0;
  const parts: string[] = [
    `${attendance.length} attended${stoodBy ? ` (${stoodBy} stood by)` : ''}, ${plural(drops, 'drop')}`,
  ];
  if (preview.replaces) parts.push('replaces the export recorded earlier');
  if (preview.completes) parts.push(`completes ${preview.event.name}`);
  const kills = preview.kills ?? [];
  const matched = kills.filter((k) => k.bossId !== null).length;
  const unmatched = kills.filter((k) => k.bossId === null).map((k) => k.name);
  if (matched) parts.push(`${plural(matched, 'kill')} for the progress ledger`);
  if (unmatched.length) {
    parts.push(`${plural(unmatched.length, 'kill')} matched no boss (${unmatched.join(', ')})`);
  }
  return parts.join(' · ');
}

/** Summarize recorded progress-ledger outcomes, or empty string when there were no kills. */
function ledgerOutcomeLine(ledger: TonightLedgerKill[]): string {
  if (!ledger.length) return '';
  const named = (outcome: TonightLedgerKill['outcome']) =>
    ledger.filter((k) => k.outcome === outcome).map((k) => k.name);
  const parts: string[] = [];
  const first = named('first');
  if (first.length) parts.push(`First kills: ${first.join(', ')}`);
  const again = named('again');
  if (again.length) parts.push(`Repeat kills: ${again.join(', ')}`);
  const unmatched = named('unmatched');
  if (unmatched.length) parts.push(`Matched no boss: ${unmatched.join(', ')}`);
  const refused = ledger.filter((k) => k.outcome === 'refused');
  if (refused.length) {
    parts.push(
      `Not recorded: ${refused.map((k) => `${k.name}${k.detail ? ` (${k.detail})` : ''}`).join(', ')}`,
    );
  }
  return parts.join(' · ');
}

const ANSWER_WORDS: Record<string, string> = {
  accepted: 'going',
  late: 'late',
  tentative: 'tentative',
  bench: 'bench',
  declined: 'declined',
};

/** "Going", "Late 15m", "Tentative": an answer in the change notice. */
const answerWords = (s: TonightSignup): string => {
  const word = ANSWER_WORDS[s.status] ?? s.status;
  const late = s.status === 'late' && s.lateMinutes ? ` ${s.lateMinutes}m` : '';
  return `${word.charAt(0).toUpperCase()}${word.slice(1)}${late}`;
};

/**
 * What changed in one signup, as the change notice says it (#412): "Isk: Going → Tentative",
 * "Isk: Enhancement → Elemental, off the roster". Empty when nothing a leader needs to see did.
 */
export function describeSignupChange(prev: TonightSignup, next: TonightSignup): string {
  const parts = [characterChange(prev, next), answerChange(prev, next), noteChange(prev, next)];
  const said = parts.filter(Boolean);
  if (said.length === 0) return '';
  const offRoster = prev.roster === 'rostered' && next.roster !== 'rostered';
  return `${prev.characterName}: ${said.join(', ')}${offRoster ? ', off the roster' : ''}`;
}

/** "now on Iskalt" for a character swap, or "Enhancement → Elemental" for their own spec. */
function characterChange(prev: TonightSignup, next: TonightSignup): string {
  if (prev.characterId !== next.characterId) return `now on ${next.characterName}`;
  const from = prev.signedUpSpec ?? prev.spec;
  const to = next.signedUpSpec ?? next.spec;
  return from === to ? '' : `${titleCase(from)} → ${titleCase(to)}`;
}

/** "Going → Tentative", or "Late 5m → Late 30m". */
function answerChange(prev: TonightSignup, next: TonightSignup): string {
  const from = answerWords(prev);
  const to = answerWords(next);
  return from === to ? '' : `${from} → ${to}`;
}

/** A new or changed note, quoted; a cleared note isn't news. */
function noteChange(prev: TonightSignup, next: TonightSignup): string {
  return next.note && next.note !== prev.note ? `note: “${next.note}”` : '';
}

/** The confirm line for a removal, from the server's preview of the signup it would delete. */
function removalSummary(s: Partial<TonightSignup> | undefined): string {
  const answer = s?.status ? (ANSWER_WORDS[s.status] ?? s.status) : '';
  const was = answer ? `Their ${answer}${s?.queued ? ', queued' : ''} signup` : 'The signup';
  return `${was} is deleted, not benched; they would have to sign up again. If they held a spot, the next in line moves up.`;
}

/** Signups that count toward tonight: everyone who hasn't declined. */
const playing = (s: TonightSignup) => s.status !== 'declined';

/**
 * Party groups one sub-raid holds once `size` splits `subRaidCount` ways (5 to a group). Same math
 * as raids' `groupsPerSubRaid` (domain/sub-raids.ts); copied here because ui-kit doesn't depend on
 * the raids module.
 */
const groupsPerSubRaid = (size: number, subRaidCount: number) =>
  Math.ceil(size / PARTY_SEATS / subRaidCount);

const rosterLabel = (s: TonightSignup, maxGroup: number) =>
  s.roster === 'benched'
    ? 'Standby'
    : s.group !== null
      ? s.group > maxGroup
        ? `group ${s.group} (over size)`
        : `group ${s.group}`
      : s.queued
        ? 'queued'
        : 'unplaced';

/** In a signup row (inside the role repeat), the element itself. */
const host = (c: ExecutionContext) => c.parentContext.parent as VintageTonight;

const template = html<VintageTonight>`
  <section class="tonight" part="tonight" aria-labelledby="tonight-title">
    <header class="top" part="header">
      <div class="title">
        <span class="eyebrow">Tonight · ${(x) => x.startsLabel}</span>
        <h2 id="tonight-title">${(x) => x.raid?.name ?? (x.loading ? 'Loading tonight…' : 'No raid on the calendar')}</h2>
        <span class="counts">${(x) => x.countsLine}</span>
      </div>
      <div class="actions" part="actions">
        <span class="pill ${(x) => (x.locked ? 'locked' : 'open')}">${(x) => (x.locked ? 'locked' : 'signups open')}</span>
        ${when(
          (x) => x.raid?.rosterApprovedAt != null,
          html`<span class="pill open">parties approved</span>`,
        )}
        ${when(
          (x) => x.raid && x.raid.rosterApprovedAt == null,
          html`<span
            class="pill saved"
            title="Every move saves as you make it. Nothing goes to the signup channel until you approve."
          >saved, not posted</span>`,
        )}
        ${when(
          (x) => Boolean(x.raid),
          html<VintageTonight>`
            <button
              class="btn"
              title="Seat the best comp from who signed up, then fill the groups. Anyone you placed stays put."
              ?disabled="${(x) => !x.canAct}"
              @click="${(x) => x.generateGroups()}"
            >Generate groups</button>
          `,
        )}
        ${when(
          (x) => x.raid && x.raid.rosterApprovedAt == null,
          html<VintageTonight>`
            <button
              class="btn primary"
              title="${(x) => x.approvalOverLimitText}"
              ?disabled="${(x) => !x.canAct || x.approvalOverLimitText.length > 0}"
              @click="${(x) => x.approveRoster()}"
            >Approve and post</button>
          `,
        )}
        ${when(
          (x) => x.raid && x.raid.rosterApprovedAt == null,
          html<VintageTonight>`
            <button
              class="btn"
              aria-expanded="${(x) => String(x.convertOpen)}"
              ?disabled="${(x) => !x.canAct}"
              @click="${(x) => x.toggleConvert()}"
            >Convert raid type</button>
          `,
        )}
        ${when(
          (x) => x.raid && x.raid.rosterApprovedAt == null,
          html<VintageTonight>`
            <button
              class="btn"
              aria-expanded="${(x) => String(x.splitOpen)}"
              ?disabled="${(x) => !x.canAct}"
              @click="${(x) => x.toggleSplit()}"
            >${(x) => (x.raid?.subRaidCount ? 'Split raid' : 'Split into sub-raids')}</button>
          `,
        )}
        ${when(
          (x) => !x.raid?.subRaidCount || x.raid?.runsWhole,
          html<VintageTonight>`
            <button class="btn" ?disabled="${(x) => !x.canAct}" @click="${(x) => x.copyImport()}">
              Copy addon import
            </button>
          `,
        )}
        ${when(
          (x) => Boolean(x.raid?.subRaidCount),
          html<VintageTonight>`
            ${repeat(
              (x) => x.subRaidNumbers,
              html<number, VintageTonight>`
                <button
                  class="btn"
                  ?disabled="${(_, c) => !c.parent.canAct}"
                  @click="${(n, c) => c.parent.copyImport(n)}"
                >Copy import · Raid ${(n) => n}</button>
              `,
            )}
          `,
        )}
        <button
          class="btn"
          aria-expanded="${(x) => String(x.exportOpen)}"
          ?disabled="${(x) => x.busy}"
          @click="${(x) => x.toggleExport()}"
        >${(x) => (x.canRecord ? 'Check or record export' : 'Check an export')}</button>
      </div>
    </header>

    <p class="status ${(x) => x.statusKind}" part="status" role="status" aria-live="polite">${(x) => x.statusText}</p>
    ${when(
      (x) => Boolean(x.overSizeWarning),
      html<VintageTonight>`<p class="status error" part="over-size" role="alert">${(x) => x.overSizeWarning}</p>`,
    )}
    ${when(
      (x) => x.changeNotices.length > 0,
      html<VintageTonight>`
        <div class="changes" part="changes" role="alert">
          <p class="changes-head">Signups changed while you had this open</p>
          <ul>
            ${repeat((x) => x.changeNotices, html<string>`<li>${(line) => line}</li>`)}
          </ul>
          <button class="btn small" @click="${(x) => x.dismissChanges()}">Dismiss</button>
        </div>
      `,
    )}

    ${when(
      (x) => x.pending,
      html<VintageTonight>`
        <div class="confirm" part="confirm" role="alertdialog" aria-labelledby="confirm-text">
          <p id="confirm-text">
            Remove <b>${(x) => x.pending?.name}</b> from ${(x) => x.raid?.name}?
            <span>${(x) => x.pending?.summary}</span>
          </p>
          <button class="btn danger" @click="${(x) => x.confirmRemove()}">Remove</button>
          <button class="btn" @click="${(x) => x.cancelRemove()}">Keep</button>
        </div>
      `,
    )}

    ${when(
      (x) => x.importString,
      html<VintageTonight>`
        <label class="import" part="import">
          <span>Addon import · ${(x) => x.importNote}</span>
          <textarea readonly rows="3" @focus="${(_, c) => (c.event.target as HTMLTextAreaElement).select()}">${(x) => x.importString}</textarea>
        </label>
      `,
    )}

    ${when(
      (x) => x.convertOpen,
      html<VintageTonight>`
        <div class="export" part="convert">
          <vintage-raid-type-select
            label="Convert to"
            value="${(x) => x.raid?.raidTypeId ?? null}"
            @raid-type-picked="${(x, c) => x.pickConvertType((c.event as CustomEvent<RaidTypePicked>).detail)}"
          ></vintage-raid-type-select>
          <small>Signups keep their spot; anyone whose group no longer fits moves to Standby.</small>
        </div>
      `,
    )}

    ${when(
      (x) => x.splitOpen,
      html<VintageTonight>`
        <div class="export" part="split">
          ${when(
            (x) => !x.raid?.splitByParts,
            html<VintageTonight>`
              <div class="split-choices">
                <button
                  class="btn small"
                  ?disabled="${(x) => !x.canAct || x.raid?.subRaidCount === 2}"
                  @click="${(x) => x.splitRaid(2)}"
                >2 raids</button>
                <button
                  class="btn small"
                  ?disabled="${(x) => !x.canAct || x.raid?.subRaidCount === 4}"
                  @click="${(x) => x.splitRaid(4)}"
                >4 raids</button>
                <button
                  class="btn small"
                  ?disabled="${(x) => !x.canAct || !x.raid?.subRaidCount}"
                  @click="${(x) => x.splitRaid(null)}"
                >Un-split</button>
              </div>
            `,
          )}
          <small>${(x) =>
            x.raid?.splitByParts
              ? 'Its raids set the split. Change them from the calendar.'
              : 'Each sub-raid is run and recorded separately: its own leader, import string, and export.'}</small>
          ${repeat(
            (x) => x.subRaidLeaderRows,
            html<SubRaidLeaderRow, VintageTonight>`
              <label class="import">
                <span>Raid ${(row) => row.subRaid} leader</span>
                <select
                  ?disabled="${(_, c) => c.parent.busy}"
                  @change="${(row, c) =>
                    c.parent.setSubRaidLeader(
                      row.subRaid,
                      (c.event.target as HTMLSelectElement).value || null,
                    )}"
                >
                  <option value="" ?selected="${(row) => !row.options.some((o) => o.selected)}">No leader</option>
                  ${repeat(
                    (row) => row.options,
                    html<SubRaidLeaderOption>`<option
                      value="${(o) => o.memberId}"
                      ?selected="${(o) => o.selected}"
                    >${(o) => o.name}</option>`,
                  )}
                </select>
              </label>
            `,
          )}
        </div>
      `,
    )}

    ${when(
      (x) => x.exportOpen,
      html<VintageTonight>`
        <div class="export" part="export">
          <label class="import">
            <span>${(x) =>
              x.canRecord
                ? 'Raid export from the addon (starts with !VIN:). Check reads without saving; Record previews before saving.'
                : 'Raid export from the addon (starts with !VIN:). Nothing is saved.'}</span>
            <textarea
              rows="3"
              spellcheck="false"
              placeholder="!VIN:1!…"
              :value="${(x) => x.exportText}"
              @input="${(x, c) => x.setExportText((c.event.target as HTMLTextAreaElement).value)}"
            ></textarea>
          </label>
          <div class="export-actions">
            <label class="import">
              <span>Raid</span>
              <select
                ?disabled="${(x) => x.busy}"
                @change="${(x, c) => x.pickExportRaid((c.event.target as HTMLSelectElement).value)}"
              >
                ${repeat(
                  (x) => x.exportRaidOptions,
                  html<{ id: string; label: string }, VintageTonight>`
                    <option
                      value="${(o) => o.id}"
                      ?selected="${(o, c) => c.parent.exportRaidId === o.id}"
                    >${(o) => o.label}</option>
                  `,
                )}
              </select>
            </label>
            ${when(
              (x) => x.exportSubRaidNumbers.length > 0,
              html<VintageTonight>`
                <label class="import">
                  <span>Sub-raid</span>
                  <select
                    ?disabled="${(x) => x.busy}"
                    @change="${(x, c) =>
                      x.pickExportSubRaid(
                        Number((c.event.target as HTMLSelectElement).value) || null,
                      )}"
                  >
                    <option value="">Which sub-raid?</option>
                    ${repeat(
                      (x) => x.exportSubRaidNumbers,
                      html<number, VintageTonight>`
                        <option
                          value="${(n) => n}"
                          ?selected="${(n, c) => c.parent.exportSubRaid === n}"
                        >Raid ${(n) => n}</option>
                      `,
                    )}
                  </select>
                </label>
              `,
            )}
            <button
              class="btn primary"
              ?disabled="${(x) => x.busy || !x.exportText.trim()}"
              @click="${(x) => x.checkExport()}"
            >Check export</button>
            ${when(
              (x) => x.canRecord,
              html<VintageTonight>`
                <button
                  class="btn"
                  ?disabled="${(x) => x.busy || !x.exportText.trim()}"
                  @click="${(x) => x.recordExport()}"
                >Record export</button>
              `,
            )}
          </div>
          ${when(
            (x) => x.pendingRecord,
            html<VintageTonight>`
              <div class="confirm" part="export-confirm" role="alertdialog" aria-labelledby="record-confirm-text">
                <p id="record-confirm-text">
                  Record export for <b>${(x) => x.pendingRecord?.preview.event.name}</b>?
                  <span>${(x) => x.pendingRecord?.summary}</span>
                </p>
                <button class="btn primary" ?disabled="${(x) => x.busy}" @click="${(x) => x.confirmRecord()}">Record</button>
                <button class="btn" ?disabled="${(x) => x.busy}" @click="${(x) => x.cancelRecord()}">Cancel</button>
              </div>
            `,
          )}
          ${when(
            (x) => x.exportRecorded,
            html<VintageTonight>`
              <div class="card export-result" part="export-recorded">
                <span class="eyebrow">Recorded · ${(x) => x.exportRecorded?.event.name}</span>
                <p>${(x) => x.exportRecordedSummary}</p>
                ${when(
                  (x) => x.exportRecordedLedgerLine,
                  html<VintageTonight>`<p class="names"><b>Progress ledger</b> ${(x) => x.exportRecordedLedgerLine}</p>`,
                )}
                ${when(
                  (x) => !x.exportRecorded?.unchanged,
                  html<VintageTonight>`<p class="names">${() => brand().assistantName} posts the raid summary in Discord on the next tick.</p>`,
                )}
              </div>
            `,
          )}
          ${when(
            (x) => x.exportCheck,
            html<VintageTonight>`
              <div class="card export-result" part="export-result">
                <span class="eyebrow">${(x) => x.exportHeading}</span>
                <p>${(x) => x.exportSummary}</p>
                ${repeat(
                  (x) => x.exportCheck?.warnings ?? [],
                  html<{ message: string }>`<p class="warn" role="note">${(w) => w.message}</p>`,
                )}
                ${when(
                  (x) => x.exportBossesLine,
                  html<VintageTonight>`<p class="names"><b>Bosses</b> ${(x) => x.exportBossesLine}</p>`,
                )}
                <p class="names"><b>Snapshots</b> ${(x) => x.exportSnapshotsLine}</p>
                ${when(
                  (x) => (x.exportCheck?.attendees.length ?? 0) > 0,
                  html<VintageTonight>`<p class="names"><b>Seen</b> ${(x) => x.exportSeenLine}</p>`,
                )}
                ${when(
                  (x) => x.exportStandbyLine,
                  html<VintageTonight>`<p class="names"><b>Stood by</b> ${(x) => x.exportStandbyLine}</p>`,
                )}
                ${when(
                  (x) => x.exportCheck?.event && x.exportCheck.unknownNames.length,
                  html<VintageTonight>`<p class="names"><b>Not signed up</b> ${(x) => x.exportCheck?.unknownNames.join(', ')}</p>`,
                )}
                ${when(
                  (x) => x.exportCheck?.absent.length,
                  html<VintageTonight>`<p class="names"><b>Signed up but not seen</b> ${(x) => x.exportCheck?.absent.map((a) => a.characterName).join(', ')}</p>`,
                )}
                ${when(
                  (x) => x.exportCheck?.declinedButSeen?.length,
                  html<VintageTonight>`<p class="names"><b>Declined but came</b> ${(x) => x.exportCheck?.declinedButSeen?.join(', ')}</p>`,
                )}
                ${when(
                  (x) => x.exportLooseNames,
                  html<VintageTonight>`<p class="names"><b>Matched by name only</b> ${(x) => x.exportLooseNames}</p>`,
                )}
                ${when(
                  (x) => x.exportCheck?.loot.length,
                  html<VintageTonight>`<p class="names"><b>Loot</b> ${(x) => x.exportLootLine}</p>`,
                )}
              </div>
            `,
          )}
        </div>
      `,
    )}

    <div class="glance">
      <div class="card comp" part="comp">
        <span class="eyebrow">Comp · ${(x) => x.seatedLine}</span>
        ${when((x) => x.loading, html`<p class="muted">Checking…</p>`)}
        ${repeat(
          (x) => x.compRows,
          html<CompRow>`<div class="comp-row ${(r) => r.state}">
            <span>${(r) => r.label}</span>
            <span class="comp-bar" aria-hidden="true"><span
              style="width: ${(r) => Math.round(Math.min(1, r.target ? r.seated / r.target : 1) * 100)}%"
            ></span></span>
            <span class="comp-count">${(r) => `${r.seated}/${r.target}`}</span>
            <span class="comp-wait">${(r) =>
              r.state === 'ok' ? '' : r.waiting ? `+${r.waiting} waiting` : 'none waiting'}</span>
          </div>`,
        )}
        <div class="comp-icons" role="list" aria-label="Classes seated">${repeat(
          (x) => x.compClasses,
          compIcon,
        )}</div>
        ${when(
          (x) => Object.keys(x.professions).length > 0,
          html<VintageTonight>`
            <div class="comp-icons" role="list" aria-label="Professions seated">${repeat(
              (x) => x.compProfessions,
              compIcon,
            )}</div>
            ${when(
              (x) => x.professionsUnknown > 0,
              html<VintageTonight>`<p class="comp-note">No profession data for ${(x) => x.professionsUnknown} seated.</p>`,
            )}
          `,
        )}
      </div>
      <div class="card" part="waiting">
        ${when(
          (x) => x.postsLabel,
          html<VintageTonight>`
            <span class="eyebrow">Not posted yet</span>
            <p class="muted">${() => brand().assistantName} posts this signup on Discord ${(x) => x.postsLabel}. Raiders can still answer early on the website.</p>
          `,
        )}
        ${when(
          (x) => !x.postsLabel,
          html<VintageTonight>`
            <span class="eyebrow">Waiting on ${(x) => (x.loading ? '…' : x.waiting.length)}</span>
            ${when((x) => x.loading, html`<p class="muted">Checking…</p>`)}
            ${when(
              (x) => !x.loading && x.waiting.length === 0,
              html`<p class="ok">Everyone expected has answered.</p>`,
            )}
          `,
        )}
        <ul class="waiting-grid">
          ${repeat(
            (x) => x.waiting,
            html<TonightWaiting, VintageTonight>`
              <li
                class="chip waiting-chip ${(w) => (w.role ? roleKind(w.role) : 'unknown')} ${(w, c) => (c.parent.draggingId === waitingDragId(w) ? 'dragging' : '')}"
                style="border-inline-start-color: var(--color-class-${(w) => w.class ?? 'unknown'})"
                title="${(w) => (w.characterId ? `Drag to a group to sign up and seat ${w.displayName}` : `${w.displayName} has no character on file`)}"
                @pointerdown="${(w, c) => c.parent.onChipPointerDown(waitingDragId(w), c.event as PointerEvent)}"
                @pointermove="${(_, c) => c.parent.onChipPointerMove(c.event as PointerEvent)}"
                @pointerup="${(_, c) => c.parent.onChipPointerUp(c.event as PointerEvent)}"
                @pointercancel="${(_, c) => c.parent.onChipPointerUp(c.event as PointerEvent, true)}"
              >
                <span class="chip-top">
                  ${when(
                    (w) => Boolean(w.role),
                    html<TonightWaiting>`<span
                      class="role-icon ${(w) => roleKind(w.role ?? 'dps')}"
                      role="img"
                      title="${(w) => roleLabel(w.role ?? '')}"
                      aria-label="${(w) => roleLabel(w.role ?? '')}"
                    >${(w) => ROLE_ICONS[roleKind(w.role ?? 'dps')]}</span>`,
                  )}
                  <span class="who">
                    <b style="color: var(--color-class-${(w) => w.class ?? 'unknown'})">${(w) => w.displayName}</b>
                  </span>
                </span>
                <button
                  type="button"
                  class="icon-btn remind"
                  ?disabled="${(w, c) => !c.parent.canAct || c.parent.reminderCooling(w.memberId)}"
                  title="${(w, c) => c.parent.remindTitle(w.memberId)}"
                  aria-label="${(w, c) => c.parent.remindTitle(w.memberId)}"
                  @click="${(w, c) => c.parent.remindNow(w.memberId, w.displayName)}"
                >${REMIND_ICON}</button>
              </li>
            `,
          )}
        </ul>
      </div>
      <div class="card" part="buffs">
        <span class="eyebrow">Buffs</span>
        ${when((x) => x.loading, html`<p class="muted">Checking…</p>`)}
        ${when(
          (x) => !x.loading && x.buffs.length === 0,
          html`<p class="muted">Not a raid, or nothing in the catalog yet.</p>`,
        )}
        ${repeat(
          (x) => x.buffCategories,
          html<BuffGroup>`
            <div class="buff-group">
              <p class="buff-group-label">${(g) => g.label}</p>
              <div class="buff-icons">${repeat((g) => g.rows, buffIcon)}</div>
            </div>
          `,
        )}
      </div>
    </div>

    <div class="board" part="roster">
      ${repeat(
        (x) => x.boardLanes,
        html<GroupLane, VintageTonight>`
          <div
            class="lane ${(l) => l.kind} ${(l) => (l.over ? 'over' : '')} ${(l, c) => (c.parent.dragOverKey === laneKey(l) ? 'drag-over' : '')}"
            data-lane="${(l) => laneKey(l)}"
          >
            <div class="lane-head">
              <h3>${(l) => l.label} <span>${(l) => (l.kind === 'group' ? `${l.rows.length}/${PARTY_SEATS}` : l.rows.length)}</span></h3>
              ${when(
                (l) => l.party.length > 0,
                html<GroupLane>`<div class="buff-icons party" role="group" aria-label="${(l) => `${l.label} party buffs`}">${repeat(
                  (l) => l.party,
                  html<PartyCluster>`<span
                    class="cluster ${(p) => (p.runs === null ? '' : 'limited')}"
                    role="${(p) => (p.runs === null ? 'presentation' : 'group')}"
                    aria-label="${(p) => (p.runs === null ? '' : `${p.label}: ${p.runs} of ${p.buffs.length} can run`)}"
                  >${repeat((p) => p.buffs, buffIcon)}${when(
                    (p) => p.runs !== null,
                    html<PartyCluster>`<span class="runs" aria-hidden="true">${(p) => p.runs} of ${(p) => p.buffs.length}</span>`,
                  )}</span>`,
                )}</div>`,
              )}
            </div>
            <ul class="dropzone">
              ${repeat(
                (l: GroupLane) => l.rows,
                html<TonightSignup, GroupLane>`
                  <li
                    class="chip ${(s) => s.status} ${(s) => (s.roster === 'benched' ? 'benched' : '')} ${(s, c) => (host(c).draggingId === s.id ? 'dragging' : '')}"
                    style="border-inline-start-color: var(--color-class-${(s) => s.class})"
                    @pointerdown="${(s, c) => host(c).onChipPointerDown(s.id, c.event as PointerEvent)}"
                    @pointermove="${(_, c) => host(c).onChipPointerMove(c.event as PointerEvent)}"
                    @pointerup="${(_, c) => host(c).onChipPointerUp(c.event as PointerEvent)}"
                    @pointercancel="${(_, c) => host(c).onChipPointerUp(c.event as PointerEvent, true)}"
                  >
                    <span class="chip-top">
                      ${when(
                        (s) => canSwitchSpec(s),
                        html<TonightSignup, GroupLane>`<button
                          class="role-icon switchable ${(s) => roleKind(s.role)}"
                          title="${(s) => `${roleLabel(s.role)}: change spec for this raid`}"
                          aria-label="${(s) => `${roleLabel(s.role)}. Change spec for ${s.characterName}`}"
                          aria-expanded="${(s, c) => (host(c).roleMenuFor === s.id ? 'true' : 'false')}"
                          @click="${(s, c) => host(c).toggleRoleMenu(s.id)}"
                        >${(s) => ROLE_ICONS[roleKind(s.role)]}<span class="caret" aria-hidden="true">▾</span></button>`,
                      )}
                      ${when(
                        (s) => !canSwitchSpec(s),
                        html<TonightSignup>`<span
                          class="role-icon ${(s) => roleKind(s.role)}"
                          role="img"
                          title="${(s) => roleLabel(s.role)}"
                          aria-label="${(s) => roleLabel(s.role)}"
                        >${(s) => ROLE_ICONS[roleKind(s.role)]}</span>`,
                      )}
                      <span class="who">
                        <b style="color: var(--color-class-${(s) => s.class})">${(s) => s.characterName}</b>
                        <small>${(s) => specLabel(s.spec)}</small>
                        ${when(
                          (s) => Boolean(s.signedUpSpec),
                          html<TonightSignup>`<small
                            class="changed"
                            title="${(s) => `Signed up ${signedUpAs(s)}; the roster plays ${specLabel(s.spec)} ${roleLabel(s.role)}`}"
                          >🔄 signed up ${(s) => signedUpAs(s)}</small>`,
                        )}
                      </span>
                      <button
                        class="chip-menu"
                        aria-label="Group, bench, or remove ${(s) => s.characterName}"
                        aria-expanded="${(s, c) => (host(c).menuFor === s.id ? 'true' : 'false')}"
                        @click="${(s, c) => host(c).toggleMenu(s.id)}"
                      >⋯</button>
                    </span>
                    ${when(
                      (s, c) => host(c).roleMenuFor === s.id,
                      html<TonightSignup, GroupLane>`
                        <span
                          class="role-options"
                          role="group"
                          aria-label="${(s) => `Spec for ${s.characterName} this raid`}"
                          @click="${(s, c) => host(c).onRoleOptionClick(s.id, c.event)}"
                        >
                          ${repeat(
                            (s) => specChoices(s),
                            html<string, TonightSignup>`<button
                              class="role-option ${(sp, c) => roleKind(specRole(c.parent, sp))}"
                              data-spec="${(sp) => sp}"
                              aria-pressed="${(sp, c) => (playsSpec(c.parent, sp) ? 'true' : 'false')}"
                            >${(sp, c) => ROLE_ICONS[roleKind(specRole(c.parent, sp))]}<span>${(sp, c) => `${specLabel(sp)} · ${roleLabel(specRole(c.parent, sp))}`}</span></button>`,
                          )}
                        </span>
                      `,
                    )}
                    ${when((s) => Boolean(chipAnswer(s)), html<TonightSignup>`<span class="answer">${(s) => chipAnswer(s)}</span>`)}
                    ${when(
                      (s, c) =>
                        c.parent.kind === 'unassigned' &&
                        rosterLabel(s, host(c).maxGroup) !== 'unplaced',
                      html<
                        TonightSignup,
                        GroupLane
                      >`<span class="place">${(s, c) => rosterLabel(s, host(c).maxGroup)}</span>`,
                    )}
                    ${when((s) => Boolean(s.note), html<TonightSignup>`<span class="note">${(s) => s.note}</span>`)}
                    ${when(
                      (s, c) => host(c).menuFor === s.id,
                      html<TonightSignup, GroupLane>`
                        <span class="controls">
                          <select
                            aria-label="Group for ${(s) => s.characterName}"
                            ?disabled="${(_, c) => !host(c).canAct}"
                            @change="${(s, c) => {
                              const value = (c.event.target as HTMLSelectElement).value;
                              return host(c).move(s.id, value === '' ? null : Number(value));
                            }}"
                          >
                            <option value="" ?selected="${(s) => s.group === null}">Unassigned</option>
                            ${repeat(
                              (_, c) => host(c).groupOptions,
                              html<
                                { n: number; label: string },
                                TonightSignup
                              >`<option value="${(o) => o.n}" ?selected="${(o, c) => c.parent.group === o.n}">${(o) => o.label}</option>`,
                            )}
                          </select>
                          <button
                            class="btn small"
                            ?disabled="${(s, c) => !host(c).canAct || s.roster === 'benched'}"
                            @click="${(s, c) => host(c).bench(s.id)}"
                          >Bench</button>
                          <button
                            class="btn small danger"
                            title="Back to Unassigned; their signup stays as they answered"
                            ?disabled="${(s, c) => !host(c).canAct || (s.roster === 'pending' && s.group === null)}"
                            @click="${(s, c) => host(c).move(s.id, null)}"
                          >Remove from roster</button>
                        </span>
                      `,
                    )}
                  </li>
                `,
              )}
              ${repeat((l) => l.open, html`<li class="slot" aria-hidden="true"></li>`)}
              ${when((l) => l.kind !== 'group' && l.rows.length === 0, html`<li class="empty">—</li>`)}
            </ul>
          </div>
        `,
      )}
    </div>
    ${when(
      (x) => x.declined.length > 0,
      html<VintageTonight>`<p class="declined" part="declined">Declined: ${(x) => x.declined.map((s) => s.characterName).join(', ')}</p>`,
    )}
  </section>
`;

const styles = css`
  :host {
    display: block;
    color: var(--color-text-primary);
    font-family: var(--font-family-sans);
  }

  .tonight {
    display: grid;
    gap: var(--space-md);
  }

  .top {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: end;
    gap: var(--space-sm) var(--space-lg);
  }

  .title {
    display: grid;
    gap: 0.2rem;
  }

  .eyebrow {
    font-family: var(--font-family-mono);
    font-size: var(--font-size-xs);
    letter-spacing: var(--font-tracking-wide);
    text-transform: uppercase;
    color: var(--color-text-secondary);
  }

  h2 {
    margin: 0;
    font-family: var(--font-family-display);
    font-weight: var(--font-weight-heavy);
    font-size: clamp(1.8rem, 3.4vw, 2.6rem);
    line-height: 1.05;
    letter-spacing: var(--font-tracking-tight);
  }

  .counts {
    color: var(--color-text-secondary);
    font-size: var(--font-size-sm);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-xs);
  }

  .pill {
    font-family: var(--font-family-mono);
    font-size: var(--font-size-xs);
    letter-spacing: var(--font-tracking-wide);
    text-transform: uppercase;
    padding: 0.2rem 0.6rem;
    border-radius: 999px;
    border: var(--border-width-thin) solid var(--color-border-strong);
  }

  .pill.locked {
    color: var(--color-text-accent);
    border-color: color-mix(in srgb, var(--color-text-accent) 60%, transparent);
  }

  .pill.open {
    color: var(--color-accent-secondary);
    border-color: color-mix(in srgb, var(--color-accent-secondary) 60%, transparent);
  }

  .pill.saved {
    color: var(--color-text-secondary);
    border-color: var(--color-border-strong);
    cursor: help;
  }

  .btn {
    font: var(--font-weight-medium) var(--font-size-sm) var(--font-family-sans);
    padding: 0.5rem 0.9rem;
    border-radius: 0.35rem;
    border: var(--border-width-thin) solid var(--color-border-strong);
    background: var(--color-surface-raised);
    color: var(--color-text-primary);
    cursor: pointer;
  }

  .btn.primary {
    background: var(--color-accent-secondary);
    border-color: transparent;
    color: var(--color-surface-canvas);
  }

  .btn.danger {
    color: var(--color-text-accent);
  }

  .btn.small {
    padding: 0.25rem 0.55rem;
    font-size: var(--font-size-xs);
  }

  .btn:disabled,
  .icon-btn:disabled,
  select:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .btn:focus-visible,
  .icon-btn:focus-visible,
  select:focus-visible,
  textarea:focus-visible {
    outline: var(--border-width-thin) solid var(--color-focus-ring);
    outline-offset: var(--border-width-thin);
  }

  .status {
    margin: 0;
    min-block-size: 1.2em;
    font-size: var(--font-size-sm);
    color: var(--color-text-secondary);
  }

  .status.error {
    color: var(--color-text-accent);
  }

  .status.success {
    color: var(--color-accent-secondary);
  }

  .status:empty {
    display: none;
  }

  .confirm {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-sm);
    padding: var(--space-sm) var(--space-md);
    border: var(--border-width-thin) solid
      color-mix(in srgb, var(--color-text-accent) 55%, transparent);
    border-radius: 0.45rem;
    background: color-mix(in srgb, var(--color-text-accent) 8%, var(--color-surface-raised));
  }

  .confirm p {
    flex: 1 1 18rem;
    margin: 0;
  }

  .confirm p span {
    display: block;
    color: var(--color-text-secondary);
    font-size: var(--font-size-sm);
  }

  .import {
    display: grid;
    gap: var(--space-xs);
    font-size: var(--font-size-sm);
    color: var(--color-text-secondary);
  }

  textarea {
    inline-size: 100%;
    box-sizing: border-box;
    font-family: var(--font-family-mono);
    font-size: var(--font-size-xs);
    color: var(--color-text-primary);
    background: var(--color-surface-sunken);
    border: var(--border-width-thin) solid var(--color-border-default);
    border-radius: 0.35rem;
    padding: var(--space-xs);
    resize: vertical;
    word-break: break-all;
  }

  .export {
    display: grid;
    gap: var(--space-sm);
  }

  .export-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: var(--space-sm);
  }

  .export-result p {
    margin: 0;
  }

  .export-result b {
    color: var(--color-text-primary);
    font-weight: var(--font-weight-bold);
    margin-inline-end: var(--space-xs);
  }

  .warn {
    color: var(--color-text-accent);
    font-size: var(--font-size-sm);
  }

  .glance {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
    gap: var(--space-md);
  }

  .card {
    display: grid;
    align-content: start;
    gap: var(--space-xs);
    padding: var(--space-md);
    border: var(--border-width-thin) solid var(--color-border-default);
    border-radius: 0.5rem;
    background: var(--color-surface-raised);
  }

  .card ul {
    margin: 0;
    padding-inline-start: 1.1rem;
  }

  .card ul:empty {
    display: none;
  }

  .card p {
    margin: 0;
  }

  .comp-row {
    display: grid;
    grid-template-columns: 4.2rem minmax(0, 1fr) 2.6rem 5.4rem;
    align-items: center;
    gap: var(--space-xs);
    margin-block: 0.15rem;
    font-size: var(--font-size-sm);
  }

  .comp-bar {
    block-size: 6px;
    border-radius: 3px;
    background: var(--color-surface-sunken);
    overflow: hidden;
  }

  .comp-bar > span {
    display: block;
    block-size: 100%;
    border-radius: inherit;
  }

  .comp-count {
    text-align: end;
    font-variant-numeric: tabular-nums;
  }

  .comp-wait {
    font-size: var(--font-size-xs);
    color: var(--color-text-secondary);
  }

  .comp-row.ok .comp-bar > span {
    background: var(--color-feedback-success);
  }

  .comp-row.ok .comp-count {
    color: var(--color-feedback-success);
  }

  .comp-row.short .comp-bar > span {
    background: var(--color-text-accent);
  }

  .comp-row.short .comp-count {
    color: var(--color-text-accent);
  }

  .comp-row.gap .comp-bar > span {
    background: var(--color-feedback-danger);
  }

  .comp-row.gap .comp-count,
  .comp-row.gap .comp-wait {
    color: var(--color-feedback-danger);
  }

  .comp-icons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.45rem;
    margin-block-start: var(--space-sm);
    padding-block-start: var(--space-sm);
    border-block-start: var(--border-width-thin) solid var(--color-border-default);
  }

  .comp-icon {
    position: relative;
    display: inline-flex;
    inline-size: 26px;
    block-size: 26px;
    border: var(--border-width-thin) solid var(--color-border-strong);
    border-radius: 0.25rem;
    cursor: help;
  }

  .comp-icon img {
    inline-size: 100%;
    block-size: 100%;
    border-radius: inherit;
  }

  .comp-icon b {
    position: absolute;
    inset-block-end: -0.35rem;
    inset-inline-end: -0.35rem;
    min-inline-size: 0.95rem;
    block-size: 0.95rem;
    padding-inline: 0.15rem;
    display: grid;
    place-items: center;
    border-radius: 0.5rem;
    background: var(--color-surface-raised);
    border: var(--border-width-thin) solid var(--color-border-strong);
    font-size: 0.65rem;
    line-height: 1;
  }

  .comp-icon.none img,
  .comp-icon.needed img {
    filter: grayscale(1);
    opacity: 0.4;
  }

  .comp-icon.needed {
    border-color: var(--color-feedback-danger);
  }

  .comp-icon.needed b {
    color: var(--color-feedback-danger);
  }

  .comp-note {
    margin-block-start: var(--space-xs);
    font-size: var(--font-size-xs);
    color: var(--color-text-secondary);
  }

  .card .ok {
    color: var(--color-accent-secondary);
  }

  .names:empty {
    display: none;
  }

  .waiting-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.35rem;
    margin: var(--space-xs) 0 0;
    padding: 0;
    list-style: none;
  }

  .chip.waiting-chip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.35rem;
    background: var(--color-surface-raised);
  }

  .waiting-chip.unknown {
    cursor: default;
  }

  .waiting-chip .chip-top {
    flex: 1;
    min-inline-size: 0;
  }

  .icon-btn {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    inline-size: 1.6rem;
    block-size: 1.6rem;
    padding: 0;
    border: var(--border-width-thin) solid var(--color-border-strong);
    border-radius: 0.3rem;
    background: var(--color-surface-raised);
    color: var(--color-text-secondary);
    cursor: pointer;
  }

  .icon-btn svg {
    inline-size: 0.95rem;
    block-size: 0.95rem;
    fill: currentColor;
  }

  .icon-btn:hover:not(:disabled) {
    color: var(--color-text-primary);
    border-color: var(--color-border-default);
  }

  @media (width < 32rem) {
    .waiting-grid {
      grid-template-columns: 1fr;
    }
  }

  .buff-group + .buff-group {
    margin-block-start: var(--space-sm);
  }

  .buff-group-label {
    margin: 0 0 0.25rem;
    font-family: var(--font-family-mono);
    font-size: var(--font-size-xs);
    letter-spacing: var(--font-tracking-wide);
    text-transform: uppercase;
    color: var(--color-text-secondary);
  }

  /* The tooltips' positioning box: a tooltip spans the icon row it belongs to, just below it. */
  .buff-icons {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }

  .buff {
    position: relative;
    display: inline-flex;
    inline-size: 28px;
    block-size: 28px;
    border: var(--border-width-thin) solid var(--color-border-strong);
    border-radius: 0.25rem;
    background: var(--color-surface-sunken);
    cursor: help;
  }

  .buff img {
    inline-size: 100%;
    block-size: 100%;
    border-radius: inherit;
  }

  .buff:focus-visible {
    outline: 2px solid var(--color-accent-primary);
    outline-offset: 1px;
  }

  .buff.missing img {
    filter: grayscale(1);
    opacity: 0.45;
  }

  .buff-mark {
    position: absolute;
    inset-block-end: -0.3rem;
    inset-inline-end: -0.3rem;
    display: grid;
    place-items: center;
    inline-size: 0.95rem;
    block-size: 0.95rem;
    border-radius: 50%;
    background: var(--color-surface-raised);
    font-size: 0.65rem;
    font-weight: var(--font-weight-bold);
    line-height: 1;
  }

  .buff.covered .buff-mark {
    color: var(--color-feedback-success);
  }

  .buff.missing .buff-mark {
    color: var(--color-feedback-danger);
  }

  /* A group's party buffs are only the ones it has, so they need no mark. */
  .buff-icons.party {
    gap: 0.2rem;
    margin-block-end: var(--space-xs);
  }

  .buff-icons.party .buff {
    inline-size: 22px;
    block-size: 22px;
  }

  /* Not positioned: the tooltips inside still place themselves by the whole icon row. */
  .cluster {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
  }

  /* Buffs that compete for the same providers: a Paladin runs one of its auras. */
  .cluster.limited {
    padding: 0.1rem 0.25rem 0.1rem 0.15rem;
    border: var(--border-width-thin) dashed var(--color-border-strong);
    border-radius: 0.35rem;
  }

  .cluster.limited .buff {
    opacity: 0.85;
  }

  .runs {
    margin-inline-start: 0.1rem;
    font-family: var(--font-family-mono);
    font-size: 0.65rem;
    white-space: nowrap;
    color: var(--color-text-secondary);
  }

  .buff-icons.party .buff-mark {
    display: none;
  }

  .buff-tip {
    position: absolute;
    inset-block-start: calc(100% + 0.35rem);
    inset-inline: 0;
    z-index: 20;
    display: none;
    gap: 0.15rem;
    min-inline-size: 14rem;
    padding: var(--space-sm);
    border: var(--border-width-thin) solid var(--color-border-strong);
    border-radius: 0.3rem;
    background: var(--color-surface-raised);
    box-shadow: var(--shadow-raised);
    color: var(--color-text-primary);
    font-size: var(--font-size-xs);
    pointer-events: none;
  }

  .buff:hover + .buff-tip,
  .buff:focus-visible + .buff-tip {
    display: grid;
  }

  .buff-tip strong {
    font-size: var(--font-size-sm);
  }

  .tip-row {
    display: flex;
    justify-content: space-between;
    gap: var(--space-sm);
  }

  .tip-desc {
    margin-block-start: 0.2rem;
    color: var(--color-text-accent);
  }

  .tip-from {
    margin-block-start: 0.2rem;
    color: var(--color-text-secondary);
  }

  .lane-head h3 {
    margin-block-end: 0.3rem;
  }

  h3 {
    margin: 0 0 var(--space-xs);
    font-family: var(--font-family-display);
    font-size: var(--font-size-md);
  }

  h3 span {
    color: var(--color-text-secondary);
    font-family: var(--font-family-mono);
    font-size: var(--font-size-xs);
  }

  .board {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--space-sm);
    align-items: start;
    /* A drag that starts between chips would otherwise select the column headings. */
    user-select: none;
  }

  .lane.unassigned,
  .lane.standby {
    grid-column: 1 / -1;
  }

  .lane.unassigned .dropzone,
  .lane.standby .dropzone {
    grid-template-columns: repeat(auto-fill, minmax(min(11.5rem, 100%), 1fr));
  }

  .lane {
    display: grid;
    align-content: start;
    gap: var(--space-xs);
    min-inline-size: 0;
    padding: var(--space-xs);
    border: var(--border-width-thin) solid var(--color-border-default);
    border-radius: 0.5rem;
    background: var(--color-surface-raised);
  }

  .lane.unassigned {
    background: var(--color-surface-sunken);
  }

  .lane.standby {
    border-style: dashed;
  }

  .lane h3 {
    margin: 0;
    display: flex;
    align-items: baseline;
    justify-content: space-between;
  }

  .dropzone {
    display: grid;
    gap: 0.35rem;
    margin: 0;
    padding: 0;
    list-style: none;
    min-block-size: 2.5rem;
  }

  .empty {
    grid-column: 1 / -1;
    margin: 0;
    padding-block: var(--space-xs);
    list-style: none;
    text-align: center;
    font-size: var(--font-size-xs);
    color: var(--color-text-secondary);
  }

  .slot {
    min-block-size: 2rem;
    border: var(--border-width-thin) dashed var(--color-border-default);
    border-radius: 0.35rem;
    list-style: none;
  }

  .chip {
    display: grid;
    gap: 0.15rem;
    min-inline-size: 0;
    min-block-size: 2rem;
    box-sizing: border-box;
    padding: 0.35rem 0.4rem 0.35rem 0.5rem;
    border: var(--border-width-thin) solid var(--color-border-default);
    border-inline-start-width: 3px;
    border-radius: 0.35rem;
    background: var(--color-surface-sunken);
    font-size: var(--font-size-xs);
    cursor: grab;
    user-select: none;
    touch-action: none;
  }

  .chip:hover {
    border-color: var(--color-border-strong);
    box-shadow: var(--shadow-low);
  }

  .lane.unassigned .chip,
  .lane.standby .chip {
    background: var(--color-surface-raised);
  }

  .lane.over {
    border-color: var(--color-feedback-danger);
  }

  .lane.over h3 span {
    color: var(--color-feedback-danger);
    font-weight: 700;
  }

  .lane.drag-over {
    border-color: var(--color-accent-primary);
    background: color-mix(in srgb, var(--color-accent-primary) 10%, transparent);
  }

  .chip:active {
    cursor: grabbing;
  }

  .chip.dragging {
    position: relative;
    z-index: 10;
    cursor: grabbing;
    box-shadow: var(--shadow-raised);
    opacity: 0.9;
  }

  .chip.benched .who b,
  .chip.tentative .answer {
    opacity: 0.65;
  }

  .chip.late .answer,
  .chip.tentative .answer {
    color: var(--color-signup-late);
  }

  .chip-top {
    display: flex;
    justify-content: space-between;
    align-items: start;
    gap: var(--space-xs);
    min-inline-size: 0;
  }

  .chip .who {
    display: flex;
    align-items: baseline;
    gap: 0.35rem;
    min-inline-size: 0;
  }

  .chip .who b {
    flex: 0 1 auto;
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chip .who small {
    flex: 0 2 auto;
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chip .who small,
  .chip .place,
  .chip .note {
    color: var(--color-text-secondary);
  }

  .chip .note {
    overflow-wrap: anywhere;
  }

  .chip-top .who {
    flex: 1 1 auto;
  }

  .role-icon {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 0.1rem;
    padding: 0;
    border: none;
    background: none;
    line-height: 1;
  }

  .role-icon svg,
  .role-option svg {
    inline-size: 0.85rem;
    block-size: 0.85rem;
    fill: currentColor;
  }

  .role-icon.tank,
  .role-option.tank {
    color: var(--color-role-tank);
  }

  .role-icon.healer,
  .role-option.healer {
    color: var(--color-role-healer);
  }

  .role-icon.dps,
  .role-option.dps {
    color: var(--color-role-melee);
  }

  .role-icon.switchable {
    cursor: pointer;
    border-radius: 0.25rem;
    outline: var(--border-width-thin) dashed transparent;
    outline-offset: 1px;
  }

  .role-icon .caret {
    font-size: 0.55rem;
    line-height: 1;
    color: var(--color-text-secondary);
  }

  .role-icon.switchable:hover,
  .role-icon.switchable[aria-expanded='true'] {
    outline-color: currentColor;
  }

  .chip .who small.changed {
    color: var(--color-accent-secondary);
    font-weight: 600;
  }

  .changes {
    display: grid;
    gap: var(--space-xs);
    justify-items: start;
    padding: var(--space-xs) var(--space-sm);
    border: var(--border-width-thin) solid var(--color-accent-secondary);
    border-radius: 0.5rem;
    background: color-mix(in srgb, var(--color-accent-secondary) 12%, transparent);
  }

  .changes-head {
    margin: 0;
    font-weight: 700;
  }

  .changes ul {
    margin: 0;
    padding-inline-start: 1.2rem;
  }

  .role-options {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem;
    margin-block-start: 0.15rem;
  }

  .role-option {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.15rem 0.4rem;
    border: var(--border-width-thin) solid var(--color-border-default);
    border-radius: 0.3rem;
    background: var(--color-surface-raised);
    font: var(--font-size-xs) var(--font-family-sans);
    cursor: pointer;
  }

  .role-option span {
    color: var(--color-text-primary);
  }

  .role-option[aria-pressed='true'] {
    border-color: currentColor;
  }

  .chip-menu {
    flex: none;
    padding: 0 0.3rem;
    border: none;
    background: none;
    color: var(--color-text-secondary);
    cursor: pointer;
    line-height: 1;
    font-size: var(--font-size-sm);
  }

  .chip-menu:hover {
    color: var(--color-text-primary);
  }

  .chip .controls {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem;
    margin-block-start: 0.2rem;
  }

  .chip .controls select {
    flex: 1 1 5rem;
    min-inline-size: 0;
  }

  select {
    font: var(--font-size-xs) var(--font-family-sans);
    padding: 0.2rem;
    border-radius: 0.3rem;
    border: var(--border-width-thin) solid var(--color-border-strong);
    background: var(--color-surface-raised);
    color: var(--color-text-primary);
  }

  .declined {
    margin: 0;
    font-size: var(--font-size-sm);
    color: var(--color-text-secondary);
  }

  @media (max-width: 48rem) {
    .board {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (max-width: 30rem) {
    .board {
      grid-template-columns: 1fr;
    }
  }
`;

/**
 * Tonight, in the officers' quarters: the next raid's signups laid out as a board (Unassigned,
 * Group 1..N, Standby), the comp (seated against the role targets, classes, professions), the
 * buffs seated players give, who hasn't answered, and the raid-night actions as commands. Drag a
 * chip between lanes, or use its menu, to call `roster-move`; drop on Standby to call
 * `roster-bench`. Generate groups, approve and post, remove a signup (preview and confirm), copy
 * the addon import string, or check a raid export from the addon. Feed it `raid-list` /
 * `raid-get`, `signup-list`, the raid's `targets`, comp-solver's `buffsFor(flavor)`, each
 * character's `professions` from the guild roster, `coordinator-status` waiting (each with their
 * main character's class and role, as a two-column card of draggable chips), and `recentRaids` (the
 * last week's raids, for the export check); it emits `tonight-changed` after every change so the
 * page re-reads. Dragging a waiting chip into a group signs them up and seats them in one step
 * (`signup-set` then `roster-move`); its **Remind** button sends a one-off reminder DM
 * (`coordinator-remind-now`), disabled for 10 minutes per person after it's sent.
 *
 * @tagname vintage-tonight
 * @summary The raid-night view for leaders: a drag-and-drop roster board, comp, buffs, and actions.
 * @fires tonight-changed - After a move, bench, draft, approval, removal, export record, or waiting-chip seat succeeds.
 * @csspart tonight - The whole view.
 * @csspart header - Raid, counts, and the raid-wide actions.
 * @csspart actions - Generate groups, approve and post, and copy the import.
 * @csspart status - The line that says what happened.
 * @csspart confirm - A removal waiting for confirmation.
 * @csspart import - The import string, when copied.
 * @csspart export - The export panel: paste box and its check/record actions.
 * @csspart export-confirm - A `raid-export-record` preview waiting for officer confirmation.
 * @csspart export-recorded - Summary of a recorded export.
 * @csspart export-result - What the check found.
 * @csspart comp - Seated against the role targets, then classes and professions seated.
 * @csspart waiting - Who hasn't answered.
 * @csspart buffs - The raid-buff catalog, covered or missing, by category.
 * @csspart roster - The board: Unassigned, Group 1..N, and Standby lanes.
 * @csspart declined - Who declined.
 */
export class VintageTonight extends FASTElement {
  /** The raid, or null when nothing is on the calendar. */
  @observable raid: TonightRaid | null = null;
  @observable signups: TonightSignup[] = [];
  /** The raid's role targets (the comp-solver's `targetsOf`), or null for none. */
  @observable targets: TonightTargets | null = null;
  /** Each character's professions by `characterId`, from the guild roster; missing = unknown. */
  @observable professions: Record<string, string[]> = {};
  /** comp-solver's `buffsFor(flavor)`, checked against who's seated; empty for a non-raid event. */
  @observable buffs: TonightBuff[] = [];
  /** Who among the expected ranks hasn't answered, from `coordinator-status`. */
  @observable waiting: TonightWaiting[] = [];
  /**
   * When Vintage will post this raid's signup on Discord ("Tue, Dec 1, 8:00 PM EST"), or empty
   * once it's posted. Until then nobody is chased, so the waiting card says so instead.
   */
  @attr({ attribute: 'posts-label' }) postsLabel = '';
  /** When a manual reminder (`coordinator-remind-now`) was last sent to each memberId this session. */
  @observable reminderSentAt: Record<string, number> = {};
  /** The signup being dragged, for the `.dragging` style; null once it's dropped or cancelled. */
  @observable draggingId: string | null = null;
  /** The press being tracked on a chip, from pointerdown until it's released. */
  private drag: {
    id: string;
    el: HTMLElement;
    pointerId: number;
    x: number;
    y: number;
    moved: boolean;
  } | null = null;
  /** The lane under the pointer during a drag (`laneKey`), for the `.drag-over` drop highlight. */
  @observable dragOverKey: string | null = null;
  /** The signup whose group/bench/remove menu is open, or null. One at a time. */
  @observable menuFor: string | null = null;
  /** The signup whose role picker is open, or null. One at a time. */
  @observable roleMenuFor: string | null = null;
  /** IANA zone to show the start in; empty uses the viewer's. */
  @attr({ attribute: 'time-zone' }) timeZone = '';
  /** Still reading: the title and the cards say so instead of "no raid" or "no gaps". */
  @attr({ mode: 'boolean' }) loading = false;
  /** Officers can record an export (`raid-export-record`); raid leaders only check it. */
  @attr({ attribute: 'can-record', mode: 'boolean' }) canRecord = false;
  /** The viewer's member id: changes they make themselves aren't in the change notice (#412). */
  @attr({ attribute: 'viewer-id' }) viewerId = '';
  /** Signup changes by others since the board opened, until the leader dismisses them (#412). */
  @observable changeNotices: string[] = [];
  /** The signups the notice compares against: the last list seen for this raid. */
  private noticeBase: { raidId: string; byId: Map<string, TonightSignup> } | null = null;
  /** Signups this board removed itself, so their disappearance isn't announced. */
  private removedHere = new Set<string>();

  @observable busy = false;
  @observable statusText = '';
  @observable statusKind: 'idle' | 'error' | 'success' = 'idle';
  @observable pending: PendingRemoval | null = null;
  @observable importString = '';
  @observable importNote = '';
  /** The convert panel (#418) is open. */
  @observable convertOpen = false;
  /** The split panel (#418) is open. */
  @observable splitOpen = false;
  /** The export panel is open. */
  @observable exportOpen = false;
  @observable exportText = '';
  /** The last `raid-export-check` result (or the check from a record preview), or null. */
  @observable exportCheck: TonightExportCheck | null = null;
  /** The check's own one-line summary (its reasoning). */
  @observable exportSummary = '';
  /** A `raid-export-record` preview waiting for confirmation, or null. */
  @observable pendingRecord: PendingExportRecord | null = null;
  /** The last recorded export result, or null. */
  @observable exportRecorded: TonightExportRecorded | null = null;
  /** The record command's reasoning line. */
  @observable exportRecordedSummary = '';
  /**
   * Raids an export can be checked against (the page reads the last week and the next day).
   * Tonight's `raid` is the next one, which is the wrong raid once it's over.
   */
  @observable recentRaids: TonightRecentRaid[] = [];
  /** The raid to check against; '' leaves it to the raid the export names. */
  @observable exportRaidId = '';
  /** The leader picked a raid themselves, so new data doesn't move the choice. */
  private exportRaidPicked = false;
  /** Which sub-raid (#418) the export is for; null until the picker's raid is split and chosen. */
  @observable exportSubRaid: number | null = null;

  recentRaidsChanged(): void {
    const ids = this.exportRaidOptions.map((o) => o.id);
    if (this.exportRaidPicked && ids.includes(this.exportRaidId)) return;
    this.exportRaidPicked = false;
    this.exportRaidId = ids[0] ?? '';
  }

  /** How many sub-raids (#418) the export panel's picked raid is split into, or null for one. */
  @volatile
  get exportSubRaidCount(): number | null {
    const id = this.exportRaidId || this.raid?.id;
    if (!id) return null;
    if (id === this.raid?.id) return this.raid?.subRaidCount ?? null;
    return this.recentRaids.find((r) => r.id === id)?.subRaidCount ?? null;
  }

  /** 1..N for the export panel's picked raid, or empty when it isn't split. */
  @volatile
  get exportSubRaidNumbers(): number[] {
    const count = this.exportSubRaidCount;
    return count ? Array.from({ length: count }, (_, i) => i + 1) : [];
  }

  /**
   * The raid picker's choices: raids that have started, latest first (the one just finished
   * leads), then upcoming ones, soonest first; then the raid the export names.
   */
  /** 1..N for the raid's sub-raids (#418), or empty when it isn't split. */
  @volatile
  get subRaidNumbers(): number[] {
    const count = this.raid?.subRaidCount;
    return count ? Array.from({ length: count }, (_, i) => i + 1) : [];
  }

  /** Leader candidates for a sub-raid picker (#418): everyone still playing, deduped by member. */
  @volatile
  get subRaidLeaderOptions(): { memberId: string; name: string }[] {
    const byId = new Map<string, string>();
    for (const s of this.signups) {
      if (!s.memberId || !playing(s) || byId.has(s.memberId)) continue;
      byId.set(s.memberId, s.characterName);
    }
    return [...byId.entries()]
      .map(([memberId, name]) => ({ memberId, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** One leader-picker row per sub-raid (#418), options pre-marked with who's assigned now. */
  @volatile
  get subRaidLeaderRows(): SubRaidLeaderRow[] {
    const options = this.subRaidLeaderOptions;
    const current = new Map((this.raid?.subRaidLeaders ?? []).map((l) => [l.subRaid, l.memberId]));
    return this.subRaidNumbers.map((subRaid) => {
      const currentId = current.get(subRaid) ?? null;
      return {
        subRaid,
        options: options.map((o) => ({ ...o, selected: o.memberId === currentId })),
      };
    });
  }

  @volatile
  get exportRaidOptions(): { id: string; label: string }[] {
    const now = Date.now();
    const started = this.recentRaids
      .filter((r) => r.startsAt <= now)
      .sort((a, b) => b.startsAt - a.startsAt);
    const upcoming = this.recentRaids
      .filter((r) => r.startsAt > now)
      .sort((a, b) => a.startsAt - b.startsAt);
    return [
      ...[...started, ...upcoming].map((r) => ({
        id: r.id,
        label: `${r.name} · ${this.shortDate(r.startsAt)}`,
      })),
      { id: '', label: 'The raid the export names' },
    ];
  }

  /** Attendees matched to a signup without their realm, comma-separated. */
  @volatile
  get exportLooseNames(): string {
    return (this.exportCheck?.attendees ?? [])
      .filter((a) => a.matchedWithoutRealm)
      .map((a) => a.name)
      .join(', ');
  }

  @volatile
  get exportHeading(): string {
    const event = this.exportCheck?.event;
    return event ? `Export · ${event.name}` : 'Export · no raid matched';
  }

  @volatile
  get exportSnapshotsLine(): string {
    const snapshots = this.exportCheck?.snapshots ?? [];
    if (!snapshots.length) return 'none';
    return snapshots
      .map((s) => {
        const offline = s.present - s.online;
        return `${s.label ?? 'snapshot'} ${s.present}${offline > 0 ? ` (${offline} offline)` : ''}`;
      })
      .join(' · ');
  }

  @volatile
  get exportSeenLine(): string {
    const total = this.exportCheck?.snapshots.length ?? 0;
    return (this.exportCheck?.attendees ?? [])
      .map((a) => `${a.name} (${a.snapshots}/${total})`)
      .join(', ');
  }

  @volatile
  get exportLootLine(): string {
    return (this.exportCheck?.loot ?? [])
      .map(
        (l) =>
          `${l.itemName ?? `item ${l.itemId}`}${l.count > 1 ? ` ×${l.count}` : ''} → ${l.looter}` +
          (l.source ? ` (${l.source})` : ''),
      )
      .join(' · ');
  }

  @volatile
  get exportStandbyLine(): string {
    return (this.exportCheck?.standby ?? []).map((s) => s.name).join(', ');
  }

  @volatile
  get exportBossesLine(): string {
    return (this.exportCheck?.bosses ?? [])
      .map((b) => {
        const result =
          b.kills > 0 ? (b.wipes > 0 ? `killed (${b.wipes}w)` : 'killed') : `${b.wipes}w`;
        return `${b.name} ${result}`;
      })
      .join(' · ');
  }

  @volatile
  get exportRecordedLedgerLine(): string {
    return ledgerOutcomeLine(this.exportRecorded?.ledger ?? []);
  }

  get locked(): boolean {
    return this.raid?.status === 'locked';
  }

  @volatile
  get canAct(): boolean {
    return !this.busy && Boolean(this.raid);
  }

  @volatile
  get startsLabel(): string {
    if (!this.raid) return this.loading ? 'loading' : 'nothing posted';
    return this.formatTime(this.raid.startsAt, { timeZoneName: 'short' });
  }

  /** "Wed, Oct 28, 8:00 PM" in the viewer's zone, for the export's raid picker. */
  private shortDate(at: number): string {
    return this.formatTime(at, {});
  }

  private formatTime(at: number, extra: Intl.DateTimeFormatOptions): string {
    const options: Intl.DateTimeFormatOptions = {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      ...extra,
    };
    try {
      return new Date(at).toLocaleString(undefined, {
        ...options,
        ...(this.timeZone ? { timeZone: this.timeZone } : {}),
      });
    } catch {
      return new Date(at).toLocaleString(undefined, options);
    }
  }

  @volatile
  get countsLine(): string {
    if (!this.raid) return '';
    const count = (pred: (s: TonightSignup) => boolean) => this.signups.filter(pred).length;
    const going = count((s) => (s.status === 'accepted' || s.status === 'late') && !s.queued);
    const parts = [
      this.raid.size === null ? `${going} going` : `${going} / ${this.raid.size} going`,
    ];
    const late = count((s) => s.status === 'late');
    const tentative = count((s) => s.status === 'tentative');
    const queued = count((s) => s.queued);
    if (late) parts.push(`${late} late`);
    if (tentative) parts.push(`${tentative} tentative`);
    if (queued) parts.push(`${queued} queued`);
    return parts.join(' · ');
  }

  /** The board's columns: Unassigned, Group 1..maxGroup (with their party buffs), then Standby. */
  @volatile
  get boardLanes(): GroupLane[] {
    const rows = this.signups.filter(playing);
    const seated = rows.filter((s) => s.roster !== 'benched');
    const partyBuffs = this.buffs.filter(isParty);
    const unassigned: GroupLane = {
      kind: 'unassigned',
      group: null,
      label: 'Unassigned',
      rows: seated.filter((s) => s.group === null || s.group > this.maxGroup),
      open: [],
      over: false,
      party: [],
    };
    const groups: GroupLane[] = this.groupNumbers.map((n) => {
      const inGroup = seated.filter((s) => s.group === n);
      return {
        kind: 'group',
        group: n,
        label: this.groupLabel(n),
        rows: inGroup,
        open: Array.from({ length: Math.max(0, PARTY_SEATS - inGroup.length) }, (_, i) => i),
        over: inGroup.length > PARTY_SEATS,
        party: partyClusters(partyBuffs, inGroup, `g${n}`),
      };
    });
    const standby: GroupLane = {
      kind: 'standby',
      group: null,
      label: 'Standby',
      rows: rows.filter((s) => s.roster === 'benched'),
      open: [],
      over: false,
      party: [],
    };
    return [unassigned, ...groups, standby];
  }

  /** Everyone seated in Group 1..N, whichever sub-raid the board is showing. */
  get seated(): TonightSignup[] {
    return this.signups.filter(
      (s) =>
        playing(s) &&
        s.roster !== 'benched' &&
        s.group !== null &&
        s.group >= 1 &&
        s.group <= this.maxGroup,
    );
  }

  /** Each raid-wide buff, covered only when enough providers are seated in Group 1..N. */
  get buffRows(): BuffRow[] {
    const seated = this.seated;
    return this.buffs.filter((b) => !isParty(b)).map((b) => buffRow(b, seated, 'raid'));
  }

  /** "26 / 40 seated", or "26 seated" for an open event with no size. */
  @volatile
  get seatedLine(): string {
    const n = this.seated.length;
    return this.raid?.size ? `${n} / ${this.raid.size} seated` : `${n} seated`;
  }

  /**
   * One row per role with a target (or someone seated in it): seated against the target, and how
   * many going signups wait in Unassigned to fill it. Split targets get Melee and Ranged rows;
   * older combined ones get one DPS row.
   */
  @volatile
  get compRows(): CompRow[] {
    const t = this.targets;
    if (!t) return [];
    const seated = this.seated;
    const waiting = this.boardLanes[0]?.rows.filter((s) => GOING.has(s.status)) ?? [];
    const split = t.melee !== undefined && t.ranged !== undefined;
    const defs: [string, string, number, string[]][] = split
      ? [
          ['tank', 'Tanks', t.tank, ['tank']],
          ['healer', 'Healers', t.healer, ['healer']],
          ['melee', 'Melee', t.melee ?? 0, ['melee']],
          ['ranged', 'Ranged', t.ranged ?? 0, ['ranged']],
        ]
      : [
          ['tank', 'Tanks', t.tank, ['tank']],
          ['healer', 'Healers', t.healer, ['healer']],
          ['dps', 'DPS', t.dps ?? 0, ['melee', 'ranged']],
        ];
    return defs
      .map(([key, label, target, roles]) => {
        const n = seated.filter((s) => roles.includes(s.role)).length;
        const w = waiting.filter((s) => roles.includes(s.role)).length;
        const state: CompRow['state'] = n >= target ? 'ok' : n + w >= target ? 'short' : 'gap';
        return { key, label, seated: n, target, waiting: w, state };
      })
      .filter((r) => r.target > 0 || r.seated > 0);
  }

  /** Every class of the site's game, with who seated plays it; a class nobody plays is dimmed. */
  @volatile
  get compClasses(): CompIcon[] {
    const seated = this.seated;
    return flavorClasses().map((cls) => {
      const label = classLabel(cls);
      return {
        key: cls,
        label,
        icon: spellIconUrl(`classicon_${cls}`),
        names: seated.filter((s) => s.class === cls).map((s) => s.characterName),
        none: `No ${label} seated`,
        needed: false,
      };
    });
  }

  /** The raid professions, with who seated has them; no Enchanter is a warning, not just dim. */
  @volatile
  get compProfessions(): CompIcon[] {
    const seated = this.seated;
    return COMP_PROFESSIONS.map((name) => {
      const needed = name === 'Enchanting';
      return {
        key: name,
        label: name,
        icon: spellIconUrl(PROFESSION_ICONS[name] ?? 'inv_misc_questionmark'),
        names: seated
          .filter((s) => s.characterId && this.professions[s.characterId]?.includes(name))
          .map((s) => s.characterName),
        none: needed
          ? 'No one seated has Enchanting, so nobody can disenchant loot'
          : `No one seated has ${name}`,
        needed,
      };
    });
  }

  /** Seated characters the guild roster has no professions for, so the strip can't count them. */
  @volatile
  get professionsUnknown(): number {
    return this.seated.filter((s) => !s.characterId || !this.professions[s.characterId]).length;
  }

  /** `buffRows` grouped by category, in `BUFF_CATEGORY_ORDER`, empty groups dropped. */
  @volatile
  get buffCategories(): BuffGroup[] {
    const rows = this.buffRows;
    const keyOf = (b: TonightBuff) => b.category ?? 'buff';
    const seen = new Set(rows.map(keyOf));
    const keys = [
      ...BUFF_CATEGORY_ORDER.filter((k) => seen.has(k)),
      ...[...seen].filter((k) => !BUFF_CATEGORY_ORDER.includes(k)),
    ];
    return keys.map((key) => ({
      key,
      label: BUFF_CATEGORY_LABELS[key] ?? key,
      rows: rows.filter((b) => keyOf(b) === key),
    }));
  }

  /**
   * Starts tracking a press on a chip. Pointer events rather than HTML5 drag-and-drop: FAST's
   * event bindings cancel any event whose handler doesn't return true, which killed `dragstart`,
   * and pointer events also work for touch. Returning true leaves presses on the chip's own
   * buttons and select alone.
   */
  onChipPointerDown(signupId: string, event: PointerEvent): boolean {
    if (event.button !== 0 || !this.canAct) return true;
    if ((event.target as Element | null)?.closest('button, select, a, input')) return true;
    const el = event.currentTarget as HTMLElement;
    this.drag = {
      id: signupId,
      el,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      moved: false,
    };
    el.setPointerCapture?.(event.pointerId);
    return false;
  }

  /** Moves the chip with the pointer once it's past a few pixels, and highlights the lane under it. */
  onChipPointerMove(event: PointerEvent): boolean {
    const d = this.drag;
    if (!d || event.pointerId !== d.pointerId) return true;
    const dx = event.clientX - d.x;
    const dy = event.clientY - d.y;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return true;
      d.moved = true;
      this.draggingId = d.id;
      this.menuFor = null;
      this.roleMenuFor = null;
    }
    d.el.style.transform = `translate(${dx}px, ${dy}px)`;
    this.dragOverKey = this.laneAt(event.clientX, event.clientY, d.el);
    return false;
  }

  /** Drops the chip on the highlighted lane; a cancel (or a press that never moved) drops nothing. */
  onChipPointerUp(event: PointerEvent, cancelled = false): boolean {
    const d = this.drag;
    if (!d || event.pointerId !== d.pointerId) return true;
    this.drag = null;
    d.el.style.transform = '';
    const key = d.moved && !cancelled ? this.laneAt(event.clientX, event.clientY, d.el) : null;
    this.draggingId = null;
    this.dragOverKey = null;
    if (!d.moved) return true;
    const lane = key ? this.boardLanes.find((l) => laneKey(l) === key) : undefined;
    if (lane) void this.dropOn(lane, d.id);
    return false;
  }

  /** The lane under a point, looking past the dragged chip. */
  private laneAt(x: number, y: number, dragged: HTMLElement): string | null {
    for (const el of this.shadowRoot?.elementsFromPoint(x, y) ?? []) {
      if (dragged.contains(el)) continue;
      const key = el.closest<HTMLElement>('.lane')?.dataset.lane;
      if (key) return key;
    }
    return null;
  }

  /**
   * What a drop on a lane does: a group seats them there, Standby benches them, Unassigned takes
   * them out of their group or Standby. Dropping back where they already are does nothing.
   */
  async dropOn(lane: GroupLane, signupId: string): Promise<ElementResult<unknown> | null> {
    if (signupId.startsWith(WAITING_PREFIX)) {
      return this.seatWaiting(signupId.slice(WAITING_PREFIX.length), lane);
    }
    const s = this.signups.find((x) => x.id === signupId);
    if (!s) return null;
    if (lane.kind === 'group' && lane.group !== null) {
      if (s.roster === 'rostered' && s.group === lane.group) return null;
      return this.move(signupId, lane.group);
    }
    if (lane.kind === 'standby') return s.roster === 'benched' ? null : this.bench(signupId);
    const placed = s.roster === 'benched' || (s.group !== null && s.group <= this.maxGroup);
    return placed ? this.move(signupId, null) : null;
  }

  /**
   * Dragging a non-responder into a group signs them up (their main character, Going) and seats
   * them there in one step, so a leader can fill a gap without the member having answered first.
   * Dropping on Unassigned or Standby does nothing: there's no signup yet to move or bench.
   */
  async seatWaiting(memberId: string, lane: GroupLane): Promise<ElementResult<unknown> | null> {
    const w = this.waiting.find((x) => x.memberId === memberId);
    if (!w || lane.kind !== 'group' || lane.group === null) return null;
    if (!w.characterId) {
      this.say('error', `${w.displayName} has no character on file to sign up with`);
      return failure({ code: 'NO_CHARACTER', message: 'No character to seat' });
    }
    if (!this.canAct) return failure({ code: 'COMMAND_DISABLED', message: 'Busy, or no raid' });
    this.busy = true;
    try {
      const signed = toElementResult(
        await getCommandClient().run<{ id: string }>('signup-set', {
          eventId: this.raid?.id,
          characterId: w.characterId,
          status: 'accepted',
        }),
      );
      if (!signed.success) {
        this.say('error', describeError(signed));
        return signed;
      }
      const moved = toElementResult(
        await getCommandClient().run('roster-move', {
          signupId: signed.data?.id,
          group: lane.group,
        }),
      );
      this.say(
        moved.success ? 'success' : 'error',
        moved.success
          ? `${w.displayName} signed up and placed in group ${lane.group}`
          : describeError(moved),
      );
      if (moved.success) this.$emit('tonight-changed');
      return moved;
    } finally {
      this.busy = false;
    }
  }

  /** Whether a manual reminder to this member is still in its 10-minute cooldown. */
  reminderCooling(memberId: string): boolean {
    const at = this.reminderSentAt[memberId];
    return at !== undefined && Date.now() - at < REMINDER_COOLDOWN_MS;
  }

  /** The Remind button's title: what it does, or why it's disabled. */
  remindTitle(memberId: string): string {
    return this.reminderCooling(memberId)
      ? 'Already reminded in the last 10 minutes'
      : 'DM a reminder to answer this raid';
  }

  /** A leader's manual, one-off reminder DM (`coordinator-remind-now`), outside the schedule. */
  async remindNow(memberId: string, displayName: string): Promise<ElementResult<unknown> | null> {
    if (!this.canAct || this.reminderCooling(memberId)) return null;
    this.busy = true;
    try {
      const result = toElementResult(
        await getCommandClient().run('coordinator-remind-now', {
          eventId: this.raid?.id,
          memberId,
        }),
      );
      if (!result.success) {
        this.say('error', describeError(result));
        return result;
      }
      this.reminderSentAt = { ...this.reminderSentAt, [memberId]: Date.now() };
      this.say('success', `Reminder sent to ${displayName}`);
      return result;
    } finally {
      this.busy = false;
    }
  }

  /** Opens or closes a chip's group/bench/remove menu; only one menu is open at a time. */
  toggleMenu(signupId: string): void {
    this.menuFor = this.menuFor === signupId ? null : signupId;
    this.roleMenuFor = null;
  }

  /** Opens or closes a chip's role picker; only one menu is open at a time. */
  toggleRoleMenu(signupId: string): void {
    this.roleMenuFor = this.roleMenuFor === signupId ? null : signupId;
    this.menuFor = null;
  }

  /** A click inside a spec picker: the button's `data-spec` is the spec to play this raid. */
  onRoleOptionClick(signupId: string, event: Event): void {
    const button = (event.target as Element | null)?.closest('button[data-spec]');
    const spec = button?.getAttribute('data-spec');
    if (spec) void this.setSpec(signupId, spec);
  }

  @command('vintage.roster-spec', {
    label: 'Change spec for this raid',
    description:
      "Play a signup as another spec for this raid's roster (Enhancement → Restoration plays " +
      'them as a healer), from the roles they signed up for or their roster entry lists. Each ' +
      'spec plays its own role, so their own spec fixes a role it doesn’t play. Their signup ' +
      'keeps what they chose.',
    category: 'Officers',
  })
  async setSpec(signupId: unknown, spec: unknown): Promise<ElementResult<unknown>> {
    const s = this.signups.find((x) => x.id === signupId);
    if (!s || typeof spec !== 'string' || !specChoices(s).includes(spec)) {
      return failure({
        code: 'INVALID_PARAMETERS',
        message: 'Give a signup and one of the specs they can play',
      });
    }
    this.roleMenuFor = null;
    const role = specRole(s, spec);
    if (playsSpec(s, spec)) {
      return success(s, {
        reasoning: `${s.characterName} already plays ${specLabel(spec)} ${roleLabel(role)}`,
      });
    }
    // Their own spec in the role they signed up as clears the roster's (null): back as signed
    // up. Their own spec in another role (Restoration signed up as DPS) is a change.
    const asSignedUp = spec === (s.signedUpSpec ?? s.spec) && role === (s.signedUpRole ?? s.role);
    const done = asSignedUp
      ? `${s.characterName} → ${specLabel(spec)}, as signed up`
      : `${s.characterName} → ${specLabel(spec)} ${roleLabel(role)}`;
    return this.change('roster-spec', { signupId, spec: asSignedUp ? null : spec }, done);
  }

  raidChanged(prev: TonightRaid | null, next: TonightRaid | null): void {
    if (prev?.id === next?.id) return;
    this.noticeBase = null;
    this.changeNotices = [];
  }

  signupsChanged(): void {
    this.noteSignupChanges();
  }

  loadingChanged(): void {
    this.noteSignupChanges();
  }

  /**
   * Compare the signups with the last list for this raid and add what others changed to the
   * notice (#412). The first list after the raid loads is only the starting point.
   */
  noteSignupChanges(): void {
    const raidId = this.raid?.id;
    if (!raidId || this.loading) return;
    const byId = new Map(this.signups.map((s) => [s.id, s]));
    const base = this.noticeBase;
    this.noticeBase = { raidId, byId };
    if (!base || base.raidId !== raidId) return;
    const changed = this.signups.map((next) => this.changeLine(base.byId.get(next.id), next));
    const removed = [...base.byId.values()]
      .filter((prev) => !byId.has(prev.id) && !this.removedHere.delete(prev.id))
      .map((prev) => `${prev.characterName}'s signup was removed`);
    const lines = [...changed, ...removed].filter(Boolean);
    if (lines.length) this.changeNotices = [...this.changeNotices, ...lines];
  }

  /** One signup's line for the change notice, or '' when the viewer made it or nothing changed. */
  private changeLine(prev: TonightSignup | undefined, next: TonightSignup): string {
    if (this.viewerId && next.updatedBy === this.viewerId) return '';
    if (!prev) return `${next.characterName} signed up: ${answerWords(next)}`;
    if (prev.updatedAt !== undefined && prev.updatedAt === next.updatedAt) return '';
    return describeSignupChange(prev, next);
  }

  /** Clear the change notice once the leader has read it. */
  dismissChanges(): void {
    this.changeNotices = [];
  }

  get declined(): TonightSignup[] {
    return this.signups.filter((s) => !playing(s));
  }

  /** Highest valid group number for this raid's size (1–8). */
  get maxGroup(): number {
    const size = this.raid ? (this.raid.size ?? 40) : 5;
    return Math.max(1, Math.ceil(size / 5));
  }

  /** The board's group numbers, 1..maxGroup, all shown; a split raid's groups sit side by side. */
  get groupNumbers(): number[] {
    return Array.from({ length: this.maxGroup }, (_, i) => i + 1);
  }

  /** The move menu's choices: each board group's number with its lane name. */
  get groupOptions(): { n: number; label: string }[] {
    return this.groupNumbers.map((n) => ({ n, label: this.groupLabel(n) }));
  }

  /**
   * A lane's name. Split (#418): "Raid 1 · Group 1" and "Raid 2 · Group 1" for the two halves of
   * a 20 split in two, each numbered 1–2 within its own raid. Unsplit: "Group 3".
   */
  groupLabel(group: number): string {
    const count = this.raid?.subRaidCount;
    if (!count) return `Group ${group}`;
    const perSub = groupsPerSubRaid(this.raid?.size ?? 40, count);
    const subRaid = Math.ceil(group / perSub);
    return `Raid ${subRaid} · Group ${group - (subRaid - 1) * perSub}`;
  }

  /**
   * Warning shown when a shrunk approved raid has more seated players or out-of-range groups, or
   * a group holds more than 5.
   */
  @volatile
  get overSizeWarning(): string {
    if (!this.raid) return '';
    const rostered = this.signups.filter((s) => s.roster === 'rostered' && playing(s));
    const parts: string[] = [];
    if (this.raid.size !== null && rostered.length > this.raid.size) {
      const over = rostered.length - this.raid.size;
      parts.push(
        `Over size: ${rostered.length} seated for ${this.raid.size} seats — move ${over} to Standby.`,
      );
    }
    const outOfRange = rostered.filter((s) => s.group !== null && s.group > this.maxGroup);
    if (outOfRange.length > 0) {
      const names = outOfRange.map((s) => `${s.characterName} (group ${s.group})`).join(', ');
      parts.push(`Out of range: ${names} — move to groups 1–${this.maxGroup} or bench.`);
    }
    if (this.overSizeGroups.length > 0) {
      parts.push(`${this.overSizeGroupsText} — move someone out before approving.`);
    }
    return parts.join(' ');
  }

  /** Limits that must be cleared before approval; shown as warnings while building the roster. */
  get approvalOverLimitText(): string {
    const parts: string[] = [];
    if (this.raid?.size !== null && this.raid?.size !== undefined) {
      const seated = this.signups.filter((s) => s.roster === 'rostered' && playing(s)).length;
      if (seated > this.raid.size) parts.push(`${seated} seated for ${this.raid.size} seats`);
    }
    if (this.overSizeGroups.length > 0) parts.push(this.overSizeGroupsText);
    return parts.length ? `Move someone out first: ${parts.join('; ')}` : '';
  }

  /** Groups 1..N holding more than 5 seated players, lowest first (#410). */
  @volatile
  get overSizeGroups(): { group: number; count: number }[] {
    const counts = new Map<number, number>();
    for (const s of this.signups) {
      if (s.roster !== 'rostered' || !playing(s) || s.group === null) continue;
      if (s.group > this.maxGroup) continue;
      counts.set(s.group, (counts.get(s.group) ?? 0) + 1);
    }
    return [...counts.entries()]
      .filter(([, count]) => count > PARTY_SEATS)
      .sort(([a], [b]) => a - b)
      .map(([group, count]) => ({ group, count }));
  }

  /** "Group 3 has 6 of 5" or "Groups 2 and 5 have 6 and 7 of 5". */
  get overSizeGroupsText(): string {
    const over = this.overSizeGroups;
    if (over.length === 0) return '';
    if (over.length === 1) return `Group ${over[0]!.group} has ${over[0]!.count} of ${PARTY_SEATS}`;
    const list = (xs: string[]) =>
      xs.length <= 2 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;
    return `Groups ${list(over.map((g) => String(g.group)))} have ${list(over.map((g) => String(g.count)))} of ${PARTY_SEATS}`;
  }

  @command('vintage.roster-draft', {
    label: 'Generate groups',
    description:
      'Seat the best comp from who signed up (raid buffs, role targets, rank) and fill the party ' +
      'groups. Anyone already placed keeps their group; nothing is approved or posted.',
    category: 'Officers',
  })
  async generateGroups(): Promise<ElementResult<unknown>> {
    return this.change('roster-draft', { eventId: this.raid?.id }, 'Groups generated');
  }

  @command('vintage.roster-approve', {
    label: 'Approve and post',
    description: 'Approve drafted party groups and post them to the signup channel.',
    category: 'Officers',
  })
  async approveRoster(): Promise<ElementResult<unknown>> {
    return this.change(
      'roster-approve',
      { eventId: this.raid?.id },
      'Parties approved; posting to the signup channel',
    );
  }

  @command('vintage.roster-move', {
    label: 'Place in a group',
    description: 'Put a signed-up character in a raid group, or back in Unassigned with null.',
    category: 'Officers',
    parameters: {
      type: 'object',
      properties: { signupId: { type: 'string' }, group: { type: ['number', 'null'] } },
      required: ['signupId', 'group'],
    },
  })
  async move(signupId: unknown, group: unknown): Promise<ElementResult<unknown>> {
    if (typeof signupId !== 'string' || (group !== null && !Number.isInteger(group))) {
      return failure({
        code: 'INVALID_PARAMETERS',
        message: 'Give a signup and a group number, or null for Unassigned',
      });
    }
    return this.change(
      'roster-move',
      { signupId, group },
      group === null ? 'Moved to Unassigned' : `Moved to group ${group}`,
    );
  }

  @command('vintage.roster-bench', {
    label: 'Bench',
    description: 'Bench a signed-up character for tonight; they keep their signup.',
    category: 'Officers',
    parameters: {
      type: 'object',
      properties: { signupId: { type: 'string' } },
      required: ['signupId'],
    },
  })
  async bench(signupId: unknown): Promise<ElementResult<unknown>> {
    if (typeof signupId !== 'string') {
      return failure({ code: 'INVALID_PARAMETERS', message: 'Give a signup to bench' });
    }
    return this.change('roster-bench', { signupId }, 'Benched');
  }

  /**
   * Remove a signup. `roster-remove` is destructive, so the first call is the server's preview;
   * nothing changes until `confirmRemove` sends its confirm token back.
   */
  @command('vintage.roster-remove', {
    label: 'Remove from the raid',
    description: 'Preview removing a signup from tonight; confirm to remove it.',
    category: 'Officers',
    parameters: {
      type: 'object',
      properties: { signupId: { type: 'string' } },
      required: ['signupId'],
    },
  })
  async removeSignup(signupId: unknown): Promise<ElementResult<unknown>> {
    if (typeof signupId !== 'string') {
      return failure({ code: 'INVALID_PARAMETERS', message: 'Give a signup to remove' });
    }
    if (!this.canAct) return failure({ code: 'COMMAND_DISABLED', message: 'Busy, or no raid' });
    const name = this.signups.find((s) => s.id === signupId)?.characterName ?? 'this signup';
    this.busy = true;
    try {
      const raw = await getCommandClient().run<{
        preview?: { willRemove?: Partial<TonightSignup> };
        confirmToken?: string;
      }>('roster-remove', { signupId });
      const result = toElementResult(raw);
      if (!result.success) {
        this.say('error', describeError(result));
        return result;
      }
      const token = raw.success ? raw.data?.confirmToken : undefined;
      if (!token) {
        // A server that removed it without asking: nothing left to confirm.
        this.say('success', `Removed ${name}`);
        this.$emit('tonight-changed');
        return result;
      }
      const willRemove = raw.success ? raw.data?.preview?.willRemove : undefined;
      this.pending = { signupId, name, token, summary: removalSummary(willRemove) };
      this.say('idle', '');
      return result;
    } finally {
      this.busy = false;
    }
  }

  async confirmRemove(): Promise<ElementResult<unknown>> {
    const pending = this.pending;
    if (!pending) return failure({ code: 'NOTHING_TO_CONFIRM', message: 'No removal waiting' });
    this.busy = true;
    try {
      const result = toElementResult(
        await getCommandClient().run(
          'roster-remove',
          { signupId: pending.signupId },
          { confirmToken: pending.token },
        ),
      );
      this.pending = null;
      if (!result.success) {
        this.say('error', describeError(result));
        return result;
      }
      this.removedHere.add(pending.signupId);
      this.say('success', `Removed ${pending.name}`);
      this.$emit('tonight-changed');
      return result;
    } finally {
      this.busy = false;
    }
  }

  cancelRemove(): void {
    if (this.pending) this.say('idle', `Kept ${this.pending.name}`);
    this.pending = null;
  }

  @command('vintage.addon-import-get', {
    label: 'Copy the addon import',
    description:
      'Get tonight’s addon import string and copy it for pasting in game. For a split raid ' +
      '(#418), give which sub-raid.',
    category: 'Officers',
    parameters: {
      type: 'object',
      properties: { subRaid: { type: 'number' } },
    },
  })
  async copyImport(subRaid?: unknown): Promise<ElementResult<unknown>> {
    if (!this.raid) return failure({ code: 'COMMAND_DISABLED', message: 'No raid' });
    if (subRaid !== undefined && typeof subRaid !== 'number') {
      return failure({ code: 'INVALID_PARAMETERS', message: 'subRaid must be a number' });
    }
    this.busy = true;
    try {
      const raw = await getCommandClient().read<{ importString: string; characters: number }>(
        'addon-import-get',
        { eventId: this.raid.id, ...(subRaid ? { subRaid } : {}) },
      );
      const result = toElementResult(raw);
      if (!result.success || !raw.success || !raw.data) {
        this.say('error', describeError(result));
        return result;
      }
      this.importString = raw.data.importString;
      let copied = false;
      try {
        await navigator.clipboard.writeText(raw.data.importString);
        copied = true;
      } catch {}
      const label = subRaid ? `Raid ${subRaid} · ` : '';
      this.importNote = `${label}${raw.data.characters} characters${copied ? ', copied' : ', select and copy'}`;
      this.say(
        'success',
        copied ? 'Import copied. Paste it into the Vintage addon.' : 'Import ready below.',
      );
      return result;
    } finally {
      this.busy = false;
    }
  }

  toggleExport(): void {
    this.exportOpen = !this.exportOpen;
  }

  toggleConvert(): void {
    this.convertOpen = !this.convertOpen;
  }

  toggleSplit(): void {
    this.splitOpen = !this.splitOpen;
  }

  @command('vintage.raid-split', {
    label: 'Split into sub-raids',
    description:
      "Split tonight's raid into sub-raids (#418), each a contiguous slice of party groups, run " +
      'and recorded separately. Give null to un-split it back to one raid.',
    category: 'Officers',
    parameters: {
      type: 'object',
      properties: { subRaidCount: { type: ['number', 'null'] } },
      required: ['subRaidCount'],
    },
  })
  async splitRaid(subRaidCount: unknown): Promise<ElementResult<unknown>> {
    if (subRaidCount !== null && subRaidCount !== 2 && subRaidCount !== 4) {
      return failure({ code: 'INVALID_PARAMETERS', message: 'subRaidCount must be 2, 4, or null' });
    }
    return this.change(
      'raid-split',
      { eventId: this.raid?.id, subRaidCount },
      subRaidCount ? `Split into ${subRaidCount} raids` : 'Un-split',
    );
  }

  @command('vintage.raid-subraid-leader', {
    label: 'Set a sub-raid leader',
    description: "Assign or clear who leads one of tonight's sub-raids (#418).",
    category: 'Officers',
    parameters: {
      type: 'object',
      properties: {
        subRaid: { type: 'number' },
        memberId: { type: ['string', 'null'] },
      },
      required: ['subRaid', 'memberId'],
    },
  })
  async setSubRaidLeader(subRaid: unknown, memberId: unknown): Promise<ElementResult<unknown>> {
    if (typeof subRaid !== 'number') {
      return failure({ code: 'INVALID_PARAMETERS', message: 'subRaid must be a number' });
    }
    if (memberId !== null && typeof memberId !== 'string') {
      return failure({ code: 'INVALID_PARAMETERS', message: 'memberId must be a string or null' });
    }
    return this.change(
      'raid-subraid-leader',
      { eventId: this.raid?.id, subRaid, memberId },
      memberId ? `Raid ${subRaid} leader set` : `Raid ${subRaid} leader cleared`,
    );
  }

  pickConvertType(detail: RaidTypePicked): void {
    void this.convertRaid(detail.raidTypeId);
  }

  @command('vintage.raid-convert', {
    label: 'Convert raid type',
    description:
      "Convert tonight's raid to another raid type (#418): updates its instance and size. Anyone " +
      'placed in a group the new size no longer has moves to Standby.',
    category: 'Officers',
    parameters: {
      type: 'object',
      properties: { raidTypeId: { type: 'string' } },
      required: ['raidTypeId'],
    },
  })
  async convertRaid(raidTypeId: unknown): Promise<ElementResult<unknown>> {
    if (typeof raidTypeId !== 'string' || !raidTypeId) {
      return failure({ code: 'INVALID_PARAMETERS', message: 'Give a raid type id' });
    }
    const result = await this.change(
      'raid-convert',
      { eventId: this.raid?.id, raidTypeId },
      'Raid type converted',
    );
    if (result.success) this.convertOpen = false;
    return result;
  }

  setExportText(value: string): void {
    this.exportText = value;
    this.pendingRecord = null;
  }

  pickExportRaid(eventId: string): void {
    this.exportRaidPicked = true;
    this.exportRaidId = eventId;
    this.exportSubRaid = null;
    this.pendingRecord = null;
  }

  pickExportSubRaid(subRaid: number | null): void {
    this.exportSubRaid = subRaid;
    this.pendingRecord = null;
  }

  /**
   * Checks the pasted export against `eventId`, or the raid picked in the panel (the one that
   * started last, until the leader picks another). An empty `eventId` leaves it to the raid the
   * export names, which is set when the addon imported the raid first. For a split raid (#418),
   * the panel's sub-raid picker says which sub-raid it's for.
   */
  @command('vintage.raid-export-check', {
    label: 'Check a raid export',
    description:
      'Read a raid export string from the Vintage addon and match it to a raid: attendance, loot, ' +
      'who was not signed up, and who did not show. Records nothing. Without eventId it uses the ' +
      'raid picked in the panel; an empty eventId uses the raid the export names.',
    category: 'Officers',
    parameters: {
      type: 'object',
      properties: { eventId: { type: 'string' } },
    },
  })
  async checkExport(eventId?: unknown): Promise<ElementResult<unknown>> {
    if (eventId !== undefined && typeof eventId !== 'string') {
      return failure({ code: 'INVALID_PARAMETERS', message: 'eventId must be a raid id' });
    }
    const exportString = this.exportText.trim();
    if (!exportString)
      return failure({ code: 'COMMAND_DISABLED', message: 'Paste an export first' });
    const target = eventId ?? this.exportRaidId;
    this.busy = true;
    this.pendingRecord = null;
    this.exportRecorded = null;
    try {
      const raw = await getCommandClient().read<TonightExportCheck>('raid-export-check', {
        exportString,
        ...(target ? { eventId: target } : {}),
        ...(this.exportSubRaid ? { subRaid: this.exportSubRaid } : {}),
      });
      const result = toElementResult(raw);
      if (!result.success || !raw.success || !raw.data) {
        this.exportCheck = null;
        this.say('error', describeError(result));
        return result;
      }
      this.exportCheck = raw.data;
      this.exportSummary = String(result.metadata?.reasoning ?? '');
      this.say('success', 'Export checked. Nothing was saved.');
      return result;
    } finally {
      this.busy = false;
    }
  }

  /**
   * Preview recording the pasted export (`raid-export-record` is destructive, officer tier).
   * Nothing is saved until `confirmRecord()` sends the returned confirm token back.
   */
  @command('vintage.raid-export-record', {
    label: 'Record a raid export',
    description:
      'Preview recording a raid export from the Vintage addon: attendance, loot, boss kills for ' +
      'the progress ledger, and completing the raid. Confirm to save.',
    category: 'Officers',
    parameters: {
      type: 'object',
      properties: { eventId: { type: 'string' } },
    },
  })
  async recordExport(eventId?: unknown): Promise<ElementResult<unknown>> {
    if (eventId !== undefined && typeof eventId !== 'string') {
      return failure({ code: 'INVALID_PARAMETERS', message: 'eventId must be a raid id' });
    }
    if (this.busy) return failure({ code: 'COMMAND_DISABLED', message: 'Busy' });
    const exportString = this.exportText.trim();
    if (!exportString)
      return failure({ code: 'COMMAND_DISABLED', message: 'Paste an export first' });
    const target = eventId ?? this.exportRaidId;
    this.busy = true;
    this.exportRecorded = null;
    try {
      const raw = await getCommandClient().run<
        {
          preview?: TonightExportRecordPreview;
          confirmToken?: string;
        } & Partial<TonightExportRecorded>
      >('raid-export-record', {
        exportString,
        ...(target ? { eventId: target } : {}),
        ...(this.exportSubRaid ? { subRaid: this.exportSubRaid } : {}),
      });
      const result = toElementResult(raw);
      if (!result.success || !raw.success || !raw.data) {
        this.pendingRecord = null;
        this.say('error', describeError(result));
        return result;
      }
      const token = raw.data.confirmToken;
      const preview = raw.data.preview;
      if (preview?.unchanged) {
        this.pendingRecord = null;
        this.exportRecorded = preview as unknown as TonightExportRecorded;
        this.exportRecordedSummary = `${preview.event.name} already has this export recorded; nothing changed`;
        this.say('success', this.exportRecordedSummary);
        return result;
      }
      if (!token) {
        // Server recorded directly without a confirm step.
        this.pendingRecord = null;
        this.exportRecorded = raw.data as TonightExportRecorded;
        this.exportRecordedSummary = String(result.metadata?.reasoning ?? 'Export recorded');
        this.say('success', this.exportRecordedSummary);
        this.$emit('tonight-changed');
        return result;
      }
      if (!preview) {
        this.pendingRecord = null;
        this.say('error', 'Server returned no preview for recording this export.');
        return result;
      }
      if (preview.check) {
        this.exportCheck = preview.check;
        this.exportSummary = recordPreviewSummary(preview);
      }
      this.pendingRecord = {
        exportString,
        eventId: target,
        token,
        preview,
        summary: recordPreviewSummary(preview),
      };
      this.say('idle', '');
      return result;
    } finally {
      this.busy = false;
    }
  }

  async confirmRecord(): Promise<ElementResult<unknown>> {
    if (this.busy) return failure({ code: 'COMMAND_DISABLED', message: 'Busy' });
    const pending = this.pendingRecord;
    if (!pending) return failure({ code: 'NOTHING_TO_CONFIRM', message: 'No export waiting' });
    this.busy = true;
    try {
      const raw = await getCommandClient().run<TonightExportRecorded>(
        'raid-export-record',
        {
          exportString: pending.exportString,
          ...(pending.eventId ? { eventId: pending.eventId } : {}),
        },
        { confirmToken: pending.token },
      );
      const result = toElementResult(raw);
      this.pendingRecord = null;
      if (!result.success || !raw.success) {
        this.say('error', describeError(result));
        return result;
      }
      this.exportRecorded = raw.data ?? null;
      this.exportRecordedSummary = String(
        result.metadata?.reasoning ?? `Recorded ${pending.preview.event.name}`,
      );
      this.say('success', this.exportRecordedSummary);
      this.$emit('tonight-changed');
      return result;
    } finally {
      this.busy = false;
    }
  }

  cancelRecord(): void {
    if (this.pendingRecord) this.say('idle', 'Export not recorded.');
    this.pendingRecord = null;
  }

  private async change(
    name: string,
    input: Record<string, unknown>,
    done: string,
  ): Promise<ElementResult<unknown>> {
    if (!this.canAct) return failure({ code: 'COMMAND_DISABLED', message: 'Busy, or no raid' });
    this.busy = true;
    try {
      const result = toElementResult(await getCommandClient().run(name, input));
      if (!result.success) {
        this.say('error', describeError(result));
        return result;
      }
      this.say('success', String(result.metadata?.reasoning ?? done));
      this.$emit('tonight-changed');
      return result;
    } finally {
      this.busy = false;
    }
  }

  private say(kind: 'idle' | 'error' | 'success', text: string): void {
    this.statusKind = kind;
    this.statusText = text;
  }
}

if (!customElements.get('vintage-tonight')) {
  await VintageTonight.define({ name: 'vintage-tonight', template, styles });
}
