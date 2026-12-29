import {
  attr,
  css,
  type ExecutionContext,
  FASTElement,
  html,
  observable,
  repeat,
  Updates,
  volatile,
  when,
} from '@lushly-dev/fast-element';
import { command, failure } from '@lushly-dev/fast-element/command.js';
import {
  EVENT_KINDS,
  type EventKind,
  KIND_LABELS,
  kindNoun,
  SCHEDULE_AHEAD_DAYS,
} from '@vintage/comp-solver/kinds';
import { getCommandClient } from '../client';
import { summarizeRules } from '../labels';
import { describeError, type ElementResult, toElementResult } from '../result';
import { dayKey, viewerTimeZone } from '../zoned';
import './calendar-forms';
import type { CalendarFormSubmit } from './calendar-forms';
import {
  type CalendarRaid,
  type CalendarSchedule,
  clockShift,
  describeCounts,
  describeRecurrence,
  describeScheduleTimings,
  describeWhat,
  formatClock,
  formatDay,
  formatDuration,
  formatShortDay,
  formatWhen,
  isLive,
  overlapping,
  STATUS_LABEL,
} from './calendar-shared';
import type { CoordinatorDeskRaid } from './coordinator-desk';
import { deskStyles } from './desk-styles';
import './raid-month';
import { brand } from '../brand';

/** One raid as an agenda row reads it, everything worded already. */
export interface AgendaRow {
  raid: CalendarRaid;
  time: string;
  /** The guild's clock when the viewer's differs: "8:00 PM EST for the guild". */
  guildTime: string;
  what: string;
  source: string;
  counts: string;
  /** "Not on Discord yet · posts Fri, Dec 11, 8:00 PM EST" while Vintage hasn't posted it; else empty. */
  posting: string;
  /** Its raid page, from the desk's `raid-href`; empty for none. */
  href: string;
  warnings: string[];
  status: string;
  canChange: boolean;
  canCancel: boolean;
  /** Cancelled, so it can be deleted for good. */
  canDelete: boolean;
  canComplete: boolean;
  /** What Vintage did and has still to do for this raid, while it is coming up. */
  bot: BotLine | null;
}

/** Vintage's progress on one raid, worded. */
export interface BotLine {
  done: string;
  due: string;
  /** "3: Elowen, Fenwick, Thistle", or empty once everyone it chases has answered. */
  waiting: string;
  /** Vintage has posted the signups, so there is a post to replace. */
  canRepost: boolean;
}

/** A day heading in the agenda with its raids. */
export interface AgendaDay {
  key: string;
  label: string;
  rows: AgendaRow[];
}

/** The open form, if any. */
type Editing =
  | { kind: 'schedule'; schedule: CalendarSchedule | null }
  /** `day` (`YYYY-MM-DD`): a new one-off from a day's + starts on that date. */
  | { kind: 'raid'; raid: CalendarRaid | null; day?: string };

/**
 * A `raid-cancel`, `raid-delete`, or `schedule-delete` preview, waiting for the officer to confirm
 * or keep it.
 */
type Pending =
  | {
      kind: 'raid';
      action: 'cancel' | 'delete';
      raid: CalendarRaid;
      token: string;
      summary: string;
    }
  | {
      kind: 'schedule';
      schedule: CalendarSchedule;
      raids: number;
      /** The raids it cancels, as "Raid night on Tue, Nov 10, 8:00 PM EST". */
      willCancel: string[];
      /** The nights not on Discord yet, which it removes outright; null when there are none. */
      willRemove: { nights: number; from: string; to: string } | null;
      pastRaids: number;
      deletePastRaids: boolean;
    }
  /** A `schedule-update` whose new dates would leave raids behind (`RAIDS_OUTSIDE_DATES`). */
  | { kind: 'dates'; submit: CalendarFormSubmit; summary: string };

type PendingDelete = Extract<Pending, { kind: 'schedule' }>;

/** What `schedule-delete` previews; an API older than this page leaves fields out. */
interface DeletePreview {
  raids?: number;
  willCancel?: { name: string; startsAt: number }[];
  willRemove?: { startsAt: number }[];
  pastRaids?: number;
}

/** A `schedule-delete` preview as the dialog shows it, with dates in the viewer's zone. */
function deletePreview(
  preview: DeletePreview | undefined,
  zone: string,
): Pick<PendingDelete, 'raids' | 'willCancel' | 'willRemove' | 'pastRaids'> {
  const { raids = 0, willCancel = [], willRemove = [], pastRaids = 0 } = preview ?? {};
  const [first] = willRemove;
  const last = willRemove.at(-1);
  return {
    raids,
    willCancel: willCancel.map((r) => `${r.name} on ${formatWhen(r.startsAt, zone)}`),
    willRemove:
      first && last
        ? {
            nights: willRemove.length,
            from: formatShortDay(first.startsAt, zone),
            to: formatShortDay(last.startsAt, zone),
          }
        : null,
    pastRaids,
  };
}

/** What a schedule-delete cancels; empty when it only removes nights not on Discord yet. */
function cancelText({ raids, willCancel, willRemove }: PendingDelete): string {
  if (!raids) return willRemove ? '' : 'It has no upcoming raids.';
  return raids === 1
    ? `This cancels ${willCancel[0] ?? '1 upcoming raid'}.`
    : `This cancels ${raids} upcoming raids.`;
}

/** The later nights and past raids of a schedule-delete; reacts to the past-raids checkbox. */
function alsoText({ raids, willRemove, pastRaids, deletePastRaids }: PendingDelete): string {
  const parts: string[] = [];
  if (willRemove) {
    const { nights, from, to } = willRemove;
    const what = `${nights} ${raids ? 'later' : 'upcoming'} night${nights === 1 ? '' : 's'}`;
    const dates = nights === 1 ? `on ${from}` : `from ${from} to ${to}`;
    parts.push(`${what} not on Discord yet will be removed, ${dates}.`);
  }
  if (pastRaids) {
    const past = `${pastRaids} past raid${pastRaids === 1 ? '' : 's'}`;
    parts.push(
      deletePastRaids
        ? `${past} will be deleted too, signups and all.`
        : `It has ${past}, kept for history.`,
    );
  }
  return [...parts, 'You can’t undo this.'].join(' ');
}

/** The confirm dialog's detail text; the rest follows the list when a schedule-delete has one. */
function confirmDetail(pending: Pending | null): string {
  if (!pending) return '';
  if (pending.kind !== 'schedule') return pending.summary;
  if (cancelList(pending).length > 0) return cancelText(pending);
  return [cancelText(pending), alsoText(pending)].filter(Boolean).join(' ');
}

/** The raids the dialog lists under its detail: a schedule-delete's, when it cancels several. */
function cancelList(pending: Pending | null): string[] {
  return pending?.kind === 'schedule' && pending.willCancel.length > 1 ? pending.willCancel : [];
}

/** The confirm dialog's question: "Cancel Raid night?", "Delete Raid night?". */
function confirmTitle(pending: Pending | null): string {
  if (!pending) return '';
  if (pending.kind === 'dates') return 'Cancel the raids outside the new dates?';
  if (pending.kind === 'schedule') return `Delete ${pending.schedule.name}?`;
  return `${pending.action === 'delete' ? 'Delete' : 'Cancel'} ${pending.raid.name}?`;
}

/** The confirm dialog's danger button: "Cancel the raid", "Delete the dungeon". */
function confirmLabel(pending: Pending | null): string {
  if (pending?.kind === 'dates') return 'Cancel them and save';
  if (pending?.kind === 'schedule') return 'Delete the recurring event';
  const noun = kindNoun(pending?.kind === 'raid' ? pending.raid.kind : 'raid');
  return `${pending?.kind === 'raid' && pending.action === 'delete' ? 'Delete' : 'Cancel'} the ${noun}`;
}

/** In an agenda row (a repeat inside a day's repeat), the desk itself. */
const host = (c: ExecutionContext) => c.parentContext.parent as VintageCalendarDesk;

const agendaRow = html<AgendaRow, AgendaDay>`
  <li class="${(r) => `raid ${r.raid.status}`}" id="${(r) => `raid-${r.raid.id}`}" tabindex="-1">
    <div class="when">
      <time datetime="${(r) => new Date(r.raid.startsAt).toISOString()}">${(r) => r.time}</time>
      ${when((r) => r.guildTime, html<AgendaRow>`<small>${(r) => r.guildTime}</small>`)}
    </div>
    <div class="what">
      ${when((r) => r.href, html<AgendaRow>`<strong><a href="${(r) => r.href}">${(r) => r.raid.name}</a></strong>`)}
      ${when((r) => !r.href, html<AgendaRow>`<strong>${(r) => r.raid.name}</strong>`)}
      <span class="badge ${(r) => r.raid.status}">${(r) => r.status}</span>
      ${when((r) => r.posting, html<AgendaRow>`<span class="badge unposted">${(r) => r.posting}</span>`)}
      <p class="meta">${(r) => r.what} · ${(r) => r.source}</p>
      ${when((r) => r.counts, html<AgendaRow>`<p class="meta">${(r) => r.counts}</p>`)}
      ${repeat(
        (r) => r.warnings,
        html<string>`<p class="warning"><span aria-hidden="true">⚠ </span>${(w) => w}</p>`,
      )}
    </div>
    ${when(
      (r) => r.bot,
      html<AgendaRow>`
        <dl class="bot">
          <dt>${() => brand().assistantName} did</dt>
          <dd>${(r) => r.bot?.done || 'Nothing yet'}</dd>
          ${when(
            (r) => r.bot?.due,
            html<AgendaRow>`
              <dt>Due now</dt>
              <dd>${(r) => r.bot?.due}</dd>
            `,
          )}
          <dt>Hasn’t answered</dt>
          <dd>${(r) => r.bot?.waiting || 'Nobody'}</dd>
        </dl>
      `,
    )}
    ${when(
      (r, c) =>
        host(c).canEdit && (r.canChange || r.canCancel || r.canDelete || r.canComplete || !!r.bot),
      html<AgendaRow, AgendaDay>`
        <p class="actions">
          ${when(
            (r) => r.canComplete,
            html<
              AgendaRow,
              AgendaDay
            >`<button type="button" ?disabled="${(_, c) => host(c).busy}" @click="${(r, c) => host(c).complete(r.raid.id)}">Mark done</button>`,
          )}
          ${when(
            (r) => r.canChange,
            html<
              AgendaRow,
              AgendaDay
            >`<button type="button" ?disabled="${(_, c) => host(c).busy}" @click="${(r, c) => host(c).openRaid(r.raid)}">Edit</button>`,
          )}
          ${when(
            (r) => r.canCancel,
            html<
              AgendaRow,
              AgendaDay
            >`<button type="button" class="danger-outline" ?disabled="${(_, c) => host(c).busy}" @click="${(r, c) => host(c).cancel(r.raid.id)}">Cancel</button>`,
          )}
          ${when(
            (r) => r.canDelete,
            html<
              AgendaRow,
              AgendaDay
            >`<button type="button" class="danger-outline" ?disabled="${(_, c) => host(c).busy}" @click="${(r, c) => host(c).deleteRaid(r.raid.id)}">Delete</button>`,
          )}
          ${when(
            (r) => r.bot,
            html<AgendaRow, AgendaDay>`
              <button
                type="button"
                ?disabled="${(r, c) => host(c).busy || !r.bot?.canRepost}"
                title="${(r) => (r.bot?.canRepost ? '' : `${brand().assistantName} hasn’t posted this raid yet`)}"
                @click="${(r, c) => host(c).repost(r.raid.id)}"
              >Replace the signup post</button>
            `,
          )}
        </p>
      `,
    )}
  </li>
`;

const agendaDays = (days: (x: VintageCalendarDesk) => AgendaDay[]) => html<VintageCalendarDesk>`
  ${repeat(
    days,
    html<AgendaDay, VintageCalendarDesk>`
      <section class="day" aria-labelledby="${(d) => `day-${d.key}`}">
        <h4 id="${(d) => `day-${d.key}`}"><time datetime="${(d) => d.key}">${(d) => d.label}</time></h4>
        <ul class="raids">
          ${repeat((d) => d.rows, agendaRow)}
        </ul>
      </section>
    `,
  )}
`;

const scheduleCard = html<CalendarSchedule, VintageCalendarDesk>`
  <li class="schedule">
    <div>
      <strong>${(s) => s.name}</strong>
      <p class="meta">${(s) => describeRecurrence(s)} · ${(s) => describeWhat(s)} · ${(s) => formatDuration(s.durationMinutes)}</p>
      <p class="meta">${(s) => describeScheduleTimings(s)}.</p>
    </div>
    ${when(
      (_, c) => c.parent.canEdit,
      html<CalendarSchedule, VintageCalendarDesk>`
        <p class="actions">
          <button type="button" ?disabled="${(_, c) => c.parent.busy}" @click="${(s, c) => c.parent.openSchedule(s)}">Edit</button>
          <button type="button" class="danger-outline" ?disabled="${(_, c) => c.parent.busy}" @click="${(s, c) => c.parent.deleteSchedule(s.id)}">Delete</button>
        </p>
      `,
    )}
  </li>
`;

const template = html<VintageCalendarDesk>`
  <section class="desk wide" part="desk" aria-labelledby="cal-title">
    <header class="top">
      <div>
        <span class="eyebrow">Calendar</span>
        <h2 id="cal-title">${(x) => x.headline}</h2>
        <p class="meta">Times in ${(x) => x.viewerZoneName}.</p>
      </div>
      ${when(
        (x) => x.canEdit,
        html<VintageCalendarDesk>`
          <p class="actions">
            <button type="button" class="primary" ?disabled="${(x) => x.busy}" @click="${(x) => x.openRaid(null)}">Add a one-off event</button>
            <button type="button" ?disabled="${(x) => x.busy || x.schedules.length === 0}" @click="${(x) => x.materialize()}">Create raids now</button>
          </p>
        `,
      )}
    </header>

    ${when((x) => x.error, html<VintageCalendarDesk>`<p class="error" role="alert">${(x) => x.error}</p>`)}
    <p class="${(x) => `status ${x.statusKind}`}" role="status">${(x) => x.statusText}</p>

    ${when(
      (x) => x.pending,
      html<VintageCalendarDesk>`
        <div class="confirm" role="alertdialog" aria-labelledby="cal-confirm" aria-describedby="cal-confirm-detail cal-confirm-raids cal-confirm-also">
          <p id="cal-confirm"><strong>${(x) => confirmTitle(x.pending)}</strong></p>
          <p id="cal-confirm-detail">${(x) => confirmDetail(x.pending)}</p>
          ${when(
            (x) => cancelList(x.pending).length > 0,
            html<VintageCalendarDesk>`
              <ul id="cal-confirm-raids">
                ${repeat((x) => cancelList(x.pending), html<string>`<li>${(raid) => raid}</li>`)}
              </ul>
              <p id="cal-confirm-also">${(x) => (x.pending?.kind === 'schedule' ? alsoText(x.pending) : '')}</p>
            `,
          )}
          ${when(
            (x) => x.pending?.kind === 'schedule' && x.pending.pastRaids > 0,
            html<VintageCalendarDesk>`
              <label class="past-raids-toggle">
                <input
                  type="checkbox"
                  ?checked="${(x) => x.pending?.kind === 'schedule' && x.pending.deletePastRaids}"
                  @change="${(x, c) => x.toggleDeletePastRaids((c.event.target as HTMLInputElement).checked)}"
                />
                Also delete its past raids
              </label>
            `,
          )}
          <p class="actions">
            <button type="button" class="danger" ?disabled="${(x) => x.busy}" @click="${(x) => x.confirm()}">${(x) => confirmLabel(x.pending)}</button>
            <button type="button" ?disabled="${(x) => x.busy}" @click="${(x) => x.keep()}">Keep it</button>
          </p>
        </div>
      `,
    )}

    ${when(
      (x) => x.editing?.kind === 'raid',
      html<VintageCalendarDesk>`
        <vintage-raid-form
          default-zone="${(x) => x.guildZone}"
          :now="${(x) => x.now}"
          :day="${(x) => (x.editing?.kind === 'raid' ? (x.editing.day ?? '') : '')}"
          :raid="${(x) => (x.editing?.kind === 'raid' ? x.editing.raid : null)}"
          @form-submit="${(x, c) => x.save((c.event as CustomEvent<CalendarFormSubmit>).detail)}"
          @form-cancel="${(x) => x.closeForm()}"
        ></vintage-raid-form>
      `,
    )}
    ${when(
      (x) => x.editing?.kind === 'schedule',
      html<VintageCalendarDesk>`
        <vintage-schedule-form
          default-zone="${(x) => x.guildZone}"
          :now="${(x) => x.now}"
          :schedule="${(x) => (x.editing?.kind === 'schedule' ? x.editing.schedule : null)}"
          @form-submit="${(x, c) => x.save((c.event as CustomEvent<CalendarFormSubmit>).detail)}"
          @form-cancel="${(x) => x.closeForm()}"
        ></vintage-schedule-form>
      `,
    )}

    <div class="views" role="group" aria-label="Show raids as">
      <button type="button" aria-pressed="${(x) => String(x.view === 'month')}" @click="${(x) => x.show('month')}">Month</button>
      <button type="button" aria-pressed="${(x) => String(x.view === 'agenda')}" @click="${(x) => x.show('agenda')}">Agenda</button>
    </div>

    ${when(
      (x) => x.view === 'month',
      html<VintageCalendarDesk>`
        ${when(
          (x) => x.pickedDay.length > 0,
          html<VintageCalendarDesk>`
            <div class="picked" id="picked" tabindex="-1">
              ${agendaDays((x) => x.pickedDay)}
              <p class="actions">
                <button type="button" @click="${(x) => x.closePicked()}">Close</button>
              </p>
            </div>
          `,
        )}
        <vintage-raid-month
          time-zone="${(x) => x.viewerZone}"
          min="${(x) => x.minMonth}"
          max="${(x) => x.maxMonth}"
          :now="${(x) => x.now}"
          add-from="${(x) => (x.canEdit ? dayKey(x.now, x.viewerZone) : '')}"
          ?can-delete="${(x) => x.canEdit}"
          :raids="${(x) => x.raids}"
          @raid-selected="${(x, c) => x.pick((c.event as CustomEvent<{ id: string }>).detail.id)}"
          @raid-delete="${(x, c) => x.deleteRaid((c.event as CustomEvent<{ id: string }>).detail.id)}"
          @day-add="${(x, c) => x.addOn((c.event as CustomEvent<{ date: string }>).detail.date)}"
        ></vintage-raid-month>
      `,
    )}

    ${when(
      (x) => x.view === 'agenda',
      html<VintageCalendarDesk>`
        <div class="agenda">
          ${when((x) => x.upcoming.length === 0 && !x.loading, html<VintageCalendarDesk>`<p class="empty">${(x) => x.emptyLine}</p>`)}
          ${when((x) => x.loading, html`<p class="empty">Reading the calendar…</p>`)}
          ${agendaDays((x) => x.upcoming)}
          ${when(
            (x) => x.earlier.length > 0,
            html<VintageCalendarDesk>`
              <details class="earlier">
                <summary>Earlier (${(x) => x.earlierCount})</summary>
                ${agendaDays((x) => x.earlier)}
              </details>
            `,
          )}
        </div>
      `,
    )}

    ${when(
      (x) => !x.hideSchedules,
      html<VintageCalendarDesk>`
    <section class="schedules" aria-labelledby="sched-title">
      <header class="top">
        <h3 id="sched-title">Recurring Events</h3>
        ${when(
          (x) => x.canEdit,
          html<VintageCalendarDesk>`<button type="button" ?disabled="${(x) => x.busy}" @click="${(x) => x.openSchedule(null)}">New</button>`,
        )}
      </header>
      ${when(
        (x) => x.schedules.length === 0 && !x.loading,
        html`<p class="empty">No recurring events yet. Add one and ${() => brand().assistantName} posts signups for each raid night.</p>`,
      )}
      <ul class="list">
        ${repeat((x) => x.schedules, scheduleCard)}
      </ul>
      ${when(
        (x) => !x.canEdit,
        html`<p class="note">Raid leaders and officers change the calendar.</p>`,
      )}
    </section>
      `,
    )}
  </section>
`;

const styles = css`
  .desk.wide {
    max-inline-size: 60rem;
  }

  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-sm) var(--space-md);
  }

  .top > div {
    min-inline-size: 0;
    flex: 1 1 18rem;
  }

  .eyebrow {
    font: var(--font-weight-medium) var(--font-size-xs) var(--font-family-mono);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--color-text-secondary);
  }

  h2,
  h3 {
    margin: 0.2rem 0;
    font-family: var(--font-family-display);
    text-wrap: balance;
  }

  h4 {
    margin: 0 0 var(--space-xs);
    font: var(--font-weight-bold) var(--font-size-sm) var(--font-family-sans);
    color: var(--color-text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }

  .picked {
    display: grid;
    gap: var(--space-xs);
  }

  .picked:focus {
    outline: none;
  }

  .picked > .actions {
    justify-content: flex-end;
  }

  .views {
    display: inline-flex;
    justify-self: start;
    border: var(--border-width-thin) solid var(--color-border-strong);
    border-radius: 0.4rem;
    overflow: hidden;
  }

  .views button {
    border: 0;
    border-radius: 0;
  }

  .views button[aria-pressed='true'] {
    background: var(--color-accent-secondary);
    color: var(--color-surface-canvas);
  }

  .agenda,
  .day {
    display: grid;
    gap: var(--space-md);
  }

  ul.raids,
  ul.list {
    display: grid;
    gap: var(--space-sm);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .raid,
  .schedule {
    display: grid;
    grid-template-columns: 11rem 1fr auto;
    gap: var(--space-sm) var(--space-md);
    align-items: start;
    padding: var(--space-sm) var(--space-md);
    border: var(--border-width-thin) solid var(--color-border-default);
    border-inline-start: 3px solid var(--color-accent-secondary);
    border-radius: 0.4rem;
    background: var(--color-surface-raised);
  }

  .schedule {
    grid-template-columns: 1fr auto;
  }

  .raid:focus {
    outline: var(--border-width-thin) solid var(--color-focus-ring);
    outline-offset: 2px;
  }

  .raid.locked {
    border-inline-start-color: var(--color-accent-primary);
  }

  .raid.cancelled,
  .raid.completed {
    border-inline-start-color: var(--color-border-strong);
  }

  .raid.cancelled strong {
    text-decoration: line-through;
  }

  .when {
    display: grid;
    gap: 0.1rem;
  }

  .when time {
    font: var(--font-weight-medium) var(--font-size-sm) var(--font-family-mono);
    white-space: nowrap;
  }

  .what {
    display: grid;
    gap: 0.2rem;
    min-inline-size: 0;
  }

  .what p {
    margin: 0;
  }

  .badge {
    justify-self: start;
    font: var(--font-weight-medium) var(--font-size-xs) var(--font-family-mono);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--color-text-secondary);
  }

  .badge.locked {
    color: var(--color-accent-primary);
  }

  .badge.unposted {
    color: var(--color-text-accent);
  }

  .what a {
    color: inherit;
    text-decoration-color: var(--color-accent-secondary);
    text-underline-offset: 0.2em;
  }

  .what a:hover {
    color: var(--color-text-accent);
  }

  .warning {
    color: var(--color-text-accent);
    font-size: var(--font-size-sm);
  }

  /* The bot lines run under the details and the buttons, so a long list of names stays short. */
  .raid > .actions {
    grid-column: 3;
    grid-row: 1;
  }

  dl.bot {
    grid-column: 2 / -1;
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 0.1rem var(--space-sm);
    margin: var(--space-xs) 0 0;
    font-size: var(--font-size-sm);
  }

  dl.bot dt {
    color: var(--color-text-secondary);
  }

  dl.bot dd {
    margin: 0;
    text-wrap: pretty;
  }

  @media (max-width: 30rem) {
    dl.bot {
      grid-template-columns: 1fr;
    }

    dl.bot dd {
      margin-block-end: var(--space-xs);
    }
  }

  .empty {
    margin: 0;
    color: var(--color-text-secondary);
  }

  .earlier summary {
    cursor: pointer;
    color: var(--color-text-secondary);
    margin-block-end: var(--space-sm);
  }

  .schedules {
    display: grid;
    gap: var(--space-sm);
    padding-block-start: var(--space-md);
    border-block-start: var(--border-width-thin) solid var(--color-border-default);
  }

  .confirm {
    display: grid;
    gap: var(--space-xs);
    padding: var(--space-md);
    border: var(--border-width-thin) solid var(--color-feedback-danger);
    border-radius: 0.5rem;
  }

  .confirm p,
  .confirm ul {
    margin: 0;
  }

  .past-raids-toggle {
    display: flex;
    align-items: center;
    gap: var(--space-xs);
    font-size: var(--font-size-sm);
  }

  button.danger {
    background: var(--color-feedback-danger);
    border-color: transparent;
    color: var(--color-surface-canvas);
  }

  button.danger-outline {
    color: var(--color-feedback-danger);
  }

  @media (max-width: 40rem) {
    .raid {
      grid-template-columns: 1fr;
    }

    .raid > .actions,
    dl.bot {
      grid-column: auto;
      grid-row: auto;
    }
  }
`;

const DAY_MS = 86_400_000;

/**
 * The officers' Calendar tab: the raids as a month table (or an agenda by day, the last two
 * weeks folded away), and the schedules that create them. Choosing a raid in the month opens its
 * own card above the table, with the same details and buttons as its agenda row. Leaders and officers add a
 * one-off raid, move or cancel one (cancel previews first, then confirms), mark one done once it
 * has started, add, edit, or delete a schedule, and create its raids now. Each change
 * raises `calendar-changed` so the page reads the calendar again.
 *
 * Feed it `coordinator-status` → `upcoming` as `bot` and each of those raids shows what Vintage,
 * the coordinator bot, did, what is due, and who hasn't answered, with Replace the signup post
 * for leaders.
 *
 * Read-only (no `can-edit`), it is the members' calendar: `raid-href` links each raid to its page,
 * `hide-schedules` leaves Recurring Events off, and a raid `raid-list` says isn't posted yet
 * shows when it will be. The month's `month-changed` bubbles out, so a page can read that month.
 *
 * Times show in the viewer's zone, with the guild's clock alongside when they differ, and a note
 * when a raid lands an hour off from usual because the two zones change clocks on different
 * dates. Overlapping live raids are flagged, not blocked.
 *
 * @tagname vintage-calendar-desk
 */
export class VintageCalendarDesk extends FASTElement {
  /** The viewer's IANA zone; the browser's when empty. */
  @attr({ attribute: 'time-zone' }) timeZone = '';
  /** Leaders and officers change the calendar; anyone else reads it. */
  @attr({ attribute: 'can-edit', mode: 'boolean' }) canEdit = false;
  /**
   * Where a raid's page is, with `{id}` for its id (`/raids/{id}`): each raid's name links there.
   * Empty: names are plain text.
   */
  @attr({ attribute: 'raid-href' }) raidHref = '';
  /** Leave the Recurring Events list off, for readers who don't get `schedule-list`. */
  @attr({ attribute: 'hide-schedules', mode: 'boolean' }) hideSchedules = false;
  @attr({ mode: 'boolean' }) loading = false;
  /** Why the calendar couldn't be read, from the page. */
  @attr error = '';
  @observable raids: CalendarRaid[] = [];
  @observable schedules: CalendarSchedule[] = [];
  /** `coordinator-status` → `upcoming`: Vintage's progress on the raids coming up. */
  @observable bot: CoordinatorDeskRaid[] = [];
  /** The clock (tests pin it). */
  @observable now = Date.now();
  /** `month` (the default) or `agenda`. */
  @attr view: 'agenda' | 'month' = 'month';

  /** The raid chosen in the month, shown as its own card above the table; null for none. */
  @observable picked: string | null = null;
  @observable editing: Editing | null = null;
  @observable pending: Pending | null = null;
  @observable busy = false;
  @observable statusText = '';
  @observable statusKind: 'idle' | 'error' | 'success' = 'idle';

  get viewerZone(): string {
    return viewerTimeZone(this.timeZone);
  }

  get viewerZoneName(): string {
    return this.viewerZone.replaceAll('_', ' ');
  }

  /**
   * The guild's clock: the first schedule with no end date's zone, else the first one's, else the
   * build's default (`brand().timeZone`, VITE_DEFAULT_TIME_ZONE).
   */
  @volatile
  get guildZone(): string {
    const s = this.schedules.find((x) => !x.recurrence.endDate) ?? this.schedules[0];
    return s?.recurrence.timeZone ?? brand().timeZone;
  }

  @volatile
  get minMonth(): string {
    return dayKey(this.now - 31 * DAY_MS, this.viewerZone).slice(0, 7);
  }

  @volatile
  get maxMonth(): string {
    return dayKey(this.now + 62 * DAY_MS, this.viewerZone).slice(0, 7);
  }

  /** Raids that haven't ended, by day, soonest first. */
  @volatile
  get upcoming(): AgendaDay[] {
    return this.days(this.raids.filter((r) => this.endOf(r) > this.now));
  }

  /** Raids that have ended, newest day first. */
  @volatile
  get earlier(): AgendaDay[] {
    return this.days(this.raids.filter((r) => this.endOf(r) <= this.now)).reverse();
  }

  @volatile
  get earlierCount(): number {
    return this.raids.filter((r) => this.endOf(r) <= this.now).length;
  }

  @volatile
  get headline(): string {
    const upcoming = this.raids.filter((r) => isLive(r) && this.endOf(r) > this.now);
    const live = upcoming.length;
    if (this.loading && this.raids.length === 0) return 'The calendar';
    // "raids" while what's coming up is all raids; "events" once a dungeon or other event is.
    const noun = upcoming.every((r) => r.kind === 'raid') ? 'raid' : 'event';
    return live === 0
      ? `No ${noun}s coming up`
      : `${live} ${noun}${live === 1 ? '' : 's'} coming up`;
  }

  @volatile
  get emptyLine(): string {
    if (!this.canEdit) return 'No raids coming up on the calendar.';
    if (this.schedules.length === 0) {
      return 'Nothing on the calendar. Add a recurring event below, or a one-off raid.';
    }
    return `No raids in the next ${SCHEDULE_AHEAD_DAYS} days.`;
  }

  private endOf(r: CalendarRaid): number {
    return r.startsAt + r.durationMinutes * 60_000;
  }

  private days(raids: CalendarRaid[]): AgendaDay[] {
    const zone = this.viewerZone;
    const byDay = new Map<string, AgendaDay>();
    for (const raid of [...raids].sort((a, b) => a.startsAt - b.startsAt)) {
      const key = dayKey(raid.startsAt, zone);
      const day = byDay.get(key) ?? { key, label: formatDay(raid.startsAt, zone), rows: [] };
      day.rows.push(this.row(raid));
      byDay.set(key, day);
    }
    return [...byDay.values()];
  }

  private row(raid: CalendarRaid): AgendaRow {
    const zone = this.viewerZone;
    const guild = this.guildZone;
    const viewerClock = formatClock(raid.startsAt, zone);
    const guildClock = formatClock(raid.startsAt, guild);
    const guildDay = dayKey(raid.startsAt, guild) !== dayKey(raid.startsAt, zone);
    const schedule = this.schedules.find((s) => s.id === raid.scheduleId);
    const live = isLive(raid);
    const started = raid.startsAt <= this.now;
    const warnings = [
      ...overlapping(raid, this.raids).map(
        (o) => `Overlaps ${o.name} at ${formatClock(o.startsAt, zone)}`,
      ),
    ];
    const shift = live && !started ? clockShift(raid.startsAt, zone, guild) : null;
    if (shift) warnings.push(shift);
    return {
      raid,
      time: viewerClock,
      guildTime:
        guildClock === viewerClock
          ? ''
          : `${guildDay ? formatWhen(raid.startsAt, guild) : guildClock} for the guild`,
      what: `${describeWhat(raid)} · ${formatDuration(raid.durationMinutes)}`,
      source: raid.scheduleId ? (schedule?.name ?? 'Recurring') : 'One-off',
      counts: describeCounts(raid),
      posting: live && !started ? this.postingLine(raid) : '',
      href: this.raidHref ? this.raidHref.replace('{id}', encodeURIComponent(raid.id)) : '',
      warnings,
      status: STATUS_LABEL[raid.status],
      canChange: live && !started,
      canCancel: live,
      canDelete: raid.status === 'cancelled',
      canComplete: live && started,
      bot: this.botLine(raid.id),
    };
  }

  /** While Vintage hasn't posted a raid on Discord: when it will. */
  private postingLine(raid: CalendarRaid): string {
    if (raid.posted !== false) return '';
    return raid.postsAt != null && raid.postsAt > this.now
      ? `Not on Discord yet · posts ${formatWhen(raid.postsAt, this.viewerZone)}`
      : 'Not on Discord yet';
  }

  private botLine(eventId: string): BotLine | null {
    const raid = this.bot.find((b) => b.eventId === eventId);
    if (!raid) return null;
    return {
      done: summarizeRules(raid.done.filter((d) => d.status === 'sent').map((d) => d.rule)),
      due: summarizeRules(raid.dueNow, 'todo'),
      waiting: raid.waiting.length
        ? `${raid.waiting.length}: ${raid.waiting.map((w) => w.displayName).join(', ')}`
        : '',
      canRepost: raid.done.some((d) => d.rule === 'post' && d.status === 'sent'),
    };
  }

  /** The picked raid as a one-day agenda, so its card reads and acts like its agenda row. */
  @volatile
  get pickedDay(): AgendaDay[] {
    const raid = this.picked ? this.raids.find((r) => r.id === this.picked) : undefined;
    return raid ? this.days([raid]) : [];
  }

  show(view: 'agenda' | 'month'): void {
    this.view = view;
  }

  /** From the month: open the raid's own card above the table, with focus on it. */
  pick(id: string): void {
    this.picked = id;
    queueMicrotask(() => {
      requestAnimationFrame(() => {
        const card = this.shadowRoot?.getElementById('picked');
        card?.scrollIntoView({ block: 'nearest' });
        card?.focus();
      });
    });
  }

  closePicked(): void {
    this.picked = null;
  }

  /** Put the raid back in view: its card in the month, its row (focused) in the agenda. */
  reveal(id: string): void {
    if (this.view === 'month') {
      this.pick(id);
      return;
    }
    const ended = this.raids.find((r) => r.id === id);
    queueMicrotask(() => {
      requestAnimationFrame(() => {
        if (ended && this.endOf(ended) <= this.now) {
          const details = this.shadowRoot?.querySelector('details.earlier') as HTMLDetailsElement;
          if (details) details.open = true;
        }
        const row = this.shadowRoot?.getElementById(`raid-${id}`);
        row?.scrollIntoView({ block: 'center' });
        row?.focus();
      });
    });
  }

  openRaid(raid: CalendarRaid | null): void {
    this.pending = null;
    this.editing = { kind: 'raid', raid };
  }

  /** From a day's + in the month: a new one-off on that date, its form brought into view. */
  addOn(date: string): void {
    if (!this.canEdit) return;
    this.pending = null;
    this.editing = { kind: 'raid', raid: null, day: date };
    queueMicrotask(() => {
      requestAnimationFrame(() => {
        const form = this.shadowRoot?.querySelector('vintage-raid-form');
        form?.scrollIntoView({ block: 'nearest' });
        (form?.shadowRoot?.querySelector('input, select') as HTMLElement | null)?.focus();
      });
    });
  }

  openSchedule(schedule: CalendarSchedule | null): void {
    this.pending = null;
    this.editing = { kind: 'schedule', schedule };
  }

  closeForm(): void {
    this.editing = null;
  }

  /** Run what a form asked for; the form closes when the server agrees. */
  async save(submit: CalendarFormSubmit): Promise<ElementResult<unknown>> {
    const kind = (submit.input.kind as EventKind | undefined) ?? 'raid';
    const done: Record<CalendarFormSubmit['command'], string> = {
      'schedule-create': `Recurring event added. Its raids show here ${SCHEDULE_AHEAD_DAYS} days ahead`,
      'schedule-update': 'Recurring event saved. Raids already posted to Discord keep their time',
      'raid-create': `${KIND_LABELS[kind]} added and open for signups`,
      'raid-update': 'Raid saved. Signups and the roster came along',
    };
    const result = await this.change(
      submit.command,
      submit.input,
      done[submit.command],
      submit.command === 'schedule-create'
        ? (data) =>
            this.openRaids((data as { id?: string } | undefined)?.id, 'Recurring event added')
        : undefined,
    );
    if (result.success) this.editing = null;
    else if (submit.command === 'schedule-update' && result.error.code === 'RAIDS_OUTSIDE_DATES') {
      // Ask before cancelling raids people can see; the form stays open behind the question.
      this.pending = {
        kind: 'dates',
        submit,
        summary: `${result.error.message}. Their signups stay for history.`,
      };
      this.say('idle', '');
      Updates.enqueue(() =>
        this.shadowRoot?.querySelector<HTMLButtonElement>('.confirm button.danger')?.focus(),
      );
    }
    return result;
  }

  @command('vintage.raid-create', {
    label: 'Add a one-off event',
    description:
      'Create a one-off event, open for signups: a raid (10, 20 or 40), a dungeon (5), a ' +
      'battleground (10, 15 or 40), or another event (kind other: size 1 to 40 or null for open, ' +
      'instance optional). raid-create in the command manifest has the full rules.',
    category: 'Officers',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        instance: { type: 'string', description: 'Required except for kind other' },
        kind: { type: 'string', enum: [...EVENT_KINDS] },
        size: {
          type: ['integer', 'null'],
          minimum: 1,
          maximum: 40,
          description: 'Required except for kind other, where null is open',
        },
        difficulty: {
          type: ['string', 'null'],
          enum: ['lfr', 'normal', 'heroic', 'mythic', null],
          description: 'Retail raid difficulty (lfr, normal, heroic, mythic)',
        },
        keystoneLevel: {
          type: ['integer', 'null'],
          minimum: 2,
          maximum: 40,
          description: 'Mythic+ keystone level (+2 to +40)',
        },
        roleTargets: {
          type: ['object', 'null'],
          properties: {
            tank: { type: 'integer', minimum: 0 },
            healer: { type: 'integer', minimum: 0 },
            dps: { type: 'integer', minimum: 0 },
          },
          required: ['tank', 'healer', 'dps'],
          description: "Null uses the kind's usual comp",
        },
        startsAt: { type: 'number', description: 'Epoch ms' },
        durationMinutes: { type: 'number' },
      },
      required: ['name', 'startsAt'],
    },
  })
  async createRaid(input: unknown): Promise<ElementResult<unknown>> {
    const kind = (input as { kind?: EventKind } | null)?.kind ?? 'raid';
    return this.change(
      'raid-create',
      input,
      `${KIND_LABELS[kind] ?? 'Raid'} added and open for signups`,
    );
  }

  @command('vintage.raid-update', {
    label: 'Update a raid',
    description:
      'Update a raid after it exists: rename it, move its start time, edit notes, change its instance, resize, or change comp targets; signups and approved seats are kept.',
    category: 'Officers',
    parameters: {
      type: 'object',
      properties: {
        eventId: { type: 'string' },
        name: { type: 'string', minLength: 1, maxLength: 60 },
        startsAt: { type: 'number', description: 'Epoch ms' },
        notes: { type: ['string', 'null'] },
        instance: { type: 'string' },
        size: { type: ['integer', 'null'], minimum: 1, maximum: 40 },
        roleTargets: { type: ['object', 'null'] },
        difficulty: {
          type: ['string', 'null'],
          enum: ['lfr', 'normal', 'heroic', 'mythic', null],
        },
        keystoneLevel: { type: ['integer', 'null'], minimum: 2, maximum: 40 },
      },
      required: ['eventId'],
    },
  })
  async updateRaid(input: unknown): Promise<ElementResult<unknown>> {
    const data = input as Record<string, unknown> | null;
    if (!data || typeof data.eventId !== 'string') {
      return failure({ code: 'INVALID_PARAMETERS', message: 'Give a raid to update' });
    }
    return this.change('raid-update', data, 'Raid saved');
  }

  @command('vintage.raid-complete', {
    label: 'Mark a raid done',
    description: 'Mark a raid that has started as done; records attendance.',
    category: 'Officers',
    parameters: {
      type: 'object',
      properties: { eventId: { type: 'string' } },
      required: ['eventId'],
    },
  })
  async complete(eventId: unknown): Promise<ElementResult<unknown>> {
    if (typeof eventId !== 'string') {
      return failure({ code: 'INVALID_PARAMETERS', message: 'Give a raid to mark done' });
    }
    const name = this.raids.find((r) => r.id === eventId)?.name ?? 'The raid';
    return this.change('raid-complete', { eventId }, `${name} is done; attendance recorded`);
  }

  @command('vintage.raid-cancel', {
    label: 'Cancel a raid',
    description: 'Preview cancelling a raid; confirm to cancel it. Signups stay for history.',
    category: 'Officers',
    parameters: {
      type: 'object',
      properties: { eventId: { type: 'string' } },
      required: ['eventId'],
    },
  })
  async cancel(eventId: unknown): Promise<ElementResult<unknown>> {
    if (typeof eventId !== 'string') {
      return failure({ code: 'INVALID_PARAMETERS', message: 'Give a raid to cancel' });
    }
    return this.preview('cancel', eventId);
  }

  @command('vintage.raid-delete', {
    label: 'Delete a cancelled raid',
    description: 'Preview deleting a cancelled raid and its signups; confirm to delete it.',
    category: 'Officers',
    parameters: {
      type: 'object',
      properties: { eventId: { type: 'string' } },
      required: ['eventId'],
    },
  })
  async deleteRaid(eventId: unknown): Promise<ElementResult<unknown>> {
    if (typeof eventId !== 'string') {
      return failure({ code: 'INVALID_PARAMETERS', message: 'Give a raid to delete' });
    }
    return this.preview('delete', eventId);
  }

  /** The dialog's detail line for a raid cancel or delete preview. */
  private previewSummary(action: 'cancel' | 'delete', raid: CalendarRaid, signups: number): string {
    const when = `${formatWhen(raid.startsAt, this.viewerZone)}.`;
    if (action === 'delete') {
      const gone = signups ? ` Its ${signups} signup${signups === 1 ? '' : 's'} go with it.` : '';
      return `${when}${gone} This can’t be undone.`;
    }
    const answers = signups
      ? `${signups} ${signups === 1 ? 'person has' : 'people have'} signed up; their answers stay for history.`
      : 'Nobody has signed up yet.';
    return `${when} ${answers} A cancelled ${kindNoun(raid.kind)} can’t be reopened.`;
  }

  /** Asks `raid-cancel` or `raid-delete` for a preview and opens the confirm dialog with it. */
  private async preview(
    action: 'cancel' | 'delete',
    eventId: string,
  ): Promise<ElementResult<unknown>> {
    if (this.busy) return failure({ code: 'COMMAND_DISABLED', message: 'Busy' });
    const raid = this.raids.find((r) => r.id === eventId);
    this.busy = true;
    try {
      const raw = await getCommandClient().run<{
        preview?: { signups?: number };
        confirmToken?: string;
      }>(action === 'delete' ? 'raid-delete' : 'raid-cancel', { eventId });
      const result = toElementResult(raw);
      if (!result.success) {
        this.say('error', describeError(result));
        return result;
      }
      const token = raw.success ? raw.data?.confirmToken : undefined;
      if (!token || !raid) {
        const label = KIND_LABELS[raid?.kind ?? 'raid'];
        this.say('success', `${label} ${action === 'delete' ? 'deleted' : 'cancelled'}`);
        this.$emit('calendar-changed');
        return result;
      }
      const signups = (raw.success ? raw.data?.preview?.signups : undefined) ?? 0;
      this.editing = null;
      this.pending = {
        kind: 'raid',
        action,
        raid,
        token,
        summary: this.previewSummary(action, raid, signups),
      };
      this.say('idle', '');
      return result;
    } finally {
      this.busy = false;
      // The question takes focus once its buttons are enabled, so a keyboard or screen reader
      // user lands on it.
      if (this.pending) {
        Updates.enqueue(() =>
          this.shadowRoot?.querySelector<HTMLButtonElement>('.confirm button.danger')?.focus(),
        );
      }
    }
  }

  /** Run the confirmed cancel or delete with the preview's token. */
  async confirm(): Promise<ElementResult<unknown>> {
    if (this.busy) return failure({ code: 'COMMAND_DISABLED', message: 'Busy' });
    const pending = this.pending;
    if (!pending) return failure({ code: 'NOTHING_TO_CONFIRM', message: 'Nothing waiting' });
    if (pending.kind === 'dates') {
      this.pending = null;
      const { submit } = pending;
      return this.save({ ...submit, input: { ...submit.input, cancelOutside: true } });
    }
    this.busy = true;
    try {
      if (pending.kind === 'schedule') return await this.confirmScheduleDelete(pending);
      const deleting = pending.action === 'delete';
      const result = toElementResult(
        await getCommandClient().run(
          deleting ? 'raid-delete' : 'raid-cancel',
          { eventId: pending.raid.id },
          { confirmToken: pending.token },
        ),
      );
      this.pending = null;
      if (!result.success) {
        this.say('error', describeError(result));
        return result;
      }
      if (deleting && this.picked === pending.raid.id) this.closePicked();
      this.say('success', `${deleting ? 'Deleted' : 'Cancelled'} ${pending.raid.name}`);
      this.$emit('calendar-changed');
      return result;
    } finally {
      this.busy = false;
    }
  }

  /** `confirm()` for a schedule-delete. */
  private async confirmScheduleDelete(
    pending: Extract<Pending, { kind: 'schedule' }>,
  ): Promise<ElementResult<unknown>> {
    // The past-raids checkbox can change the input after the first preview, so get a fresh
    // token bound to the final input instead of reusing an earlier one (it won't verify).
    const input = {
      scheduleId: pending.schedule.id,
      deletePastRaids: pending.deletePastRaids,
    };
    const fresh = await getCommandClient().run<{ confirmToken?: string }>('schedule-delete', input);
    if (!fresh.success) {
      this.pending = null;
      const result = toElementResult(fresh);
      this.say('error', describeError(result));
      return result;
    }
    const result = toElementResult(
      await getCommandClient().run('schedule-delete', input, {
        confirmToken: fresh.data?.confirmToken,
      }),
    );
    this.pending = null;
    if (!result.success) {
      this.say('error', describeError(result));
      return result;
    }
    const deletedPast =
      (result.data as { deletedPastRaids?: number } | undefined)?.deletedPastRaids ?? 0;
    this.say(
      'success',
      deletedPast
        ? `Deleted ${pending.schedule.name} and ${deletedPast} past raid${deletedPast === 1 ? '' : 's'}`
        : `Deleted ${pending.schedule.name}`,
    );
    this.$emit('calendar-changed');
    return result;
  }

  keep(): void {
    const pending = this.pending;
    this.pending = null;
    if (!pending) return;
    if (pending.kind === 'dates') {
      this.say('idle', 'Nothing saved. Those raids are still on');
      return;
    }
    if (pending.kind === 'schedule') {
      this.say('idle', `Kept ${pending.schedule.name}`);
      return;
    }
    this.say('idle', `Kept ${pending.raid.name}`);
    this.reveal(pending.raid.id);
  }

  /** The pending schedule-delete dialog's "also delete its past raids" checkbox. */
  toggleDeletePastRaids(checked: boolean): void {
    if (this.pending?.kind !== 'schedule') return;
    this.pending = { ...this.pending, deletePastRaids: checked };
  }

  @command('vintage.schedule-materialize', {
    label: 'Create raids from recurring events',
    description: `Create the raids each active recurring event needs over the next ${SCHEDULE_AHEAD_DAYS} days now, instead of waiting for ${brand().assistantName}'s next pass.`,
    category: 'Officers',
  })
  async materialize(): Promise<ElementResult<unknown>> {
    if (this.busy) return failure({ code: 'COMMAND_DISABLED', message: 'Busy' });
    this.busy = true;
    try {
      const result = toElementResult(
        await getCommandClient().run<{ created: unknown[] }>('schedule-materialize', {}),
      );
      if (!result.success) {
        this.say('error', describeError(result));
        return result;
      }
      const created = (result.data as { created?: unknown[] } | undefined)?.created?.length ?? 0;
      this.say(
        'success',
        created
          ? `Created ${created} raid${created === 1 ? '' : 's'}`
          : `Every raid in the next ${SCHEDULE_AHEAD_DAYS} days already exists`,
      );
      this.$emit('calendar-changed');
      return result;
    } finally {
      this.busy = false;
    }
  }

  @command('vintage.schedule-delete', {
    label: 'Delete a recurring event',
    description:
      'Preview deleting a recurring event; confirm to delete it. Cancels its upcoming raids; ' +
      'past raids stay for history unless deletePastRaids is set.',
    category: 'Officers',
    parameters: {
      type: 'object',
      properties: {
        scheduleId: { type: 'string' },
        deletePastRaids: { type: 'boolean' },
      },
      required: ['scheduleId'],
    },
  })
  async deleteSchedule(
    scheduleId: unknown,
    deletePastRaids?: unknown,
  ): Promise<ElementResult<unknown>> {
    if (typeof scheduleId !== 'string') {
      return failure({ code: 'INVALID_PARAMETERS', message: 'Give a recurring event to delete' });
    }
    if (this.busy) return failure({ code: 'COMMAND_DISABLED', message: 'Busy' });
    const schedule = this.schedules.find((s) => s.id === scheduleId);
    this.busy = true;
    try {
      const raw = await getCommandClient().run<{
        preview?: DeletePreview;
        confirmToken?: string;
      }>('schedule-delete', { scheduleId });
      const result = toElementResult(raw);
      if (!result.success) {
        this.say('error', describeError(result));
        return result;
      }
      const token = raw.success ? raw.data?.confirmToken : undefined;
      if (!token || !schedule) {
        this.say('success', `${schedule?.name ?? 'Recurring event'} deleted`);
        this.$emit('calendar-changed');
        return result;
      }
      this.editing = null;
      this.pending = {
        kind: 'schedule',
        schedule,
        ...deletePreview(raw.success ? raw.data?.preview : undefined, this.viewerZone),
        deletePastRaids: deletePastRaids === true,
      };
      this.say('idle', '');
      return result;
    } finally {
      this.busy = false;
      if (this.pending) {
        Updates.enqueue(() =>
          this.shadowRoot?.querySelector<HTMLButtonElement>('.confirm button.danger')?.focus(),
        );
      }
    }
  }

  @command('vintage.coordinator-repost', {
    label: 'Replace a signup post',
    description: `Delete a raid’s signup post and have ${brand().assistantName} post a fresh one. Signups are kept.`,
    category: 'Officers',
    parameters: {
      type: 'object',
      properties: { eventId: { type: 'string' } },
      required: ['eventId'],
    },
  })
  async repost(eventId: unknown): Promise<ElementResult<unknown>> {
    const raid = this.bot.find((r) => r.eventId === eventId);
    if (!raid) return failure({ code: 'COMMAND_DISABLED', message: 'That raid isn’t coming up' });
    return this.change(
      'coordinator-repost',
      { eventId: raid.eventId },
      `A fresh signup post for ${raid.name} goes out on the next check. Signups are kept`,
    );
  }

  /** Runs a command; `then` can do a follow-up step and say something else on success. */
  private async change(
    name: string,
    input: unknown,
    done: string,
    then?: (data: unknown) => Promise<string | undefined>,
  ) {
    if (this.busy) return failure({ code: 'COMMAND_DISABLED', message: 'Busy' });
    this.busy = true;
    try {
      const result = toElementResult(await getCommandClient().run(name, input));
      if (!result.success) {
        this.say('error', describeError(result));
        return result;
      }
      this.say('success', (await then?.(result.data)) ?? done);
      this.$emit('calendar-changed');
      return result;
    } finally {
      this.busy = false;
    }
  }

  /**
   * Creates the raids a schedule's signup window already covers, as Discord's create does, so
   * they show without waiting for the coordinator. Undefined (keep the usual message) when there
   * were none to create.
   */
  private async openRaids(scheduleId: string | undefined, lead: string) {
    if (!scheduleId) return undefined;
    const raw = await getCommandClient().run<{ created?: unknown[] }>('schedule-materialize', {
      scheduleId,
    });
    const n = raw.success ? (raw.data?.created?.length ?? 0) : 0;
    return n ? `${lead} with ${n} raid${n === 1 ? '' : 's'} on the calendar` : undefined;
  }

  private say(kind: 'idle' | 'error' | 'success', text: string): void {
    this.statusKind = kind;
    this.statusText = text;
  }
}

if (!customElements.get('vintage-calendar-desk')) {
  await VintageCalendarDesk.define({
    name: 'vintage-calendar-desk',
    template,
    styles: [deskStyles, styles],
  });
}
