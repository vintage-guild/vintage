// Party draft: tanks in Group 1, melee in the next groups, the healers together with the Shadow
// Priest (whose Dark Inspiration lifts the party's Spirit), then ranged; any group a leader
// already set with roster-move stays, even one holding more than five (#410). Pure and
// deterministic. The comp-rules plan replaces the fixed Shadow Priest rule with officer-editable
// priorities.
import type { Role } from '@vintage/wow-data';

export interface GroupMember {
  id: string;
  role: Role;
  /** Existing leader-assigned group (1..groupCount), or null if unassigned. */
  group: number | null;
  /** Class and spec, so a Shadow Priest can go with the healers; without them, by role only. */
  class?: string;
  spec?: string;
}

export interface PartyGroup {
  group: number;
  ids: string[];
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
      m.group !== null &&
      Number.isInteger(m.group) &&
      m.group >= 1 &&
      m.group <= buckets.length;
    if (valid && m.group !== null) {
      buckets[m.group - 1]!.push(m);
      assignments.set(m.id, m.group);
    } else {
      unassigned.push(m);
    }
  }
  return unassigned;
}

/** A Shadow Priest playing dps; one switched to healer for the night is placed as a healer. */
const isShadowPriest = (m: GroupMember) =>
  m.class === 'priest' && m.spec === 'shadow' && m.role === 'ranged';

/**
 * Draft raid parties (groups 1..N, 5 per group by default).
 * 1. Keeps leader-set groups when in range, even past `groupSize` (reported in `overSize`).
 * 2. Tanks fill from Group 1, then melee from the first group with room.
 * 3. Healers fill together from the first empty group, so they share party buffs. Each healer
 *    group of up to four starts with a Shadow Priest while there are any; spare ones are ranged.
 * 4. Ranged fill the seats left, from Group 1.
 */
export function groupDraft(
  members: readonly GroupMember[],
  options: { raidSize: number; groupSize?: number },
): GroupDraftResult {
  const groupSize = options.groupSize ?? 5;
  const groupCount = Math.max(1, Math.ceil(options.raidSize / groupSize));
  const buckets: GroupMember[][] = Array.from({ length: groupCount }, () => []);
  const outOfRangeBuckets = new Map<number, GroupMember[]>();
  const assignments = new Map<string, number>();

  const unassigned = keepPresetGroups(members, buckets, outOfRangeBuckets, assignments);
  const overflow: string[] = [];
  /** Seats `m` in the first group with room, looking from `from` and wrapping to Group 1. */
  const place = (m: GroupMember, from = 0) => {
    for (let k = 0; k < groupCount; k++) {
      const i = (from + k) % groupCount;
      if (buckets[i]!.length < groupSize) {
        buckets[i]!.push(m);
        assignments.set(m.id, i + 1);
        return;
      }
    }
    overflow.push(m.id);
  };
  const ofRole = (role: Role) => unassigned.filter((m) => m.role === role && !isShadowPriest(m));

  for (const m of ofRole('tank')) place(m);
  for (const m of ofRole('melee')) place(m);

  const healers = ofRole('healer');
  const shadow = unassigned.filter(isShadowPriest);
  const withHealers = healers.length
    ? shadow.slice(0, Math.ceil(healers.length / (groupSize - 1)))
    : [];
  const firstEmpty = buckets.findIndex((b) => b.length === 0);
  const start = firstEmpty >= 0 ? firstEmpty : 0;
  for (const [j, m] of withHealers.entries()) place(m, start + j);
  for (const m of healers) place(m, start);

  for (const m of [...ofRole('ranged'), ...shadow.filter((m) => !withHealers.includes(m))]) {
    place(m);
  }

  const outOfRange: PartyGroup[] = [...outOfRangeBuckets.entries()]
    .sort(([a], [b]) => a - b)
    .map(([group, list]) => ({ group, ids: list.map((m) => m.id) }));

  return {
    assignments,
    groups: buckets.map((b, i) => ({ group: i + 1, ids: b.map((m) => m.id) })),
    outOfRange,
    overflow,
    overSize: buckets.flatMap((b, i) => (b.length > groupSize ? [i + 1] : [])),
  };
}
