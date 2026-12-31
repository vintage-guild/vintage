// Items as the loot pages draw them: icon, name, where it drops, and a tooltip with the item's
// stats. The stats are one JSON file (scripts/write-loot-table.mjs), fetched on the first visit
// to a page that needs them; icons are one image. Items the table doesn't have (recipes, shards,
// newly found gear) come with the loot log, already looked up on the server; only their icons load
// from Blizzard's or Wowhead's image server.
import { css, html, observable, when } from '@lushly-dev/fast-element';
import type { LootItemDetails, LootTierView, RollType } from '@vintage/loot/contract';
import { findGearItem, type WornSlot, wornSlot } from '@vintage/loot-table';
import { formatLongDate } from '../dates';
import detailsUrl from './item-details.json?url';
import iconsUrl from './item-icons.webp?url';
import { installTips, tipHead, tipLine } from './item-view';

export { itemStyles } from './item-view';

/** An item's cell in the icon image (-1: none), then its tooltip lines. */
type ItemDetails = readonly [number, ...string[]];
type ItemBook = Readonly<Record<string, ItemDetails>>;

const ICON_COLUMNS = 40;

class BookState {
  /** Observable, so icons appear once they load. Empty until then, or when they can't be read. */
  @observable items: ItemBook = {};
  /** Items the table doesn't have, by id. */
  @observable lookedUp: ReadonlyMap<number, LootItemDetails> = new Map();
}
const book = new BookState();
let loading: Promise<void> | undefined;

/** Fetch the item stats once. A page still shows names without them. */
export function loadItemBook(): Promise<void> {
  loading ??= fetch(detailsUrl)
    .then(async (response) => {
      if (!response.ok) throw new Error(`item details: ${response.status}`);
      book.items = (await response.json()) as ItemBook;
    })
    .catch((cause: unknown) => {
      console.error('Could not load item details.', cause);
      // Try again on the next visit.
      loading = undefined;
    });
  return loading;
}

/** Keeps what a loot command sent about items the table doesn't have. A backend that is a deploy
 *  behind the site sends none. */
export function addItems(items: readonly LootItemDetails[] | undefined): void {
  if (!items?.length) return;
  book.lookedUp = new Map([...book.lookedUp, ...items.map((item) => [item.itemId, item] as const)]);
}

export const itemName = (itemId: number, name?: string | null): string =>
  findGearItem(itemId)?.itemName ?? book.lookedUp.get(itemId)?.name ?? name ?? `Item ${itemId}`;

/** The item's quality as a class name; `unknown` for one nobody has details about. */
export const itemQuality = (itemId: number): string =>
  findGearItem(itemId)?.quality ?? book.lookedUp.get(itemId)?.quality ?? 'unknown';

/** Where the item is worn; null for a recipe or a shard, and for an unknown item. */
export function itemSlot(itemId: number): WornSlot | null {
  const slot = findGearItem(itemId)?.slot ?? book.lookedUp.get(itemId)?.slot;
  return slot ? wornSlot(slot) : null;
}

/** "Lady Eversong, Hyjal Summit", or the token and its boss for a tier piece. */
export function dropsFrom(itemId: number): string {
  const item = findGearItem(itemId);
  const token = item?.fromToken ? findGearItem(item.fromToken) : undefined;
  if (token) return token.boss ? `${token.itemName}, ${token.boss}` : token.itemName;
  if (!item) {
    const found = book.lookedUp.get(itemId);
    if (!found) return 'No details for this item yet';
    return found.droppedBy ? `Dropped by ${found.droppedBy}` : 'No known drop location';
  }
  if (!item.instance) return 'No known drop location';
  const boss = item.boss === 'Trash or shared' ? 'Trash' : item.boss;
  return boss ? `${boss}, ${item.instance}` : item.instance;
}

const iconStyle = (itemId: number): string => {
  const cell = book.items[itemId]?.[0] ?? -1;
  if (cell < 0) {
    const url = book.lookedUp.get(itemId)?.iconUrl;
    return url ? `background: url("${url}") center / cover` : '';
  }
  const [x, y] = [cell % ICON_COLUMNS, Math.floor(cell / ICON_COLUMNS)];
  return `background-image: url("${iconsUrl}"); --icon-x: ${x}; --icon-y: ${y}`;
};

const iconClass = (itemId: number | null) =>
  `icon ${itemId === null ? 'none' : itemQuality(itemId)}`;

/** The icon of the item `id` reads, bordered in its quality color; a dashed box when there is none. */
export const itemIcon = <S>(id: (source: S) => number | null) =>
  html<S>`<span
    class="${(s) => iconClass(id(s))}"
    style="${(s) => iconStyle(id(s) ?? 0)}"
    aria-hidden="true"
  ></span>`;

export interface ItemRef {
  itemId: number;
  itemName?: string | null;
}

/** Icon and name with the tooltip, or "Empty". */
export const itemLabel = <S>(item: (source: S) => ItemRef | null) =>
  html<S>`
    ${when(
      (s) => item(s),
      html<S>`<span class="item" tabindex="0" data-item="${(s) => item(s)?.itemId}">
        ${itemIcon<S>((s) => item(s)?.itemId ?? null)}
        <span class="${(s) => `item-name ${itemQuality(item(s)?.itemId ?? 0)}`}"
          >${(s) => itemName(item(s)?.itemId ?? 0, item(s)?.itemName)}</span>
      </span>`,
    )}
    ${when((s) => !item(s), html`<span class="sub">Empty</span>`)}
  `;

/** The tier picker's option: "Tier 1 (archived)". */
export const tierLabel = (tier: LootTierView): string =>
  tier.state === 'archived' ? `${tier.name} (archived)` : tier.name;

const ROLL_LABELS: Record<RollType, string> = { bis: 'BIS', ms: 'Mainspec', os: 'Offspec' };
export const rollLabel = (type: RollType | null) => (type ? ROLL_LABELS[type] : 'No roll');

/** "Mon, Dec 21": a raid night is a date on the guild's calendar, with no zone to shift it. */
export const nightLabel = (night: string) =>
  new Date(`${night}T12:00:00Z`).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

export const classColor = (cls: string | null) => (cls ? `color: var(--color-class-${cls})` : '');

export const pill = <S>(type: (source: S) => RollType | null) =>
  html<S>`<span class="${(s) => `pill ${type(s) ?? 'none'}`}">${(s) => rollLabel(type(s))}</span>`;

/** A character's loot log: "Bloodfen Il" is at /loot/bloodfen-il. */
export const lootLogPath = (name: string): string =>
  `/loot/${encodeURIComponent(name.trim().toLowerCase().replaceAll(' ', '-'))}`;

/** A character's name in their class color, to their loot log. */
export const characterLink = <S>(of: (source: S) => { name: string; class: string | null }) =>
  html<S>`<a
    class="character"
    href="${(s) => lootLogPath(of(s).name)}"
    style="${(s) => classColor(of(s).class)}"
    >${(s) => of(s).name}</a
  >`;

/** Title, stats, where it drops, and when it was won. */
function tipContent({ item, itemName: name, won, wonItem }: DOMStringMap): HTMLElement[] {
  const itemId = Number(item);
  const known = findGearItem(itemId);
  const found = book.lookedUp.get(itemId);
  const [, ...lines] = book.items[itemId] ?? [-1, ...(found?.lines ?? [])];
  const parts = tipHead({
    name: itemName(itemId, name),
    quality: itemQuality(itemId),
    level: known?.itemLevel ?? found?.itemLevel,
    lines,
  });
  parts.push(tipLine(dropsFrom(itemId), 'sub source'));
  if (won) {
    const line = document.createElement('span');
    line.className = 'won';
    if (wonItem) line.append(tipLine(wonItem));
    line.append(tipLine(`Won on ${formatLongDate(Number(won))}`));
    parts.push(line);
  }
  return parts;
}

/**
 * One tooltip for everything under `root` with `data-item`, on hover and on focus. `data-won`
 * (epoch ms) adds when it was won, and `data-won-item` names the item won when it is another one,
 * such as the token for a set piece. Returns what takes it away again.
 */
export const installItemTips = (root: ShadowRoot): (() => void) =>
  installTips(root, '[data-item]', (el) => (Number(el.dataset.item) ? tipContent(el.dataset) : []));

/** What an item was won with, as `pill` draws it. */
export const pillStyles = css`
  .pill {
    display: inline-block;
    padding: 0.05rem 0.5rem;
    border: var(--border-width-thin) solid var(--color-border-strong);
    border-radius: 1rem;
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-bold);
    white-space: nowrap;
  }

  .pill.bis {
    border-color: var(--color-accent-secondary);
    color: var(--color-accent-secondary);
  }

  .pill.none {
    color: var(--color-text-secondary);
  }
`;
