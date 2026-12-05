// Raid types (#418): the raids a guild runs, by name, seats, and boss count. The launch raids are
// built in (from progress's data); leaders add more. Pure: data in, data out.
import { RAID_SIZES } from '@vintage/comp-solver';
import { LAUNCH_RAIDS } from '@vintage/progress/contract';

/** Longest raid type name. */
export const RAID_TYPE_NAME_MAX = 60;
/** Most bosses a raid type may list. */
export const RAID_TYPE_BOSSES_MAX = 30;
/** Seats a raid type may have; one list, so a new size is a one-line change (comp-solver). */
export const RAID_TYPE_SIZES: readonly number[] = RAID_SIZES;

/** A raid type a leader added, as stored. */
export interface RaidTypeRecord {
  id: string;
  guildId: string;
  name: string;
  /** Seats: one of {@link RAID_TYPE_SIZES}. */
  size: number;
  bosses: number;
  createdBy: string;
  createdAt: number;
}

/** A raid type as surfaces see it: a built-in launch raid or one the guild added. */
export interface RaidType {
  /** The progress raid id for a built-in (`barrow-deeps`), the stored id otherwise. */
  id: string;
  name: string;
  size: number;
  bosses: number;
  builtIn: boolean;
}

/** The launch raids, always present, from progress's data. */
export const BUILT_IN_RAID_TYPES: readonly RaidType[] = LAUNCH_RAIDS.map((raid) => ({
  id: raid.id,
  name: raid.name,
  size: raid.size,
  bosses: raid.bosses.length,
  builtIn: true,
}));

/**
 * Case-, space-, and apostrophe-insensitive key, so "onyxia’s  lair" (a phone's curly
 * apostrophe) matches "Onyxia's Lair".
 */
export const raidTypeKey = (name: string) =>
  name
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[‘’`´]/g, "'")
    .toLowerCase();

/** Built-ins first, then the guild's, each by size then name. */
export function mergeRaidTypes(added: readonly RaidTypeRecord[]): RaidType[] {
  const builtInKeys = new Set(BUILT_IN_RAID_TYPES.map((t) => raidTypeKey(t.name)));
  const guild = added
    .filter((t) => !builtInKeys.has(raidTypeKey(t.name)))
    .map(({ id, name, size, bosses }) => ({ id, name, size, bosses, builtIn: false }));
  const order = (a: RaidType, b: RaidType) => a.size - b.size || a.name.localeCompare(b.name);
  return [...[...BUILT_IN_RAID_TYPES].sort(order), ...guild.sort(order)];
}

/** The raid type with this name, built in or added, if any. */
export function findRaidType(types: readonly RaidType[], name: string): RaidType | null {
  const key = raidTypeKey(name);
  return types.find((t) => raidTypeKey(t.name) === key) ?? null;
}

/** The raid type with this id (a progress raid id for a built-in, a stored id otherwise). */
export function findRaidTypeById(types: readonly RaidType[], id: string): RaidType | null {
  return types.find((t) => t.id === id) ?? null;
}
