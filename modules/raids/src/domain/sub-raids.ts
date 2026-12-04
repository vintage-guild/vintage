// Splitting one raid into sub-raids within the same event (#418). A sub-raid is never stored as
// its own entity: only `event.subRaidCount` (null: not split) and `event.subRaidLeaders`. Which
// party groups (1..ceil(size/PARTY_SIZE)) belong to which sub-raid is pure group-range math, so
// roster-move, groupDraft, and the addon import all keep working unchanged; a sub-raid is just a
// contiguous slice of the same groups 1..N. Pure: data in, data out.
import type { Signup } from '../contract';
import { PARTY_SIZE } from './comp';
import { RAID_TYPE_SIZES } from './raid-types';

/** How many pieces a split may make; the examples in #418 are all 2 or 4. */
export const SUB_RAID_COUNTS: readonly number[] = [2, 4];

/** Party groups (1..N) one sub-raid holds, once `size` splits `subRaidCount` ways. */
export function groupsPerSubRaid(size: number, subRaidCount: number): number {
  return Math.ceil(size / PARTY_SIZE / subRaidCount);
}

/**
 * Why `size` can't split `subRaidCount` ways: each piece must itself be a raid size
 * (`RAID_TYPE_SIZES`), so 20 splits into 10s, 40 into 20s or 10s, but not into 5s.
 */
export function subRaidSplitInvalid(size: number | null, subRaidCount: number): string | null {
  if (size === null || size % subRaidCount !== 0) {
    return `${size ?? 'No'} doesn’t divide evenly into ${subRaidCount} sub-raids`;
  }
  const subSize = size / subRaidCount;
  if (!RAID_TYPE_SIZES.includes(subSize)) {
    return `${subSize} isn’t a raid size (${RAID_TYPE_SIZES.join(', ')})`;
  }
  return null;
}

/** The sub-raid (1-based) a party group belongs to; null before the raid is split. */
export function subRaidOfGroup(
  group: number,
  size: number,
  subRaidCount: number | null | undefined,
): number | null {
  if (!subRaidCount) return null;
  return Math.ceil(group / groupsPerSubRaid(size, subRaidCount));
}

/** The global party groups one sub-raid owns. */
export function subRaidGroupRange(
  subRaid: number,
  size: number,
  subRaidCount: number,
): { min: number; max: number } {
  const perSub = groupsPerSubRaid(size, subRaidCount);
  return { min: (subRaid - 1) * perSub + 1, max: subRaid * perSub };
}

/** A global group number, renumbered 1-based within its own sub-raid (for the addon and posts). */
export function localGroupOf(group: number, size: number, subRaidCount: number): number {
  return ((group - 1) % groupsPerSubRaid(size, subRaidCount)) + 1;
}

/**
 * Only the signups seated in `subRaid`'s own groups, as `raid-export-check`/`-record` match
 * against; every signup, unfiltered, when the raid isn't split (`subRaidCount` or `subRaid` null).
 */
export function signupsInSubRaid(
  signups: readonly Signup[],
  size: number,
  subRaidCount: number | null,
  subRaid: number | null,
): Signup[] {
  if (subRaidCount === null || subRaid === null) return [...signups];
  const { min, max } = subRaidGroupRange(subRaid, size, subRaidCount);
  return signups.filter((s) => s.group !== null && s.group >= min && s.group <= max);
}
