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
import { command, failure } from '@lushly-dev/fast-element/command.js';
import { getCommandClient } from '../client';
import { describeError, type ElementResult, toElementResult } from '../result';
import { deskStyles } from './desk-styles';

/** A raid group, as `raid-group-list` returns it. */
export interface RaidGroupRow {
  id: string;
  name: string;
  ono: boolean;
  scheduleIds: string[];
  coreMemberIds: string[];
}

/** A recurring raid or a member to tick. */
export interface RaidGroupOption {
  id: string;
  name: string;
}

interface Tick extends RaidGroupOption {
  on: boolean;
}

const named = (ids: readonly string[], options: readonly RaidGroupOption[]) =>
  ids.flatMap((id) => options.find((o) => o.id === id)?.name ?? []).join(', ');

const ticks = (field: 'scheduleIds' | 'coreMemberIds') => html<Tick, VintageRaidGroups>`
  <label class="check">
    <input
      type="checkbox"
      :checked="${(t) => t.on}"
      @change="${(t, c) => c.parent.toggle(field, t.id, (c.event.target as HTMLInputElement).checked)}"
    />
    ${(t) => t.name}
  </label>
`;

const row = html<RaidGroupRow, VintageRaidGroups>`
  <li>
    <div>
      <span class="name">${(g) => g.name}</span>
      ${when((g) => g.ono, html`<span class="tag">OnO</span>`)}
      <span class="meta">${(g, c) => named(g.scheduleIds, c.parent.schedules) || 'No recurring raid'}</span>
      ${when(
        (g) => g.coreMemberIds.length,
        html<
          RaidGroupRow,
          VintageRaidGroups
        >`<span class="meta">${(g, c) => named(g.coreMemberIds, c.parent.members)}</span>`,
      )}
    </div>
    ${when(
      (_g, c) => c.parent.canEdit,
      html<RaidGroupRow, VintageRaidGroups>`
        <p class="actions">
          ${when(
            (g, c) => c.parent.deleting?.id !== g.id,
            html<RaidGroupRow, VintageRaidGroups>`
              <button type="button" aria-label="${(g) => `Edit ${g.name}`}" ?disabled="${(_g, c) => c.parent.busy}" @click="${(g, c) => c.parent.open(g)}">Edit</button>
              <button type="button" aria-label="${(g) => `Delete ${g.name}`}" ?disabled="${(_g, c) => c.parent.busy}" @click="${(g, c) => c.parent.askDelete(g)}">Delete</button>
            `,
          )}
          ${when(
            (g, c) => c.parent.deleting?.id === g.id,
            html<RaidGroupRow, VintageRaidGroups>`
              <button type="button" ?disabled="${(_g, c) => c.parent.busy}" @click="${(_g, c) => c.parent.confirmDelete()}">${(g) => `Delete ${g.name}`}</button>
              <button type="button" ?disabled="${(_g, c) => c.parent.busy}" @click="${(_g, c) => c.parent.keep()}">Keep</button>
            `,
          )}
        </p>
      `,
    )}
  </li>
`;

const template = html<VintageRaidGroups>`
  <section class="desk wide" part="groups" aria-labelledby="h-groups">
    <h2 id="h-groups">Raid groups</h2>
    ${when((x) => x.error, html<VintageRaidGroups>`<p class="error" role="alert">${(x) => x.error}</p>`)}
    ${when((x) => !x.loading && !x.error && !x.groups.length, html`<p class="note">No raid groups yet.</p>`)}
    <ul class="rows">${repeat((x) => x.groups, row)}</ul>
    <p class="status ${(x) => x.statusKind}" role="status" aria-live="polite">${(x) => x.statusText}</p>
    ${when(
      (x) => x.canEdit && !x.editing,
      html<VintageRaidGroups>`
        <p class="actions"><button type="button" ?disabled="${(x) => x.busy}" @click="${(x) => x.open(null)}">Add a group</button></p>
      `,
    )}
    ${when(
      (x) => x.canEdit && x.editing,
      html<VintageRaidGroups>`
        <form @submit="${(x, c) => x.submit(c.event)}">
          <div class="field">
            <label for="group-name">Name</label>
            <input
              id="group-name"
              maxlength="40"
              autocomplete="off"
              :value="${(x) => x.name}"
              @input="${(x, c) => {
                x.name = (c.event.target as HTMLInputElement).value;
              }}"
            />
          </div>
          <label class="check">
            <input
              type="checkbox"
              :checked="${(x) => x.ono}"
              @change="${(x, c) => {
                x.ono = (c.event.target as HTMLInputElement).checked;
              }}"
            />
            OnO Raiders
          </label>
          <fieldset>
            <legend>Recurring raids</legend>
            ${when((x) => !x.scheduleTicks.length, html`<p class="note">No recurring raids.</p>`)}
            <div class="ticks">${repeat((x) => x.scheduleTicks, ticks('scheduleIds'))}</div>
          </fieldset>
          <fieldset>
            <legend>Regular tanks and healers</legend>
            <small>Only needed when a night splits in two. The recap uses them to tell the halves apart.</small>
            <div class="ticks">${repeat((x) => x.memberTicks, ticks('coreMemberIds'))}</div>
          </fieldset>
          <p class="actions">
            <button type="submit" class="primary" ?disabled="${(x) => x.busy || !x.name.trim()}">Save group</button>
            <button type="button" ?disabled="${(x) => x.busy}" @click="${(x) => x.close()}">Cancel</button>
          </p>
        </form>
      `,
    )}
  </section>
`;

const styles = css`
  .desk.wide {
    max-inline-size: 60rem;
  }

  h2 {
    margin: 0;
    font-size: var(--font-size-lg);
  }

  form {
    display: grid;
    gap: var(--space-md);
  }

  .rows {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .rows li {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: var(--space-sm) var(--space-md);
    padding-block: var(--space-sm);
    border-block-end: var(--border-width-thin) solid var(--color-border-default);
  }

  .rows li > div {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }

  .rows .meta {
    display: block;
  }

  .name {
    font-weight: var(--font-weight-bold);
  }

  .tag {
    margin-inline-start: var(--space-xs);
    padding-inline: var(--space-xs);
    border: var(--border-width-thin) solid var(--color-border-strong);
    border-radius: var(--desk-control-radius);
    font-size: var(--font-size-xs);
  }

  .check {
    display: flex;
    align-items: center;
    gap: var(--space-xs);
    font-weight: inherit;
  }

  .ticks {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(11rem, 100%), 1fr));
    gap: var(--space-xs) var(--space-md);
  }
`;

/**
 * The guild's raid groups on the Bot tab: which recurring raids each one runs, and the tanks and
 * healers who are always in it, so the raid recap can tell the halves of a split night apart.
 * Saving runs `raid-group-set` and deleting `raid-group-delete`, with `can-edit` (officers).
 *
 * @tagname vintage-raid-groups
 * @summary The raid groups the weekly recap reports on.
 * @fires raid-groups-changed - After a group is saved or deleted.
 * @csspart groups - The whole section.
 */
export class VintageRaidGroups extends FASTElement {
  @observable groups: RaidGroupRow[] = [];
  /** The recurring raids, from `schedule-list`. */
  @observable schedules: RaidGroupOption[] = [];
  /** The guild's tanks and healers. */
  @observable members: RaidGroupOption[] = [];
  /** Add, change, and delete groups (officer tier). */
  @attr({ attribute: 'can-edit', mode: 'boolean' }) canEdit = false;
  @attr({ mode: 'boolean' }) loading = false;
  /** Why the groups could not be read. */
  @attr error = '';
  @observable editing = false;
  @observable groupId: string | null = null;
  @observable name = '';
  @observable ono = false;
  @observable scheduleIds: string[] = [];
  @observable coreMemberIds: string[] = [];
  @observable deleting: { id: string; name: string; token: string } | null = null;
  @observable busy = false;
  @observable statusText = '';
  @observable statusKind: 'idle' | 'error' | 'success' = 'idle';

  @volatile
  get scheduleTicks(): Tick[] {
    return this.schedules.map((s) => ({ ...s, on: this.scheduleIds.includes(s.id) }));
  }

  @volatile
  get memberTicks(): Tick[] {
    return this.members.map((m) => ({ ...m, on: this.coreMemberIds.includes(m.id) }));
  }

  open(group: RaidGroupRow | null): void {
    this.groupId = group?.id ?? null;
    this.name = group?.name ?? '';
    this.ono = group?.ono ?? false;
    this.scheduleIds = [...(group?.scheduleIds ?? [])];
    this.coreMemberIds = [...(group?.coreMemberIds ?? [])];
    this.deleting = null;
    this.say('idle', '');
    this.editing = true;
  }

  close(): void {
    this.editing = false;
  }

  toggle(field: 'scheduleIds' | 'coreMemberIds', id: string, on: boolean): void {
    const rest = this[field].filter((x) => x !== id);
    this[field] = on ? [...rest, id] : rest;
  }

  submit(event: Event): void {
    event.preventDefault();
    void this.save();
  }

  @command('vintage.raid-group-save', {
    label: 'Save the raid group',
    description: 'Save the raid group in the form, with its recurring raids and regulars.',
    category: 'Officers',
  })
  async save(): Promise<ElementResult<unknown>> {
    const name = this.name.trim();
    if (!this.canEdit || !this.editing || !name) {
      return failure({ code: 'COMMAND_DISABLED', message: 'Give the raid group a name' });
    }
    const result = await this.run('raid-group-set', {
      ...(this.groupId ? { groupId: this.groupId } : {}),
      name,
      ono: this.ono,
      scheduleIds: this.scheduleIds,
      coreMemberIds: this.coreMemberIds,
    });
    if (result.success) this.finish(`${name} saved.`);
    return result;
  }

  /** Ask the server what a delete would do; it answers with the token that confirms it. */
  async askDelete({ id, name }: RaidGroupRow): Promise<ElementResult<unknown>> {
    const result = await this.run('raid-group-delete', { groupId: id });
    const token = result.success
      ? (result.data as { confirmToken?: string } | undefined)?.confirmToken
      : undefined;
    if (token) {
      this.editing = false;
      this.deleting = { id, name, token };
    }
    return result;
  }

  async confirmDelete(): Promise<ElementResult<unknown>> {
    const target = this.deleting;
    if (!target) return failure({ code: 'COMMAND_DISABLED', message: 'Pick a group to delete' });
    const result = await this.run('raid-group-delete', { groupId: target.id }, target.token);
    this.deleting = null;
    if (result.success) this.finish(`${target.name} deleted.`);
    return result;
  }

  keep(): void {
    this.deleting = null;
  }

  private finish(text: string): void {
    this.editing = false;
    this.say('success', text);
    this.$emit('raid-groups-changed');
  }

  private async run(
    name: string,
    input: Record<string, unknown>,
    confirmToken?: string,
  ): Promise<ElementResult<unknown>> {
    if (this.busy) return failure({ code: 'COMMAND_DISABLED', message: 'Busy' });
    this.busy = true;
    try {
      const result = toElementResult(
        await getCommandClient().run(name, input, confirmToken ? { confirmToken } : undefined),
      );
      this.say(result.success ? 'idle' : 'error', result.success ? '' : describeError(result));
      return result;
    } finally {
      this.busy = false;
    }
  }

  private say(kind: 'idle' | 'error' | 'success', text: string): void {
    this.statusKind = kind;
    this.statusText = text;
  }
}

if (!customElements.get('vintage-raid-groups')) {
  await VintageRaidGroups.define({
    name: 'vintage-raid-groups',
    template,
    styles: [deskStyles, styles],
  });
}
