import {
  attr,
  css,
  FASTElement,
  html,
  observable,
  repeat,
  volatile,
  when,
} from '@lushly-dev/fast-element';
import type { BisSlotRaider, BisSlotUse } from '@vintage/loot/contract';
import { GEAR_SLOT_LABELS, GEAR_SLOTS, type GearSlot } from '@vintage/loot-table';
import { installItemTips, itemIcon, itemName, itemStyles } from './items';

interface Cell {
  slot: GearSlot;
  use: BisSlotUse | null;
  /** The off hand of a two-hander, whose icon is in the main hand. */
  held: boolean;
}

const cellsOf = (raider: BisSlotRaider): Cell[] =>
  GEAR_SLOTS.map((slot) => {
    const use = raider.used[slot] ?? null;
    return {
      slot,
      use,
      held: slot === 'off-hand' && use !== null && use.ref === raider.used['main-hand']?.ref,
    };
  });

/** How many BIS wins a raider has. A two-hander is one, though it fills both hands. */
const countOf = (raider: BisSlotRaider) =>
  new Set(Object.values(raider.used).map((use) => use.ref)).size;

type Sort = 'name' | 'most' | 'fewest';

const ARIA_SORT = { name: 'ascending', most: 'descending', fewest: 'ascending' } as const;

/** The grid a click on one of its cells came from. */
const gridOf = (event: Event) =>
  ((event.target as Element).getRootNode() as ShadowRoot).host as BisGrid;

const cell = html<Cell, BisSlotRaider>`
  <td>
    ${when((x) => x.held, html`<span class="held">2H</span>`)}
    ${when((x) => !x.use, html`<span class="free" aria-hidden="true">·</span>`)}
    ${when(
      (x) => x.use && !x.held,
      html<Cell, BisSlotRaider>`<button
        type="button"
        class="won-item"
        aria-label="${(x) => itemName(x.use?.itemId ?? 0, x.use?.itemName)}"
        data-item="${(x) => x.use?.itemId}"
        data-item-name="${(x) => x.use?.itemName}"
        data-won="${(x) => x.use?.wonAt}"
        @click="${(x, c) => gridOf(c.event).pick(x.use?.ref ?? '')}"
      >
        ${itemIcon<Cell>((x) => x.use?.itemId ?? null)}
      </button>`,
    )}
  </td>
`;

const template = html<BisGrid>`
  <div class="scroll" tabindex="0" role="region" aria-label="BIS slots">
    <table>
      <thead>
        <tr>
          <th scope="col" class="names" aria-sort="${(x) => (x.sort === 'name' ? 'ascending' : 'none')}">
            <button type="button" class="sort" @click="${(x) => x.sortByName()}">
              Raider${(x) => (x.sort === 'name' ? ' ▴' : '')}
            </button>
          </th>
          <th scope="col" aria-sort="${(x) => (x.sort === 'name' ? 'none' : ARIA_SORT[x.sort])}">
            <button type="button" class="sort" @click="${(x) => x.sortByCount()}">
              BIS used${(x) => ({ name: '', most: ' ▾', fewest: ' ▴' })[x.sort]}
            </button>
          </th>
          ${repeat(
            () => [...GEAR_SLOTS],
            html<GearSlot>`<th scope="col">${(s) => GEAR_SLOT_LABELS[s].replace(/ \d$/, '')}</th>`,
          )}
        </tr>
      </thead>
      <tbody>
        ${repeat(
          (x) => x.sorted,
          html<BisSlotRaider, BisGrid>`
            <tr>
              <th scope="row" style="${(r) => (r.class ? `color: var(--color-class-${r.class})` : '')}">
                ${(r) => r.name}
              </th>
              <td class="count">${countOf}</td>
              ${repeat((r) => cellsOf(r), cell)}
            </tr>
          `,
        )}
      </tbody>
    </table>
  </div>
`;

const styles = css`
  :host {
    display: block;
    font-family: var(--font-family-sans);
    color: var(--color-text-primary);
  }

  .scroll {
    overflow-x: auto;
    border: var(--border-width-thin) solid var(--color-border-default);
    border-radius: 0.5rem;
  }

  table {
    border-collapse: collapse;
    inline-size: 100%;
    min-inline-size: 71rem;
  }

  th,
  td {
    padding: 0.3rem 0.2rem;
    text-align: center;
    border-block-start: var(--border-width-thin) solid var(--color-border-default);
  }

  thead :is(th, td) {
    border-block-start: 0;
    font-size: var(--font-size-xs);
    line-height: 1.2;
    color: var(--color-text-secondary);
  }

  tbody td {
    block-size: 2.6rem;
  }

  tbody tr {
    background: var(--color-surface-raised);
  }

  tbody th {
    position: sticky;
    inset-inline-start: 0;
    z-index: 1;
    padding-inline: 0.875rem;
    background: var(--color-surface-raised);
    font-size: var(--font-size-sm);
    text-align: start;
    white-space: nowrap;
  }

  thead .names {
    padding-inline: 0.875rem;
    text-align: start;
  }

  .sort {
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    white-space: nowrap;
    cursor: pointer;
  }

  th[aria-sort$='cending'] .sort {
    color: var(--color-text-primary);
  }

  .count {
    font-size: var(--font-size-sm);
    font-variant-numeric: tabular-nums;
  }

  .won-item {
    padding: 0;
    border: 0;
    border-radius: 0.25rem;
    background: none;
    line-height: 0;
    cursor: help;
  }

  :host([pickable]) .won-item {
    cursor: pointer;
  }

  :is(.won-item, .sort, .scroll):focus-visible {
    outline: var(--border-width-thin) solid var(--color-focus-ring);
    outline-offset: var(--border-width-thin);
  }

  .icon {
    --icon: 2rem;
  }

  .held {
    color: var(--color-text-secondary);
    font-size: var(--font-size-xs);
  }

  .free {
    color: var(--color-border-strong);
  }
`;

/**
 * Who has used which gear slot with a BIS win: raiders down, slots across, the item won in each,
 * and how many BIS wins each raider has, which the grid can sort by.
 * With `pickable`, a click on an item emits `award-picked` with the award's ref.
 */
export class BisGrid extends FASTElement {
  @attr({ mode: 'boolean' }) pickable = false;
  @observable raiders: BisSlotRaider[] = [];
  @observable sort: Sort = 'name';
  private removeTips?: () => void;

  connectedCallback(): void {
    super.connectedCallback();
    if (this.shadowRoot) {
      this.removeTips = installItemTips(this.shadowRoot);
    }
  }

  disconnectedCallback(): void {
    this.removeTips?.();
    super.disconnectedCallback();
  }

  /** Raiders arrive by name, so equal counts stay in that order. */
  @volatile
  get sorted(): BisSlotRaider[] {
    if (this.sort === 'name') return this.raiders;
    const direction = this.sort === 'most' ? -1 : 1;
    return [...this.raiders].sort((a, b) => direction * (countOf(a) - countOf(b)));
  }

  sortByName(): void {
    this.sort = 'name';
  }

  /** Most first, then fewest first on a second click. */
  sortByCount(): void {
    this.sort = this.sort === 'most' ? 'fewest' : 'most';
  }

  pick(ref: string): void {
    if (this.pickable) this.$emit('award-picked', ref);
  }
}

if (!customElements.get('vintage-bis-grid')) {
  await BisGrid.define({ name: 'vintage-bis-grid', template, styles: [itemStyles, styles] });
}
