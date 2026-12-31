// How an item looks wherever the site shows one: its icon in the quality color, and the tooltip on
// hover and focus. Which items there are comes from the caller: the loot table and loot log
// (items.ts) or the recipe catalog (pages/professions.ts).
import { css } from '@lushly-dev/fast-element';

/** One tooltip line; a tab in the text puts what follows it on the right. */
export function tipLine(text: string, className = ''): HTMLElement {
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

/** The name, the item level, and the stats; a leading `~` is green effect text. */
export function tipHead(item: {
  name: string;
  quality: string;
  level: number | null | undefined;
  lines: readonly string[];
}): HTMLElement[] {
  const title = document.createElement('strong');
  title.className = item.quality;
  title.textContent = item.name;
  return [
    title,
    ...(item.level ? [tipLine(`Item Level ${item.level}`, 'level')] : []),
    ...item.lines.map((text) =>
      text.startsWith('~') ? tipLine(text.slice(1), 'effect-text') : tipLine(text),
    ),
  ];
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
 * One tooltip for everything under `root` that matches `selector`, on hover and on focus.
 * `content` answers its lines, or none for no tooltip; it can call `redraw` once it has more to
 * show. Returns what takes the tooltip away again.
 */
export function installTips(
  root: ShadowRoot,
  selector: string,
  content: (el: HTMLElement, redraw: () => void) => HTMLElement[],
): () => void {
  const tip = document.createElement('div');
  tip.id = 'item-tip';
  tip.className = 'item-tip';
  tip.setAttribute('role', 'tooltip');
  // In the top layer, so it sits over the footer and the fixed bars, whatever their order.
  tip.setAttribute('popover', 'manual');
  tip.hidden = true;
  root.append(tip);
  let shownFor: HTMLElement | null = null;

  const hide = () => {
    if (!tip.hidden) tip.hidePopover?.();
    tip.hidden = true;
    shownFor?.removeAttribute('aria-describedby');
    shownFor = null;
  };
  const draw = (el: HTMLElement) => {
    const lines = content(el, () => {
      if (shownFor === el) draw(el);
    });
    if (lines.length === 0) return hide();
    tip.replaceChildren(...lines);
    if (tip.hidden) {
      tip.hidden = false;
      tip.showPopover?.();
    }
    placeTip(tip, el.getBoundingClientRect());
  };
  const over = (event: Event) => {
    const el = (event.target as Element | null)?.closest?.<HTMLElement>(selector) ?? null;
    if (el && el === shownFor) return;
    hide();
    if (!el) return;
    shownFor = el;
    el.setAttribute('aria-describedby', tip.id);
    draw(el);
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
    hide();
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
    inset: auto;
    z-index: 20;
    box-sizing: border-box;
    display: grid;
    gap: 0.1rem;
    inline-size: 20rem;
    max-inline-size: calc(100vw - 1rem);
    margin: 0;
    overflow: visible;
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
