import { css, FASTElement, html, observable, repeat, when } from '@lushly-dev/fast-element';
import { command, failure } from '@lushly-dev/fast-element/command.js';
import { classSpecs, type WowClass } from '@vintage/wow-data';
import { getCommandClient } from '../client';
import { characterLabel, gameFlavor } from '../flavor';
import { isWowClass, titleCase } from '../labels';
import '../primitives/option';
import '../primitives/select';
import { brand } from '../brand';
import { describeError, type ElementResult, toElementResult } from '../result';

/** One character Battle.net confirmed, as `armory-battlenet-get` answers it. */
export interface BattleNetConnectCharacter {
  name: string;
  /** WoW: Forever's last name; empty on retail. */
  surname: string;
  /** Retail's realm slug; absent on WoW: Forever. */
  realm?: string;
  slug: string;
  level: number | null;
  /** The member's registered character this is, or null when it isn't registered. */
  characterId?: string | null;
  /** A first-name-only character of the member's that adding links instead. */
  linkTo?: { characterId: string; name: string } | null;
  /**
   * Blizzard's class name as read at sign-in: null when it couldn't say (the armory lists a
   * character from about level 10), absent on a sign-in from before class was read.
   */
  className?: string | null;
  /** Vintage's class id from Blizzard, or null when Blizzard didn't say. */
  suggestedClass?: string | null;
  /** The spec id from the character's talents (often an off-spec), or null. */
  suggestedSpec?: string | null;
}

/** "Moist Brisket" on WoW: Forever, "Thrall-Terenas" on retail. */
const fullName = (c: { name: string; surname: string; realm?: string }) => characterLabel(c);

/** The level Blizzard's armory starts listing a character at (after a logout). */
const ARMORY_LEVEL = 10;

/**
 * Why Battle.net can't add this character yet, or '' when it can. Adding from Battle.net never
 * asks for the class: it's Blizzard's or nothing (adding by hand still asks).
 */
export function addBlockedReason(c: BattleNetConnectCharacter): string {
  if (c.linkTo || (c.suggestedClass && isWowClass(c.suggestedClass))) return '';
  if (c.className === undefined) return 'Sign in again to add';
  if ((c.level ?? 0) < ARMORY_LEVEL) return `Add at level ${ARMORY_LEVEL}`;
  return 'Not on the armory yet';
}

const BLOCKED_HINT =
  'Blizzard’s armory lists a character from about level 10, after you log out. Add it by hand below if you need it sooner.';

type FieldElement = HTMLElement & { value: string };
const fieldValue = (event: Event) => (event.currentTarget as FieldElement).value;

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
          Sign in with Battle.net to verify which characters are yours.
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
          html<VintageBattlenetConnect>`<div class="new" part="new">
            <p class="new-label">Not registered yet:</p>
            <ul class="new-list">
              ${repeat(
                (x) => x.newCharacters,
                html<BattleNetConnectCharacter, VintageBattlenetConnect>`<li>
                  <span class="chip">${(c) => fullName(c)}${(c) => (c.level ? ` · ${c.level}` : '')}</span>
                  ${when(
                    (c) => !addBlockedReason(c),
                    html<BattleNetConnectCharacter, VintageBattlenetConnect>`<button
                      type="button"
                      class="btn small"
                      ?disabled="${(_c, ctx) => ctx.parent.busy}"
                      @click="${(c, ctx) => ctx.parent.choose(c)}"
                    >
                      ${(c) => (c.linkTo ? `Link to ${c.linkTo.name}` : 'Add')}
                    </button>`,
                    html<BattleNetConnectCharacter>`<span class="why" part="why" title="${(c) =>
                      c.className === undefined
                        ? `This sign-in is from before ${brand().guildName} read classes. Sign in again to read it.`
                        : BLOCKED_HINT}">${(c) => addBlockedReason(c)}</span>`,
                  )}
                </li>`,
              )}
            </ul>
          </div>`,
        )}
        ${when(
          (x) => x.adding,
          html<VintageBattlenetConnect>`<div
            class="add"
            part="add"
            role="group"
            aria-label="${(x) => `Add ${fullName(x.adding!)}`}"
          >
            <p class="add-title">Add ${(x) => fullName(x.adding!)}</p>
            <p class="note">${(x) => titleCase(x.addClass)}, from Battle.net</p>
            <violet-select
              label="Raid spec"
              name="spec"
              placeholder="Choose a spec"
              :value="${(x) => x.addSpec}"
              supporting-text="${(x) => x.specHint}"
              @change="${(x, c) => x.setAddSpec(fieldValue(c.event))}"
            >
              ${repeat(
                (x) => x.addSpecs,
                html<string>`<violet-option value="${(s) => s}">${(s) => titleCase(s)}</violet-option>`,
              )}
            </violet-select>
            <div class="actions">
              <button
                type="button"
                class="btn primary"
                ?disabled="${(x) => x.busy || !x.addClass || !x.addSpec}"
                @click="${(x) => x.confirmAdd()}"
              >
                Add character
              </button>
              <button type="button" class="btn" @click="${(x) => x.cancelAdd()}">Cancel</button>
            </div>
          </div>`,
        )}
        ${when(
          (x) => !x.pendingDisconnect,
          html<VintageBattlenetConnect>`<div class="actions">
            <button
              type="button"
              class="btn"
              ?disabled="${(x) => x.busy}"
              title="Read your characters again: a new alt, or a class Blizzard has since listed"
              @click="${(x) => x.connect()}"
            >
              Sign in again
            </button>
            <button
              type="button"
              class="btn"
              ?disabled="${(x) => x.busy}"
              @click="${(x) => x.disconnect()}"
            >
              Disconnect
            </button>
          </div>`,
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
    display: grid;
    gap: var(--space-xs);
    color: var(--color-text-secondary);
  }

  .new-label {
    margin: 0;
  }

  .new-list {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-xs) var(--space-sm);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .new-list li {
    display: inline-flex;
    align-items: center;
    gap: var(--space-xs);
  }

  .why {
    font-size: var(--font-size-xs);
    color: var(--color-text-secondary);
    cursor: help;
  }

  .btn.small {
    padding: 0.15rem 0.6rem;
    font-size: var(--font-size-xs);
  }

  .add {
    display: grid;
    gap: var(--space-sm);
    padding: var(--space-sm) var(--space-md);
    border: var(--border-width-thin) solid var(--color-border-default);
    border-radius: 0.45rem;
    max-width: 28rem;
  }

  .add-title {
    margin: 0;
    font-weight: var(--font-weight-medium);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-sm);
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
 * confirm). Feed it `armory-battlenet-get`'s `link`: the server has already matched each
 * confirmed character to the member's own. One not registered yet gets Link (a first-name-only
 * character to link, one click) or Add (a small form: Blizzard's class, and the raid spec picked
 * from talents for the member to confirm), both `armory-battlenet-add`. One Blizzard gave no
 * class for says why instead ("Add at level 10", "Sign in again to add"): adding from Battle.net
 * never asks for the class. Sign in again re-reads the account. Either way it emits
 * `characters-changed` for the page to re-read. The page re-reads after the member returns from
 * Battle.net (a full navigation, so there's nothing to poll here).
 *
 * @tagname vintage-battlenet-connect
 * @summary Connect or disconnect Battle.net sign-in for verified character ownership.
 * @csspart card - The whole card.
 * @csspart note - What's connected, or why to connect.
 * @csspart new - Confirmed characters not yet registered.
 * @csspart why - Why one can't be added from Battle.net yet.
 * @csspart add - The add form for one confirmed character.
 * @csspart confirm - A disconnect waiting for confirmation.
 * @csspart status - What just happened.
 */
export class VintageBattlenetConnect extends FASTElement {
  @observable link: BattleNetConnectLink | null = null;
  /** The confirmed character being added, its form open; null when none. */
  @observable adding: BattleNetConnectCharacter | null = null;
  @observable addClass: WowClass | '' = '';
  @observable addSpec = '';
  @observable busy = false;
  @observable pendingDisconnect: { token: string } | null = null;
  @observable statusText = '';
  @observable statusKind: 'idle' | 'error' | 'success' = 'idle';

  /** Confirmed characters the member hasn't registered (the server matched them). */
  get newCharacters(): BattleNetConnectCharacter[] {
    return (this.link?.characters ?? []).filter((c) => !c.characterId);
  }

  get addSpecs(): string[] {
    return this.addClass ? Object.keys(classSpecs(this.addClass, gameFlavor())) : [];
  }

  get specHint(): string {
    return this.adding?.suggestedSpec && this.addSpec === this.adding.suggestedSpec
      ? 'From your talents. Change it if you raid as another spec.'
      : 'The spec you raid as; signups start from it.';
  }

  setAddSpec(value: string): void {
    this.addSpec = value;
  }

  /** A chip's button: Link runs right away; Add opens the form, seeded from Blizzard. */
  async choose(character: BattleNetConnectCharacter): Promise<void> {
    if (addBlockedReason(character)) return;
    if (character.linkTo) {
      await this.add({ slug: character.slug });
      return;
    }
    this.adding = character;
    const cls = character.suggestedClass;
    this.addClass = cls && isWowClass(cls) ? cls : '';
    this.addSpec = this.addClass && character.suggestedSpec ? character.suggestedSpec : '';
    this.say('idle', '');
  }

  async confirmAdd(): Promise<ElementResult<unknown>> {
    const adding = this.adding;
    if (!adding || !this.addClass || !this.addSpec) {
      return failure({ code: 'COMMAND_DISABLED', message: 'Pick a spec first' });
    }
    return this.add({ slug: adding.slug, spec: this.addSpec });
  }

  cancelAdd(): void {
    this.adding = null;
    this.addClass = '';
    this.addSpec = '';
  }

  @command('vintage.battlenet-add', {
    label: 'Add from Battle.net',
    description:
      'Register a character Battle.net confirmed and link its armory (armory-battlenet-add).',
    category: 'Characters',
  })
  async add(input: { slug: string; spec?: string }): Promise<ElementResult<unknown>> {
    if (this.busy) return failure({ code: 'COMMAND_DISABLED', message: 'Busy' });
    this.busy = true;
    try {
      const result = toElementResult(await getCommandClient().run('armory-battlenet-add', input));
      if (!result.success) {
        this.say('error', describeError(result));
        return result;
      }
      this.cancelAdd();
      this.say('idle', '');
      this.$emit('characters-changed');
      return result;
    } finally {
      this.busy = false;
    }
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
      } else {
        this.disconnected();
      }
      return result;
    } finally {
      this.busy = false;
    }
  }

  async confirmDisconnect(): Promise<ElementResult<unknown>> {
    if (this.busy) return failure({ code: 'COMMAND_DISABLED', message: 'Busy' });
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
      this.disconnected();
      return result;
    } finally {
      this.busy = false;
    }
  }

  private disconnected(): void {
    this.link = null;
    this.say('success', 'Disconnected from Battle.net');
    this.$emit('battlenet-changed');
  }

  cancelDisconnect(): void {
    this.pendingDisconnect = null;
    this.say('idle', '');
  }

  private say(kind: 'idle' | 'error' | 'success', text: string): void {
    this.statusKind = kind;
    this.statusText = text;
  }
}

if (!customElements.get('vintage-battlenet-connect')) {
  await VintageBattlenetConnect.define({ name: 'vintage-battlenet-connect', template, styles });
}
