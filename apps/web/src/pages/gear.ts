import '@vintage/ui-kit/elements/sign-in-card';
import {
  css,
  FASTElement,
  html,
  observable,
  repeat,
  volatile,
  when,
} from '@lushly-dev/fast-element';
import { type Tier, tierAllows } from '@vintage/guild-kit/tiers';
import type { Character } from '@vintage/identity/contract';
import type { BisSlotUse, LootTierView } from '@vintage/loot/contract';
import {
  findGearItem,
  fitsGearSlot,
  GEAR_SLOT_LABELS,
  GEAR_SLOTS,
  type GearItem,
  type GearSlot,
  gearItems,
} from '@vintage/loot-table';
import { getCommandClient } from '@vintage/ui-kit/client';
import type { GearPick } from '@vintage/wishlist/contract';
import {
  dropsFrom,
  installItemTips,
  itemIcon,
  itemLabel,
  itemName,
  itemQuality,
  itemStyles,
  loadItemBook,
  tierLabel,
} from '../gear/items';
import { readMember } from '../member-data';
import { canSignIn, currentSession } from '../session';
import { pageStyles } from './page-styles';

interface GearView {
  characterId: string;
  characterName: string;
  memberId: string;
  class: string;
  picks: GearPick[];
}

type UsedSlots = Partial<Record<GearSlot, BisSlotUse>>;

/** The slots as the page pairs them up, like the game's character window. */
const SLOT_GRID: readonly GearSlot[] = [
  'head',
  'hands',
  'neck',
  'waist',
  'shoulder',
  'legs',
  'back',
  'feet',
  'chest',
  'finger-1',
  'wrist',
  'finger-2',
  'main-hand',
  'trinket-1',
  'off-hand',
  'trinket-2',
  'ranged',
];

const PAIRS: readonly (readonly [GearSlot, GearSlot])[] = [
  ['finger-1', 'finger-2'],
  ['trinket-1', 'trinket-2'],
];

const PAGE_SIZE = 40;

const pathFor = (characterId: string) => `/gear/${encodeURIComponent(characterId)}`;

/** The character in `/gear/<id>`; empty for the bare page. */
function characterFromPath(pathname: string): string {
  try {
    return decodeURIComponent(/^\/gear\/([^/]+)\/?$/.exec(pathname)?.[1] ?? '');
  } catch {
    return '';
  }
}

/** Which ring or trinket slot a win used is arbitrary, so put it beside the pick it matches. */
function besidePicks(used: UsedSlots, picks: ReadonlyMap<GearSlot, GearPick>): UsedSlots {
  const next = { ...used };
  for (const [first, second] of PAIRS) {
    const matches = (win: GearSlot, pick: GearSlot) =>
      used[win] !== undefined && used[win]?.itemId === picks.get(pick)?.itemId;
    if (matches(first, second) || matches(second, first)) {
      [next[first], next[second]] = [used[second], used[first]];
    }
  }
  return next;
}

interface SlotRow {
  slot: GearSlot;
  pick: GearPick | null;
  used: BisSlotUse | null;
  /** The off hand, while the main hand holds a two-hander. */
  blocked: boolean;
}

interface ChangeRow {
  slot: GearSlot;
  now: GearPick | null;
  next: GearPick | null;
}

/** What a slot says under its item. */
function slotNote({ pick, used, blocked }: SlotRow): string {
  if (blocked) return 'Two-hander';
  if (used && used.itemId !== pick?.itemId) return `Won ${itemName(used.itemId, used.itemName)}`;
  return pick ? dropsFrom(pick.itemId) : 'Empty';
}

const slotButton = html<SlotRow, Page>`
  <button
    type="button"
    class="${(r) => `slot ${r.used ? 'is-used' : ''}`}"
    data-slot="${(r) => r.slot}"
    data-item="${(r) => (r.blocked ? null : (r.pick?.itemId ?? r.used?.itemId))}"
    data-item-name="${(r) => r.pick?.itemName ?? r.used?.itemName}"
    data-won="${(r) => r.used?.wonAt}"
    data-won-item="${(r) =>
      r.used && r.pick && r.used.itemId !== r.pick.itemId
        ? itemName(r.used.itemId, r.used.itemName)
        : null}"
    aria-pressed="${(r, c) => (c.parent.canEdit ? String(c.parent.slot === r.slot) : null)}"
    ?disabled="${(r) => r.blocked}"
    @click="${(r, c) => c.parent.openSlot(r.slot)}"
  >
    ${itemIcon<SlotRow>((r) => r.pick?.itemId ?? null)}
    <span class="slot-text">
      <span class="slot-label"
        >${(r) => GEAR_SLOT_LABELS[r.slot]}${when((r) => r.used, html`<span class="used">BIS used</span>`)}</span
      >
      ${when(
        (r) => r.pick && !r.blocked,
        html<SlotRow>`<span class="${(r) => `item-name clip ${itemQuality(r.pick?.itemId ?? 0)}`}"
          >${(r) => itemName(r.pick?.itemId ?? 0, r.pick?.itemName)}</span
        >`,
      )}
      <span class="sub clip">${slotNote}</span>
    </span>
  </button>
`;

const changeRow = html<ChangeRow>`
  <div class="change" role="row">
    <b role="rowheader">${(r) => GEAR_SLOT_LABELS[r.slot]}</b>
    <span role="cell">${itemLabel<ChangeRow>((r) => r.now)}</span>
    <span role="cell">${itemLabel<ChangeRow>((r) => r.next)}</span>
  </div>
`;

const pickRow = html<GearItem, Page>`
  <button
    type="button"
    class="pick"
    data-item="${(i) => i.itemId}"
    aria-current="${(i, c) => String(c.parent.pickIn(c.parent.slot)?.itemId === i.itemId)}"
    ?disabled="${(_i, c) => c.parent.saving}"
    @click="${(i, c) => c.parent.choose(i.itemId)}"
  >
    ${itemIcon<GearItem>((i) => i.itemId)}
    <span class="slot-text">
      <span class="${(i) => `item-name clip ${i.quality}`}">${(i) => i.itemName}</span>
      <span class="sub clip">${(i) => dropsFrom(i.itemId)}</span>
    </span>
    <span class="level">${(i) => i.itemLevel}</span>
  </button>
`;

const importForm = html<Page>`
  <form class="import" @submit="${(x, c) => x.readLink(c.event)}">
    <label class="field">
      <span>Wowhead gear planner link</span>
      <input
        id="link"
        autocomplete="off"
        maxlength="4000"
        aria-invalid="${(x) => (x.linkError ? 'true' : null)}"
        aria-describedby="${(x) => (x.linkError ? 'link-error' : null)}"
        :value="${(x) => x.link}"
        @input="${(x, c) => {
          x.link = (c.event.target as HTMLInputElement).value;
        }}"
      />
    </label>
    <button type="submit" ?disabled="${(x) => x.saving || !x.link.trim()}">Import</button>
    ${when(
      (x) => x.linkError,
      html<Page>`<p class="error" id="link-error" role="alert">${(x) => x.linkError}</p>`,
    )}
    <span class="links">
      <a
        href="${(x) => `https://www.wowhead.com/forever/gear-planner/${x.view?.class ?? ''}`}"
        target="_blank"
        rel="noopener noreferrer"
        >Open the gear planner</a
      >
      <a
        href="https://www.wowhead.com/forever/guides/classes"
        target="_blank"
        rel="noopener noreferrer"
        >Find a BIS list</a
      >
    </span>
  </form>
  ${when(
    (x) => x.changes.length,
    html<Page>`
      <div class="changes" id="changes" tabindex="-1" role="table" aria-label="Changes">
        <div class="change head" role="row">
          <span role="columnheader">Slot</span>
          <span role="columnheader">Now</span>
          <span role="columnheader">From Wowhead</span>
        </div>
        ${repeat((x) => x.changes, changeRow)}
        <div class="actions">
          <button type="button" class="primary" ?disabled="${(x) => x.saving}" @click="${(x) => x.replaceList()}">
            Replace list
          </button>
          <button type="button" @click="${(x) => x.cancelImport()}">Cancel</button>
        </div>
      </div>
    `,
  )}
`;

const picker = html<Page>`
  <section class="picker" aria-label="${(x) => GEAR_SLOT_LABELS[x.slot]}">
    <header>
      <div class="picker-head">
        <h2>${(x) => GEAR_SLOT_LABELS[x.slot]}</h2>
        ${when(
          (x) => x.pickIn(x.slot),
          html<Page>`<button type="button" ?disabled="${(x) => x.saving}" @click="${(x) => x.clearSlot()}">
            Clear slot
          </button>`,
        )}
      </div>
      <input
        id="search"
        type="search"
        placeholder="Search by item or boss"
        aria-label="Search by item or boss"
        :value="${(x) => x.query}"
        @input="${(x, c) => {
          x.query = (c.event.target as HTMLInputElement).value;
          x.shown = PAGE_SIZE;
        }}"
      />
      <div class="filters">
        <select
          aria-label="Location"
          :value="${(x) => x.place}"
          @change="${(x, c) => {
            x.place = (c.event.target as HTMLSelectElement).value;
            x.shown = PAGE_SIZE;
          }}"
        >
          <option value="">Any location</option>
          ${repeat(
            (x) => x.places,
            html<
              string,
              Page
            >`<option value="${(p) => p}" ?selected="${(p, c) => c.parent.place === p}">${(p) => p}</option>`,
          )}
        </select>
        <select
          aria-label="Type"
          ?disabled="${(x) => x.types.length < 2}"
          :value="${(x) => x.type}"
          @change="${(x, c) => {
            x.type = (c.event.target as HTMLSelectElement).value;
            x.shown = PAGE_SIZE;
          }}"
        >
          <option value="">Any type</option>
          ${repeat(
            (x) => x.types,
            html<
              string,
              Page
            >`<option value="${(t) => t}" ?selected="${(t, c) => c.parent.type === t}">${(t) => t}</option>`,
          )}
        </select>
      </div>
    </header>
    <div class="picks">
      ${repeat((x) => x.found.slice(0, x.shown), pickRow)}
      ${when((x) => x.found.length === 0, html`<p class="none-found">No items match.</p>`)}
      ${when(
        (x) => x.found.length > x.shown,
        html<Page>`<p class="none-found">
          <button
            type="button"
            @click="${(x) => {
              x.shown += PAGE_SIZE;
            }}"
          >
            Show more
          </button>
        </p>`,
      )}
    </div>
  </section>
`;

const template = html<Page>`
  <div class="page">
    <h1>Gear</h1>
    ${when(
      () => !currentSession(),
      html`<vintage-sign-in-card heading="Your gear" ?available="${() => canSignIn()}">
        Sign in with Discord to set your BIS list.
      </vintage-sign-in-card>`,
    )}
    ${when(
      (x) => x.notInGuild,
      html`<p class="lead">You’re signed in, but not in the guild’s Discord yet.</p>`,
    )}
    ${when(
      (x) => x.loaded && !x.notInGuild && !x.view && !x.error,
      html`<p class="muted">Add a character on <a href="/characters">Characters</a> first.</p>`,
    )}
    ${when((x) => x.error, html<Page>`<p class="error" role="alert">${(x) => x.error}</p>`)}
    ${when(
      (x) => x.view,
      html<Page>`
        <div class="top">
          ${when(
            (x) => x.isOwn,
            html<Page>`<label
              >Character
              <select
                id="character"
                :value="${(x) => x.characterId}"
                @change="${(x, c) => x.selectCharacter((c.event.target as HTMLSelectElement).value)}"
              >
                ${repeat(
                  (x) => x.characters,
                  html<Character, Page>`<option
                    value="${(c) => c.id}"
                    ?selected="${(c, ctx) => ctx.parent.characterId === c.id}"
                  >
                    ${(c) => c.name}
                  </option>`,
                )}
              </select>
            </label>`,
          )}
          ${when(
            (x) => !x.isOwn,
            html<Page>`<h2 style="${(x) => `color: var(--color-class-${x.view?.class})`}">
              ${(x) => x.view?.characterName}
            </h2>`,
          )}
          ${when(
            (x) => x.tiers.length > 1,
            html<Page>`<label
              >Raid tier
              <select
                id="tier"
                :value="${(x) => x.tierId}"
                @change="${(x, c) => x.selectTier((c.event.target as HTMLSelectElement).value)}"
              >
                ${repeat(
                  (x) => x.tiers,
                  html<LootTierView, Page>`<option
                    value="${(t) => t.id}"
                    ?selected="${(t, c) => c.parent.tierId === t.id}"
                  >
                    ${tierLabel}
                  </option>`,
                )}
              </select>
            </label>`,
          )}
          <span class="status" role="status">${(x) => x.status}</span>
        </div>
        ${when((x) => x.canEdit, importForm)}
        <div class="${(x) => `plan ${x.canEdit ? '' : 'read-only'}`}">
          <div class="slots">${repeat((x) => x.rows, slotButton)}</div>
          ${when((x) => x.canEdit, picker)}
        </div>
      `,
    )}
  </div>
`;

const styles = css`
  .page {
    max-inline-size: 76rem;
    gap: var(--space-lg);
  }

  .muted {
    color: var(--color-text-secondary);
  }

  .error {
    color: var(--color-feedback-danger);
  }

  .status {
    color: var(--color-feedback-success);
  }

  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-sm) var(--space-lg);
  }

  .top label {
    display: flex;
    align-items: center;
    gap: var(--space-xs);
    font-weight: var(--font-weight-bold);
  }

  input,
  select,
  button {
    box-sizing: border-box;
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text-primary);
    background: var(--color-surface-raised);
    border: var(--border-width-thin) solid var(--color-border-strong);
    border-radius: 0.3rem;
    min-block-size: 2.4rem;
    padding: 0 0.65rem;
    min-inline-size: 0;
  }

  @media (pointer: coarse) {
    input,
    select {
      font-size: max(1rem, var(--font-size-sm));
    }
  }

  button {
    cursor: pointer;
    font-weight: var(--font-weight-medium);
  }

  button.primary {
    background: var(--color-accent-secondary);
    border-color: transparent;
    color: var(--color-surface-canvas);
  }

  button:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }

  :is(input, select, button, .changes):focus-visible {
    outline: var(--border-width-thin) solid var(--color-focus-ring);
    outline-offset: var(--border-width-thin);
  }

  .import {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: var(--space-sm);
  }

  .import .field {
    display: grid;
    gap: 0.3rem;
    flex: 1 1 22rem;
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-bold);
  }

  .import .error {
    flex-basis: 100%;
  }

  .links {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem var(--space-md);
    flex-basis: 100%;
    font-size: var(--font-size-sm);
  }

  .changes {
    border: var(--border-width-thin) solid var(--color-border-strong);
    border-radius: 0.5rem;
    overflow: hidden;
    font-size: var(--font-size-sm);
  }

  .change {
    display: grid;
    grid-template-columns: 6.5rem minmax(0, 1fr) minmax(0, 1fr);
    gap: var(--space-sm);
    align-items: center;
    padding: 0.4rem 0.875rem;
    border-block-end: var(--border-width-thin) solid var(--color-border-default);
    background: var(--color-surface-raised);
  }

  .change.head {
    background: none;
    color: var(--color-text-secondary);
    font-weight: var(--font-weight-bold);
  }

  .change .icon {
    --icon: 1.75rem;
  }

  .actions {
    display: flex;
    gap: var(--space-sm);
    padding: 0.7rem 0.875rem;
    background: var(--color-surface-sunken);
  }

  .plan {
    display: grid;
    grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
    gap: var(--space-lg);
    align-items: start;
  }

  .plan.read-only {
    grid-template-columns: minmax(0, 48rem);
  }

  .slots {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.375rem;
  }

  .slot,
  .pick {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    inline-size: 100%;
    text-align: start;
    line-height: var(--font-leading-normal);
  }

  .slot {
    min-block-size: 4.1rem;
    padding: 0.4rem 0.55rem;
    border-color: var(--color-border-default);
    border-radius: 0.4rem;
  }

  .slot[aria-pressed='true'] {
    border-color: var(--color-accent-secondary);
  }

  .slot.is-used {
    box-shadow: inset 4px 0 0 var(--color-accent-secondary);
  }

  .read-only .slot {
    cursor: help;
  }

  .slot-text {
    display: grid;
    flex: 1;
    min-inline-size: 0;
  }

  .clip {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .slot-label {
    display: flex;
    gap: var(--space-xs);
    font-size: var(--font-size-xs);
    font-weight: var(--font-weight-bold);
    color: var(--color-text-secondary);
  }

  .used,
  .level {
    color: var(--color-accent-secondary);
  }

  .picker {
    display: block;
    position: sticky;
    inset-block-start: 5rem;
    border: var(--border-width-thin) solid var(--color-border-default);
    border-radius: 0.5rem;
    background: var(--color-surface-canvas);
    overflow: hidden;
  }

  .picker header {
    display: grid;
    gap: 0.6rem;
    padding: 0.8rem 0.875rem;
    border-block-end: var(--border-width-thin) solid var(--color-border-default);
  }

  .picker-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    min-block-size: 2.4rem;
  }

  .picker h2 {
    font-size: var(--font-size-lg);
  }

  .filters {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-xs);
  }

  .picks {
    max-block-size: 33rem;
    overflow: auto;
  }

  .pick {
    padding: 0.4rem 0.875rem;
    border: 0;
    border-radius: 0;
    border-block-end: var(--border-width-thin) solid var(--color-border-default);
  }

  .pick:hover {
    background: var(--color-surface-sunken);
  }

  .pick:focus-visible {
    outline-offset: calc(var(--border-width-thin) * -1);
  }

  .pick[aria-current='true'] {
    box-shadow: inset 4px 0 0 var(--color-accent-secondary);
  }

  .level {
    font-size: var(--font-size-xs);
  }

  .none-found {
    padding: 1.2rem 0.875rem;
    color: var(--color-text-secondary);
  }

  @media (max-width: 60rem) {
    .plan {
      grid-template-columns: minmax(0, 1fr);
    }

    .picker {
      position: static;
      scroll-margin-block-start: 5rem;
    }
  }

  @media (max-width: 34rem) {
    .slots {
      grid-template-columns: minmax(0, 1fr);
    }

    .change {
      grid-template-columns: 4.5rem minmax(0, 1fr) minmax(0, 1fr);
    }
  }
`;

/**
 * `/gear/<character>`: a character's best-in-slot list, slot by slot (`gear-get`, `gear-set`),
 * filled in by hand or from a Wowhead gear planner link (`gear-link-read`), with the slots they
 * already used a BIS win on (`bis-slots-get`). Everyone in the guild can look at anyone's.
 */
export class Page extends FASTElement {
  @observable characters: Character[] = [];
  /** The router sets this from the address. */
  @observable characterId = characterFromPath(location.pathname);
  @observable view: GearView | null = null;
  @observable used: UsedSlots = {};
  @observable tiers: LootTierView[] = [];
  @observable tierId = '';
  @observable slot: GearSlot = 'head';
  @observable query = '';
  @observable place = '';
  @observable type = '';
  @observable shown = PAGE_SIZE;
  @observable link = '';
  @observable linkError = '';
  /** The set read from a link, until it replaces the list or is dropped. */
  @observable incoming: GearPick[] | null = null;
  @observable loaded = false;
  @observable saving = false;
  @observable notInGuild = false;
  @observable status = '';
  @observable error = '';
  private removeTips?: () => void;

  private get tier(): Tier {
    return (currentSession()?.tier ?? 'public') as Tier;
  }

  @volatile
  get isOwn(): boolean {
    return this.characters.some((c) => c.id === this.view?.characterId);
  }

  @volatile
  get canEdit(): boolean {
    return tierAllows(this.tier, 'officer') || (this.isOwn && tierAllows(this.tier, 'recruit'));
  }

  @volatile
  get rows(): SlotRow[] {
    const picks = new Map((this.view?.picks ?? []).map((pick) => [pick.slot, pick]));
    const used = besidePicks(this.used, picks);
    const main = picks.get('main-hand') ?? null;
    const twoHander = main !== null && findGearItem(main.itemId)?.slot === 'two-hand';
    return SLOT_GRID.map((slot) => {
      const blocked = slot === 'off-hand' && twoHander;
      return {
        slot,
        pick: blocked ? main : (picks.get(slot) ?? null),
        used: used[slot] ?? null,
        blocked,
      };
    });
  }

  @volatile
  get changes(): ChangeRow[] {
    if (!this.incoming) return [];
    const next = new Map(this.incoming.map((pick) => [pick.slot, pick]));
    return GEAR_SLOTS.map((slot) => ({
      slot,
      now: this.pickIn(slot),
      next: next.get(slot) ?? null,
    })).filter((row) => row.now?.itemId !== row.next?.itemId);
  }

  /** What this character could wear in the open slot; tier tokens are picked as their set piece. */
  @volatile
  private get wearable(): GearItem[] {
    const cls = this.view?.class ?? '';
    return gearItems().filter(
      (item) =>
        !item.isToken &&
        fitsGearSlot(this.slot, item.slot) &&
        (item.classes.length === 0 || item.classes.includes(cls)),
    );
  }

  @volatile
  get places(): string[] {
    return [...new Set(this.wearable.flatMap((item) => sourceOf(item).instance ?? []))].sort();
  }

  @volatile
  get types(): string[] {
    return [...new Set(this.wearable.map((item) => item.type).filter(Boolean))].sort();
  }

  @volatile
  get found(): GearItem[] {
    const text = this.query.trim().toLowerCase();
    return this.wearable
      .filter((item) => {
        const { instance, boss } = sourceOf(item);
        return (
          (!this.place || instance === this.place) &&
          (!this.type || item.type === this.type) &&
          (!text ||
            item.itemName.toLowerCase().includes(text) ||
            boss?.toLowerCase().includes(text) ||
            String(item.itemId) === text)
        );
      })
      .sort(
        (a, b) =>
          Number(Boolean(sourceOf(b).instance)) - Number(Boolean(sourceOf(a).instance)) ||
          b.itemLevel - a.itemLevel ||
          a.itemName.localeCompare(b.itemName),
      );
  }

  connectedCallback(): void {
    super.connectedCallback();
    if (this.shadowRoot) {
      this.removeTips = installItemTips(this.shadowRoot);
    }
    if (currentSession()) void this.load();
  }

  disconnectedCallback(): void {
    this.removeTips?.();
    super.disconnectedCallback();
  }

  /** The Back button between two characters keeps the page and changes only this. */
  characterIdChanged(_before: string, id: string): void {
    if (this.loaded && id && id !== this.view?.characterId) void this.loadList(id);
  }

  async load(): Promise<void> {
    void loadItemBook();
    const outcome = await readMember();
    if (!outcome.ok) {
      if (outcome.reason === 'not-in-guild') this.notInGuild = true;
      else this.error = outcome.message;
      this.loaded = true;
      return;
    }
    this.characters = [...outcome.data.characters].sort(
      (a, b) => Number(b.isMain) - Number(a.isMain) || a.name.localeCompare(b.name),
    );
    const id = this.characterId || this.characters[0]?.id;
    if (id) await this.loadList(id);
    this.loaded = true;
  }

  private async loadList(id: string): Promise<void> {
    this.characterId = id;
    this.error = '';
    this.status = '';
    this.cancelImport();
    const [gear] = await Promise.all([
      getCommandClient().read<GearView>('gear-get', { characterId: id }),
      this.loadUsed(id),
    ]);
    // Another character was picked meanwhile.
    if (this.characterId !== id) return;
    if (!gear.success || !gear.data) {
      this.view = null;
      this.error = gear.error?.message ?? 'Could not load the list.';
      return;
    }
    this.view = gear.data;
  }

  /** Raiders and up see used slots; a recruit's list just shows none. */
  private async loadUsed(id: string): Promise<void> {
    this.used = {};
    if (!tierAllows(this.tier, 'raider')) return;
    const slots = await getCommandClient().read<{
      tier: { id: string };
      tiers: LootTierView[];
      raiders: { used: UsedSlots }[];
    }>('bis-slots-get', { characterId: id, ...(this.tierId ? { tierId: this.tierId } : {}) });
    if (this.characterId !== id || !slots.success || !slots.data) return;
    this.tiers = slots.data.tiers;
    this.tierId = slots.data.tier.id;
    this.used = slots.data.raiders[0]?.used ?? {};
  }

  async selectCharacter(id: string): Promise<void> {
    history.replaceState(history.state, '', pathFor(id));
    await this.loadList(id);
  }

  async selectTier(id: string): Promise<void> {
    this.tierId = id;
    await this.loadUsed(this.characterId);
  }

  pickIn(slot: GearSlot): GearPick | null {
    return this.view?.picks.find((pick) => pick.slot === slot) ?? null;
  }

  openSlot(slot: GearSlot): void {
    if (!this.canEdit) return;
    this.slot = slot;
    if (this.place && !this.places.includes(this.place)) this.place = '';
    this.query = '';
    this.type = '';
    this.shown = PAGE_SIZE;
    this.status = '';
    const list = this.shadowRoot?.querySelector('.picks');
    if (list) list.scrollTop = 0;
    if (matchMedia('(max-width: 60rem)').matches) {
      this.shadowRoot?.querySelector('.picker')?.scrollIntoView();
    }
  }

  private async save(picks: GearPick[], status: string): Promise<boolean> {
    this.saving = true;
    this.status = '';
    this.error = '';
    const result = await getCommandClient().run<GearView>('gear-set', {
      characterId: this.characterId,
      picks,
    });
    this.saving = false;
    if (!result.success || !result.data) {
      this.error = result.error?.message ?? 'Could not save the list.';
      return false;
    }
    this.view = result.data;
    this.status = status;
    return true;
  }

  async choose(itemId: number): Promise<void> {
    const other = PAIRS.find((pair) => pair.includes(this.slot))?.find((s) => s !== this.slot);
    const twoHander = findGearItem(itemId)?.slot === 'two-hand';
    const kept = (this.view?.picks ?? []).filter(
      (pick) =>
        pick.slot !== this.slot &&
        // The same ring or trinket moves over rather than being worn twice.
        !(pick.slot === other && pick.itemId === itemId) &&
        !(twoHander && pick.slot === 'off-hand'),
    );
    await this.save([...kept, { slot: this.slot, itemId, itemName: null }], 'Saved.');
  }

  async clearSlot(): Promise<void> {
    const kept = (this.view?.picks ?? []).filter((pick) => pick.slot !== this.slot);
    await this.save(kept, 'Saved.');
    this.shadowRoot?.querySelector<HTMLElement>('#search')?.focus();
  }

  async readLink(event: Event): Promise<void> {
    event.preventDefault();
    this.linkError = '';
    this.status = '';
    this.incoming = null;
    const result = await getCommandClient().read<{ picks: GearPick[] }>('gear-link-read', {
      characterId: this.characterId,
      link: this.link,
    });
    if (!result.success || !result.data) {
      this.linkError = result.error?.message ?? 'Could not read that link.';
      return;
    }
    this.incoming = result.data.picks;
    if (this.changes.length === 0) {
      this.cancelImport();
      this.status = 'Your list already matches that link.';
    }
  }

  async replaceList(): Promise<void> {
    if (this.incoming && (await this.save(this.incoming, 'List replaced.'))) this.cancelImport();
  }

  cancelImport(): void {
    this.incoming = null;
    this.link = '';
    this.linkError = '';
  }
}

/** Where to look for an item: its own drop, or its token's. */
function sourceOf(item: GearItem): { instance: string | null; boss: string | null } {
  return (item.fromToken && findGearItem(item.fromToken)) || item;
}

if (!customElements.get('vintage-gear-page')) {
  await Page.define({
    name: 'vintage-gear-page',
    template,
    styles: [pageStyles, itemStyles, styles],
  });
}
