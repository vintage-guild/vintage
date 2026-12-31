import '@vintage/ui-kit/elements/sign-in-card';
import { css, FASTElement, html, when } from '@lushly-dev/fast-element';
import { type Tier, tierAllows } from '@vintage/guild-kit/tiers';
import '../gear/loot-desk';
import { canSignIn, currentSession } from '../session';
import { pageStyles } from './page-styles';

const tierIs = (need: Tier) => tierAllows((currentSession()?.tier ?? 'public') as Tier, need);
const allowed = () => tierIs('raider');

/** The loot log, or BIS slots at `/loot?view=slots`, so a link or Back returns to it. */
const viewFromUrl = () =>
  new URLSearchParams(location.search).get('view') === 'slots' ? 'slots' : 'awards';

const template = html<Page>`
  <div class="page">
    <div class="head">
      <h1>Loot</h1>
      ${when(allowed, html`<a class="list" href="/gear">My BIS list</a>`)}
    </div>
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
    ${when(
      allowed,
      html<Page>`<vintage-loot-desk
        ?readonly="${() => !tierIs('officer')}"
        :view="${() => viewFromUrl()}"
        @view-shown="${(x, c) => x.keepView((c.event as CustomEvent<string>).detail)}"
      ></vintage-loot-desk>`,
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

  .list:focus-visible {
    outline: var(--border-width-thin) solid var(--color-focus-ring);
    outline-offset: var(--border-width-thin);
  }
`;

/**
 * `/loot`: the loot log, and the slots each raider used with a BIS win, one raid tier at a time.
 * Officers also import, correct, and remove awards here, and start tiers.
 */
export class Page extends FASTElement {
  keepView(view: string): void {
    const query = view === 'slots' ? '?view=slots' : '';
    history.replaceState(history.state, '', `${location.pathname}${query}`);
  }
}

if (!customElements.get('vintage-loot-page')) {
  await Page.define({ name: 'vintage-loot-page', template, styles: [pageStyles, styles] });
}
