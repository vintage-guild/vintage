// The words around an event follow its kind (#151): "Dungeon · Cathedral run", "5-person
// dungeon". Raids are the default, so a raid's title stays just its name. An `other` event may
// have no size (open) and no instance, so those words drop out instead of reading "/null". Pure.
import {
  instanceLabel,
  KIND_LABELS,
  kindNoun,
  kindOf,
  type RaidEvent,
} from '@vintage/raids/contract';

type Kinded = Pick<RaidEvent, 'name' | 'size'> & { kind?: RaidEvent['kind'] };

/** "Dungeon · SM Cathedral" for every kind but raids, which stay "MC nights". */
export function eventTitle(event: Kinded): string {
  const kind = kindOf(event);
  return kind === 'raid' ? event.name : `${KIND_LABELS[kind]} · ${event.name}`;
}

/**
 * The card's title: the event title, then the instance when there is one, with a retail raid's
 * difficulty or a Mythic+ key's level ("Progression · The Voidspire (Mythic)").
 */
export const cardTitle = (
  event: Kinded & Pick<RaidEvent, 'instance' | 'difficulty' | 'keystoneLevel'>,
): string => {
  const where = instanceLabel(event);
  return where ? `${eventTitle(event)} · ${where}` : eventTitle(event);
};

/**
 * "Raid 2 of 2" for a split raid, or the split raid's own name on a night of several raids
 * ("Barrow Deeps 2 of 2" for "Onyxia's Lair, then Barrow Deeps ×2").
 */
export const subRaidTitle = (
  event: Pick<RaidEvent, 'subRaidCount' | 'parts'>,
  subRaid: number,
): string =>
  `${event.parts?.find((p) => p.groups > 1)?.name ?? 'Raid'} ${subRaid} of ${event.subRaidCount}`;

/** A night of several raids that also runs one with everyone together (Onyxia before the split). */
export const runsWhole = (event: Pick<RaidEvent, 'parts'>): boolean =>
  Boolean(event.parts?.some((p) => p.groups === 1));

/** "40-person raid", "5-person dungeon", "12-person event", or "open event" with no size. */
export const sizeWords = (event: Kinded): string =>
  event.size === null
    ? `open ${kindNoun(kindOf(event))}`
    : `${event.size}-person ${kindNoun(kindOf(event))}`;

/** "12/40" against the size, or just "12" for an open event. */
export const countOf = (n: number, event: Pick<RaidEvent, 'size'>): string =>
  event.size === null ? String(n) : `${n}/${event.size}`;

/** "raid", "dungeon", "battleground", "event", for sentences. */
export const noun = (event: { kind?: RaidEvent['kind'] }): string => kindNoun(kindOf(event));
