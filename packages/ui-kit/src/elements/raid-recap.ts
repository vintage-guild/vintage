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
import { browserTimeZone } from '../zoned';
import { formatWhen } from './calendar-shared';
import { deskStyles } from './desk-styles';
import './discord-message';
import type { DiscordComponent } from './discord-message';

/** Which recap the section shows: the one due next, or the one before it. */
export type RecapWeekChoice = 'next' | 'last';

export interface RaidRecapRaid {
  eventId: string;
  name: string;
  half: string | null;
  subRaid: number | null;
  startsAt: number;
}

export interface RaidRecapMissing {
  eventId: string;
  name: string;
  startsAt: number;
  /** The halves without an addon export; an empty string is the whole raid. */
  exports: string[];
  loot: boolean;
}

/** The slice of `coordinator-recap-preview` the section reads. */
export interface RaidRecapPreview {
  /** The recap's post day, `YYYY-MM-DD`; it names the week. */
  week: string;
  dates: string;
  postsAt: number;
  recapPost: boolean;
  channelId: string | null;
  needsApproval: boolean;
  approved: { by: string | null; at: number } | null;
  posted: { channelId: string; messageId: string | null } | null;
  canApprove: boolean;
  raids: RaidRecapRaid[];
  missing: RaidRecapMissing[];
  /** Raids whose raid group the recap couldn't tell. */
  ungrouped: { eventId: string; subRaid: number | null }[];
  /** The post as Discord gets it; null when nothing's recorded. */
  message: { components?: DiscordComponent[] } | null;
  /** Who each tag in the post is, by Discord id. */
  names?: Record<string, string>;
}

/** A raid group to pick from. */
export interface RaidGroupChoice {
  id: string;
  name: string;
}

const WEEKS: readonly { week: RecapWeekChoice; label: string }[] = [
  { week: 'next', label: 'Next recap' },
  { week: 'last', label: 'Last recap' },
];

interface UngroupedRow {
  raid: RaidRecapRaid;
  label: string;
}

const template = html<VintageRaidRecap>`
  <section class="desk wide" part="recap" aria-labelledby="h-recap">
    <h2 id="h-recap">Raid recap</h2>
    <div class="weeks" role="group" aria-label="Which recap">
      ${repeat(
        () => WEEKS,
        html<(typeof WEEKS)[number], VintageRaidRecap>`
          <button
            type="button"
            aria-pressed="${(w, c) => String(c.parent.week === w.week)}"
            ?disabled="${(_w, c) => c.parent.busy}"
            @click="${(w, c) => c.parent.pick(w.week)}"
          >${(w) => w.label}</button>
        `,
      )}
    </div>
    ${when((x) => x.error, html<VintageRaidRecap>`<p class="error" role="alert">${(x) => x.error}</p>`)}
    ${when((x) => x.loading && !x.preview, html`<p class="meta">Reading the week…</p>`)}
    ${when(
      (x) => x.preview,
      html<VintageRaidRecap>`
        <p class="${(x) => `post ${x.preview?.posted ? 'up' : 'waiting'}`}" part="post">${(x) => x.postLine}</p>
        ${when(
          (x) => x.canEdit && x.preview?.canApprove,
          html<VintageRaidRecap>`
            <p class="actions">
              <button type="button" class="primary" ?disabled="${(x) => x.busy}" @click="${(x) => x.approve()}">Approve</button>
            </p>
          `,
        )}
        <p class="status ${(x) => x.statusKind}" role="status" aria-live="polite">${(x) => x.statusText}</p>

        ${when(
          (x) => x.preview?.message,
          html<VintageRaidRecap>`
            <p class="actions"><a href="${(x) => `/recaps/${x.preview?.week}`}">Open the recap page</a></p>
            <vintage-discord-message
              part="message"
              :names="${(x) => x.preview?.names ?? {}}"
              :components="${(x) => x.preview?.message?.components ?? []}"
            ></vintage-discord-message>
          `,
        )}

        ${when(
          (x) => x.preview?.missing.length,
          html<VintageRaidRecap>`
            <h3>Missing</h3>
            <ul class="rows" part="missing">
              ${repeat(
                (x) => x.preview?.missing ?? [],
                html<RaidRecapMissing, VintageRaidRecap>`
                  <li>
                    <span class="bold">${(m) => m.name}</span>
                    <time datetime="${(m) => new Date(m.startsAt).toISOString()}">${(m, c) => c.parent.when(m.startsAt)}</time>
                    <span>${(m) => missingWords(m)}</span>
                  </li>
                `,
              )}
            </ul>
          `,
        )}

        ${when(
          (x) => x.ungroupedRows.length,
          html<VintageRaidRecap>`
            <h3>Needs a raid group</h3>
            <ul class="rows" part="ungrouped">
              ${repeat(
                (x) => x.ungroupedRows,
                html<UngroupedRow, VintageRaidRecap>`
                  <li>
                    <span class="bold">${(r) => r.label}</span>
                    <time datetime="${(r) => new Date(r.raid.startsAt).toISOString()}">${(r, c) => c.parent.when(r.raid.startsAt)}</time>
                    ${when(
                      (_r, c) => c.parent.canEdit,
                      html<UngroupedRow, VintageRaidRecap>`
                        <select
                          aria-label="${(r) => `Raid group for ${r.label}`}"
                          ?disabled="${(_r, c) => c.parent.busy}"
                          @change="${(r, c) => c.parent.choose(r.raid, (c.event.target as HTMLSelectElement).value)}"
                        >
                          <option value="">Pick a group</option>
                          ${repeat(
                            (_r, c) => c.parent.groups,
                            html<RaidGroupChoice>`<option value="${(g) => g.id}">${(g) => g.name}</option>`,
                          )}
                        </select>
                      `,
                    )}
                  </li>
                `,
              )}
            </ul>
          `,
        )}
      `,
    )}
  </section>
`;

/** "Addon export (Raid 2 of 2), Gargul loot" */
function missingWords(m: RaidRecapMissing): string {
  const halves = m.exports.filter(Boolean).join(', ');
  return [
    ...(m.exports.length ? [`Addon export${halves ? ` (${halves})` : ''}`] : []),
    ...(m.loot ? ['Gargul loot'] : []),
  ].join(', ');
}

const styles = css`
  .desk.wide {
    max-inline-size: 60rem;
  }

  h2,
  h3 {
    margin: 0;
    font-size: var(--font-size-md);
  }

  h2 {
    font-size: var(--font-size-lg);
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

  ul {
    display: grid;
    gap: var(--space-xs);
    margin: 0;
    padding: 0;
    list-style: none;
    overflow-wrap: anywhere;
  }

  .bold {
    font-weight: var(--font-weight-bold);
  }

  .rows li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-xs) var(--space-md);
    padding-block: var(--space-xs);
    border-block-end: var(--border-width-thin) solid var(--color-border-default);
  }

  .rows time {
    color: var(--color-text-secondary);
  }
`;

/**
 * The weekly raid recap on the Bot tab: the post as Discord gets it, whether it's approved or up,
 * the exports still missing, and a raid group to pick where the recap couldn't tell. Feed it
 * `coordinator-recap-preview`; approving runs `coordinator-recap-approve` and a pick runs
 * `raid-group-pick`, both with `can-edit` (officers).
 *
 * @tagname vintage-raid-recap
 * @summary The week's raid recap, its approval, and what's missing from it.
 * @fires recap-week-changed - The recap shown was switched; detail is `next` or `last`.
 * @fires recap-changed - After an approval or a pick, so the page reads it again.
 * @csspart recap - The whole section.
 * @csspart post - Whether the recap is up, or what it's waiting for.
 * @csspart message - The post as it stands.
 * @csspart missing - Raids missing an addon export or Gargul loot.
 * @csspart ungrouped - Raids that need a raid group.
 */
export class VintageRaidRecap extends FASTElement {
  /** `coordinator-recap-preview` for the chosen recap; null while it's read. */
  @observable preview: RaidRecapPreview | null = null;
  @observable groups: RaidGroupChoice[] = [];
  @attr week: RecapWeekChoice = 'next';
  /** Optional IANA zone for times; the viewer's zone when empty. */
  @attr({ attribute: 'time-zone' }) timeZone = '';
  /** Approve and pick groups (officer tier). */
  @attr({ attribute: 'can-edit', mode: 'boolean' }) canEdit = false;
  @attr({ mode: 'boolean' }) loading = false;
  /** Why the recap could not be read. */
  @attr error = '';
  @observable busy = false;
  @observable statusText = '';
  @observable statusKind: 'idle' | 'error' | 'success' = 'idle';

  when(at: number): string {
    return formatWhen(at, this.timeZone || browserTimeZone());
  }

  @volatile
  get postLine(): string {
    const p = this.preview;
    if (!p) return '';
    if (p.posted) return 'Posted in Discord.';
    if (!p.recapPost) return 'The raid recap is off. Officers turn it on in the settings above.';
    if (!p.channelId) return 'Set a channel for the raid recap in the settings above.';
    if (!p.message) return 'No raids recorded yet.';
    const when = this.when(p.postsAt);
    if (p.needsApproval && !p.approved) {
      return this.week === 'last' && !p.canApprove
        ? 'It wasn’t approved in time, so it didn’t go out.'
        : `It posts ${when} once an officer approves it.`;
    }
    return p.approved ? `Approved. It posts ${when}.` : `It posts ${when}.`;
  }

  @volatile
  get ungroupedRows(): UngroupedRow[] {
    const p = this.preview;
    if (!p) return [];
    return p.ungrouped.flatMap(({ eventId, subRaid }) => {
      const raid = p.raids.find((r) => r.eventId === eventId && r.subRaid === subRaid);
      return raid ? [{ raid, label: raid.half ? `${raid.name}, ${raid.half}` : raid.name }] : [];
    });
  }

  pick(week: RecapWeekChoice): void {
    if (week === this.week || this.busy) return;
    this.week = week;
    this.say('idle', '');
    this.$emit('recap-week-changed', week);
  }

  @command('vintage.raid-recap-approve', {
    label: 'Approve the raid recap',
    description: 'Approve the raid recap shown, so it goes out at its post time.',
    category: 'Officers',
  })
  async approve(): Promise<ElementResult<unknown>> {
    const p = this.preview;
    if (!this.canEdit || !p?.canApprove) {
      return failure({ code: 'COMMAND_DISABLED', message: 'This recap can’t be approved now' });
    }
    return this.act('coordinator-recap-approve', { week: p.week }, 'Approved.');
  }

  /** Give a raid, or one half of it, its raid group. */
  async choose(raid: RaidRecapRaid, groupId: string): Promise<ElementResult<unknown>> {
    if (!this.canEdit || !groupId) {
      return failure({ code: 'COMMAND_DISABLED', message: 'Pick a raid group' });
    }
    const { eventId, subRaid } = raid;
    return this.act('raid-group-pick', { eventId, subRaid, groupId }, 'Saved.');
  }

  private async act(
    name: string,
    input: Record<string, unknown>,
    done: string,
  ): Promise<ElementResult<unknown>> {
    if (this.busy) return failure({ code: 'COMMAND_DISABLED', message: 'Busy' });
    this.busy = true;
    try {
      const result = toElementResult(await getCommandClient().run(name, input));
      if (!result.success) {
        this.say('error', describeError(result));
        return result;
      }
      this.say('success', done);
      this.$emit('recap-changed');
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

if (!customElements.get('vintage-raid-recap')) {
  await VintageRaidRecap.define({
    name: 'vintage-raid-recap',
    template,
    styles: [deskStyles, styles],
  });
}
