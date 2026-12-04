import { css, FASTElement, html, observable, repeat, when } from '@lushly-dev/fast-element';
import { command, failure } from '@lushly-dev/fast-element/command.js';
import { getCommandClient } from '../client';
import { describeError, type ElementResult, toElementResult } from '../result';

/** One Forever character Battle.net confirmed, as `armory-battlenet-get` answers it. */
export interface BattleNetConnectCharacter {
  name: string;
  surname: string;
  slug: string;
  level: number | null;
}

/** The member's Battle.net sign-in, as `armory-battlenet-get` answers `link`. */
export interface BattleNetConnectLink {
  bnetAccountId: number;
  characters: BattleNetConnectCharacter[];
  linkedAt: number;
}

const template = html<VintageBattlenetConnect>`
  <div class="card" part="card">
    ${when(
      (x) => !x.link,
      html<VintageBattlenetConnect>`
        <p class="note" part="note">
          Sign in with Battle.net to verify which Forever characters are yours.
        </p>
        <button
          type="button"
          class="btn primary"
          ?disabled="${(x) => x.busy}"
          @click="${(x) => x.connect()}"
        >
          Connect Battle.net
        </button>
      `,
      html<VintageBattlenetConnect>`
        <p class="note" part="note">
          Connected: Battle.net confirmed
          ${(x) => x.link?.characters.length ?? 0}
          character${(x) => ((x.link?.characters.length ?? 0) === 1 ? '' : 's')}.
        </p>
        ${when(
          (x) => x.newCharacters.length > 0,
          html<VintageBattlenetConnect>`<p class="new" part="new">
            Not registered yet:
            ${repeat(
              (x) => x.newCharacters,
              html<BattleNetConnectCharacter>`<span class="chip">${(c) => c.name} ${(c) => c.surname}</span>`,
            )}
          </p>`,
        )}
        ${when(
          (x) => !x.pendingDisconnect,
          html<VintageBattlenetConnect>`<button
            type="button"
            class="btn"
            ?disabled="${(x) => x.busy}"
            @click="${(x) => x.disconnect()}"
          >
            Disconnect
          </button>`,
        )}
        ${when(
          (x) => x.pendingDisconnect,
          html<VintageBattlenetConnect>`<div class="confirm" part="confirm" role="alertdialog" aria-labelledby="bnet-confirm-text">
            <p id="bnet-confirm-text">Forget this Battle.net sign-in?</p>
            <button type="button" class="btn danger" @click="${(x) => x.confirmDisconnect()}">
              Forget it
            </button>
            <button type="button" class="btn" @click="${(x) => x.cancelDisconnect()}">Keep</button>
          </div>`,
        )}
      `,
    )}
    <p class="status ${(x) => x.statusKind}" part="status" role="status" aria-live="polite">
      ${(x) => x.statusText}
    </p>
  </div>
`;

const styles = css`
  :host {
    display: block;
    color: var(--color-text-primary);
    font-family: var(--font-family-sans);
  }

  .card {
    display: grid;
    gap: var(--space-sm);
    padding: var(--space-md);
    border: var(--border-width-thin) solid var(--color-border-default);
    border-radius: 0.5rem;
    background: var(--color-surface-raised);
  }

  .note,
  .new,
  .status {
    margin: 0;
    font-size: var(--font-size-sm);
    text-wrap: pretty;
  }

  .note {
    color: var(--color-text-secondary);
  }

  .new {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-xs);
    color: var(--color-text-secondary);
  }

  .chip {
    padding: 0.1rem 0.5rem;
    border-radius: 1rem;
    border: var(--border-width-thin) solid var(--color-border-strong);
    font-size: var(--font-size-xs);
  }

  .btn {
    font: var(--font-weight-medium) var(--font-size-sm) var(--font-family-sans);
    padding: 0.4rem 0.9rem;
    border-radius: 0.35rem;
    border: var(--border-width-thin) solid var(--color-border-strong);
    background: var(--color-surface-raised);
    color: var(--color-text-primary);
    cursor: pointer;
    justify-self: start;
  }

  .btn.primary {
    border-color: var(--color-accent-secondary);
    color: var(--color-accent-secondary);
  }

  .btn.danger {
    color: var(--color-text-accent);
  }

  .btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .btn:focus-visible {
    outline: var(--border-width-thin) solid var(--color-focus-ring);
    outline-offset: var(--border-width-thin);
  }

  .confirm {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-sm);
    padding: var(--space-sm) var(--space-md);
    border: var(--border-width-thin) solid
      color-mix(in srgb, var(--color-text-accent) 55%, transparent);
    border-radius: 0.45rem;
  }

  .confirm p {
    flex: 1 1 16rem;
    margin: 0;
  }

  .status:empty {
    display: none;
  }

  .status.error {
    color: var(--color-feedback-danger);
  }
`;

/**
 * The characters page's "Connect Battle.net" card: not connected offers a sign-in link
 * (`armory-battlenet-connect-start`), which leaves the site; connected shows what Battle.net
 * confirmed and offers Disconnect (`armory-battlenet-disconnect`: the server's preview, then
 * confirm). Feed it `armory-battlenet-get`'s `link` and the member's own registered characters
 * (to say which confirmed characters aren't registered yet); the page re-reads after the member
 * returns from Battle.net (a full navigation, so there's nothing to poll here).
 *
 * @tagname vintage-battlenet-connect
 * @summary Connect or disconnect Battle.net sign-in for verified character ownership.
 * @csspart card - The whole card.
 * @csspart note - What's connected, or why to connect.
 * @csspart new - Confirmed characters not yet registered.
 * @csspart confirm - A disconnect waiting for confirmation.
 * @csspart status - What just happened.
 */
export class VintageBattlenetConnect extends FASTElement {
  @observable link: BattleNetConnectLink | null = null;
  /** Lowercased slugs of the member's own registered characters, to find new ones. */
  @observable registeredSlugs: readonly string[] = [];
  @observable busy = false;
  @observable pendingDisconnect: { token: string } | null = null;
  @observable statusText = '';
  @observable statusKind: 'idle' | 'error' = 'idle';

  get newCharacters(): BattleNetConnectCharacter[] {
    const registered = new Set(this.registeredSlugs);
    return (this.link?.characters ?? []).filter((c) => !registered.has(c.slug));
  }

  @command('vintage.battlenet-connect', {
    label: 'Connect Battle.net',
    description: 'Get Battle.net’s sign-in link to verify which characters are yours.',
    category: 'Characters',
  })
  async connect(): Promise<ElementResult<unknown>> {
    if (this.busy) return failure({ code: 'COMMAND_DISABLED', message: 'Busy' });
    this.busy = true;
    try {
      const raw = await getCommandClient().read<{ authorizeUrl: string }>(
        'armory-battlenet-connect-start',
        {},
      );
      const result = toElementResult(raw);
      if (!result.success) {
        this.say('error', describeError(result));
        return result;
      }
      const authorizeUrl = raw.success ? raw.data?.authorizeUrl : undefined;
      if (!authorizeUrl) {
        this.say('error', 'No sign-in link came back');
        return failure({ code: 'ARMORY_BNET_NO_URL', message: 'No sign-in link came back' });
      }
      window.location.href = authorizeUrl;
      return result;
    } finally {
      this.busy = false;
    }
  }

  async disconnect(): Promise<ElementResult<unknown>> {
    if (this.busy) return failure({ code: 'COMMAND_DISABLED', message: 'Busy' });
    this.busy = true;
    try {
      const raw = await getCommandClient().run<{ confirmToken?: string }>(
        'armory-battlenet-disconnect',
        {},
      );
      const result = toElementResult(raw);
      if (!result.success) {
        this.say('error', describeError(result));
        return result;
      }
      const token = raw.success ? raw.data?.confirmToken : undefined;
      if (token) {
        this.pendingDisconnect = { token };
        this.say('idle', '');
      }
      return result;
    } finally {
      this.busy = false;
    }
  }

  async confirmDisconnect(): Promise<ElementResult<unknown>> {
    const pending = this.pendingDisconnect;
    if (!pending) return failure({ code: 'NOTHING_TO_CONFIRM', message: 'No disconnect waiting' });
    this.busy = true;
    try {
      const result = toElementResult(
        await getCommandClient().run(
          'armory-battlenet-disconnect',
          {},
          { confirmToken: pending.token },
        ),
      );
      this.pendingDisconnect = null;
      if (!result.success) {
        this.say('error', describeError(result));
        return result;
      }
      this.link = null;
      this.$emit('battlenet-changed');
      return result;
    } finally {
      this.busy = false;
    }
  }

  cancelDisconnect(): void {
    this.pendingDisconnect = null;
    this.say('idle', '');
  }

  private say(kind: 'idle' | 'error', text: string): void {
    this.statusKind = kind;
    this.statusText = text;
  }
}

if (!customElements.get('vintage-battlenet-connect')) {
  await VintageBattlenetConnect.define({ name: 'vintage-battlenet-connect', template, styles });
}
