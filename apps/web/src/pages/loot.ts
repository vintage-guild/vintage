import {
  css,
  FASTElement,
  html,
  observable,
  repeat,
  volatile,
  when,
} from '@lushly-dev/fast-element';
import { type Tier, tierAllows } from '@vintage/guild-kit';
import type { BisSlotRaider, LootTierView } from '@vintage/loot/contract';
import { getCommandClient } from '@vintage/ui-kit';
import '../gear/bis-grid';
import { loadItemBook, tierLabel } from '../gear/items';
import { canSignIn, currentSession } from '../session';
import { pageStyles } from './page-styles';

const template = html<Page>`
  <div class="page">
    <div class="head">
      <h1>Loot</h1>
      ${when(
        (x) => x.tiers.length > 0,
        html<Page>`<div class="tools">
        <label
          >Raid tier
          <select
            :value="${(x) => x.tierId}"
            @change="${(x, c) => x.load((c.event.target as HTMLSelectElement).value)}"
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
        </label>
        <a class="list" href="/gear">My BIS list</a>
        </div>`,
      )}
    </div>
    ${when(
      () => !currentSession(),
      html`<vintage-sign-in-card heading="Raiders only" ?available="${() => canSignIn()}">
        Sign in with Discord to see loot.
      </vintage-sign-in-card>`,
    )}
    ${when(
      (x) => currentSession() && !x.allowed,
      html`<p class="lead">Loot is for raiders and officers.</p>`,
    )}
    ${when((x) => x.error, html<Page>`<p class="error" role="alert">${(x) => x.error}</p>`)}
    ${when(
      (x) => x.loaded && !x.error && !x.raiders.length,
      html`<p class="muted">Nobody has won loot in this tier yet.</p>`,
    )}
    ${when(
      (x) => x.raiders.length > 0 && !x.error,
      html<Page>`<vintage-bis-grid
        :raiders="${(x) => x.raiders}"
      ></vintage-bis-grid>`,
    )}
  </div>
`;

const styles = css`
  .page {
    max-inline-size: 84rem;
    gap: var(--space-lg);
    grid-template-columns: minmax(0, 1fr);
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-sm) var(--space-lg);
  }

  .tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-sm) var(--space-md);
  }

  .list {
    display: inline-flex;
    align-items: center;
    box-sizing: border-box;
    min-block-size: 2.4rem;
    padding: 0 0.875rem;
    border-radius: 0.3rem;
    background: var(--color-accent-secondary);
    color: var(--color-surface-canvas);
    font-size: var(--font-size-sm);
    font-weight: var(--font-weight-bold);
    text-decoration: none;
  }

  label {
    display: flex;
    align-items: center;
    gap: var(--space-xs);
    font-weight: var(--font-weight-bold);
  }

  select {
    box-sizing: border-box;
    min-block-size: 2.4rem;
    padding: 0 0.65rem;
    font: inherit;
    font-size: var(--font-size-sm);
    color: var(--color-text-primary);
    background: var(--color-surface-raised);
    border: var(--border-width-thin) solid var(--color-border-strong);
    border-radius: 0.3rem;
  }

  @media (pointer: coarse) {
    select {
      font-size: max(1rem, var(--font-size-sm));
    }
  }

  :is(select, .list):focus-visible {
    outline: var(--border-width-thin) solid var(--color-focus-ring);
    outline-offset: var(--border-width-thin);
  }

  .error {
    color: var(--color-feedback-danger);
  }
`;

/** `/loot`: the gear slots each raider used with a BIS win, one raid tier at a time. */
export class Page extends FASTElement {
  @observable raiders: BisSlotRaider[] = [];
  @observable tiers: LootTierView[] = [];
  @observable tierId = '';
  @observable loaded = false;
  @observable error = '';

  @volatile
  get allowed(): boolean {
    return tierAllows((currentSession()?.tier ?? 'public') as Tier, 'raider');
  }

  connectedCallback(): void {
    super.connectedCallback();
    if (!this.allowed) return;
    void loadItemBook();
    void this.load();
  }

  async load(tierId?: string): Promise<void> {
    const result = await getCommandClient().read<{
      tier: { id: string };
      tiers: LootTierView[];
      raiders: BisSlotRaider[];
    }>('bis-slots-get', tierId ? { tierId } : {});
    this.loaded = true;
    if (!result.success || !result.data) {
      this.error = result.error?.message ?? 'Could not load BIS slots.';
      return;
    }
    this.error = '';
    this.tiers = result.data.tiers;
    this.tierId = result.data.tier.id;
    this.raiders = result.data.raiders;
  }
}

if (!customElements.get('vintage-loot-page')) {
  await Page.define({ name: 'vintage-loot-page', template, styles: [pageStyles, styles] });
}
