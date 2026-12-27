import {
  css,
  FASTElement,
  html,
  observable,
  repeat,
  Updates,
  volatile,
  when,
} from '@lushly-dev/fast-element';
import { failure } from '@lushly-dev/fast-element/command.js';
import { classRoles, classSpecs, ROLES, type Role, roleFor } from '@vintage/wow-data';
import { getCommandClient } from '../client';
import { gameFlavor } from '../flavor';
import { isRole, isWowClass, roleLabel, titleCase } from '../labels';
import '../primitives/checkbox';
import '../primitives/option';
import '../primitives/select';
import { describeError, type ElementResult, toElementResult } from '../result';

/** The registered character a raid setup edits: the slice of `member-me`'s characters it needs. */
export interface RaidSetupCharacter {
  id: string;
  name: string;
  class: string;
  /** The registered spec: what signups start from (the raid spec). */
  spec: string;
  role: string;
  /** True when the member picked the role rather than letting the spec decide it. */
  rolePicked?: boolean;
  alsoRoles?: readonly string[];
  isMain: boolean;
}

/** What `character-update` takes from this control (modules/identity). */
interface RaidPatch {
  characterId: string;
  spec?: string;
  role?: Role | null;
  alsoRoles?: Role[];
  isMain?: true;
}

type FieldElement = HTMLElement & { value: string };
const fieldValue = (event: Event) => (event.currentTarget as FieldElement).value;
const checkedOf = (event: Event) =>
  (event.currentTarget as HTMLElement & { checked: boolean }).checked;

/** "Feral Combat" or "Beast Mastery" as a spec id, to compare with the registered spec. */
const specId = (name: string) =>
  name.toLowerCase().trim().replace(/\s+/g, '-').replace('feral-combat', 'feral');

const template = html<VintageRaidSetup>`
  <div class="setup" part="setup" role="group" aria-label="${(x) => `Raid setup for ${x.character?.name ?? ''}`}">
    <violet-checkbox
      name="isMain"
      :checked="${(x) => Boolean(x.character?.isMain)}"
      ?disabled="${(x) => x.busy || Boolean(x.character?.isMain)}"
      @change="${(x, c) => x.setMain(checkedOf(c.event))}"
    >
      This is my main
    </violet-checkbox>

    <violet-select
      label="Raid spec"
      name="spec"
      :value="${(x) => x.character?.spec ?? ''}"
      ?disabled="${(x) => x.busy}"
      supporting-text="${(x) => x.specHint}"
      @change="${(x, c) => x.setSpec(fieldValue(c.event))}"
    >
      ${repeat(
        (x) => x.specs,
        html<string>`<violet-option value="${(s) => s}">${(s) => titleCase(s)}</violet-option>`,
      )}
    </violet-select>

    <violet-select
      label="Role"
      name="role"
      :value="${(x) => (x.character?.rolePicked ? x.character.role : '')}"
      ?disabled="${(x) => x.busy}"
      supporting-text="Pick one when you play another role than the spec says, like a Fury warrior who tanks"
      @change="${(x, c) => x.setRole(fieldValue(c.event))}"
    >
      <violet-option value="">${(x) => x.guessLabel}</violet-option>
      ${repeat(
        () => ROLES,
        html<Role>`<violet-option value="${(r) => r}">${(r) => roleLabel(r)}</violet-option>`,
      )}
    </violet-select>

    ${when(
      (x) => x.alsoChoices.length > 0,
      html<VintageRaidSetup>`<fieldset class="also" part="also">
        <legend>Also plays</legend>
        ${repeat(
          (x) => x.alsoChoices,
          html<Role, VintageRaidSetup>`<violet-checkbox
            name="alsoRoles"
            value="${(r) => r}"
            :checked="${(r, c) => (c.parent.character?.alsoRoles ?? []).includes(r)}"
            ?disabled="${(_r, c) => c.parent.busy}"
            @change="${(r, c) => c.parent.toggleAlso(r, checkedOf(c.event))}"
          >${(r) => roleLabel(r)}</violet-checkbox>`,
        )}
      </fieldset>`,
    )}

    <div class="actions" part="actions">
      <button type="button" class="btn" ?disabled="${(x) => x.busy}" @click="${(x) => x.edit()}">
        Edit details
      </button>
      <button
        type="button"
        class="btn danger remove"
        ?disabled="${(x) => x.busy || Boolean(x.pendingRemove)}"
        @click="${(x) => x.remove()}"
      >
        Remove
      </button>
    </div>

    ${when(
      (x) => x.pendingRemove,
      html<VintageRaidSetup>`<div class="confirm" part="confirm" role="alertdialog" aria-labelledby="remove-text">
        <p id="remove-text">
          Remove <b>${(x) => x.pendingRemove?.name}</b>? You'd need to add it again to sign it up
          for raids; signups it already has stay as they are.
        </p>
        <button type="button" class="btn danger" ?disabled="${(x) => x.busy}" @click="${(x) => x.confirmRemove()}">Remove</button>
        <button type="button" class="btn keep" ?disabled="${(x) => x.busy}" @click="${(x) => x.cancelRemove()}">Keep</button>
      </div>`,
    )}

    <p class="status ${(x) => x.statusKind}" part="status" role="status" aria-live="polite">${(x) => x.statusText}</p>
  </div>
`;

const styles = css`
  :host {
    display: block;
    color: var(--color-text-primary);
    font-family: var(--font-family-sans);
  }

  .setup {
    display: grid;
    gap: var(--space-sm);
  }

  .also {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-xs) var(--space-md);
    margin: 0;
    padding: 0;
    border: 0;
  }

  .also legend {
    padding: 0;
    margin-block-end: var(--space-xs);
    font-size: var(--font-size-sm);
    color: var(--color-text-secondary);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-sm);
  }

  .btn {
    font: var(--font-weight-medium) var(--font-size-sm) var(--font-family-sans);
    padding: 0.3rem 0.8rem;
    border-radius: 0.35rem;
    border: var(--border-width-thin) solid var(--color-border-strong);
    background: var(--color-surface-raised);
    color: var(--color-text-primary);
    cursor: pointer;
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

  .status {
    margin: 0;
    font-size: var(--font-size-sm);
  }

  .status:empty {
    display: none;
  }

  .status.error {
    color: var(--color-feedback-danger);
  }
`;

/**
 * One character's raid setup, saved as soon as it changes (`character-update`): "This is my
 * main", the raid spec signups start from, the role (guessed from the spec, or picked), and
 * the other roles it also plays. `activeSpec` is what the armory says it's specced now; when it
 * differs, the spec's hint says so, since an off-spec out of raids is normal and never changes
 * the raid spec. Edit details asks the page to open the character's form (`character-edit`);
 * Remove previews, then confirms (`character-remove`), moving focus into the confirmation and
 * back. Emits `characters-changed` after each save, and `character-removed` after a removal, for
 * the page to re-read. A new character (a page re-sorting its cards) drops any status or pending
 * removal, which belonged to the one before.
 *
 * @tagname vintage-raid-setup
 * @summary A character's main toggle, raid spec, role, and other roles, saved on change.
 * @csspart setup - The whole control.
 * @csspart also - The other roles it plays.
 * @csspart actions - Edit details and Remove.
 * @csspart confirm - A removal waiting for confirmation.
 * @csspart status - What just happened.
 * @fires character-edit - Edit details was pressed; `detail` is the character, for the page's form.
 * @fires characters-changed - A save went through.
 * @fires character-removed - The character was removed; `detail` is its name.
 */
export class VintageRaidSetup extends FASTElement {
  @observable character: RaidSetupCharacter | null = null;
  /** The armory's talent spec name ("Fury"), or null when unknown. */
  @observable activeSpec: string | null = null;
  @observable busy = false;
  /** A removal waiting for the member to confirm the server's preview, for the character it named. */
  @observable pendingRemove: { id: string; name: string; token: string } | null = null;
  @observable statusText = '';
  @observable statusKind: 'idle' | 'error' | 'success' = 'idle';

  /** A card reused for another character keeps nothing of the last one's. */
  characterChanged(prev: RaidSetupCharacter | null, next: RaidSetupCharacter | null): void {
    if (prev?.id === next?.id) return;
    this.pendingRemove = null;
    this.say('idle', '');
  }

  get specs(): string[] {
    const cls = this.character?.class ?? '';
    return isWowClass(cls) ? Object.keys(classSpecs(cls, gameFlavor())) : [];
  }

  @volatile
  get guessedRole(): Role | '' {
    const c = this.character;
    return (c && isWowClass(c.class) && roleFor(c.class, c.spec, gameFlavor())) || '';
  }

  @volatile
  get guessLabel(): string {
    const guessed = this.guessedRole;
    return guessed ? `Guess from spec (${roleLabel(guessed)})` : 'Guess from spec';
  }

  /** The other roles its class can play besides the main role; empty for one-role classes. */
  @volatile
  get alsoChoices(): Role[] {
    const c = this.character;
    if (!c || !isWowClass(c.class) || !isRole(c.role)) return [];
    const playable = classRoles(c.class, gameFlavor());
    return playable.length < 2 ? [] : playable.filter((r) => r !== c.role);
  }

  /** "In game: Fury" when the armory's spec isn't the raid spec. */
  @volatile
  get specHint(): string {
    const active = this.activeSpec;
    const raid = this.character?.spec ?? '';
    if (active && specId(active) !== raid) {
      return `In game: ${active}. Signups use the raid spec.`;
    }
    return 'Signups start from this spec.';
  }

  /**
   * Make this character the member's main. Invoked by the page's `vintage.character-main-set`
   * command (registered once per page, not per card, so multiple cards never collide in FAST-AF's
   * global CommandRegistry).
   */
  async makeMain(): Promise<ElementResult<unknown>> {
    return this.setMain(true);
  }

  async setMain(checked: boolean): Promise<ElementResult<unknown>> {
    if (!checked || this.character?.isMain) return this.noop();
    return this.save({ isMain: true }, 'Now your main');
  }

  async setSpec(spec: string): Promise<ElementResult<unknown>> {
    if (!spec || spec === this.character?.spec) return this.noop();
    return this.save({ spec }, `Raid spec: ${titleCase(spec)}`);
  }

  async setRole(value: string): Promise<ElementResult<unknown>> {
    const c = this.character;
    if (!c) return this.noop();
    if (!value) {
      return c.rolePicked ? this.save({ role: null }, 'Role follows the spec') : this.noop();
    }
    if (!isRole(value) || (c.rolePicked && c.role === value)) return this.noop();
    return this.save({ role: value }, `Role: ${roleLabel(value)}`);
  }

  async toggleAlso(role: Role, checked: boolean): Promise<ElementResult<unknown>> {
    const current = (this.character?.alsoRoles ?? []).filter(isRole);
    const next = checked ? [...new Set([...current, role])] : current.filter((r) => r !== role);
    if (next.join() === current.join()) return this.noop();
    return this.save({ alsoRoles: next }, 'Saved');
  }

  /** Ask the page to open the character in its form (name, class: what Battle.net can't say). */
  edit(): void {
    if (this.character) this.$emit('character-edit', this.character);
  }

  /**
   * Remove the character: the server's preview first; `confirmRemove` finishes it. Invoked by
   * the card's Remove button or the page's `vintage.character-remove` command.
   */
  async remove(): Promise<ElementResult<unknown>> {
    const c = this.character;
    if (!c) return failure({ code: 'NO_CHARACTER', message: 'No character' });
    if (this.busy) return failure({ code: 'COMMAND_DISABLED', message: 'Busy' });
    this.busy = true;
    try {
      const raw = await getCommandClient().run<{ confirmToken?: string }>('character-remove', {
        characterId: c.id,
      });
      const result = toElementResult(raw);
      if (!result.success) {
        this.say('error', describeError(result));
        return result;
      }
      const token = raw.success ? raw.data?.confirmToken : undefined;
      if (!token) {
        this.removed(c.name);
        return result;
      }
      this.pendingRemove = { id: c.id, name: c.name, token };
      this.say('idle', '');
      void this.focusAfterUpdate('.confirm .keep');
      return result;
    } finally {
      this.busy = false;
    }
  }

  async confirmRemove(): Promise<ElementResult<unknown>> {
    const pending = this.pendingRemove;
    if (!pending) return failure({ code: 'NOTHING_TO_CONFIRM', message: 'No removal waiting' });
    if (this.busy) return failure({ code: 'COMMAND_DISABLED', message: 'Busy' });
    this.busy = true;
    try {
      const result = toElementResult(
        await getCommandClient().run(
          'character-remove',
          { characterId: pending.id },
          { confirmToken: pending.token },
        ),
      );
      this.pendingRemove = null;
      if (!result.success) {
        this.say('error', describeError(result));
        void this.focusAfterUpdate('.remove');
        return result;
      }
      this.removed(pending.name);
      return result;
    } finally {
      this.busy = false;
    }
  }

  cancelRemove(): void {
    if (this.pendingRemove) this.say('idle', `Kept ${this.pendingRemove.name}`);
    this.pendingRemove = null;
    void this.focusAfterUpdate('.remove');
  }

  /** The card goes away with the character, so the page announces it (`character-removed`). */
  private removed(name: string): void {
    this.say('success', `Removed ${name}`);
    this.$emit('character-removed', name);
  }

  /** Focus a button once the template has caught up (it may have just appeared or re-enabled). */
  private async focusAfterUpdate(selector: string): Promise<void> {
    await Updates.next();
    this.shadowRoot?.querySelector<HTMLElement>(selector)?.focus();
  }

  private say(kind: 'idle' | 'error' | 'success', text: string): void {
    this.statusKind = kind;
    this.statusText = text;
  }

  private noop(): ElementResult<unknown> {
    return { success: true, data: null } as ElementResult<unknown>;
  }

  private async save(
    patch: Omit<RaidPatch, 'characterId'>,
    done: string,
  ): Promise<ElementResult<unknown>> {
    const c = this.character;
    if (!c) return failure({ code: 'NO_CHARACTER', message: 'No character' });
    if (this.busy) return failure({ code: 'COMMAND_DISABLED', message: 'Busy' });
    this.busy = true;
    try {
      const result = toElementResult(
        await getCommandClient().run('character-update', { characterId: c.id, ...patch }),
      );
      if (!result.success) {
        this.statusKind = 'error';
        this.statusText = describeError(result);
        return result;
      }
      this.statusKind = 'success';
      this.statusText = done;
      this.$emit('characters-changed');
      return result;
    } finally {
      this.busy = false;
    }
  }
}

if (!customElements.get('vintage-raid-setup')) {
  await VintageRaidSetup.define({ name: 'vintage-raid-setup', template, styles });
}
