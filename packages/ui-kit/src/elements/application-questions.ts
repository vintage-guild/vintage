import {
  css,
  FASTElement,
  html,
  observable,
  repeat,
  Updates,
  when,
} from '@lushly-dev/fast-element';
import { command, failure } from '@lushly-dev/fast-element/command.js';
import { getCommandClient } from '../client';
import { describeError, type ElementResult, toElementResult } from '../result';
import type { ApplyQuestion } from './apply-form';
import { deskStyles } from './desk-styles';

const MAX_QUESTIONS = 10;
/** What Discord's form fits beside the character and the spec and class. */
const IN_DISCORD = 3;

/** A question being edited. Only the kind re-renders; typing never touches the field in use. */
class Row {
  id: string | undefined;
  prompt: string;
  hint: string;
  required: boolean;
  /** One option per line. */
  options: string;
  @observable kind: ApplyQuestion['kind'];

  constructor(q?: ApplyQuestion) {
    this.id = q?.id;
    this.prompt = q?.prompt ?? '';
    this.hint = q?.hint ?? '';
    this.required = q?.required ?? true;
    this.options = (q?.options ?? []).join('\n');
    this.kind = q?.kind ?? 'short';
  }
}

const isChoice = (kind: ApplyQuestion['kind']) => kind === 'single' || kind === 'multi';

const lines = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

const rowTemplate = html<Row, VintageApplicationQuestions>`
  <fieldset class="question" data-row="${(_, c) => c.index}">
    <legend>${(_, c) => `Question ${c.index + 1}`}</legend>
    <div class="pair">
      <div class="field">
        <label for="${(_, c) => `prompt-${c.index}`}">Question</label>
        <input
          id="${(_, c) => `prompt-${c.index}`}"
          class="prompt"
          maxlength="45"
          required
          :value="${(r) => r.prompt}"
          @input="${(r, c) => c.parent.edit(r, { prompt: (c.event.target as HTMLInputElement).value })}"
        />
      </div>
      <div class="field">
        <label for="${(_, c) => `kind-${c.index}`}">Type</label>
        <select
          id="${(_, c) => `kind-${c.index}`}"
          class="kind"
          :value="${(r) => r.kind}"
          @change="${(r, c) => c.parent.edit(r, { kind: (c.event.target as HTMLSelectElement).value as Row['kind'] })}"
        >
          <option value="short">Short answer</option>
          <option value="long">Long answer</option>
          <option value="single">Pick one</option>
          <option value="multi">Pick any</option>
        </select>
      </div>
    </div>
    <div class="field">
      <label for="${(_, c) => `hint-${c.index}`}">Help text (optional)</label>
      <input
        id="${(_, c) => `hint-${c.index}`}"
        class="hint"
        maxlength="100"
        :value="${(r) => r.hint}"
        @input="${(r, c) => c.parent.edit(r, { hint: (c.event.target as HTMLInputElement).value })}"
      />
    </div>
    ${when(
      (r) => isChoice(r.kind),
      html<Row, VintageApplicationQuestions>`
        <div class="field">
          <label for="${(_, c) => `options-${c.index}`}">Options, one per line</label>
          <textarea
            id="${(_, c) => `options-${c.index}`}"
            class="options"
            rows="4"
            required
            :value="${(r) => r.options}"
            @input="${(r, c) => c.parent.edit(r, { options: (c.event.target as HTMLTextAreaElement).value })}"
          ></textarea>
        </div>
      `,
    )}
    <label class="check">
      <input
        type="checkbox"
        class="required"
        :checked="${(r) => r.required}"
        @change="${(r, c) => c.parent.edit(r, { required: (c.event.target as HTMLInputElement).checked })}"
      />
      Required
    </label>
    <p class="actions">
      <button type="button" class="up" aria-label="${(_, c) => `Move question ${c.index + 1} up`}" ?disabled="${(_, c) => c.index === 0}" @click="${(r, c) => c.parent.moveRow(r, -1)}">Move up</button>
      <button type="button" class="down" aria-label="${(_, c) => `Move question ${c.index + 1} down`}" ?disabled="${(_, c) => c.index === c.length - 1}" @click="${(r, c) => c.parent.moveRow(r, 1)}">Move down</button>
      <button type="button" class="remove" aria-label="${(_, c) => `Remove question ${c.index + 1}`}" ?disabled="${(_, c) => c.length === 1}" @click="${(r, c) => c.parent.removeRow(r)}">Remove</button>
    </p>
  </fieldset>
`;

const template = html<VintageApplicationQuestions>`
  <form class="desk" part="desk" @submit="${(x, c) => x.submit(c.event)}">
    <h3>Application questions</h3>
    ${when(
      (x) => x.error,
      html<VintageApplicationQuestions>`<p class="error" part="error" role="alert">${(x) => x.error}</p>`,
    )}
    ${when(
      (x) => !x.error && x.questions,
      html<VintageApplicationQuestions>`
        <p class="note">Every application also asks for character, class, spec, and role.</p>
        <fieldset class="questions" part="questions" aria-label="Questions" ?disabled="${(x) => x.busy}">
          ${repeat((x) => x.rows, rowTemplate, { positioning: true, recycle: false })}
          <p class="actions">
            <button type="button" class="add" ?disabled="${(x) => x.rows.length >= MAX_QUESTIONS}" @click="${(x) => x.add()}">Add a question</button>
          </p>
        </fieldset>
        ${when(
          (x) => x.rows.length > IN_DISCORD,
          html`<p class="note" part="discord-note">Discord fits ${IN_DISCORD} questions. With more, its Apply buttons send people to the website.</p>`,
        )}
        <p class="actions">
          <button type="submit" class="primary" ?disabled="${(x) => x.busy || !x.dirty}">Save questions</button>
          <button type="button" class="undo" ?disabled="${(x) => x.busy || !x.dirty}" @click="${(x) => x.reset()}">Undo changes</button>
        </p>
      `,
    )}
    <p class="status ${(x) => x.statusKind}" part="status" role="status" aria-live="polite">${(x) => x.statusText}</p>
  </form>
`;

const styles = css`
  :host {
    max-inline-size: 48rem;
    margin-block-start: var(--space-lg);
    padding-block-start: var(--space-lg);
    border-block-start: var(--border-width-thin) solid var(--color-border-strong);
  }

  h3 {
    margin: 0;
  }

  .questions {
    padding: 0;
    border: 0;
    gap: var(--space-md);
  }

  .pair {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 10rem;
    gap: var(--space-sm);
  }

  .check {
    display: flex;
    align-items: center;
    gap: var(--space-xs);
  }

  @media (max-width: 30rem) {
    .pair {
      grid-template-columns: minmax(0, 1fr);
    }
  }
`;

/**
 * The officers' editor for the application's questions: wording, type, help text, options,
 * required, and order. Feed it `application-form-get`; Save runs `application-form-set` with the
 * whole list and emits `questions-changed` so the page re-reads.
 *
 * @tagname vintage-application-questions
 * @summary Edit the questions the guild application asks.
 * @fires questions-changed - After a save succeeds.
 * @csspart desk - The whole form.
 * @csspart questions - The questions.
 * @csspart discord-note - Shown when there are more questions than Discord's form fits.
 * @csspart error - Why the questions could not be read; shown instead of the form.
 * @csspart status - What just happened.
 */
export class VintageApplicationQuestions extends FASTElement {
  /** Revision returned with the displayed questions. */
  @observable revision: string | undefined;
  /** The saved questions; null until read. */
  @observable questions: ApplyQuestion[] | null = null;
  /** Why `application-form-get` failed, if it did. */
  @observable error = '';
  @observable rows: Row[] = [];
  /** The form differs from the saved questions. */
  @observable dirty = false;
  @observable busy = false;
  @observable statusText = '';
  @observable statusKind: 'idle' | 'error' | 'success' = 'idle';

  questionsChanged(): void {
    this.reset();
  }

  /** Put the form back to the saved questions. */
  reset(): void {
    this.rows = (this.questions ?? []).map((q) => new Row(q));
    this.dirty = false;
  }

  edit(row: Row, change: Partial<Pick<Row, 'prompt' | 'hint' | 'required' | 'options' | 'kind'>>) {
    Object.assign(row, change);
    this.touched();
  }

  add(): void {
    if (this.rows.length >= MAX_QUESTIONS) return;
    this.rows = [...this.rows, new Row()];
    this.touched();
    this.focusIn(this.rows.length - 1, '.prompt');
  }

  removeRow(row: Row): void {
    if (this.rows.length === 1) return;
    const at = this.rows.indexOf(row);
    this.rows = this.rows.filter((r) => r !== row);
    this.touched();
    this.focusIn(Math.min(at, this.rows.length - 1), '.prompt');
  }

  moveRow(row: Row, by: -1 | 1): void {
    const from = this.rows.indexOf(row);
    const to = from + by;
    if (from < 0 || to < 0 || to >= this.rows.length) return;
    const next = this.rows.filter((r) => r !== row);
    next.splice(to, 0, row);
    this.rows = next;
    this.touched();
    // At either end that button is off, so the other one takes the focus.
    const edge = by < 0 ? to === 0 : to === next.length - 1;
    this.focusIn(to, by < 0 !== edge ? '.up' : '.down');
  }

  submit(event: Event): void {
    event.preventDefault();
    void this.save();
  }

  @command('vintage.application-questions-save', {
    label: 'Save the application questions',
    description: 'Save the questions, types, and order as the form shows them.',
    category: 'Officers',
  })
  async save(): Promise<ElementResult<unknown>> {
    if (!this.questions || this.busy) {
      return failure({ code: 'COMMAND_DISABLED', message: 'The questions are not ready to save' });
    }
    this.busy = true;
    try {
      const result = toElementResult(
        await getCommandClient().run('application-form-set', {
          revision: this.revision,
          questions: this.rows.map((r) => ({
            ...(r.id ? { id: r.id } : {}),
            prompt: r.prompt.trim(),
            hint: r.hint.trim() || null,
            kind: r.kind,
            required: r.required,
            options: isChoice(r.kind) ? lines(r.options) : [],
          })),
        }),
      );
      if (!result.success) {
        this.say(
          'error',
          result.error?.code === 'APPLICATION_FORM_CHANGED'
            ? 'Someone else changed the questions. Your edits are still here. Copy them before reloading the page.'
            : describeError(result),
        );
        return result;
      }
      this.dirty = false;
      this.say('success', 'Saved.');
      this.$emit('questions-changed');
      return result;
    } finally {
      this.busy = false;
    }
  }

  private touched(): void {
    this.dirty = true;
    this.say('idle', '');
  }

  /** Adding, removing, and moving redraw the rows, which would drop the keyboard's place. */
  private focusIn(index: number, selector: string): void {
    Updates.enqueue(() =>
      this.shadowRoot?.querySelector<HTMLElement>(`[data-row="${index}"] ${selector}`)?.focus(),
    );
  }

  private say(kind: 'idle' | 'error' | 'success', text: string): void {
    this.statusKind = kind;
    this.statusText = text;
  }
}

if (!customElements.get('vintage-application-questions')) {
  await VintageApplicationQuestions.define({
    name: 'vintage-application-questions',
    template,
    styles: [deskStyles, styles],
  });
}
