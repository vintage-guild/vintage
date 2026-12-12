// Event kinds (#151): raids, dungeons, battlegrounds, and anything else, planned by one solver.
// The kind sets which sizes are allowed, the default role targets, whether raid buffs count as
// gaps, and the word people see. Here, not in the raids module, so the raids commands, the
// coordinator card, and the site forms share one set of rules. Pure.
//
// `other` is the catch-all (a levelling group anyone can join): its size and instance are
// optional. No size means open: no cap and no queue. `mythic-plus` (a retail keystone dungeon)
// exists only in the retail flavor (`kindsFor`).
import {
  DEFAULT_GAME_FLAVOR,
  DIFFICULTY_LABELS,
  type GameFlavor,
  type RaidDifficulty,
} from '@vintage/wow-data';
import { z } from 'zod';
import { raidTemplate } from './catalog';
import {
  type CompTemplate,
  FLEX_RAID_SIZE_MAX,
  FLEX_RAID_SIZE_MIN,
  FLEX_RAID_SIZES,
  MAX_GROUP_SIZE,
  RAID_SIZES,
  type RoleTargets,
  raidSizesFor,
  totalRoleTargets,
} from './types';

/**
 * How many days ahead a recurring event's raids are created, so the calendar shows them. Discord
 * sees each only its schedule's `leadDays` before it starts (raids' `onDiscord`).
 */
export const SCHEDULE_AHEAD_DAYS = 90;

/** Every kind in either flavor, so inputs and the manifest stay static; new kinds go at the end. */
export const EVENT_KINDS = ['raid', 'dungeon', 'battleground', 'other', 'mythic-plus'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/** Kinds only one flavor has: a Forever guild runs no keystones. */
const FLAVOR_ONLY_KINDS: Readonly<Partial<Record<EventKind, GameFlavor>>> = {
  'mythic-plus': 'retail',
};

/** Whether a flavor has the kind (`mythic-plus` is retail's). */
export const kindInFlavor = (kind: EventKind, flavor: GameFlavor = DEFAULT_GAME_FLAVOR) =>
  (FLAVOR_ONLY_KINDS[kind] ?? flavor) === flavor;

/** The kinds a flavor offers, in display order (Mythic+ after dungeons). */
export function kindsFor(flavor: GameFlavor = DEFAULT_GAME_FLAVOR): EventKind[] {
  const order: EventKind[] = ['raid', 'dungeon', 'mythic-plus', 'battleground', 'other'];
  return order.filter((k) => kindInFlavor(k, flavor));
}

/** A Mythic+ keystone's level: +2 is the lowest key the game makes. */
export const KEYSTONE_LEVEL_MIN = 2;
export const KEYSTONE_LEVEL_MAX = 40;
export const keystoneLevelSchema = z.number().int().min(KEYSTONE_LEVEL_MIN).max(KEYSTONE_LEVEL_MAX);

/** The largest group any kind allows. */
export const MAX_EVENT_SIZE = MAX_GROUP_SIZE;

/** Allowed sizes per kind; `other` takes any size from 1 to {@link MAX_EVENT_SIZE}, or none. */
/** Forever's raid sizes; `kindSizes` gives a flavor's (retail raids flex 10 to 30). */
export const KIND_SIZES: Record<Exclude<EventKind, 'other'>, readonly number[]> = {
  raid: RAID_SIZES,
  dungeon: [5],
  battleground: [10, 15, 40],
  'mythic-plus': [5],
};

/** The sizes a kind allows in a flavor; a raid's also depend on its difficulty (Mythic is 20). */
export function kindSizes(
  kind: Exclude<EventKind, 'other'>,
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
  difficulty: RaidDifficulty | null = null,
): readonly number[] {
  return kind === 'raid' ? raidSizesFor(flavor, difficulty) : KIND_SIZES[kind];
}

/** The word people see for a kind: "Raid", "Dungeon", "Battleground", "Event", or "Mythic+". */
export const KIND_LABELS: Record<EventKind, string> = {
  raid: 'Raid',
  dungeon: 'Dungeon',
  battleground: 'Battleground',
  other: 'Event',
  'mythic-plus': 'Mythic+',
};

/** The noun in sentences; a proper name keeps its capital ("a Mythic+ run"). */
const KIND_NOUNS: Record<EventKind, string> = {
  raid: 'raid',
  dungeon: 'dungeon',
  battleground: 'battleground',
  other: 'event',
  'mythic-plus': 'Mythic+ run',
};

/** The kind of a stored row; rows written before kinds existed are raids. */
export const kindOf = (row: { kind?: EventKind | null }): EventKind => row.kind ?? 'raid';

/** Noun for sentences: "raid", "dungeon", "battleground", "event", "Mythic+ run". */
export const kindNoun = (kind: EventKind) => KIND_NOUNS[kind];

/** The noun with its article: "a raid", "a dungeon", "an event". */
export const aKind = (kind: EventKind) => `${kind === 'other' ? 'an' : 'a'} ${kindNoun(kind)}`;

/** The same, capitalized for the start of a sentence: "A dungeon", "An event". */
export const AKind = (kind: EventKind) => aKind(kind).replace(/^a/, 'A');

/**
 * What a raid or Mythic+ run adds to its instance, for every surface that names an event: "The
 * Voidspire (Mythic)", "Ara-Kara +12". Null fields (every Forever event) leave the instance alone.
 */
export function instanceLabel(event: {
  kind?: EventKind | null;
  instance: string;
  difficulty?: RaidDifficulty | null;
  keystoneLevel?: number | null;
}): string {
  const kind = kindOf(event);
  const where = event.instance.trim();
  if (kind === 'raid' && event.difficulty) {
    const level = DIFFICULTY_LABELS[event.difficulty];
    return where ? `${where} (${level})` : level;
  }
  if (kind === 'mythic-plus' && event.keystoneLevel) {
    const key = `+${event.keystoneLevel}`;
    return where ? `${where} ${key}` : `Keystone ${key}`;
  }
  return where;
}

/** Only `other` events may leave out their size (open: no cap, no queue) and instance. */
export const sizeOptional = (kind: EventKind) => kind === 'other';
export const instanceOptional = (kind: EventKind) => kind === 'other';

/**
 * What the kind requires, as Zod issues so a command's input schema stays the source of truth:
 * every kind but `other` needs a size and an instance. raid-create, schedule-create, and
 * raid-night-poll all use this one, so a poll can never accept a night raid-create would refuse.
 * Whether a given size fits the kind is `sizeFits`.
 */
export function kindRules(
  input: { kind: EventKind; size: number | null; instance: string },
  ctx: z.RefinementCtx,
): void {
  if (input.size === null && !sizeOptional(input.kind)) {
    ctx.addIssue({
      code: 'custom',
      path: ['size'],
      message: `${AKind(input.kind)} needs a size (${sizesText(input.kind)})`,
    });
  }
  if (!input.instance && !instanceOptional(input.kind)) {
    ctx.addIssue({
      code: 'custom',
      path: ['instance'],
      message: `${AKind(input.kind)} needs an instance, e.g. Molten Core`,
    });
  }
}

/**
 * Whether `size` is allowed for `kind` in the flavor (and, for a retail raid, the difficulty);
 * null (open) only for `other`.
 */
export function sizeFits(
  kind: EventKind,
  size: number | null,
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
  difficulty: RaidDifficulty | null = null,
): boolean {
  if (size === null) return sizeOptional(kind);
  if (!Number.isInteger(size)) return false;
  if (kind === 'other') return size >= 1 && size <= MAX_EVENT_SIZE;
  return kindSizes(kind, flavor, difficulty).includes(size);
}

/** "5-player dungeon", or "open event" when an `other` event has no size. */
export const sizeLabel = (kind: EventKind, size: number | null) =>
  size === null ? `open ${kindNoun(kind)}` : `${size}-player ${kindNoun(kind)}`;

/** "10, 20 or 40" (or retail's "10 to 30") for errors and help text. */
export function sizesText(
  kind: EventKind,
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
  difficulty: RaidDifficulty | null = null,
): string {
  if (kind === 'other') return `1 to ${MAX_EVENT_SIZE}, or none for an open event`;
  const allowed = kindSizes(kind, flavor, difficulty);
  if (allowed === FLEX_RAID_SIZES) return `${FLEX_RAID_SIZE_MIN} to ${FLEX_RAID_SIZE_MAX}`;
  const sizes = allowed.map(String);
  return sizes.length === 1 ? sizes[0]! : `${sizes.slice(0, -1).join(', ')} or ${sizes.at(-1)}`;
}

/** Healers per battleground size; the rest are dps, and there's no tank target. */
const BG_HEALERS: Record<number, number> = { 10: 2, 15: 3, 40: 8 };

/**
 * Role targets when the event sets none. Raids use the comp-solver defaults for the flavor, size
 * and difficulty (`raidTemplate`: Forever's by size, retail's by size and Mythic), dungeons and
 * Mythic+ 1 tank, 1 healer and 3 dps, battlegrounds healers and dps with no tank, and `other`
 * none (all zero: anyone fills any slot). A raid size the flavor lacks has none either.
 */
export function defaultRoleTargets(
  kind: EventKind,
  size: number | null,
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
  difficulty: RaidDifficulty | null = null,
): RoleTargets {
  switch (kind) {
    case 'raid': {
      const template = size === null ? null : raidTemplate(size, flavor, difficulty);
      return template ? { ...template.targets } : { tank: 0, healer: 0, dps: 0 };
    }
    case 'dungeon':
    case 'mythic-plus':
      return { tank: 1, healer: 1, dps: 3 };
    case 'battleground': {
      if (size === null) return { tank: 0, healer: 0, dps: 0 };
      const healer = BG_HEALERS[size] ?? Math.round(size / 5);
      return { tank: 0, healer, dps: size - healer };
    }
    case 'other':
      return { tank: 0, healer: 0, dps: 0 };
  }
}

interface Sized {
  kind?: EventKind | null;
  /** Players; null is an open `other` event. */
  size: number | null;
  roleTargets: RoleTargets | null;
  /** A retail raid's difficulty (Mythic plays 2 tanks, 4 healers); unset on Forever. */
  difficulty?: RaidDifficulty | null;
}

/** The targets an event plays to in the flavor: its own, or the kind's default. */
export const targetsOf = (event: Sized, flavor: GameFlavor = DEFAULT_GAME_FLAVOR): RoleTargets =>
  event.roleTargets ??
  defaultRoleTargets(kindOf(event), event.size, flavor, event.difficulty ?? null);

/** Whether an event has any role target at all (an `other` event without targets has none). */
export const hasRoleTargets = (targets: RoleTargets) => totalRoleTargets(targets) > 0;

/**
 * The size to solve a comp with. An open event has no cap, so it plays everyone going (at least
 * enough to meet its targets): nobody is benched for size and no "need N more players" gap shows.
 */
export function compSize(
  event: Sized,
  going: number,
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
): number {
  if (event.size !== null) return event.size;
  return Math.max(totalRoleTargets(targetsOf(event, flavor)), going);
}

/**
 * The comp template for an event in the flavor: its targets, and the flavor's raid buffs only
 * for a raid of a size the flavor has (a dungeon missing Arcane Intellect isn't a gap).
 */
export function eventTemplate(
  event: Sized,
  flavor: GameFlavor = DEFAULT_GAME_FLAVOR,
): CompTemplate {
  const targets = targetsOf(event, flavor);
  const template =
    kindOf(event) === 'raid' && event.size !== null
      ? raidTemplate(event.size, flavor, event.difficulty ?? null)
      : null;
  return template ? { ...template, targets } : { targets, requirements: [] };
}
