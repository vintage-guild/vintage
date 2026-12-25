// What the pages need about an item `libs/loot-table` doesn't hold: Blizzard's own item first, and
// Wowhead's Forever tooltip for what Blizzard leaves out (most raid drops). Pure but for the
// injected clients. Lines are written like the table's: a tab puts the rest on the right, and a
// leading `~` is green effect text.
import type { ForeverApi, Item } from '@vintage/forever-api';
import { LOOT_TABLE_QUALITIES, type LootTableSlot } from '@vintage/loot-table';
import type { LootItemDetails } from '../contract';

export type ItemFacts = Omit<LootItemDetails, 'checkedAt'>;

/** Bounds `loot-items-record` checks; an odd item is trimmed, not refused. */
export const ITEM_LIMITS = { lines: 40, line: 300, name: 160 };

/** The site's Content-Security-Policy allows images from these two hosts. */
export const ITEM_ICON_URL =
  /^https:\/\/(render\.worldofwarcraft\.com|wow\.zamimg\.com)\/[\w./-]+\.(jpg|png)$/;

/** Blizzard's `inventory_type.type`. Bags, ammo and NON_EQUIP have no slot. */
const BLIZZARD_SLOTS: Readonly<Record<string, LootTableSlot>> = {
  HEAD: 'head',
  NECK: 'neck',
  SHOULDER: 'shoulder',
  CLOAK: 'back',
  CHEST: 'chest',
  ROBE: 'chest',
  BODY: 'shirt',
  TABARD: 'tabard',
  WRIST: 'wrist',
  HAND: 'hands',
  WAIST: 'waist',
  LEGS: 'legs',
  FEET: 'feet',
  FINGER: 'finger',
  TRINKET: 'trinket',
  WEAPON: 'one-hand',
  WEAPONMAINHAND: 'main-hand',
  WEAPONOFFHAND: 'off-hand',
  SHIELD: 'off-hand',
  HOLDABLE: 'held-in-off-hand',
  TWOHWEAPON: 'two-hand',
  RANGED: 'ranged',
  RANGEDRIGHT: 'ranged',
  THROWN: 'ranged',
  RELIC: 'relic',
};

/** The slot as a tooltip words it. */
const TOOLTIP_SLOTS: Readonly<Record<string, LootTableSlot>> = {
  Head: 'head',
  Neck: 'neck',
  Shoulder: 'shoulder',
  Back: 'back',
  Chest: 'chest',
  Shirt: 'shirt',
  Tabard: 'tabard',
  Wrist: 'wrist',
  Hands: 'hands',
  Waist: 'waist',
  Legs: 'legs',
  Feet: 'feet',
  Finger: 'finger',
  Trinket: 'trinket',
  'One-Hand': 'one-hand',
  'Main Hand': 'main-hand',
  'Off Hand': 'off-hand',
  'Held In Off-hand': 'held-in-off-hand',
  'Two-Hand': 'two-hand',
  Ranged: 'ranged',
  Thrown: 'ranged',
  Relic: 'relic',
};

const EFFECT = /^(Equip|Use|Chance on hit):/;

const tidy = (lines: readonly (string | undefined)[]): string[] =>
  lines
    .flatMap((line) => line?.split('\n') ?? [])
    .map((line) => line.trim())
    .filter((line) => line !== '' && line !== '~')
    .map((line) => (EFFECT.test(line) ? `~${line}` : line).slice(0, ITEM_LIMITS.line))
    .slice(0, ITEM_LIMITS.lines);

const qualityOf = (name: string | undefined): LootItemDetails['quality'] =>
  LOOT_TABLE_QUALITIES.find((quality) => quality === name?.toLowerCase()) ?? null;

const iconOf = (url: string | null | undefined) => (url && ITEM_ICON_URL.test(url) ? url : null);

/** Blizzard's item; null when it has no name to show. */
export function fromBlizzard(item: Item, iconUrl: string | null): ItemFacts | null {
  if (!item.name) return null;
  const p = item.preview_item;
  const wearable = p?.inventory_type && p.inventory_type.type !== 'NON_EQUIP';
  const type = p?.is_subclass_hidden ? undefined : p?.item_subclass?.name;
  const slotLine = [wearable ? p?.inventory_type?.name : undefined, type].filter(Boolean);
  const damage = [p?.weapon?.damage?.display_string, p?.weapon?.attack_speed?.display_string];
  const stat = (equip: boolean) =>
    (p?.stats ?? [])
      .filter((s) => Boolean(s.is_equip_bonus) === equip)
      .map((s) => s.display?.display_string);
  return {
    itemId: item.id,
    name: item.name.slice(0, ITEM_LIMITS.name),
    quality: qualityOf(item.quality?.type),
    itemLevel: item.level ?? null,
    slot: BLIZZARD_SLOTS[p?.inventory_type?.type ?? ''] ?? null,
    lines: tidy([
      p?.binding?.name,
      p?.unique_equipped,
      slotLine.join('\t'),
      damage.filter(Boolean).join('\t'),
      p?.weapon?.dps?.display_string,
      p?.armor?.display?.display_string,
      ...stat(false),
      p?.durability?.display_string,
      p?.requirements?.playable_classes?.display_string,
      p?.requirements?.skill?.display_string,
      p?.requirements?.level?.display_string,
      ...stat(true).map((text) => text && (EFFECT.test(text) ? text : `Equip: ${text}`)),
      ...(p?.spells ?? []).map((s) => s.description),
      p?.description,
    ]),
    iconUrl: iconOf(iconUrl),
    droppedBy: null,
    source: 'blizzard',
  };
}

const ENTITIES: Readonly<Record<string, string>> = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&#39;': "'",
  '&quot;': '"',
};

/** Tags and comments out, over and over until none are left, then any stray bracket. */
function plainText(html: string): string {
  let out = html;
  let before: string;
  do {
    before = out;
    out = out.replace(/<[^>]*>/g, '');
  } while (out !== before);
  return out
    .replace(/[<>]/g, '')
    .replace(/&(?:nbsp|amp|#39|quot);/g, (entity) => ENTITIES[entity] ?? '')
    .replace(/ {2,}/g, ' ');
}

/**
 * The part about the item itself. A recipe's tooltip goes on with the item it makes, whose slot
 * and stats must not be taken for the recipe's.
 */
function ownPart(tooltip: string): string {
  const ends = [/<div class="whtt-sellprice/, /<a [^>]*href="[^"]*\/item=/]
    .map((end) => tooltip.search(end))
    .filter((at) => at >= 0);
  return ends.length ? tooltip.slice(0, Math.min(...ends)) : tooltip;
}

/** Wowhead's tooltip JSON; null when it isn't an item's. */
export function fromWowhead(itemId: number, body: unknown): ItemFacts | null {
  const { name, quality, icon, tooltip } = (body ?? {}) as Record<string, unknown>;
  if (typeof name !== 'string' || !name || typeof tooltip !== 'string') return null;
  const lines = plainText(
    ownPart(tooltip)
      .replace(/<div class="whtt-extra[^>]*>[^<]*<\/div>/g, '')
      .replace(/<span class="q2">/g, '\n~')
      .replace(/<\/td>\s*<th[^>]*>/g, '\t')
      .replace(/<(?:br|\/?table|\/?tr|\/?div)\b[^>]*>/g, '\n'),
  )
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== name.trim() && !line.startsWith('Item Level'));
  const level = /Item Level (?:<[^>]*>)*(\d+)/.exec(ownPart(tooltip))?.[1];
  const slot = lines
    .map((line) => TOOLTIP_SLOTS[line.split('\t')[0]?.trim() ?? ''])
    .find((found) => found !== undefined);
  const droppedBy = /Dropped by: ([^<]+)</.exec(tooltip)?.[1];
  return {
    itemId,
    name: name.slice(0, ITEM_LIMITS.name),
    quality: (typeof quality === 'number' && LOOT_TABLE_QUALITIES[quality]) || null,
    itemLevel: level ? Number(level) : null,
    slot: slot ?? null,
    lines: tidy(lines),
    iconUrl:
      typeof icon === 'string'
        ? iconOf(`https://wow.zamimg.com/images/wow/icons/large/${icon.toLowerCase()}.jpg`)
        : null,
    droppedBy: droppedBy ? plainText(droppedBy).trim().slice(0, ITEM_LIMITS.name) : null,
    source: 'wowhead',
  };
}

export interface ItemClients {
  /** Null without Blizzard credentials. */
  blizzard: Pick<ForeverApi, 'item' | 'itemIcon'> | null;
  /** Wowhead's tooltip JSON for an item, or null when it has none. */
  wowhead: (itemId: number) => Promise<unknown>;
}

/** An item neither source has. Recorded too, so it is asked about again later, not every time. */
const unknownItem = (itemId: number): ItemFacts => ({
  itemId,
  name: null,
  quality: null,
  itemLevel: null,
  slot: null,
  lines: [],
  iconUrl: null,
  droppedBy: null,
  source: null,
});

/**
 * Asks Blizzard, then Wowhead when Blizzard has no such item or no icon for it. One source failing
 * doesn't stop the other; `problems` says what went wrong.
 */
export async function fetchItem(
  clients: ItemClients,
  itemId: number,
): Promise<{ item: ItemFacts; problems: string[] }> {
  const problems: string[] = [];
  const attempt = async <T>(source: string, ask: () => Promise<T | null>): Promise<T | null> => {
    try {
      return await ask();
    } catch (cause) {
      problems.push(`${source}: ${cause instanceof Error ? cause.message : String(cause)}`);
      return null;
    }
  };
  const { blizzard } = clients;
  const official = blizzard && (await attempt('Blizzard', () => blizzard.item(itemId)));
  const icon =
    blizzard && official ? await attempt('Blizzard', () => blizzard.itemIcon(itemId)) : null;
  const known = official ? fromBlizzard(official, icon) : null;
  if (known?.iconUrl) return { item: known, problems };
  const body = await attempt('Wowhead', () => clients.wowhead(itemId));
  const other = body ? fromWowhead(itemId, body) : null;
  const item = known
    ? { ...known, iconUrl: other?.iconUrl ?? null, droppedBy: other?.droppedBy ?? null }
    : (other ?? unknownItem(itemId));
  return { item, problems };
}
