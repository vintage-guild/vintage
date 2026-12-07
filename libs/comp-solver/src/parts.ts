// A raid night of several raids run back to back by the same signups ("Onyxia's Lair, then
// Barrow Deeps ×2"). Each part is a raid type and how many groups it runs as; a part in 2 or 4
// groups is the raid's sub-raid split. Pure: shared by the raids commands and the site's forms.
import { RAID_SIZES } from './types';

/** How many groups one part may run as: whole, or split in 2 or 4. */
export const PART_GROUPS = [1, 2, 4] as const;
export type PartGroups = (typeof PART_GROUPS)[number];

/** The most raids one night may chain. */
export const RAID_PARTS_MAX = 4;

/** One raid of the night, as stored: the raid type's id, name, and seats, and its groups. */
export interface RaidPart {
  raidTypeId: string;
  name: string;
  size: number;
  groups: number;
}

/** "Barrow Deeps ×2", or just the name for one group. */
export const partLabel = (part: Pick<RaidPart, 'name' | 'groups'>): string =>
  part.groups > 1 ? `${part.name} ×${part.groups}` : part.name;

/** "Onyxia's Lair, then Barrow Deeps ×2": the night's instance, in the order it runs. */
export const partsLabel = (parts: readonly Pick<RaidPart, 'name' | 'groups'>[]): string =>
  parts.map(partLabel).join(', then ');

const seatsOf = (part: Pick<RaidPart, 'size' | 'groups'>) => part.size * part.groups;

/**
 * Seats for the night: the largest split part when there is one (Barrow Deeps ×2 seats 20, and
 * a 40-player Onyxia runs with whoever is there), else the largest part.
 */
export function partsSeats(parts: readonly Pick<RaidPart, 'size' | 'groups'>[]): number {
  const split = parts.filter((p) => p.groups > 1);
  return Math.max(0, ...(split.length ? split : parts).map(seatsOf));
}

/** The night's sub-raid count (its split parts' groups), or null when no part splits. */
export function partsSplit(parts: readonly Pick<RaidPart, 'groups'>[]): number | null {
  return parts.find((p) => p.groups > 1)?.groups ?? null;
}

/** Why these parts can't make one night, in a sentence a leader reads, or null when they can. */
export function partsInvalid(
  parts: readonly Pick<RaidPart, 'name' | 'size' | 'groups'>[],
): string | null {
  if (parts.length === 0) return 'Pick at least one raid';
  if (parts.length > RAID_PARTS_MAX) return `A night holds at most ${RAID_PARTS_MAX} raids`;
  const tooBig = parts.find((p) => seatsOf(p) > 40);
  if (tooBig) {
    return `${partLabel(tooBig)} needs ${seatsOf(tooBig)} players; a raid holds at most 40`;
  }
  const counts = new Set(parts.filter((p) => p.groups > 1).map((p) => p.groups));
  if (counts.size > 1) return 'Split every split raid the same way, ×2 or ×4';
  const split = parts.filter((p) => p.groups > 1);
  const seats = partsSeats(parts);
  const uneven = split.find((p) => seatsOf(p) !== seats);
  if (uneven) {
    return `${partLabel(uneven)} seats ${seatsOf(uneven)} but the night seats ${seats}; split raids need the same seats`;
  }
  if (!(RAID_SIZES as readonly number[]).includes(seats)) {
    return `${seats} isn't a raid size (${RAID_SIZES.join(', ')})`;
  }
  return null;
}
