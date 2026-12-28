// A raid-type dropdown with Add new (#418): built-in launch raids first, then the guild's,
// picking fills instance and size for whoever embeds this (the event and schedule forms, the
// Tonight board's convert control). Fetches raid-type-list itself and runs raid-type-add inline,
// so every place that needs the dropdown shares one implementation.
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
import { RAID_SIZES } from '@vintage/comp-solver/types';
import { getCommandClient } from '../client';
import { describeError, toElementResult } from '../result';
import { deskStyles } from './desk-styles';

/** A raid type as raid-type-list returns it: a built-in launch raid or one the guild added. */
export interface RaidTypeOption {
  id: string;
  name: string;
  size: number;
  bosses: number;
  builtIn: boolean;
}

/** What `raid-type-picked` carries: enough for the parent to fill instance and size. */
export interface RaidTypePicked {
  raidTypeId: string;
  name: string;
  size: number;
}

const ADD_NEW = '__add_new__';

const longestNameFirst = (a: RaidTypeOption, b: RaidTypeOption) =>
  a.size - b.size || a.name.localeCompare(b.name);

const styles = css`
  :host {
    display: block;
  }

  .field {
    display: grid;
    gap: var(--space-xs);
  }

  select,
  input {
    background: var(--color-surface-canvas);
  }

  .add-form {
    display: grid;
    gap: var(--space-sm);
    padding: var(--space-sm);
    border: var(--border-width-thin) dashed var(--color-border-strong);
    border-radius: var(--desk-control-radius);
  }

  .add-grid {
    display: grid;
    gap: var(--space-sm);
    grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr));
  }

  .add-actions {
    display: flex;
    gap: var(--space-sm);
  }
`;

const addFormTemplate = html<VintageRaidTypeSelect>`
  <div class="add-form" part="add-form">
    <div class="field">
      <label for="rt-name">New raid type name</label>
      <input
        id="rt-name"
        maxlength="60"
        placeholder="Zul'Gurub"
        :value="${(x) => x.newName}"
        @input="${(x, c) => x.setNewName((c.event.target as HTMLInputElement).value)}"
      />
    </div>
    <div class="add-grid">
      <div class="field">
        <label for="rt-size">Seats</label>
        <select
          id="rt-size"
          :value="${(x) => String(x.newSize)}"
          @change="${(x, c) => x.setNewSize(Number((c.event.target as HTMLSelectElement).value))}"
        >
          ${repeat(
            () => RAID_SIZES,
            html<number>`<option value="${(n) => n}">${(n) => n}-player</option>`,
          )}
        </select>
      </div>
      <div class="field">
        <label for="rt-bosses">Bosses</label>
        <input
          id="rt-bosses"
          type="number"
          min="1"
          max="30"
          step="1"
          :value="${(x) => String(x.newBosses)}"
          @input="${(x, c) => x.setNewBosses(Number((c.event.target as HTMLInputElement).value))}"
        />
      </div>
    </div>
    <p class="status error" role="alert">${(x) => x.error}</p>
    <div class="add-actions">
      <button type="button" class="btn primary" ?disabled="${(x) => x.busy}" @click="${(x) => x.submitAdd()}">
        Add raid type
      </button>
      <button type="button" class="btn" ?disabled="${(x) => x.busy}" @click="${(x) => x.cancelAdd()}">
        Cancel
      </button>
    </div>
  </div>
`;

const template = html<VintageRaidTypeSelect>`
  <div class="field" part="field">
    ${when(
      (x) => !x.adding,
      html<VintageRaidTypeSelect>`
        <label for="raid-type">${(x) => x.label}</label>
        <select
          id="raid-type"
          ?disabled="${(x) => x.loading || x.busy}"
          :value="${(x) => x.value ?? ''}"
          @change="${(x, c) => x.pick((c.event.target as HTMLSelectElement).value)}"
        >
          <option value="" disabled>${(x) => (x.loading ? 'Loading raid types…' : 'Pick a raid type')}</option>
          ${when(
            (x) => x.builtIns.length > 0,
            html<VintageRaidTypeSelect>`
              <optgroup label="Built-in raids">
                ${repeat(
                  (x) => x.builtIns,
                  html<RaidTypeOption>`<option value="${(t) => t.id}">${(t) => t.name} (${(t) => t.size})</option>`,
                )}
              </optgroup>
            `,
          )}
          ${when(
            (x) => x.added.length > 0,
            html<VintageRaidTypeSelect>`
              <optgroup label="Guild raids">
                ${repeat(
                  (x) => x.added,
                  html<RaidTypeOption>`<option value="${(t) => t.id}">${(t) => t.name} (${(t) => t.size})</option>`,
                )}
              </optgroup>
            `,
          )}
          <option value="${ADD_NEW}">Add new…</option>
        </select>
      `,
    )}
    ${when((x) => x.adding, addFormTemplate)}
    ${when(
      (x) => !x.adding && Boolean(x.error),
      html<VintageRaidTypeSelect>`<p class="status error" role="alert">${(x) => x.error}</p>`,
    )}
  </div>
`;

/**
 * A raid-type dropdown, built-in launch raids then the guild's, with Add new (#418). Reads
 * raid-type-list itself; picking a type raises `raid-type-picked` with its id, name, and size,
 * so the embedding form or board decides what to do (fill fields, or convert right away).
 *
 * @tagname vintage-raid-type-select
 */
export class VintageRaidTypeSelect extends FASTElement {
  /** The picked raid type's id, or null for none picked yet. Settable from outside to preselect. */
  @attr value: string | null = null;
  /** The select's label; "Raid type" unless overridden. */
  @attr label = 'Raid type';
  @observable types: RaidTypeOption[] = [];
  @observable loading = true;
  @observable busy = false;
  @observable adding = false;
  @observable newName = '';
  @observable newSize: number = RAID_SIZES[0] ?? 10;
  @observable newBosses = 1;
  @observable error = '';

  @volatile
  get builtIns(): RaidTypeOption[] {
    return this.types.filter((t) => t.builtIn).sort(longestNameFirst);
  }

  @volatile
  get added(): RaidTypeOption[] {
    return this.types.filter((t) => !t.builtIn).sort(longestNameFirst);
  }

  connectedCallback(): void {
    super.connectedCallback();
    void this.load();
  }

  private async load(): Promise<void> {
    this.loading = true;
    try {
      const result = await getCommandClient().read<{ types: RaidTypeOption[] }>(
        'raid-type-list',
        {},
      );
      if (result.success) {
        this.types = result.data?.types ?? [];
      } else {
        this.error = [result.error?.message, result.error?.suggestion].filter(Boolean).join(' ');
      }
    } finally {
      this.loading = false;
    }
  }

  pick(raw: string): void {
    this.error = '';
    if (raw === ADD_NEW) {
      this.adding = true;
      this.newName = '';
      this.newSize = RAID_SIZES[0] ?? 10;
      this.newBosses = 1;
      return;
    }
    const picked = this.types.find((t) => t.id === raw);
    if (!picked) return;
    this.value = picked.id;
    this.$emit('raid-type-picked', { raidTypeId: picked.id, name: picked.name, size: picked.size });
  }

  setNewName(name: string): void {
    this.newName = name;
    this.error = '';
  }

  setNewSize(size: number): void {
    this.newSize = size;
    this.error = '';
  }

  setNewBosses(bosses: number): void {
    this.newBosses = bosses;
    this.error = '';
  }

  cancelAdd(): void {
    this.adding = false;
    this.error = '';
  }

  async submitAdd(): Promise<void> {
    const name = this.newName.trim();
    if (!name) {
      this.error = 'Give the raid type a name.';
      return;
    }
    if (!(RAID_SIZES as readonly number[]).includes(this.newSize)) {
      this.error = `Seats must be ${RAID_SIZES.join(', ')}.`;
      return;
    }
    if (!Number.isInteger(this.newBosses) || this.newBosses < 1) {
      this.error = 'Bosses is a whole number, 1 or more.';
      return;
    }
    this.busy = true;
    try {
      const raw = await getCommandClient().run<RaidTypeOption>('raid-type-add', {
        name,
        size: this.newSize,
        bosses: this.newBosses,
      });
      const result = toElementResult(raw);
      if (!result.success) {
        this.error = describeError(result);
        return;
      }
      const added = result.data as RaidTypeOption;
      this.types = [...this.types, added];
      this.adding = false;
      this.value = added.id;
      this.$emit('raid-type-picked', { raidTypeId: added.id, name: added.name, size: added.size });
    } finally {
      this.busy = false;
    }
  }
}

if (!customElements.get('vintage-raid-type-select')) {
  await VintageRaidTypeSelect.define({
    name: 'vintage-raid-type-select',
    template,
    styles: [deskStyles, styles],
  });
}
