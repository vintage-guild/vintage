import '@vintage/ui-kit/elements/sign-in-card';
import { css, FASTElement, html, observable, repeat, when } from '@lushly-dev/fast-element';
import { type Tier, tierAllows } from '@vintage/guild-kit/tiers';
import type { LootLog, LootLogEntry } from '@vintage/loot/contract';
import { getCommandClient } from '@vintage/ui-kit/client';
import {
  addItems,
  classColor,
  installItemTips,
  itemLabel,
  itemStyles,
  loadItemBook,
  nightLabel,
  pill,
  pillStyles,
} from '../gear/items';
import { canSignIn, currentSession } from '../session';
import { pageStyles } from './page-styles';

/** The name in `/loot/<name>`, with its dashes. */
function characterFromPath(pathname: string): string {
  try {
    return decodeURIComponent(/^\/loot\/([^/]+)\/?$/.exec(pathname)?.[1] ?? '');
  } catch {
    return '';
  }
}

const allowed = () => tierAllows((currentSession()?.tier ?? 'public') as Tier, 'raider');

const entry = html<LootLogEntry>`
  <li>
    ${itemLabel<LootLogEntry>((e) => e)}
    <span class="raid">${(e) => [e.raidName, nightLabel(e.night)].filter(Boolean).join(' · ')}</span>
    <span>${pill<LootLogEntry>((e) => e.rollType)}</span>
  </li>
`;

const template = html<Page>`
  <div class="page">
    <a class="back" href="/loot">Loot log</a>
    ${when(
      () => !currentSession(),
      html`<vintage-sign-in-card heading="Raiders only" ?available="${() => canSignIn()}">
        Sign in with Discord to see loot.
      </vintage-sign-in-card>`,
    )}
    ${when(
      () => currentSession() && !allowed(),
      html`<p class="lead">Loot is for raiders and officers.</p>`,
    )}
    ${when((x) => x.error, html<Page>`<p class="error" role="alert">${(x) => x.error}</p>`)}
    ${when(
      (x) => x.log,
      html<Page>`
        <div class="head">
          <h1 style="${(x) => classColor(x.log?.class ?? null)}">${(x) => x.log?.name}</h1>
          ${when(
            (x) => x.log?.characterId,
            html<Page>`<a href="${(x) => `/gear/${encodeURIComponent(x.log?.characterId ?? '')}`}">BIS list</a>`,
          )}
        </div>
        ${when((x) => !x.log?.tiers.length, html`<p class="muted">No loot yet.</p>`)}
        ${repeat(
          (x) => x.log?.tiers ?? [],
          html<LootLog['tiers'][number]>`<section>
            <h2>${(t) => t.name}</h2>
            <ul>
              ${repeat((t) => t.entries, entry)}
            </ul>
          </section>`,
        )}
      `,
    )}
  </div>
`;

const styles = css`
  .page {
    gap: var(--space-lg);
  }

  .back {
    justify-self: start;
    font-size: var(--font-size-sm);
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-sm) var(--space-lg);
  }

  section {
    display: grid;
    gap: var(--space-sm);
  }

  ul {
    gap: 0;
    padding: 0;
    border: var(--border-width-thin) solid var(--color-border-default);
    border-radius: 0.5rem;
    overflow: hidden;
    list-style: none;
  }

  li {
    display: grid;
    grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) 6rem;
    gap: var(--space-xs) var(--space-md);
    align-items: center;
    padding: 0.55rem 0.875rem;
    background: var(--color-surface-raised);
    font-size: var(--font-size-sm);
  }

  li + li {
    border-block-start: var(--border-width-thin) solid var(--color-border-default);
  }

  li > span:last-child {
    justify-self: end;
  }

  .icon {
    --icon: 2rem;
  }

  .raid {
    color: var(--color-text-secondary);
  }

  .error {
    color: var(--color-feedback-danger);
  }

  @media (max-width: 40rem) {
    li {
      grid-template-columns: minmax(0, 1fr) auto;
    }

    li > .item {
      grid-column: 1 / -1;
    }
  }
`;

/** `/loot/<name>`: everything one character won, by raid tier. */
export class Page extends FASTElement {
  /** Set by the router; Back between two characters keeps the page and changes only this. */
  @observable character = characterFromPath(location.pathname);
  @observable log: LootLog | null = null;
  @observable error = '';
  private removeTips?: () => void;

  connectedCallback(): void {
    super.connectedCallback();
    if (this.shadowRoot) this.removeTips = installItemTips(this.shadowRoot);
    if (!allowed()) return;
    void loadItemBook();
    void this.load();
  }

  disconnectedCallback(): void {
    this.removeTips?.();
    super.disconnectedCallback();
  }

  characterChanged(before: string | undefined, name: string): void {
    if (before && name && name !== before && this.isConnected && allowed()) void this.load();
  }

  async load(): Promise<void> {
    const name = this.character;
    const result = await getCommandClient().read<LootLog>('loot-log-get', { name });
    if (name !== this.character) return;
    addItems(result.data?.items);
    this.log = result.data ?? null;
    this.error = result.success ? '' : (result.error?.message ?? 'Could not load the loot.');
  }
}

if (!customElements.get('vintage-character-loot-page')) {
  await Page.define({
    name: 'vintage-character-loot-page',
    template,
    styles: [pageStyles, itemStyles, pillStyles, styles],
  });
}
