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

/** One tooltip line; a tab in the text puts what follows it on the right. */
function tipLine(text: string, className = ''): HTMLElement {
  const row = document.createElement('span');
  row.className = className;
  const [left = '', right] = text.split('\t');
  if (right === undefined) {
    row.textContent = left;
    return row;
  }
  row.classList.add('two');
  for (const side of [left, right]) {
    const part = document.createElement('span');
    part.textContent = side;
    row.append(part);
  }
  return row;
}

/** Title, stats, where it drops, and when it was won. */
function tipContent({ item, itemName: name, won, wonItem }: DOMStringMap): HTMLElement[] {
  const itemId = Number(item);
  const known = findGearItem(itemId);
  const found = book.lookedUp.get(itemId);
  const level = known?.itemLevel ?? found?.itemLevel;
  const title = document.createElement('strong');
  title.className = itemQuality(itemId);
  title.textContent = itemName(itemId, name);
  const [, ...stats] = book.items[itemId] ?? [-1, ...(found?.lines ?? [])];
  const parts = [title];
  if (level) parts.push(tipLine(`Item Level ${level}`, 'level'));
  for (const text of stats) {
    parts.push(text.startsWith('~') ? tipLine(text.slice(1), 'effect-text') : tipLine(text));
  }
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

const GAP = 8;

/** Beside the item where there is room, else under it, else above it; always in the window. */
function placeTip(tip: HTMLElement, at: DOMRect): void {
  const [width, height] = [tip.offsetWidth, tip.offsetHeight];
  const right = at.right + GAP;
  const left = at.left - GAP - width;
  let x = GAP;
  let y = Math.min(at.top, innerHeight - height - GAP);
  if (right + width <= innerWidth - GAP) x = right;
  else if (left >= GAP) x = left;
  else {
    const below = at.bottom + GAP;
    y = below + height <= innerHeight - GAP ? below : at.top - height - GAP;
  }
  tip.style.left = `${x}px`;
  tip.style.top = `${Math.max(GAP, y)}px`;
}

/**
 * One tooltip for everything under `root` with `data-item`, on hover and on focus. `data-won`
 * (epoch ms) adds when it was won, and `data-won-item` names the item won when it is another one,
 * such as the token for a set piece. Returns what takes it away again.
 */
export function installItemTips(root: ShadowRoot): () => void {
  const tip = document.createElement('div');
  tip.id = 'item-tip';
  tip.className = 'item-tip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  root.append(tip);
  let shownFor: HTMLElement | null = null;

  const hide = () => {
    tip.hidden = true;
    shownFor?.removeAttribute('aria-describedby');
    shownFor = null;
  };
  const over = (event: Event) => {
    const el = (event.target as Element | null)?.closest?.<HTMLElement>('[data-item]') ?? null;
    if (el && el === shownFor) return;
    hide();
    if (!el || !Number(el.dataset.item)) return;
    shownFor = el;
    el.setAttribute('aria-describedby', tip.id);
    tip.replaceChildren(...tipContent(el.dataset));
    tip.hidden = false;
    placeTip(tip, el.getBoundingClientRect());
  };
  const key = (event: Event) => {
    if ((event as KeyboardEvent).key === 'Escape') hide();
  };
  // Tabbing to an item can scroll it into view; its tooltip follows instead of vanishing.
  const scroll = () => {
    if (shownFor && shownFor === root.activeElement) {
      placeTip(tip, shownFor.getBoundingClientRect());
    } else hide();
  };
  root.addEventListener('mouseover', over);
  root.addEventListener('focusin', over);
  root.addEventListener('focusout', hide);
  root.host.addEventListener('mouseleave', hide);
  document.addEventListener('keydown', key);
  window.addEventListener('scroll', scroll, true);
  return () => {
    root.removeEventListener('mouseover', over);
    root.removeEventListener('focusin', over);
    root.removeEventListener('focusout', hide);
    root.host.removeEventListener('mouseleave', hide);
    document.removeEventListener('keydown', key);
    window.removeEventListener('scroll', scroll, true);
    tip.remove();
  };
}

/** Icons, names in their quality color, and the tooltip. The game's colors, eased toward the
 *  text color so they read on both themes. */
export const itemStyles = css`
  .uncommon {
    color: color-mix(in srgb, var(--color-quality-uncommon) 62%, var(--color-text-primary));
  }

  .rare {
    color: color-mix(in srgb, var(--color-quality-rare) 62%, var(--color-text-primary));
  }

  .epic {
    color: color-mix(in srgb, var(--color-quality-epic) 62%, var(--color-text-primary));
  }

  .legendary {
    color: color-mix(in srgb, var(--color-quality-legendary) 72%, var(--color-text-primary));
  }

  .sub {
    color: var(--color-text-secondary);
    font-size: var(--font-size-xs);
  }

  .icon {
    --icon: 2.5rem;
    display: inline-block;
    box-sizing: border-box;
    flex: none;
    inline-size: var(--icon);
    block-size: var(--icon);
    border: 2px solid var(--color-border-strong);
    border-radius: 0.25rem;
    background-color: var(--color-surface-sunken);
    background-origin: border-box;
    background-repeat: no-repeat;
    background-size: calc(var(--icon) * 40) auto;
    background-position: calc(var(--icon-x, 0) * var(--icon) * -1)
      calc(var(--icon-y, 0) * var(--icon) * -1);
  }

  .icon:is(.uncommon, .rare, .epic, .legendary) {
    border-color: currentColor;
  }

  .icon.none {
    border: var(--border-width-thin) dashed var(--color-border-strong);
  }

  .item {
    display: flex;
    align-items: center;
    justify-self: start;
    gap: var(--space-sm);
    min-inline-size: 0;
    max-inline-size: 100%;
    cursor: help;
  }

  .item:focus-visible {
    outline: var(--border-width-thin) solid var(--color-focus-ring);
    outline-offset: var(--border-width-thin);
  }

  .item-name {
    font-weight: var(--font-weight-bold);
    overflow-wrap: anywhere;
  }

  .character {
    color: var(--color-text-primary);
    font-weight: var(--font-weight-bold);
    text-decoration: none;
  }

  .character:hover {
    text-decoration: underline;
  }

  .character:focus-visible {
    outline: var(--border-width-thin) solid var(--color-focus-ring);
    outline-offset: var(--border-width-thin);
  }

  .item-tip {
    position: fixed;
    z-index: 20;
    box-sizing: border-box;
    display: grid;
    gap: 0.1rem;
    inline-size: 20rem;
    max-inline-size: calc(100vw - 1rem);
    padding: 0.7rem 0.8rem;
    border: var(--border-width-thin) solid var(--color-border-strong);
    border-radius: 0.3rem;
    background: var(--color-surface-raised);
    color: var(--color-text-primary);
    box-shadow: var(--shadow-raised);
    font-size: var(--font-size-xs);
    line-height: 1.45;
    pointer-events: none;
  }

  .item-tip[hidden] {
    display: none;
  }

  .item-tip strong {
    font-size: var(--font-size-sm);
  }

  .item-tip .two {
    display: flex;
    justify-content: space-between;
    gap: var(--space-md);
  }

  .item-tip .level,
  .item-tip .won {
    color: var(--color-accent-secondary);
  }

  .item-tip .effect-text {
    color: var(--color-feedback-success);
  }

  .item-tip .source {
    margin-block-start: 0.45rem;
  }

  .item-tip .won {
    display: grid;
    margin-block-start: 0.45rem;
    padding-block-start: 0.45rem;
    border-block-start: var(--border-width-thin) solid var(--color-border-default);
    font-weight: var(--font-weight-bold);
  }
`;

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
