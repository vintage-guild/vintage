// Party draft: tanks in Group 1, melee in the next groups, healers together, then ranged; any group
// a leader already set with roster-move stays, even one holding more than five (#410). Party
// needs then move providers to the groups that want them, in priority order (the comp-rules plan,
// #421): the guild defaults put the Shadow Priest and Shamans with the healers and a Paladin with
// the tanks; a boss can add its own. Pure and deterministic.
import type { GameFlavor, Role } from '@vintage/wow-data';
import { buffsFor } from './catalog';
import {
  catalogIndex,
  type Need,
  type NeedSource,
  partyPrioritiesFor,
  reachesRaid,
  slotOf,
  sourceKey,
  suppliesSource,
} from './needs';
import type { Requirement } from './types';

export interface GroupMember {
  id: string;
  role: Role;
  /** Existing leader-assigned group (1..groupCount), or null if unassigned. */
  group: number | null;
  /** Class and spec, for party needs (a Shadow Priest with the healers); without them, by role only. */
  class?: string;
  spec?: string;
  /** For profession and item needs (an Engineer, fire resistance gear). */
  professions?: readonly string[];
  items?: readonly string[];
}

export interface PartyGroup {
  group: number;
  ids: string[];
}

/** How one need is covered: raid-wide (`group: null`) or for one group. */
export interface NeedCoverage {
  need: string;
  label: string;
  /** The group it was checked for, or null for a raid-wide need. */
  group: number | null;
  /** Who covers it (one per group; up to `count` raid-wide). Empty when missing. */
  by: string[];
  /** The source each of `by` uses (`'retribution-aura'`, `'profession:engineering'`). */
  sources: string[];
  /** Providers it wants here: 1 per group, `count` raid-wide. */
  want: number;
  met: boolean;
  /** Covered from anywhere in the raid (a raid-wide need, or a source that reaches the raid). */
  raidWide: boolean;
}

export interface GroupDraftResult {
  /** Map of signup id -> assigned group number (1..groupCount, or > groupCount for preserved out-of-range groups). */
  assignments: Map<string, number>;
  /** Groups 1..groupCount in order, each with up to `groupSize` member ids (more in `overSize`). */
  groups: PartyGroup[];
  /** Leader-assigned groups past `groupCount` (e.g., Group 6 after shrinking 40 -> 20), preserved instead of dropped. */
  outOfRange: PartyGroup[];
  /** Seated member ids that did not fit into any group 1..groupCount (past raid capacity). */
  overflow: string[];
  /**
   * Groups 1..groupCount holding more than `groupSize`, because a leader placed more there. The
   * draft keeps them as placed; approving or locking refuses until they're back to `groupSize`.
   */
  overSize: number[];
  /** Each need, in priority order: raid-wide once, party needs once per group that wants them. */
  coverage: NeedCoverage[];
}

export interface GroupDraftOptions {
  raidSize: number;
  groupSize?: number;
  /**
   * Party needs in priority order. Defaults to the flavor's (`partyPrioritiesFor`: Forever's
   * `DEFAULT_PARTY_PRIORITIES`, none on retail); `[]` places by role only.
   */
  needs?: readonly Need[];
  /** Where buff sources are looked up. Defaults to the flavor's (`buffsFor`). */
  catalog?: readonly Requirement[];
  /** The deployment's game, for the defaults above. Defaults to `forever`. */
  flavor?: GameFlavor;
}

function keepPresetGroups(
  members: readonly GroupMember[],
  buckets: GroupMember[][],
  outOfRangeBuckets: Map<number, GroupMember[]>,
  assignments: Map<string, number>,
): GroupMember[] {
  const unassigned: GroupMember[] = [];
  for (const m of members) {
    if (m.group !== null && Number.isInteger(m.group) && m.group > buckets.length) {
      const list = outOfRangeBuckets.get(m.group) ?? [];
      list.push(m);
      outOfRangeBuckets.set(m.group, list);
      assignments.set(m.id, m.group);
      continue;
    }
    const valid =
      m.group !== null && Number.isInteger(m.group) && m.group >= 1 && m.group <= buckets.length;
    if (valid && m.group !== null) {
      buckets[m.group - 1]!.push(m);
      assignments.set(m.id, m.group);
    } else {
      unassigned.push(m);
    }
  }
  return unassigned;
}

/** A provider moved to a group for a need. Pins are never undone, so the loop ends. */
interface Pin {
  member: GroupMember;
  group: number;
}

interface Layout {
  buckets: GroupMember[][];
  assignments: Map<string, number>;
  overflow: string[];
  /** Where the healers start (0-based). */
  healerStart: number;
}

/**
 * Seats everyone by role around the leader's groups and the pins: tanks from Group 1, melee from
 * the first group with room, healers together from `healerStart` (by default the first group
 * with no tank, melee, or leader pick), then ranged. The draft keeps the first layout's
 * `healerStart` for every layout after, so moving a melee provider out never slides the healers
 * a group over and strands a provider moved in for them.
 */
function layout(
  preset: readonly GroupMember[][],
  unassigned: readonly GroupMember[],
  pins: readonly Pin[],
  groupSize: number,
  fixedHealerStart?: number,
): Layout {
  const groupCount = preset.length;
  const buckets = preset.map((b) => [...b]);
  const assignments = new Map<string, number>();
  for (const [i, b] of buckets.entries()) for (const m of b) assignments.set(m.id, i + 1);
  const anchored = buckets.map((b) => b.length > 0);
  const pinned = new Set<string>();
  for (const p of pins) {
    buckets[p.group - 1]!.push(p.member);
    assignments.set(p.member.id, p.group);
    pinned.add(p.member.id);
  }
  const overflow: string[] = [];
  const place = (m: GroupMember, from = 0, anchor = false) => {
    for (let k = 0; k < groupCount; k++) {
      const i = (from + k) % groupCount;
      if (buckets[i]!.length < groupSize) {
        buckets[i]!.push(m);
        assignments.set(m.id, i + 1);
        if (anchor) anchored[i] = true;
        return;
      }
    }
    overflow.push(m.id);
  };
  const ofRole = (role: Role) => unassigned.filter((m) => m.role === role && !pinned.has(m.id));
  for (const m of ofRole('tank')) place(m, 0, true);
  for (const m of ofRole('melee')) place(m, 0, true);
  const firstFree = anchored.indexOf(false);
  const healerStart = fixedHealerStart ?? Math.max(firstFree, 0);
  for (const m of ofRole('healer')) place(m, healerStart);
  for (const m of ofRole('ranged')) place(m);
  return { buckets, assignments, overflow, healerStart };
}

interface Cover {
  need: number;
  group: number | null;
  by: GroupMember[];
  sources: NeedSource[];
  want: number;
  /** Covered from anywhere in the raid, so it never holds anyone in their group. */
  raidWide: boolean;
}

/** Which slots each member has used (a Paladin's one aura). Copied for each branch tried. */
class SlotBook {
  private readonly used: Map<string, Set<string>>;

  constructor(
    private readonly index: Map<string, Requirement>,
    from?: SlotBook,
  ) {
    this.used = new Map([...(from?.used ?? [])].map(([id, set]) => [id, new Set(set)]));
  }

  free(m: GroupMember, source: NeedSource): boolean {
    const slot = slotOf(source, this.index);
    return slot === undefined || !this.used.get(m.id)?.has(slot);
  }

  use(m: GroupMember, source: NeedSource): void {
    const slot = slotOf(source, this.index);
    if (slot === undefined) return;
    const set = this.used.get(m.id) ?? new Set<string>();
    set.add(slot);
    this.used.set(m.id, set);
  }
}

/** `a` covers more than `b`: the first cover (in priority order) where they differ is met in `a`. */
function coversMore(a: readonly Cover[], b: readonly Cover[]): boolean {
  for (const [i, c] of a.entries()) {
    const met = c.by.length >= c.want;
    const other = b[i]!.by.length >= b[i]!.want;
    if (met !== other) return met;
  }
  return false;
}

interface CoverContext {
  buckets: readonly GroupMember[][];
  everyone: readonly GroupMember[];
  needs: readonly Need[];
  index: Map<string, Requirement>;
}

/** Up to `want` members of `pool` who can supply the need, best source first. */
function pick(
  ctx: CoverContext,
  book: SlotBook,
  pool: readonly GroupMember[],
  need: Need,
  want: number,
): { by: GroupMember[]; sources: NeedSource[] } {
  const by: GroupMember[] = [];
  const sources: NeedSource[] = [];
  for (const source of need.sources) {
    for (const m of pool) {
      if (by.length >= want) break;
      if (by.includes(m) || !suppliesSource(m, source, ctx.index) || !book.free(m, source))
        continue;
      by.push(m);
      sources.push(source);
      book.use(m, source);
    }
  }
  return { by, sources };
}

/** The best-ranked raid-wide source someone seated can run, if any. */
function raidWideSource(ctx: CoverContext, book: SlotBook, need: Need): NeedSource | undefined {
  return need.sources.find(
    (s) =>
      reachesRaid(s, ctx.index) &&
      ctx.everyone.some((m) => suppliesSource(m, s, ctx.index) && book.free(m, s)),
  );
}

/**
 * Need `n` covered raid-wide by one provider of `source` for every wanted group, then the needs
 * after it. When the source uses a slot, each provider is tried and the one leaving the lower
 * needs best covered wins (a handful of Paladins, so this stays small).
 */
function raidWideFrom(
  ctx: CoverContext,
  book: SlotBook,
  n: number,
  groups: readonly number[],
  source: NeedSource,
): Cover[] {
  const options = ctx.everyone.filter(
    (m) => suppliesSource(m, source, ctx.index) && book.free(m, source),
  );
  const branch = (m: GroupMember): Cover[] => {
    const after = new SlotBook(ctx.index, book);
    after.use(m, source);
    const here = groups.map(
      (group): Cover => ({ need: n, group, by: [m], sources: [source], want: 1, raidWide: true }),
    );
    return [...here, ...coverFrom(ctx, after, n + 1)];
  };
  let best = branch(options[0]!);
  if (slotOf(source, ctx.index) === undefined) return best;
  for (const m of options.slice(1)) {
    const tried = branch(m);
    if (coversMore(tried, best)) best = tried;
  }
  return best;
}

/** Covers for needs `start` onward, in priority order. */
function coverFrom(ctx: CoverContext, book: SlotBook, start: number): Cover[] {
  const covers: Cover[] = [];
  for (let n = start; n < ctx.needs.length; n++) {
    const need = ctx.needs[n]!;
    if (need.groups === 'raid') {
      const want = need.count ?? 1;
      covers.push({
        need: n,
        group: null,
        want,
        raidWide: true,
        ...pick(ctx, book, ctx.everyone, need, want),
      });
      continue;
    }
    const groups = wantedGroups(ctx.buckets, need);
    const source = raidWideSource(ctx, book, need);
    if (source && groups.length > 0)
      return [...covers, ...raidWideFrom(ctx, book, n, groups, source)];
    for (const g of groups) {
      const party = pick(ctx, book, ctx.buckets[g - 1]!, need, 1);
      covers.push({ need: n, group: g, want: 1, raidWide: false, ...party });
    }
  }
  return covers;
}

/**
 * Who covers what in a layout, need by need in priority order. A member covers a party need for
 * their own group only, and fills each slot once (one aura per Paladin); the best-ranked source
 * anyone in the group can supply wins. A raid-wide source (a resistance aura or totem) covers
 * every group at once from wherever its provider sits; when it's available, it covers the need.
 */
function coverageOf(
  buckets: readonly GroupMember[][],
  needs: readonly Need[],
  index: Map<string, Requirement>,
): Cover[] {
  return coverFrom({ buckets, everyone: buckets.flat(), needs, index }, new SlotBook(index), 0);
}

/**
 * The groups (1-based) that want a party need, in the order they get a provider: for roles, the
 * groups holding the most of the first role first (a lone healer spilled into a ranged group
 * comes last), then the next role's.
 */
function wantedGroups(buckets: readonly GroupMember[][], need: Need): number[] {
  if (need.groups === 'raid') return [];
  const groups: number[] = [];
  if (need.groups === 'every') {
    for (const [i, b] of buckets.entries()) if (b.length > 0) groups.push(i + 1);
    return groups;
  }
  for (const role of need.groups) {
    const holding = buckets
      .map((b, i) => ({ group: i + 1, n: b.filter((m) => m.role === role).length }))
      .filter((g) => g.n > 0 && !groups.includes(g.group))
      .sort((a, b) => b.n - a.n || a.group - b.group);
    groups.push(...holding.map((g) => g.group));
  }
  return groups;
}

/** Each covering member's most important cover: its place in `covers` (priority order). */
function coveringAt(covers: readonly Cover[]): Map<string, number> {
  const covering = new Map<string, number>();
  for (const [at, c] of covers.entries()) {
    // Raid-wide cover doesn't depend on the group, so it never holds a member in place.
    if (c.raidWide) continue;
    for (const m of c.by) if (!covering.has(m.id)) covering.set(m.id, at);
  }
  return covering;
}

/** Who may move for the cover at `at`: those covering nothing, then those covering least. */
function willingFor(
  at: number,
  movable: readonly GroupMember[],
  covering: ReadonlyMap<string, number>,
): GroupMember[] {
  const willing = movable.filter((m) => (covering.get(m.id) ?? Infinity) > at);
  return [
    ...willing.filter((m) => !covering.has(m.id)),
    ...willing
      .filter((m) => covering.has(m.id))
      .sort((a, b) => covering.get(b.id)! - covering.get(a.id)!),
  ];
}

/**
 * The next pin, or null when every party need is covered or nobody is left to move. Walks the
 * needs in priority order and their groups in order; for the first one missing, moves a member
 * who can supply its best source, who isn't a leader pick or already pinned, and whose own cover
 * matters less (comes later in `covers`: a lower need, or a later group for this one). Members
 * covering nothing go first (in input order), then those whose cover matters least.
 */
function nextPin(
  covers: readonly Cover[],
  needs: readonly Need[],
  movable: readonly GroupMember[],
  groupLoad: (group: number) => number,
  groupSize: number,
  index: Map<string, Requirement>,
): Pin | null {
  const covering = coveringAt(covers);
  for (const [at, c] of covers.entries()) {
    if (c.group === null || c.by.length >= c.want) continue;
    if (groupLoad(c.group) >= groupSize) continue;
    const need = needs[c.need]!;
    const ordered = willingFor(at, movable, covering);
    for (const source of need.sources) {
      // Moving someone never helps a raid-wide source: it reaches every group already.
      if (reachesRaid(source, index)) continue;
      const member = ordered.find((m) => suppliesSource(m, source, index));
      if (member) return { member, group: c.group };
    }
  }
  return null;
}

/**
 * Draft raid parties (groups 1..N, 5 per group by default).
 * 1. Keeps leader-set groups when in range, even past `groupSize` (reported in `overSize`).
 * 2. Seats by role: tanks from Group 1, melee next, healers together from the first group with
 *    no tank or melee, ranged in the seats left.
 * 3. For each party need in priority order, a group that wants it and lacks it gets a provider
 *    moved in, while one is free; then everyone else is seated again around them. Repeats until
 *    nothing changes.
 * 4. Reports coverage for every need, met or missing.
 */
export function groupDraft(
  members: readonly GroupMember[],
  options: GroupDraftOptions,
): GroupDraftResult {
  const groupSize = options.groupSize ?? 5;
  const groupCount = Math.max(1, Math.ceil(options.raidSize / groupSize));
  const needs = options.needs ?? partyPrioritiesFor(options.flavor);
  const index = catalogIndex(options.catalog ?? buffsFor(options.flavor));
  const preset: GroupMember[][] = Array.from({ length: groupCount }, () => []);
  const outOfRangeBuckets = new Map<number, GroupMember[]>();
  const presetAssignments = new Map<string, number>();
  const unassigned = keepPresetGroups(members, preset, outOfRangeBuckets, presetAssignments);

  const pins: Pin[] = [];
  const groupLoad = (group: number) =>
    preset[group - 1]!.length + pins.filter((p) => p.group === group).length;
  let current = layout(preset, unassigned, pins, groupSize);
  let covers = coverageOf(current.buckets, needs, index);
  for (;;) {
    const pinnedIds = new Set(pins.map((p) => p.member.id));
    // Only seated members move: someone past capacity stays in overflow.
    const movable = unassigned.filter((m) => !pinnedIds.has(m.id) && current.assignments.has(m.id));
    const pin = nextPin(covers, needs, movable, groupLoad, groupSize, index);
    if (!pin) break;
    pins.push(pin);
    current = layout(preset, unassigned, pins, groupSize, current.healerStart);
    covers = coverageOf(current.buckets, needs, index);
  }

  const assignments = new Map(presetAssignments);
  for (const [id, g] of current.assignments) assignments.set(id, g);
  const outOfRange: PartyGroup[] = [...outOfRangeBuckets.entries()]
    .sort(([a], [b]) => a - b)
    .map(([group, list]) => ({ group, ids: list.map((m) => m.id) }));

  return {
    assignments,
    groups: current.buckets.map((b, i) => ({ group: i + 1, ids: b.map((m) => m.id) })),
    outOfRange,
    overflow: current.overflow,
    overSize: current.buckets.flatMap((b, i) => (b.length > groupSize ? [i + 1] : [])),
    coverage: covers.map((c) => {
      const need = needs[c.need]!;
      return {
        need: need.id,
        label: need.label,
        group: c.group,
        by: c.by.map((m) => m.id),
        sources: c.sources.map(sourceKey),
        want: c.want,
        met: c.by.length >= c.want,
        raidWide: c.raidWide,
      };
    }),
  };
}
