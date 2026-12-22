// The Forever item table: every uncommon or better item with a gear slot. Read once, on first use.
import type { LootTableQuality, LootTableSlot } from './contract';
import { ITEM_ROWS, SOURCE_ROWS } from './data';

export interface GearItem {
  itemId: number;
  itemName: string;
  slot: LootTableSlot;
  quality: LootTableQuality;
  itemLevel: number;
  /** "Mail", "Sword", "Wand"; empty for jewelry and cloaks. */
  type: string;
  /** Where it drops; null when that isn't known. */
  instance: string | null;
  boss: string | null;
  /** For a tier piece: the token it is turned in for. */
  fromToken: number | null;
  /** A tier token, not something to wear. */
  isToken: boolean;
  /** The classes that can use it; empty for everyone. */
  classes: readonly string[];
}

let items: readonly GearItem[] | undefined;
let byId: ReadonlyMap<number, GearItem> | undefined;

/** Every item, by item id. */
export function gearItems(): readonly GearItem[] {
  if (items) return items;
  const sources = SOURCE_ROWS.split('\n').map((row) => row.split('\t'));
  items = ITEM_ROWS.split('\n').map((row) => {
    const [id, itemName, slot, quality, level, type, source, fromToken, token, classes] =
      row.split('\t');
    const [instance, boss] = source ? (sources[Number(source)] ?? []) : [];
    return {
      itemId: Number(id),
      itemName: itemName ?? '',
      slot: slot as LootTableSlot,
      quality: quality as LootTableQuality,
      itemLevel: Number(level),
      type: type ?? '',
      instance: instance ?? null,
      boss: boss ?? null,
      fromToken: fromToken ? Number(fromToken) : null,
      isToken: token === '1',
      classes: classes ? classes.split(',') : [],
    };
  });
  return items;
}

export function findGearItem(itemId: number): GearItem | undefined {
  byId ??= new Map(gearItems().map((item) => [item.itemId, item]));
  return byId.get(itemId);
}

/** The set pieces a tier token turns into; empty for anything else. */
export function piecesOfToken(tokenId: number): number[] {
  return gearItems()
    .filter((item) => item.fromToken === tokenId)
    .map((item) => item.itemId);
}
