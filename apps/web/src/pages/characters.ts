import '@vintage/ui-kit/elements/armory-card';
import '@vintage/ui-kit/elements/battlenet-connect';
import '@vintage/ui-kit/elements/character-form';
import '@vintage/ui-kit/elements/raid-setup';
import '@vintage/ui-kit/elements/sign-in-card';
import { css, FASTElement, html, observable, repeat, when } from '@lushly-dev/fast-element';
import { command, failure } from '@lushly-dev/fast-element/command.js';
import type { Character } from '@vintage/identity/contract';
import type { ArmoryCardEntry, VintageArmoryCard } from '@vintage/ui-kit/elements/armory-card';
import type { BattleNetConnectLink } from '@vintage/ui-kit/elements/battlenet-connect';
import type { VintageRaidSetup } from '@vintage/ui-kit/elements/raid-setup';
import type { ElementResult } from '@vintage/ui-kit/result';
import {
  ARMORY_POLL_MS,
  ARMORY_POLL_TRIES,
  CLAIM_ID,
  claimBattleNet,
  inFlight,
  readArmory,
  readBattleNet,
} from '../armory';
import { readMember } from '../member-data';
import { canSignIn, currentSession } from '../session';
import { pageStyles } from './page-styles';

const template = html<Page>`
  <div class="page">
    <h1>Characters</h1>
    ${when(
      (x) => x.battleNetBanner,
      html<Page>`<p class="banner ${(x) => x.battleNetBannerKind}" role="status">
        ${(x) => x.battleNetBanner}
      </p>`,
    )}
    ${when(
      () => !currentSession(),
      html`
        <vintage-sign-in-card heading="Your characters" ?available="${() => canSignIn()}">
          Sign in with Discord to register your main and alts for raid signups.
        </vintage-sign-in-card>
      `,
    )}
    ${when(
      (x) => currentSession() && x.notInGuild,
      html`<p class="lead">You're signed in, but not in the guild's Discord yet. Characters open
        up once an officer adds you.</p>`,
    )}
    ${when(
      (x) => currentSession() && !x.notInGuild,
      html<Page>`
        ${when(
          (x) => x.loaded,
          html<Page>`
            <section aria-labelledby="battlenet">
              <h2 id="battlenet">Add your characters</h2>
              <p class="muted">
                Sign in with Battle.net and add the characters it confirms with a click: their
                full name, class, and armory come from Blizzard, and they show as verified.
              </p>
              <vintage-battlenet-connect
                :link="${(x) => x.battleNet}"
                @battlenet-changed="${(x) => x.loadBattleNet()}"
                @characters-changed="${(x) => x.battleNetAdded()}"
              ></vintage-battlenet-connect>
            </section>
          `,
        )}
        <section aria-labelledby="yours">
          <h2 id="yours" tabindex="-1">Yours</h2>
          <p class="muted" role="status">${(x) => x.notice}</p>
          ${when((x) => !x.loaded, html`<p class="muted">Loading your characters…</p>`)}
          ${when(
            (x) => x.loaded && x.characters.length === 0,
            html`<p class="muted">
              No characters yet. Connect Battle.net above to add yours, or add one by hand below.
            </p>`,
          )}
          ${when(
            (x) => x.loaded && x.characters.length > 0,
            html<Page>`
              <p class="muted">
                Each card has what the armory says (level, item level, and gear,
                refreshed twice a day) and how you raid: your main, raid spec, and roles.
              </p>
              <div class="cards">
                ${repeat(
                  (x) => x.sortedCharacters,
                  html<Character, Page>`<vintage-armory-card
                    :character="${(c) => c}"
                    :entry="${(c, ctx) => ctx.parent.armory[c.id] ?? null}"
                    ?armory-unavailable="${(_, ctx) =>
                      !ctx.parent.armoryLoaded || Boolean(ctx.parent.armoryError)}"
                    :now="${(_, ctx) => ctx.parent.now}"
                    @armory-changed="${(_, ctx) => ctx.parent.armoryEdited()}"
                  >
                    <vintage-raid-setup
                      slot="raid"
                      :character="${(c) => c}"
                      :activeSpec="${(c, ctx) => ctx.parent.armory[c.id]?.profile?.activeSpec ?? null}"
                      @characters-changed="${(_, ctx) => ctx.parent.load()}"
                      @character-edit="${(c, ctx) => ctx.parent.edit(c)}"
                      @character-removed="${(_, ctx) =>
                        ctx.parent.removed(String((ctx.event as CustomEvent).detail))}"
                    ></vintage-raid-setup>
                  </vintage-armory-card>`,
                )}
              </div>
            `,
          )}
          ${when((x) => x.error, html<Page>`<p class="error" role="alert">${(x) => x.error}</p>`)}
          ${when(
            (x) => x.armoryError,
            html<Page>`<p class="error" role="alert">${(x) => x.armoryError}</p>`,
          )}
        </section>
        <section aria-labelledby="add">
          <details class="by-hand" ?open="${(x) => x.handOpen}" @toggle="${(x, c) => {
            x.handOpen = (c.event.currentTarget as HTMLDetailsElement).open;
          }}">
            <summary>
              <h2 id="add">${(x) => (x.editing ? `Edit ${x.editing.name}` : 'Add one by hand')}</h2>
            </summary>
            ${when(
              (x) => !x.editing,
              html`<p class="muted">
                For a character Battle.net can't confirm. It shows as unverified until a
                Battle.net sign-in confirms it.
              </p>`,
            )}
            <vintage-character-form
              :character="${(x) => x.editing}"
              @character-added="${(x) => x.load()}"
              @character-saved="${(x) => x.saved()}"
              @edit-cancelled="${(x) => x.cancelEdit()}"
            ></vintage-character-form>
          </details>
        </section>
      `,
    )}
  </div>
`;

const styles = css`
  .muted {
    color: var(--color-text-secondary);
  }

  .error {
    color: var(--color-text-accent);
  }

  .banner {
    padding: var(--space-sm) var(--space-md);
    border-radius: 0.4rem;
    border: var(--border-width-thin) solid var(--color-border-strong);
  }

  .banner.error {
    color: var(--color-text-accent);
    border-color: var(--color-feedback-danger);
  }

  vintage-battlenet-connect {
    margin-block-end: var(--space-md);
  }

  vintage-raid-setup {
    padding-block-start: var(--space-sm);
    border-block-start: var(--border-width-thin) solid var(--color-border-default);
  }

  #yours:focus {
    outline: none;
  }

  [role='status']:empty {
    display: none;
  }

  .by-hand summary {
    cursor: pointer;
  }

  .by-hand summary h2 {
    display: inline;
  }

  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 22rem), 1fr));
    gap: var(--space-md);
  }
`;

function readCharacterId(input: unknown): string | null {
  if (typeof input === 'string') return input.trim() || null;
  if (input && typeof input === 'object' && 'characterId' in input) {
    const id = (input as { characterId?: unknown }).characterId;
    return typeof id === 'string' ? id.trim() || null : null;
  }
  return null;
}

/**
 * `/characters`, Battle.net first: connecting Battle.net and adding the characters it confirms
 * comes first; then a card per character (the armory, and its raid setup: main, raid spec,
 * roles, Edit details, Remove); then "Add one by hand", collapsed, for characters Battle.net
 * can't confirm (it becomes the edit form while a character is being edited).
 */
export class Page extends FASTElement {
  @observable characters: Character[] = [];
  /** The character open in the form, or null while the form adds a new one. */
  @observable editing: Character | null = null;
  /** The by-hand form is open: the member opened it, or is editing a character. */
  @observable handOpen = false;
  @observable loaded = false;
  @observable notInGuild = false;
  @observable error = '';
  /** What just happened to a card that's no longer there to say it ("Removed Ashfen Il"). */
  @observable notice = '';
  /** Your armory links by character id (`armory-list`). */
  @observable armory: Record<string, ArmoryCardEntry> = {};
  @observable armoryLoaded = false;
  @observable armoryError = '';
  /** When the armory was last read, for the cards' "checked 5 minutes ago". */
  @observable now = Date.now();
  /** Your Battle.net sign-in (`armory-battlenet-get`), null until you connect one. */
  @observable battleNet: BattleNetConnectLink | null = null;
  /** A one-time message from `?bnet=ok|error`, the redirect back from Battle.net. */
  @observable battleNetBanner = '';
  @observable battleNetBannerKind: 'ok' | 'error' = 'ok';
  private pollTimer: ReturnType<typeof setTimeout> | undefined;
  private pollsLeft = 0;
  /** Bumped per armory read, so an older read that finishes last changes nothing. */
  private armoryRead = 0;

  connectedCallback(): void {
    super.connectedCallback();
    const claiming = this.consumeBattleNetRedirect();
    if (currentSession()) {
      void this.load();
      // Read the sign-in once the claim (if any) has landed, so it shows what came back.
      void claiming.then(() => this.loadBattleNet());
    }
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.pollsLeft = 0;
    this.armoryRead++;
    clearTimeout(this.pollTimer);
  }

  /** Main first, then by name, as the list above shows them. */
  get sortedCharacters(): Character[] {
    return [...this.characters].sort(
      (a, b) => Number(b.isMain) - Number(a.isMain) || a.name.localeCompare(b.name),
    );
  }

  private armoryCardFor(characterId: string): VintageArmoryCard | null {
    if (!this.characters.some((c) => c.id === characterId)) return null;
    const cards = this.shadowRoot?.querySelectorAll<VintageArmoryCard>('vintage-armory-card');
    if (!cards) return null;
    for (const card of cards) {
      if (card.character?.id === characterId) return card;
    }
    return null;
  }

  private raidSetupFor(characterId: string): VintageRaidSetup | null {
    if (!this.characters.some((c) => c.id === characterId)) return null;
    const setups = this.shadowRoot?.querySelectorAll<VintageRaidSetup>('vintage-raid-setup');
    if (!setups) return null;
    for (const setup of setups) {
      if (setup.character?.id === characterId) return setup;
    }
    return null;
  }

  @command('vintage.armory-link', {
    label: 'Find on the armory',
    description: 'Link one of your characters to its armory entry.',
    category: 'Characters',
    parameters: {
      type: 'object',
      properties: {
        characterId: { type: 'string' },
        surname: { type: 'string', description: 'WoW: Forever, only when the name has none' },
        realm: {
          type: 'string',
          description: 'Retail, only when the character has no realm (empty: the guild’s)',
        },
      },
      required: ['characterId'],
    },
  })
  async linkArmory(
    input: unknown,
    surname?: unknown,
    realm?: unknown,
  ): Promise<ElementResult<unknown>> {
    const obj =
      input && typeof input === 'object'
        ? (input as { characterId?: unknown; surname?: unknown; realm?: unknown })
        : null;
    const characterId = readCharacterId(input);
    if (!characterId) {
      return failure({ code: 'INVALID_PARAMETERS', message: 'Give a character to link' });
    }
    const card = this.armoryCardFor(characterId);
    if (!card) {
      return failure({
        code: 'CHARACTER_NOT_FOUND',
        message: `No character card for ${characterId}`,
      });
    }
    return card.link(obj ? obj.surname : surname, obj ? obj.realm : realm);
  }

  @command('vintage.armory-refresh', {
    label: 'Refresh from the armory',
    description: 'Fetch one of your characters from the armory again (once every 10 minutes).',
    category: 'Characters',
    parameters: {
      type: 'object',
      properties: { characterId: { type: 'string' } },
      required: ['characterId'],
    },
  })
  async refreshArmory(input: unknown): Promise<ElementResult<unknown>> {
    const characterId = readCharacterId(input);
    if (!characterId) {
      return failure({ code: 'INVALID_PARAMETERS', message: 'Give a character to refresh' });
    }
    const card = this.armoryCardFor(characterId);
    if (!card) {
      return failure({
        code: 'CHARACTER_NOT_FOUND',
        message: `No character card for ${characterId}`,
      });
    }
    return card.refresh();
  }

  @command('vintage.character-main-set', {
    label: 'Make main',
    description: 'Make one of your characters your main.',
    category: 'Characters',
    parameters: {
      type: 'object',
      properties: { characterId: { type: 'string' } },
      required: ['characterId'],
    },
  })
  async makeMain(input: unknown): Promise<ElementResult<unknown>> {
    const characterId = readCharacterId(input);
    if (!characterId) {
      return failure({ code: 'INVALID_PARAMETERS', message: 'Give a character to make main' });
    }
    const setup = this.raidSetupFor(characterId);
    if (!setup) {
      return failure({
        code: 'CHARACTER_NOT_FOUND',
        message: `No character card for ${characterId}`,
      });
    }
    return setup.makeMain();
  }

  @command('vintage.character-remove', {
    label: 'Remove a character',
    description: 'Preview removing one of your characters; the member confirms to remove it.',
    category: 'Characters',
    parameters: {
      type: 'object',
      properties: { characterId: { type: 'string' } },
      required: ['characterId'],
    },
  })
  async removeCharacter(input: unknown): Promise<ElementResult<unknown>> {
    const characterId = readCharacterId(input);
    if (!characterId) {
      return failure({ code: 'INVALID_PARAMETERS', message: 'Give a character to remove' });
    }
    const setup = this.raidSetupFor(characterId);
    if (!setup) {
      return failure({
        code: 'CHARACTER_NOT_FOUND',
        message: `No character card for ${characterId}`,
      });
    }
    return setup.remove();
  }

  /** A character added or linked from Battle.net: re-read characters, armory, and the sign-in. */
  async battleNetAdded(): Promise<void> {
    await Promise.all([this.load(), this.loadBattleNet()]);
  }

  /**
   * Re-read the armory now, then poll while a fetch is in flight (it lands seconds later). Not
   * `armoryChanged`: FAST calls `<observable>Changed` on every change to `armory`, which would
   * re-read forever.
   */
  armoryEdited(): void {
    this.pollsLeft = ARMORY_POLL_TRIES;
    void this.loadArmory();
  }

  async loadArmory(): Promise<void> {
    clearTimeout(this.pollTimer);
    const mine = ++this.armoryRead;
    const read = await readArmory();
    // A newer read (or leaving the page) supersedes this one: no overwrite, no second poll chain.
    if (mine !== this.armoryRead) return;
    this.now = Date.now();
    if (!read.ok) {
      this.armoryError = read.message;
      return;
    }
    this.armory = read.byCharacter;
    this.armoryLoaded = true;
    this.armoryError = '';
    if (this.pollsLeft > 0 && Object.values(read.byCharacter).some(inFlight)) {
      this.pollsLeft--;
      this.pollTimer = setTimeout(() => void this.loadArmory(), ARMORY_POLL_MS);
    }
  }

  async loadBattleNet(): Promise<void> {
    const read = await readBattleNet();
    if (read.ok) this.battleNet = read.link;
  }

  /**
   * `?bnet=<claimId>|error` is the one-time word back from `/armory/battlenet/callback`'s
   * redirect. A claim id is finished here, signed in, through `armory-battlenet-claim`: the
   * callback can't tell who's signed in, so the server checks the claimant started it (#454).
   * Dropped from the address first, so a reload or a share can't repeat it.
   */
  async consumeBattleNetRedirect(): Promise<void> {
    const bnet = new URLSearchParams(location.search).get('bnet');
    if (bnet === null) return;
    history.replaceState(history.state, '', location.pathname);
    if (bnet === 'error' || !CLAIM_ID.test(bnet)) {
      this.showBattleNetBanner('error', 'Battle.net sign-in didn’t go through. Try again.');
      return;
    }
    if (!currentSession()) {
      this.showBattleNetBanner('error', 'Sign in first, then connect Battle.net again.');
      return;
    }
    const claimed = await claimBattleNet(bnet);
    if (claimed.ok) this.showBattleNetBanner('ok', 'Battle.net confirmed your characters.');
    else this.showBattleNetBanner('error', claimed.message);
  }

  private showBattleNetBanner(kind: 'ok' | 'error', text: string): void {
    this.battleNetBannerKind = kind;
    this.battleNetBanner = text;
  }

  /** Open a character in the form and bring the form into view. */
  edit(character: Character): void {
    this.editing = character;
    this.handOpen = true;
    this.shadowRoot?.querySelector('#add')?.scrollIntoView?.({ behavior: 'smooth' });
  }

  cancelEdit(): void {
    this.editing = null;
    this.handOpen = false;
  }

  /** A card's character was removed: say so, and put focus where the card was. */
  async removed(name: string): Promise<void> {
    this.notice = `Removed ${name}`;
    await this.load();
    this.shadowRoot?.querySelector<HTMLElement>('#yours')?.focus();
  }

  async saved(): Promise<void> {
    this.editing = null;
    this.handOpen = false;
    await this.load();
  }

  async load(): Promise<void> {
    const read = await readMember();
    if (read.ok) {
      this.characters = read.data.characters;
      this.error = '';
      // The character open in the form was removed: there's nothing left to edit.
      if (this.editing && !this.characters.some((c) => c.id === this.editing?.id)) {
        this.cancelEdit();
      }
      this.pollsLeft = ARMORY_POLL_TRIES;
      await this.loadArmory();
    } else if (read.reason === 'not-in-guild') {
      this.notInGuild = true;
    } else {
      this.error = read.message;
    }
    this.loaded = true;
  }
}

await Page.define({
  name: 'vintage-characters-page',
  template,
  styles: [pageStyles, styles],
});
