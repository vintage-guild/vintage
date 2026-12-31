// An item's tooltip lines from Blizzard's display strings, in the order the game shows them. The
// website draws them: a tab puts the rest on the right, and a leading `~` is green effect text.
import type { Item } from './schemas';

export interface TooltipLimits {
  lines: number;
  line: number;
}

const EFFECT = /^(Equip|Use|Chance on hit):/;

/** One line per entry, blanks out, effects marked, and trimmed to the limits. */
export const tidyTooltipLines = (
  lines: readonly (string | undefined)[],
  limits: TooltipLimits,
): string[] =>
  lines
    .flatMap((line) => line?.split('\n') ?? [])
    .map((line) => line.trim())
    .filter((line) => line !== '' && line !== '~')
    .map((line) => (EFFECT.test(line) ? `~${line}` : line).slice(0, limits.line))
    .slice(0, limits.lines);

/** "Head" and "Plate": where the item is worn and its type; empty for neither. */
export function itemSlotParts(item: Item): string[] {
  const p = item.preview_item;
  const wearable = p?.inventory_type && p.inventory_type.type !== 'NON_EQUIP';
  const type = p?.is_subclass_hidden ? undefined : p?.item_subclass?.name;
  return [wearable ? p?.inventory_type?.name : undefined, type].filter((s): s is string =>
    Boolean(s),
  );
}

/** The item's stats: its own ("+18 Strength") or its equip bonuses. */
export const itemStats = (item: Item, equip: boolean): string[] =>
  (item.preview_item?.stats ?? [])
    .filter((s) => Boolean(s.is_equip_bonus) === equip)
    .flatMap((s) => s.display?.display_string ?? []);

export function itemTooltipLines(item: Item, limits: TooltipLimits): string[] {
  const p = item.preview_item;
  const damage = [p?.weapon?.damage?.display_string, p?.weapon?.attack_speed?.display_string];
  return tidyTooltipLines(
    [
      p?.binding?.name,
      p?.unique_equipped,
      p?.container_slots?.display_string ?? itemSlotParts(item).join('\t'),
      damage.filter(Boolean).join('\t'),
      p?.weapon?.dps?.display_string,
      p?.armor?.display?.display_string,
      ...itemStats(item, false),
      p?.durability?.display_string,
      p?.requirements?.playable_classes?.display_string,
      p?.requirements?.skill?.display_string,
      p?.requirements?.level?.display_string,
      ...itemStats(item, true).map((text) => (EFFECT.test(text) ? text : `Equip: ${text}`)),
      ...(p?.spells ?? []).map((s) => s.description),
      p?.description,
    ],
    limits,
  );
}
