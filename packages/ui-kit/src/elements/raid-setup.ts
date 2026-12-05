import {
  css,
  FASTElement,
  html,
  observable,
  repeat,
  volatile,
  when,
} from '@lushly-dev/fast-element';
import { failure } from '@lushly-dev/fast-element/command.js';
import { CLASSES, classRoles, ROLES, type Role, roleFor } from '@vintage/wow-data';
import { getCommandClient } from '../client';
import { isRole, isWowClass, roleLabel, titleCase } from '../labels';
import '../primitives';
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
 * the raid spec. Emits `characters-changed` after each save for the page to re-read.
 *
 * @tagname vintage-raid-setup
 * @summary A character's main toggle, raid spec, role, and other roles, saved on change.
 * @csspart setup - The whole control.
 * @csspart also - The other roles it plays.
 * @csspart status - What just happened.
 */
export class VintageRaidSetup extends FASTElement {
  @observable character: RaidSetupCharacter | null = null;
  /** The armory's talent spec name ("Fury"), or null when unknown. */
  @observable activeSpec: string | null = null;
  @observable busy = false;
  @observable statusText = '';
  @observable statusKind: 'idle' | 'error' | 'success' = 'idle';

  get specs(): string[] {
    const cls = this.character?.class ?? '';
    return isWowClass(cls) ? Object.keys(CLASSES[cls]) : [];
  }

  @volatile
  get guessedRole(): Role | '' {
    const c = this.character;
    return (c && isWowClass(c.class) && roleFor(c.class, c.spec)) || '';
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
    const playable = classRoles(c.class);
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
