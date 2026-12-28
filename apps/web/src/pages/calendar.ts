import '@vintage/ui-kit/elements/calendar-desk';
import '@vintage/ui-kit/elements/sign-in-card';
import { css, FASTElement, html, observable, when } from '@lushly-dev/fast-element';
import { getCommandClient } from '@vintage/ui-kit/client';
import type { CalendarRaid } from '@vintage/ui-kit/elements/calendar-shared';
import { calendarRaid, monthWindow, type RaidListRow } from '../calendar';
import { preferredTimeZone } from '../dates';
import { canSignIn, currentSession } from '../session';
import { canViewRaids } from '../view';
import { pageStyles } from './page-styles';

/** Every status, so the month shows what ran and what was called off, not just what's open. */
const STATUSES = ['open', 'locked', 'cancelled', 'completed'] as const;

/** `YYYY-MM` for `ms` in `timeZone` (the browser's when undefined). */
export function monthOf(ms: number, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    ...(timeZone ? { timeZone } : {}),
  }).formatToParts(ms);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}`;
}

const template = html<Page>`
  <div class="page">
    ${when(
      (x) => !x.allowed,
      html<Page>`
        <h1>Calendar</h1>
        <vintage-sign-in-card heading="The calendar is for the guild" ?available="${() => canSignIn()}">
          Sign in with Discord to see every raid coming up, including the ones not posted on Discord yet.
        </vintage-sign-in-card>
      `,
    )}
    ${when(
      (x) => x.allowed,
      html<Page>`
        <vintage-calendar-desk
          time-zone="${() => preferredTimeZone() ?? ''}"
          raid-href="/raids/{id}"
          hide-schedules
          ?loading="${(x) => !x.loaded}"
          error="${(x) => x.error}"
          :raids="${(x) => x.raids}"
          @month-changed="${(x, c) => x.showMonth((c.event as CustomEvent<{ month: string }>).detail.month)}"
        ></vintage-calendar-desk>
      `,
    )}
  </div>
`;

const styles = css`
  vintage-calendar-desk {
    display: block;
  }
`;

/**
 * The calendar for raiders and members (#451): the officers' Calendar desk, read-only, over
 * `raid-list` for the month in view. Each raid links to its raid page, where people answer, and
 * a raid Vintage hasn't posted on Discord yet says when it will. Friends see open raids only,
 * as `raid-list` allows; visitors get the sign-in card and no read.
 */
export class Page extends FASTElement {
  readonly allowed = canViewRaids(currentSession());
  @observable raids: CalendarRaid[] = [];
  @observable loaded = false;
  @observable error = '';
  /** `YYYY-MM` in view. */
  month = monthOf(Date.now(), preferredTimeZone());
  /** Bumped per read, so a slow earlier month never lands over a newer one. */
  private read = 0;

  connectedCallback(): void {
    super.connectedCallback();
    if (this.allowed) void this.load();
  }

  showMonth(month: string): void {
    if (!/^\d{4}-\d{2}$/.test(month) || month === this.month) return;
    this.month = month;
    void this.load();
  }

  async load(): Promise<void> {
    const read = ++this.read;
    this.loaded = false;
    try {
      const result = await getCommandClient().read<RaidListRow[]>('raid-list', {
        ...monthWindow(this.month),
        statuses: [...STATUSES],
      });
      if (read !== this.read) return;
      this.error = result.success ? '' : (result.error?.message ?? 'Could not read the calendar');
      this.raids = result.success ? (result.data ?? []).map(calendarRaid) : [];
    } catch (err) {
      if (read !== this.read) return;
      this.error =
        err instanceof Error && err.message ? err.message : 'Could not read the calendar';
      this.raids = [];
    } finally {
      if (read === this.read) this.loaded = true;
    }
  }
}

await Page.define({ name: 'vintage-calendar-page', template, styles: [pageStyles, styles] });
