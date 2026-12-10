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
import { brand } from '../brand';
import { getCommandClient } from '../client';
import { describeError, type ElementResult, toElementResult } from '../result';
import { browserTimeZone } from '../zoned';
import { formatWhen } from './calendar-shared';
import { deskStyles } from './desk-styles';

/** Which week the section shows: the one today is in, or the one after. */
export type PlanWeekChoice = 'this' | 'next';

/** One guild raid in the week, as `coordinator-plan-preview` lists it. */
export interface WeeklyPlanRaid {
  eventId: string;
  name: string;
  startsAt: number;
  /** Who's out: declined answers and absences, as the raid post lists them. */
  out: string[];
}

/** The slice of `coordinator-plan-preview` the section reads. */
export interface WeeklyPlanPreview {
  /** The week's post day, `YYYY-MM-DD`; it names the week. */
  week: string;
  /** When the week's plan post goes out. */
  postsAt: number;
  endsAt: number;
  /** Whether the weekly plan post is on. */
  planPost: boolean;
  /** Where it goes; null when neither a plan post nor a signup channel is set. */
  channelId: string | null;
  /** The post, once it's up. */
  posted: { channelId: string; messageId: string } | null;
  /** The officers' plan; null before they save one. */
  plan: { text: string; updatedAt: number } | null;
  raids: WeeklyPlanRaid[];
}

/** The longest plan `coordinator-plan-set` takes (`PLAN_TEXT_MAX`). */
export const PLAN_TEXT_MAX = 2000;

const WEEKS: readonly { week: PlanWeekChoice; label: string }[] = [
  { week: 'this', label: 'This week' },
  { week: 'next', label: 'Next week' },
];

/** "Wednesday, December 16" from `2026-12-16`, the date as written whatever the zone. */
function weekDay(week: string): string {
  const at = Date.parse(`${week}T12:00:00Z`);
  if (Number.isNaN(at)) return week;
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(at);
}

/** A raid in the week, worded. */
interface RaidLine {
  raid: WeeklyPlanRaid;
  when: string;
  out: string;
}

const raidLine = html<RaidLine>`
  <li class="raid">
    <span class="name">${(l) => l.raid.name}</span>
    <time datetime="${(l) => new Date(l.raid.startsAt).toISOString()}">${(l) => l.when}</time>
    <span class="${(l) => (l.raid.out.length ? 'out' : 'out none')}">${(l) => l.out}</span>
  </li>
`;

const template = html<VintageWeeklyPlan>`
  <section class="desk wide" part="plan" aria-labelledby="h-plan">
    <h2 id="h-plan">Weekly plan</h2>
    <div class="weeks" role="group" aria-label="Which week">
      ${repeat(
        () => WEEKS,
        html<(typeof WEEKS)[number], VintageWeeklyPlan>`
          <button
            type="button"
            aria-pressed="${(w, c) => String(c.parent.week === w.week)}"
            ?disabled="${(_w, c) => c.parent.busy || c.parent.dirty}"
            @click="${(w, c) => c.parent.pick(w.week)}"
          >${(w) => w.label}</button>
        `,
      )}
    </div>
    ${when((x) => x.dirty, html`<small>Save or undo your changes to switch weeks.</small>`)}
    ${when((x) => x.error, html<VintageWeeklyPlan>`<p class="error" role="alert">${(x) => x.error}</p>`)}
    ${when((x) => x.loading && !x.preview, html`<p class="meta">Reading the week…</p>`)}

    ${when(
      (x) => x.preview,
      html<VintageWeeklyPlan>`
        <p class="meta">${(x) => x.weekLine}</p>
        <p class="${(x) => `post ${x.postKind}`}" part="post">${(x) => x.postLine}</p>

        ${when(
          (x) => x.canEdit,
          html<VintageWeeklyPlan>`
            <form class="editor" @submit="${(x, c) => x.submit(c.event)}">
              <div class="field">
                <label for="plan-text">The officers’ plan</label>
                <textarea
                  id="plan-text"
                  rows="6"
                  maxlength="${() => PLAN_TEXT_MAX}"
                  ?disabled="${(x) => x.busy}"
                  :value="${(x) => x.text}"
                  @input="${(x, c) => x.edit((c.event.target as HTMLTextAreaElement).value)}"
                ></textarea>
                <small>${(x) => x.textHint}</small>
              </div>
              <p class="actions">
                <button type="submit" class="primary" ?disabled="${(x) => x.busy || !x.dirty}">Save plan</button>
                <button type="button" ?disabled="${(x) => x.busy || !x.dirty}" @click="${(x) => x.reset()}">Undo changes</button>
              </p>
            </form>
          `,
        )}
        ${when(
          (x) => !x.canEdit,
          html<VintageWeeklyPlan>`
            ${when(
              (x) => x.preview?.plan,
              html<VintageWeeklyPlan>`<p class="plan-text">${(x) => x.preview?.plan?.text}</p>`,
            )}
            <p class="note">${(x) => (x.preview?.plan ? 'Officers write the plan.' : 'No plan from the officers yet. Officers write it.')}</p>
          `,
        )}

        <p class="status ${(x) => x.statusKind}" role="status" aria-live="polite">${(x) => x.statusText}</p>

        <h3>Raids in the week</h3>
        ${when(
          (x) => !x.raidLines.length,
          html`<p class="note">No guild raids left in this week yet. A raid shows once ${() => brand().assistantName} sees it coming up.</p>`,
        )}
        <ul class="raids" part="raids">${repeat((x) => x.raidLines, raidLine)}</ul>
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
    text-wrap: balance;
  }

  h3 {
    margin: 0;
    font-size: var(--font-size-md);
  }

  .weeks {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-sm);
  }

  .weeks button[aria-pressed='true'] {
    border-color: var(--color-accent-secondary);
    color: var(--color-text-accent);
  }

  .editor {
    display: grid;
    gap: var(--space-sm);
  }

  .post {
    margin: 0;
    padding: var(--space-sm) var(--space-md);
    border: var(--border-width-thin) solid var(--color-border-default);
    border-inline-start: 0.3rem solid var(--color-accent-primary);
    border-radius: 0.5rem;
    background: var(--color-surface-raised);
    text-wrap: pretty;
  }

  .post.up {
    border-inline-start-color: var(--color-feedback-success);
  }

  .plan-text {
    margin: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .raids {
    display: grid;
    gap: var(--space-sm);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .raid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.1rem var(--space-sm);
    padding-block: var(--space-xs);
    border-block-end: var(--border-width-thin) solid var(--color-border-default);
    font-size: var(--font-size-sm);
  }

  .raid .name {
    font-weight: var(--font-weight-bold);
  }

  .raid time {
    color: var(--color-text-secondary);
  }

  .raid .out {
    grid-column: 1 / -1;
    overflow-wrap: anywhere;
  }

  .raid .out.none {
    color: var(--color-text-secondary);
  }

  @media (max-width: 30rem) {
    .raid {
      grid-template-columns: 1fr;
    }
  }
`;

/**
 * The officers' weekly plan, on the Bot tab under the settings (second-guild plan, D5): pick this
 * week or next, write the plan that heads that week's plan post, and see what the post shows,
 * who's out of each guild raid, and whether it's up. Feed it `coordinator-plan-preview` for the
 * chosen week; saving runs `coordinator-plan-set` and needs `can-edit` (officers). Without it the
 * plan reads only. Switching weeks emits `plan-week-changed` (detail: the week) so the page reads
 * that week; a save emits `plan-changed` so it reads again.
 *
 * @tagname vintage-weekly-plan
 * @summary The week's plan and who's out, for the weekly plan post.
 * @fires plan-week-changed - The week was switched; detail is `this` or `next`.
 * @fires plan-changed - After the plan is saved.
 * @csspart plan - The whole section.
 * @csspart post - Whether the post is up, or why it won't go out.
 * @csspart raids - The week's raids with who's out.
 */
export class VintageWeeklyPlan extends FASTElement {
  /** `coordinator-plan-preview` for the chosen week; null while it's read. */
  @observable preview: WeeklyPlanPreview | null = null;
  @attr week: PlanWeekChoice = 'this';
  /** Optional IANA zone for times; the viewer's zone when empty. */
  @attr({ attribute: 'time-zone' }) timeZone = '';
  /** Write and save the plan (officer tier). */
  @attr({ attribute: 'can-edit', mode: 'boolean' }) canEdit = false;
  @attr({ mode: 'boolean' }) loading = false;
  /** Why the week could not be read. */
  @attr error = '';
  @observable text = '';
  @observable dirty = false;
  @observable busy = false;
  @observable statusText = '';
  @observable statusKind: 'idle' | 'error' | 'success' = 'idle';

  previewChanged(): void {
    if (!this.dirty) this.reset();
  }

  private get zone(): string {
    return this.timeZone || browserTimeZone();
  }

  @volatile
  get weekLine(): string {
    const p = this.preview;
    return p
      ? `The week of ${weekDay(p.week)}. The post goes out ${formatWhen(p.postsAt, this.zone)}.`
      : '';
  }

  /** `up` once it's posted, `waiting` otherwise. */
  @volatile
  get postKind(): 'up' | 'waiting' {
    return this.preview?.posted ? 'up' : 'waiting';
  }

  @volatile
  get postLine(): string {
    const p = this.preview;
    if (!p) return '';
    if (!p.planPost)
      return 'The weekly plan post is off. Officers turn it on in the settings above.';
    if (!p.channelId)
      return 'There’s no channel to post it in. Set a signup channel or a plan post channel above.';
    if (p.posted) return 'The post is up in Discord. Saving the plan edits it to match.';
    return p.postsAt > Date.now()
      ? `It goes up ${formatWhen(p.postsAt, this.zone)}.`
      : `It isn’t up yet. ${brand().assistantName} posts it on its next check.`;
  }

  @volatile
  get textHint(): string {
    const left = PLAN_TEXT_MAX - this.text.length;
    return `${left} characters left. Posted as written, and it never pings. Empty the box and save to clear the plan.`;
  }

  @volatile
  get raidLines(): RaidLine[] {
    return (this.preview?.raids ?? []).map((raid) => ({
      raid,
      when: formatWhen(raid.startsAt, this.zone),
      out: raid.out.length ? `Out: ${raid.out.join(', ')}` : 'No one’s out',
    }));
  }

  /** Put the box back to the saved plan. */
  reset(): void {
    this.text = this.preview?.plan?.text ?? '';
    this.dirty = false;
  }

  edit(value: string): void {
    this.text = value;
    this.dirty = true;
  }

  /** Switch weeks; the page reads the new one. */
  pick(week: PlanWeekChoice): void {
    if (week === this.week || this.dirty || this.busy) return;
    this.week = week;
    this.say('idle', '');
    this.$emit('plan-week-changed', week);
  }

  submit(event: Event): void {
    event.preventDefault();
    void this.save();
  }

  @command('vintage.weekly-plan-save', {
    label: 'Save the weekly plan',
    description:
      "Save the plan text for the week shown, for that week's plan post. An empty box clears it.",
    category: 'Officers',
  })
  async save(): Promise<ElementResult<unknown>> {
    if (!this.canEdit) {
      return failure({ code: 'COMMAND_DISABLED', message: 'Officers write the weekly plan' });
    }
    const p = this.preview;
    if (!p) return failure({ code: 'COMMAND_DISABLED', message: 'The week hasn’t loaded yet' });
    if (this.busy) return failure({ code: 'COMMAND_DISABLED', message: 'Busy' });
    const text = this.text.trim() || null;
    if (text === (p.plan?.text ?? null)) {
      this.dirty = false;
      return failure({ code: 'COMMAND_DISABLED', message: 'Nothing changed' });
    }
    this.busy = true;
    try {
      // The week by its date, so a save near midnight on post day lands on the week shown.
      const result = toElementResult(
        await getCommandClient().run('coordinator-plan-set', { text, week: p.week }),
      );
      if (!result.success) {
        this.say('error', describeError(result));
        return result;
      }
      this.dirty = false;
      this.say(
        'success',
        `${text === null ? 'Plan cleared' : 'Plan saved'} for the week of ${weekDay(p.week)}.${p.posted ? ' The post in Discord is edited to match.' : ''}`,
      );
      this.$emit('plan-changed');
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

if (!customElements.get('vintage-weekly-plan')) {
  await VintageWeeklyPlan.define({
    name: 'vintage-weekly-plan',
    template,
    styles: [deskStyles, styles],
  });
}
