import type { CommandResult } from '@vintage/guild-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetBrand, setBrand } from '../brand';
import { type CommandClient, setCommandClient } from '../client';
import { cleanup, expectSingleConfirm, mount, settle, shadowText } from '../test-helpers';
import type { VintageCalendarDesk } from './calendar-desk';
import type { VintageRaidForm, VintageScheduleForm } from './calendar-forms';
import {
  type CalendarRaid,
  type CalendarSchedule,
  describeScheduleTimings,
  formatClock,
  formatDay,
  formatShortDay,
  formatWhen,
} from './calendar-shared';
import type { CoordinatorDeskRaid } from './coordinator-desk';
import './calendar-desk';

let restore: CommandClient | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
  cleanup();
});

function useClient(run: (name: string, input: unknown, token?: string) => CommandResult) {
  const client: CommandClient = {
    // The raid and schedule forms load the raid-type dropdown (#418) on connect.
    read: vi.fn(async () => ({
      success: true,
      data: { types: [] },
    })) as unknown as CommandClient['read'],
    run: vi.fn(async (name: string, input?: unknown, options?: { confirmToken?: string }) =>
      run(name, input, options?.confirmToken),
    ) as CommandClient['run'],
  };
  restore = setCommandClient(client);
  return client;
}

/**
 * Mon 26 Oct 2026, noon UTC: London went back to GMT yesterday, New York stays on EDT until
 * Sunday, so this week's raids land an hour off for Londoners.
 */
const NOW = Date.UTC(2026, 9, 26, 12);
const HOUR = 3_600_000;

const SCHEDULE: CalendarSchedule = {
  id: 's1',
  name: 'Raid night',
  instance: "Onyxia's Lair",
  kind: 'raid',
  size: 40,
  roleTargets: null,
  recurrence: { weekdays: ['wed', 'thu'], time: '20:00', timeZone: 'America/New_York' },
  durationMinutes: 180,
  timings: { leadDays: 7, reminderHours: [72, 24], lockHours: 2 },
  notes: null,
};

const raid = (over: Partial<CalendarRaid> = {}): CalendarRaid => ({
  id: 'r1',
  scheduleId: 's1',
  name: 'Raid night',
  instance: "Onyxia's Lair",
  kind: 'raid',
  size: 40,
  startsAt: Date.UTC(2026, 10, 5, 1), // Wed 4 Nov, 20:00 New York (EST)
  durationMinutes: 180,
  status: 'open',
  notes: null,
  counts: { accepted: 12, late: 1, tentative: 3, bench: 0 },
  ...over,
});

async function desk(
  opts: {
    zone?: string;
    canEdit?: boolean;
    raids?: CalendarRaid[];
    view?: 'agenda' | 'month';
  } = {},
) {
  const el = await mount<VintageCalendarDesk>(
    `<vintage-calendar-desk time-zone="${opts.zone ?? 'America/New_York'}" view="${opts.view ?? 'agenda'}" ${opts.canEdit === false ? '' : 'can-edit'}></vintage-calendar-desk>`,
  );
  el.now = NOW;
  el.schedules = [SCHEDULE];
  el.raids = opts.raids ?? [raid()];
  await settle();
  return el;
}

const $ = <T extends Element = HTMLElement>(el: Element, s: string) =>
  el.shadowRoot?.querySelector(s) as T;
const text = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
const $$ = (el: Element, s: string) => [...(el.shadowRoot?.querySelectorAll(s) ?? [])];
const button = (el: Element, label: string) =>
  $$(el, 'button').find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;

describe("vintage-calendar-desk's guild clock", () => {
  afterEach(() => resetBrand());

  it("is the build's default zone until the guild has a schedule, then the schedule's", async () => {
    setBrand({ timeZone: 'America/Los_Angeles' });
    const el = await desk();
    el.schedules = [];
    expect(el.guildZone).toBe('America/Los_Angeles');
    el.schedules = [SCHEDULE];
    expect(el.guildZone).toBe(SCHEDULE.recurrence.timeZone);
  });
});

describe('vintage-calendar-desk end dates', () => {
  it('asks before new dates cancel raids people can see, then saves with cancelOutside', async () => {
    const client = useClient((_name, input) =>
      (input as { cancelOutside?: boolean }).cancelOutside
        ? { success: true, data: { ...SCHEDULE, cancelled: 1 } }
        : {
            success: false,
            error: {
              code: 'RAIDS_OUTSIDE_DATES',
              message:
                '1 raid of Raid night already posted or signed up for would fall outside the new dates: Raid night on 2026-11-11',
              suggestion: 'Send cancelOutside: true to cancel them',
            },
          },
    );
    const el = await desk();
    el.openSchedule(SCHEDULE);
    const submit = {
      command: 'schedule-update' as const,
      input: { scheduleId: 's1', endDate: '2026-11-05' },
    };
    const first = await el.save(submit);
    await settle();
    expect(first.success).toBe(false);
    expect(text($(el, '.confirm'))).toBe(
      'Cancel the raids outside the new dates? 1 raid of Raid night already posted or signed up for would fall outside the new dates: Raid night on 2026-11-11. Their signups stay for history. Cancel them and save Keep it',
    );
    expect(el.editing?.kind).toBe('schedule');

    button(el, 'Cancel them and save')?.click();
    await settle();
    await settle();
    expect(client.run).toHaveBeenLastCalledWith('schedule-update', {
      scheduleId: 's1',
      endDate: '2026-11-05',
      cancelOutside: true,
    });
    expect(el.pending).toBeNull();
    expect(el.editing).toBeNull();
  });

  it('saves nothing when the officer keeps the raids', async () => {
    const client = useClient(() => ({
      success: false,
      error: { code: 'RAIDS_OUTSIDE_DATES', message: '1 raid would fall outside the new dates' },
    }));
    const el = await desk();
    await el.save({
      command: 'schedule-update',
      input: { scheduleId: 's1', endDate: '2026-11-05' },
    });
    await settle();
    button(el, 'Keep it')?.click();
    await settle();
    expect(el.pending).toBeNull();
    expect(client.run).toHaveBeenCalledTimes(1);
    expect(text($(el, '.status'))).toBe('Nothing saved. Those raids are still on');
  });
});

describe('vintage-calendar-desk agenda', () => {
  it('lists raids by day with their counts and where they come from', async () => {
    const el = await desk();
    expect($(el, 'h2').textContent).toBe('1 raid coming up');
    expect($(el, '.day h4').textContent).toMatch(/Wednesday, November 4/);
    const row = text($(el, '.raid'));
    expect(row).toContain('8:00 PM');
    expect(row).toContain('40-player Onyxia');
    expect(row).toContain('Raid night');
    expect(row).toContain('13 of 40 going · 3 tentative');
    expect(row).not.toContain('for the guild');
  });

  it('shows the guild’s clock beside the viewer’s, and the week the clocks disagree', async () => {
    const thisWeek = raid({ id: 'r0', startsAt: Date.UTC(2026, 9, 29, 0) }); // Wed 28 Oct, 20:00 EDT
    const el = await desk({ zone: 'Europe/London', raids: [thisWeek, raid()] });
    const [first, second] = $$(el, '.raid').map((r) => text(r));
    expect(first).toMatch(/12:00 AM GMT/);
    expect(first).toMatch(/Wed, Oct 28, 8:00 PM EDT for the guild/);
    expect(first).toContain('An hour earlier than usual for you');
    expect(second).toMatch(/1:00 AM GMT/);
    expect(second).not.toContain('than usual');
  });

  it('flags live raids that overlap', async () => {
    const el = await desk({
      raids: [
        raid(),
        raid({ id: 'r2', name: 'Alt run', scheduleId: null, startsAt: raid().startsAt + HOUR }),
      ],
    });
    const rows = $$(el, '.raid').map((r) => text(r));
    expect(rows[0]).toContain('Overlaps Alt run');
    expect(rows[1]).toContain('One-off');
  });

  it('folds raids that have ended into Earlier', async () => {
    const past = raid({ id: 'old', status: 'completed', startsAt: NOW - 30 * HOUR });
    const el = await desk({ raids: [past, raid()] });
    expect(text($(el, '.earlier summary'))).toBe('Earlier (1)');
    expect($$(el, '.agenda > .day')).toHaveLength(1);
  });

  it('offers move and cancel before the pull, and mark done once it starts', async () => {
    const started = raid({ id: 'now', startsAt: NOW - HOUR, name: 'Tonight' });
    const el = await desk({ raids: [started, raid()] });
    const [tonight, later] = $$(el, '.raid');
    const labels = (row: Element | undefined) =>
      [...(row?.querySelectorAll('button') ?? [])].map((b) => b.textContent?.trim());
    expect(labels(tonight)).toEqual(['Mark done', 'Cancel']);
    expect(labels(later)).toEqual(['Edit', 'Cancel']);
  });

  it('is read-only without can-edit', async () => {
    const el = await desk({ canEdit: false });
    expect($$(el, '.raid button')).toHaveLength(0);
    expect(button(el, 'Add a one-off raid')).toBeUndefined();
    expect(shadowText(el)).toContain('Raid leaders and officers change the calendar');
  });

  it('links each raid to its page with raid-href, and leaves names plain without it', async () => {
    const el = await desk({ canEdit: false });
    expect($(el, '#raid-r1 a')).toBeNull();
    el.raidHref = '/raids/{id}';
    await settle();
    expect($(el, '#raid-r1 strong a')?.getAttribute('href')).toBe('/raids/r1');
  });

  it('marks a raid Vintage hasn’t posted yet with when it posts', async () => {
    const postsAt = Date.UTC(2026, 9, 29, 0); // Wed 28 Oct, 20:00 New York (EDT)
    const el = await desk({
      canEdit: false,
      raids: [
        raid({ id: 'r1', posted: false, postsAt }),
        raid({ id: 'r2', startsAt: Date.UTC(2026, 10, 6, 1), posted: true, postsAt: NOW - 1 }),
      ],
    });
    const marker = text($(el, '#raid-r1 .badge.unposted'));
    expect(marker).toContain('Not on Discord yet');
    expect(marker).toContain('Wed, Oct 28');
    expect($(el, '#raid-r2 .badge.unposted')).toBeNull();
  });

  it('leaves Recurring Events off with hide-schedules', async () => {
    const el = await desk({ canEdit: false });
    expect($(el, '.schedules')).toBeTruthy();
    el.hideSchedules = true;
    await settle();
    expect($(el, '.schedules')).toBeNull();
    expect(shadowText(el)).not.toContain('Raid leaders and officers change the calendar');
  });

  it('opens on the month, and switches to the agenda and back', async () => {
    const el = await mount<VintageCalendarDesk>(
      '<vintage-calendar-desk can-edit></vintage-calendar-desk>',
    );
    el.now = NOW;
    el.raids = [raid()];
    await settle();
    expect(el.view).toBe('month');
    expect($(el, 'vintage-raid-month')).toBeTruthy();
    expect($$(el, '.views button').map(text)).toEqual(['Month', 'Agenda']);
    expect(button(el, 'Month')?.getAttribute('aria-pressed')).toBe('true');
    button(el, 'Agenda')?.click();
    await settle();
    expect($(el, 'vintage-raid-month')).toBeNull();
    expect($(el, '#raid-r1')).toBeTruthy();
    button(el, 'Month')?.click();
    await settle();
    expect($(el, 'vintage-raid-month')).toBeTruthy();
  });

  it('adds a one-off on the day whose + was pressed', async () => {
    useClient(() => ({ success: true, data: {} }));
    const el = await desk({ view: 'month' });
    const month = $(el, 'vintage-raid-month');
    // From today on (Mon 26 Oct in New York); none before it.
    expect(month.getAttribute('add-from')).toBe('2026-10-26');
    expect(month.shadowRoot?.querySelector('[data-add="2026-10-25"]')).toBeNull();
    month.shadowRoot?.querySelector<HTMLElement>('[data-add="2026-10-30"]')?.click();
    await settle();
    const form = $<VintageRaidForm>(el, 'vintage-raid-form');
    expect(form.raid).toBeNull();
    expect(form.date).toBe('2026-10-30');
    expect(form.shadowRoot?.querySelector<HTMLInputElement>('#date')?.value).toBe('2026-10-30');
    // Another day's + moves the open form to that date.
    month.shadowRoot?.querySelector<HTMLElement>('[data-add="2026-10-31"]')?.click();
    await settle();
    expect(form.date).toBe('2026-10-31');
  });

  it('shows no + to anyone who can’t change the calendar', async () => {
    const el = await desk({ view: 'month', canEdit: false });
    const month = $(el, 'vintage-raid-month');
    expect(month.getAttribute('add-from')).toBe('');
    expect(month.shadowRoot?.querySelectorAll('.add')).toHaveLength(0);
  });

  it('opens a card for a raid chosen in the month, with its buttons, until Close', async () => {
    const el = await desk({ view: 'month' });
    const month = $(el, 'vintage-raid-month');
    expect($(el, '.picked')).toBeNull();
    month.shadowRoot?.querySelector<HTMLElement>('[aria-label="Next month"]')?.click();
    await settle();
    month.shadowRoot?.querySelector<HTMLElement>('[data-raid="r1"]')?.click();
    await settle();
    expect(el.view).toBe('month');
    const card = $(el, '.picked');
    expect(card?.querySelectorAll('.raid')).toHaveLength(1);
    expect(text(card?.querySelector('h4'))).toMatch(/Wednesday, November 4/);
    expect(text(card?.querySelector('.raid'))).toContain('40-player Onyxia');
    const labels = [...(card?.querySelectorAll('button') ?? [])].map(text);
    expect(labels).toEqual(expect.arrayContaining(['Edit', 'Cancel', 'Close']));
    [...(card?.querySelectorAll('button') ?? [])].find((b) => text(b) === 'Edit')?.click();
    await settle();
    expect($(el, 'vintage-raid-form')).toBeTruthy();
    [...(card?.querySelectorAll('button') ?? [])].find((b) => text(b) === 'Close')?.click();
    await settle();
    expect($(el, '.picked')).toBeNull();
    expect($(el, 'vintage-raid-month')).toBeTruthy();
  });

  it('says what to do when nothing is coming up', async () => {
    const el = await desk({ raids: [] });
    expect($(el, 'h2').textContent).toBe('No raids coming up');
    expect(text($(el, '.agenda'))).toContain('No raids in the next 90 days.');
  });
});

describe('vintage-calendar-desk with Vintage’s progress', () => {
  const bot = (over: Partial<CoordinatorDeskRaid> = {}): CoordinatorDeskRaid => ({
    eventId: 'r1',
    name: 'Raid night',
    startsAt: Date.UTC(2026, 10, 5, 1),
    status: 'open',
    done: [
      { rule: 'post', status: 'sent', at: 1 },
      { rule: 'dm-24h', status: 'sent', at: 2 },
      { rule: 'dm-24h', status: 'sent', at: 3 },
      { rule: 'remind-72h', status: 'skipped', at: 4 },
    ],
    dueNow: ['lock'],
    waiting: [
      { memberId: 'm1', displayName: 'Aeryn' },
      { memberId: 'm2', displayName: 'Borin' },
    ],
    ...over,
  });

  it('shows what Vintage did, what is due, and who hasn’t answered on the raid’s row', async () => {
    const el = await desk({
      raids: [raid(), raid({ id: 'r2', startsAt: Date.UTC(2026, 10, 6, 1) })],
    });
    el.bot = [bot()];
    await settle();
    const [first, second] = $$(el, '.raid');
    expect(text(first?.querySelector('dl.bot'))).toBe(
      'Vintage did Posted the signups, Sent reminder DMs ×2 (24 hours before) Due now Lock the roster Hasn’t answered 2: Aeryn, Borin',
    );
    expect(second?.querySelector('dl.bot')).toBeNull();
    el.bot = [bot({ done: [], dueNow: [], waiting: [] })];
    await settle();
    expect(text($(el, 'dl.bot'))).toBe('Vintage did Nothing yet Hasn’t answered Nobody');
  });

  it('replaces a signup post only once Vintage has posted one', async () => {
    const client = useClient(() => ({ success: true }));
    const el = await desk({
      raids: [raid(), raid({ id: 'r2', startsAt: Date.UTC(2026, 10, 6, 1) })],
    });
    el.bot = [bot(), bot({ eventId: 'r2', done: [] })];
    await settle();
    const replace = $$(el, 'button').filter(
      (b) => b.textContent?.trim() === 'Replace the signup post',
    ) as HTMLButtonElement[];
    expect(replace.map((b) => b.disabled)).toEqual([false, true]);
    const changed = vi.fn();
    el.addEventListener('calendar-changed', changed);
    replace[0]?.click();
    await vi.waitFor(() =>
      expect(client.run).toHaveBeenCalledWith('coordinator-repost', { eventId: 'r1' }),
    );
    await settle();
    expect(text($(el, '.status'))).toBe(
      'A fresh signup post for Raid night goes out on the next check. Signups are kept',
    );
    expect(changed).toHaveBeenCalled();
  });

  it('leaves the button off without can-edit', async () => {
    const el = await desk({ canEdit: false });
    el.bot = [bot()];
    await settle();
    expect($(el, 'dl.bot')).toBeTruthy();
    expect(button(el, 'Replace the signup post')).toBeUndefined();
  });
});

describe('vintage-calendar-desk actions', () => {
  it('sends only one confirmation while the first is in flight', async () => {
    const client = useClient(() => ({ success: true, data: { confirmToken: 'tok', preview: {} } }));
    const el = await desk();
    await el.cancel('r1');
    await expectSingleConfirm(client, () => el.confirm());
  });

  it('previews a cancel, then cancels with the token', async () => {
    const client = useClient((_name, _input, token) =>
      token
        ? { success: true, data: { cancelled: {} } }
        : { success: true, data: { preview: { signups: 16 }, confirmToken: 't1' } },
    );
    const el = await desk();
    const changed = vi.fn();
    el.addEventListener('calendar-changed', changed);
    ($(el, '.raid') as HTMLElement).querySelector<HTMLButtonElement>('button:last-child')?.click();
    await vi.waitFor(() => expect($(el, '.confirm')).toBeTruthy());
    expect(text($(el, '.confirm'))).toContain('16 people have signed up');
    await settle();
    expect(el.shadowRoot?.activeElement?.textContent?.trim()).toBe('Cancel the raid');
    expect(changed).not.toHaveBeenCalled();
    button(el, 'Cancel the raid')?.click();
    await vi.waitFor(() => expect(changed).toHaveBeenCalled());
    expect(client.run).toHaveBeenLastCalledWith(
      'raid-cancel',
      { eventId: 'r1' },
      { confirmToken: 't1' },
    );
    await settle();
    expect(text($(el, '.status'))).toBe('Cancelled Raid night');
  });

  it('keeps the raid when the officer backs out', async () => {
    const client = useClient(() => ({
      success: true,
      data: { preview: { signups: 0 }, confirmToken: 't' },
    }));
    const el = await desk();
    await el.cancel('r1');
    await settle();
    expect(text($(el, '.confirm'))).toContain('Nobody has signed up yet');
    button(el, 'Keep it')?.click();
    await settle();
    expect($(el, '.confirm')).toBeNull();
    expect(client.run).toHaveBeenCalledTimes(1);
  });

  it('deletes a cancelled raid from its trash button in the month, through the confirm', async () => {
    const client = useClient((_name, _input, token) =>
      token
        ? { success: true, data: { deleted: {}, signups: 3 } }
        : { success: true, data: { preview: { signups: 3 }, confirmToken: 't1' } },
    );
    const gone = raid({ id: 'r2', status: 'cancelled', startsAt: Date.UTC(2026, 10, 6, 1) });
    const el = await desk({ view: 'month', raids: [raid(), gone] });
    const month = $(el, 'vintage-raid-month') as HTMLElement;
    month.shadowRoot?.querySelector<HTMLElement>('[aria-label="Next month"]')?.click();
    await settle();
    expect(month.shadowRoot?.querySelectorAll('.delete')).toHaveLength(1);
    const changed = vi.fn();
    el.addEventListener('calendar-changed', changed);
    month.shadowRoot?.querySelector<HTMLButtonElement>('[data-delete="r2"]')?.click();
    await vi.waitFor(() => expect($(el, '.confirm')).toBeTruthy());
    expect(client.run).toHaveBeenCalledWith('raid-delete', { eventId: 'r2' });
    expect(text($(el, '#cal-confirm'))).toBe('Delete Raid night?');
    expect(text($(el, '.confirm'))).toContain('Its 3 signups go with it. This can’t be undone.');
    await settle();
    expect(el.shadowRoot?.activeElement?.textContent?.trim()).toBe('Delete the raid');
    button(el, 'Delete the raid')?.click();
    await vi.waitFor(() => expect(changed).toHaveBeenCalled());
    expect(client.run).toHaveBeenLastCalledWith(
      'raid-delete',
      { eventId: 'r2' },
      { confirmToken: 't1' },
    );
    await settle();
    expect(text($(el, '.status'))).toBe('Deleted Raid night');
  });

  it('shows no trash buttons without can-edit, and says why a fresh cancel waits', async () => {
    const gone = raid({ id: 'r2', status: 'cancelled', startsAt: Date.UTC(2026, 10, 6, 1) });
    const readOnly = await desk({ view: 'month', canEdit: false, raids: [gone] });
    const month = $(readOnly, 'vintage-raid-month') as HTMLElement;
    month.shadowRoot?.querySelector<HTMLElement>('[aria-label="Next month"]')?.click();
    await settle();
    expect(month.shadowRoot?.querySelector('[data-raid="r2"]')).toBeTruthy();
    expect(month.shadowRoot?.querySelectorAll('.delete')).toHaveLength(0);

    useClient(() => ({
      success: false,
      error: {
        code: 'RAID_JUST_CANCELLED',
        message: 'This raid was cancelled a moment ago',
        suggestion: 'Try again in 10 minutes, once Discord shows it as cancelled',
      },
    }));
    const el = await desk({ view: 'month', raids: [gone] });
    await el.deleteRaid('r2');
    await settle();
    expect($(el, '.confirm')).toBeNull();
    expect(text($(el, '.error'))).toContain('This raid was cancelled a moment ago');
  });

  it('previews a schedule delete, then deletes with the token', async () => {
    const client = useClient((_name, _input, token) =>
      token
        ? { success: true, data: { deleted: { name: 'Raid night' }, cancelled: 2 } }
        : {
            success: true,
            data: {
              preview: {
                raids: 2,
                willCancel: [
                  { id: 'r1', name: 'Raid night', startsAt: Date.UTC(2026, 10, 11, 1) },
                  { id: 'r2', name: 'Alt night', startsAt: Date.UTC(2026, 10, 13, 1) },
                ],
                willRemove: [
                  { startsAt: Date.UTC(2026, 10, 18, 1) },
                  { startsAt: Date.UTC(2026, 10, 25, 1) },
                  { startsAt: Date.UTC(2026, 11, 2, 1) },
                ],
              },
              confirmToken: 't1',
            },
          },
    );
    const el = await desk();
    const changed = vi.fn();
    el.addEventListener('calendar-changed', changed);
    button(el, 'Delete')?.click();
    await vi.waitFor(() => expect($(el, '.confirm')).toBeTruthy());
    expect(text($(el, '.confirm'))).toContain('This cancels 2 upcoming raids.');
    expect(text($(el, '#cal-confirm-also'))).toMatch(
      /^3 later nights not on Discord yet will be removed, from .*Nov 1[78] to .*Dec [12]\. You can’t undo this\.$/,
    );
    const named = [...(el.shadowRoot?.querySelectorAll('.confirm li') ?? [])].map(text);
    expect(named).toHaveLength(2);
    expect(named[0]).toMatch(/^Raid night on .*Nov 1[01]/);
    expect(named[1]).toMatch(/^Alt night on .*Nov 1[23]/);
    await settle();
    expect(el.shadowRoot?.activeElement?.textContent?.trim()).toBe('Delete the recurring event');
    expect(changed).not.toHaveBeenCalled();
    button(el, 'Delete the recurring event')?.click();
    await vi.waitFor(() => expect(changed).toHaveBeenCalled());
    expect(client.run).toHaveBeenLastCalledWith(
      'schedule-delete',
      { scheduleId: 's1', deletePastRaids: false },
      { confirmToken: 't1' },
    );
    await settle();
    expect(text($(el, '.status'))).toBe('Deleted Raid night');
  });

  it('offers to also delete past raids, and reports how many it deleted', async () => {
    let previews = 0;
    const client = useClient((_name, _input, token) =>
      token
        ? {
            success: true,
            data: { deleted: { name: 'Raid night' }, cancelled: 1, deletedPastRaids: 3 },
          }
        : {
            success: true,
            data: {
              preview: {
                raids: 1,
                willCancel: [{ id: 'r1', name: 'Raid night', startsAt: Date.UTC(2026, 10, 11, 1) }],
                pastRaids: 3,
              },
              confirmToken: `t${++previews}`,
            },
          },
    );
    const el = await desk();
    button(el, 'Delete')?.click();
    await vi.waitFor(() => expect($(el, '.confirm')).toBeTruthy());
    expect(text($(el, '.confirm'))).toMatch(/This cancels Raid night on .*Nov 1[01]/);
    expect($(el, '.confirm li')).toBeNull();
    expect(text($(el, '.confirm'))).toContain('It has 3 past raids, kept for history');
    const checkbox = $<HTMLInputElement>(el, '.past-raids-toggle input');
    expect(checkbox).toBeTruthy();
    checkbox.click();
    await settle();
    expect(text($(el, '.confirm'))).toContain('3 past raids will be deleted too');
    button(el, 'Delete the recurring event')?.click();
    await vi.waitFor(() => expect(text($(el, '.status'))).toContain('Deleted'));
    expect(client.run).toHaveBeenNthCalledWith(2, 'schedule-delete', {
      scheduleId: 's1',
      deletePastRaids: true,
    });
    expect(client.run).toHaveBeenLastCalledWith(
      'schedule-delete',
      { scheduleId: 's1', deletePastRaids: true },
      { confirmToken: 't2' },
    );
    expect(text($(el, '.status'))).toBe('Deleted Raid night and 3 past raids');
  });

  it('names the nights a schedule delete removes when it cancels none', async () => {
    useClient(() => ({
      success: true,
      data: {
        preview: {
          raids: 0,
          willCancel: [],
          willRemove: [{ startsAt: Date.UTC(2026, 10, 18, 1) }],
        },
        confirmToken: 't',
      },
    }));
    const el = await desk();
    await el.deleteSchedule('s1');
    await settle();
    expect(text($(el, '#cal-confirm-detail'))).toMatch(
      /^1 upcoming night not on Discord yet will be removed, on .*Nov 1[78]\. You can’t undo this\.$/,
    );
  });

  it('keeps the schedule when the officer backs out', async () => {
    const client = useClient(() => ({
      success: true,
      data: { preview: { raids: 0 }, confirmToken: 't' },
    }));
    const el = await desk();
    await el.deleteSchedule('s1');
    await settle();
    expect(text($(el, '.confirm'))).toContain('It has no upcoming raids');
    button(el, 'Keep it')?.click();
    await settle();
    expect($(el, '.confirm')).toBeNull();
    expect(client.run).toHaveBeenCalledTimes(1);
  });

  it('creates raids now and says how many', async () => {
    useClient(() => ({ success: true, data: { created: [{}, {}] } }));
    const el = await desk();
    button(el, 'Create raids now')?.click();
    await vi.waitFor(() => expect(text($(el, '.status'))).toBe('Created 2 raids'));
  });

  it('opens a new recurring event’s raids before the calendar reloads', async () => {
    const client = useClient((name) =>
      name === 'schedule-create'
        ? { success: true, data: { id: 's2', name: 'Wednesday Raid Night' } }
        : { success: true, data: { created: [{}] } },
    );
    const el = await desk();
    const changed = vi.fn(() =>
      expect(client.run).toHaveBeenLastCalledWith('schedule-materialize', { scheduleId: 's2' }),
    );
    el.addEventListener('calendar-changed', changed);
    await el.save({ command: 'schedule-create', input: { name: 'Wednesday Raid Night' } });
    expect(changed).toHaveBeenCalledTimes(1);
    await settle();
    expect(text($(el, '.status'))).toBe('Recurring event added with 1 raid on the calendar');
  });

  it('keeps the usual message when the signup window has no raids yet', async () => {
    useClient((name) =>
      name === 'schedule-create'
        ? { success: true, data: { id: 's2' } }
        : { success: true, data: { created: [] } },
    );
    const el = await desk();
    await el.save({ command: 'schedule-create', input: { name: 'Raid night' } });
    await settle();
    expect(text($(el, '.status'))).toBe('Recurring event added. Its raids show here 90 days ahead');
  });

  it('shows the server’s refusal with what to do', async () => {
    useClient(() => ({
      success: false,
      error: {
        code: 'RAID_NOT_STARTED',
        message: 'Raid night hasn’t started yet',
        suggestion: 'Complete it after the raid',
      },
    }));
    const el = await desk();
    await el.complete('r1');
    await settle();
    expect(text($(el, '.status.error'))).toBe(
      'Raid night hasn’t started yet. Complete it after the raid.',
    );
  });

  it('runs a moved raid through raid-update and closes the form', async () => {
    const client = useClient(() => ({ success: true, data: {} }));
    const el = await desk();
    button(el, 'Edit')?.click();
    await settle();
    const form = $<VintageRaidForm>(el, 'vintage-raid-form');
    expect(form.date).toBe('2026-11-04');
    expect(form.zone).toBe('America/New_York');
    form.time = '21:00';
    form.shadowRoot?.querySelector('form')?.requestSubmit();
    await vi.waitFor(() =>
      expect(client.run).toHaveBeenCalledWith('raid-update', {
        eventId: 'r1',
        startsAt: Date.UTC(2026, 10, 5, 2),
      }),
    );
    await settle();
    expect($(el, 'vintage-raid-form')).toBeNull();
  });

  it("edits a raid's notes, size, and comp targets through raid-update, sending only what changed", async () => {
    const el = await desk({ raids: [raid({ notes: 'Flasks.', size: 40, roleTargets: null })] });
    button(el, 'Edit')?.click();
    await settle();
    const form = $<VintageRaidForm>(el, 'vintage-raid-form');
    const submitted = vi.fn();
    form.addEventListener('form-submit', (e) => submitted((e as CustomEvent).detail));
    const box = form.shadowRoot?.querySelector<HTMLTextAreaElement>('textarea#notes');
    expect(box?.value).toBe('Flasks.');
    expect(box?.maxLength).toBe(500);
    // Kind is fixed on edit; for a raid, size comes from the raid-type dropdown (#418), not a
    // manual select, but setSize() still works underneath it.
    expect(form.shadowRoot?.querySelector('select#kind')).toBeNull();
    expect(form.shadowRoot?.querySelector('select#size')).toBeNull();
    expect(form.shadowRoot?.querySelector('vintage-raid-type-select')).not.toBeNull();
    const send = () => form.shadowRoot?.querySelector('form')?.requestSubmit();
    send();
    expect(submitted).not.toHaveBeenCalled();
    expect(form.problem).toBe('Nothing changed.');
    box!.value = '  Flasks and fire resist.\n\nOn at 7:45.  ';
    box!.dispatchEvent(new Event('input'));
    send();
    expect(submitted).toHaveBeenLastCalledWith({
      command: 'raid-update',
      input: { eventId: 'r1', notes: 'Flasks and fire resist.\n\nOn at 7:45.' },
    });
    // An emptied box clears them.
    form.notes = ' ';
    send();
    expect(submitted).toHaveBeenLastCalledWith({
      command: 'raid-update',
      input: { eventId: 'r1', notes: null },
    });
    // Changing size and comp sends size + roleTargets.
    form.notes = 'Flasks.';
    form.setSize(20);
    form.setCount('tanks', 2);
    form.setCount('healers', 6);
    form.setSplitCount('melee', 6);
    form.setSplitCount('ranged', 6);
    send();
    expect(submitted).toHaveBeenLastCalledWith({
      command: 'raid-update',
      input: {
        eventId: 'r1',
        size: 20,
        roleTargets: { tank: 2, healer: 6, melee: 6, ranged: 6 },
      },
    });
  });

  it("edits a dungeon's instance through raid-update, and refuses to clear it", async () => {
    const el = await desk({
      raids: [raid({ kind: 'dungeon', size: 5, instance: "Onyxia's Lair" })],
    });
    button(el, 'Edit')?.click();
    await settle();
    const form = $<VintageRaidForm>(el, 'vintage-raid-form');
    const submitted = vi.fn();
    form.addEventListener('form-submit', (e) => submitted((e as CustomEvent).detail));
    const box = form.shadowRoot?.querySelector<HTMLInputElement>('input#instance');
    expect(box?.value).toBe("Onyxia's Lair");
    const send = () => form.shadowRoot?.querySelector('form')?.requestSubmit();

    box!.value = 'Blackwing Lair';
    box!.dispatchEvent(new Event('input'));
    send();
    expect(submitted).toHaveBeenLastCalledWith({
      command: 'raid-update',
      input: { eventId: 'r1', instance: 'Blackwing Lair' },
    });

    box!.value = '';
    box!.dispatchEvent(new Event('input'));
    send();
    expect(form.problem).toBe('Say which instance it runs.');
  });

  it('renames a raid through raid-update, and refuses a blank name', async () => {
    const el = await desk();
    button(el, 'Edit')?.click();
    await settle();
    const form = $<VintageRaidForm>(el, 'vintage-raid-form');
    const submitted = vi.fn();
    form.addEventListener('form-submit', (e) => submitted((e as CustomEvent).detail));
    const box = form.shadowRoot?.querySelector<HTMLInputElement>('input#name');
    expect(box?.value).toBe('Raid night');
    const send = () => form.shadowRoot?.querySelector('form')?.requestSubmit();

    box!.value = '  Ony and pizza  ';
    box!.dispatchEvent(new Event('input'));
    send();
    expect(submitted).toHaveBeenLastCalledWith({
      command: 'raid-update',
      input: { eventId: 'r1', name: 'Ony and pizza' },
    });

    box!.value = ' ';
    box!.dispatchEvent(new Event('input'));
    send();
    expect(form.problem).toBe('Give the raid a name.');
    expect(submitted).toHaveBeenCalledTimes(1);
  });
});

describe('vintage-schedule-form', () => {
  async function form(schedule: CalendarSchedule | null) {
    const el = await desk();
    el.openSchedule(schedule);
    await settle();
    const f = $<VintageScheduleForm>(el, 'vintage-schedule-form');
    const submitted = vi.fn();
    f.addEventListener('form-submit', (e) => submitted((e as CustomEvent).detail));
    return { f, submitted };
  }
  const submit = (f: VintageScheduleForm) => f.shadowRoot?.querySelector('form')?.requestSubmit();

  it('starts a new schedule on Tuesday and Wednesday at 20:00 for three hours', async () => {
    const { f } = await form(null);
    expect(f.weekdays).toEqual(['tue', 'wed']);
    expect(f.time).toBe('20:00');
    expect(f.durationMinutes).toBe(180);
  });

  it('asks for a raid night before adding a schedule', async () => {
    const { f, submitted } = await form(null);
    f.name = 'Raid night';
    f.instance = 'Molten Core';
    f.toggleDay('tue', false);
    f.toggleDay('wed', false);
    submit(f);
    await settle();
    expect(submitted).not.toHaveBeenCalled();
    expect(text(f.shadowRoot?.querySelector('.status') as Element)).toBe(
      'Pick at least one raid night.',
    );
  });

  it('adds a schedule in the guild’s zone with nights in week order', async () => {
    const { f, submitted } = await form(null);
    expect(f.zone).toBe('America/New_York');
    f.name = 'Raid night';
    f.instance = 'Molten Core';
    f.toggleDay('wed', false);
    f.toggleDay('thu', true);
    f.reminders = '24, 72';
    submit(f);
    expect(submitted).toHaveBeenCalledWith({
      command: 'schedule-create',
      input: {
        name: 'Raid night',
        instance: 'Molten Core',
        kind: 'raid',
        access: 'guild',
        size: 40,
        roleTargets: null,
        weekdays: ['tue', 'thu'],
        time: '20:00',
        timeZone: 'America/New_York',
        startDate: '2026-10-26',
        endDate: null,
        durationMinutes: 180,
        leadDays: 7,
        lockHours: 2,
        reminderHours: [72, 24],
        digestHours: 12,
        notes: null,
      },
    });
  });

  it('starts a new schedule today and lets the officer give it an end date', async () => {
    const { f, submitted } = await form(null);
    expect(f.startDate).toBe('2026-10-26');
    expect(f.endsNever).toBe(true);
    f.name = 'Raid night';
    f.instance = 'Molten Core';
    f.setEndsNever(false);
    expect(f.endDate).toBe('2026-10-26'); // Filled in from the start date.
    f.set('endDate', '2026-12-31');
    submit(f);
    expect(submitted).toHaveBeenLastCalledWith({
      command: 'schedule-create',
      input: expect.objectContaining({ startDate: '2026-10-26', endDate: '2026-12-31' }),
    });
  });

  it('refuses an end date before the start date', async () => {
    const { f, submitted } = await form(null);
    f.name = 'Raid night';
    f.instance = 'Molten Core';
    f.set('startDate', '2026-12-01');
    f.setEndsNever(false);
    f.set('endDate', '2026-11-01');
    submit(f);
    expect(f.problem).toBe('The end date is before the start date.');
    expect(submitted).not.toHaveBeenCalled();
  });

  it('edits a schedule to add an end date, and only that', async () => {
    const { f, submitted } = await form(SCHEDULE);
    expect(f.endsNever).toBe(true);
    f.setEndsNever(false);
    f.set('endDate', '2026-12-31');
    submit(f);
    expect(submitted).toHaveBeenCalledWith({
      command: 'schedule-update',
      input: { scheduleId: 's1', endDate: '2026-12-31' },
    });
  });

  it('edits a schedule back to running indefinitely', async () => {
    const { f, submitted } = await form({
      ...SCHEDULE,
      recurrence: { ...SCHEDULE.recurrence, endDate: '2026-12-31' },
    });
    expect(f.endsNever).toBe(false);
    expect(f.endDate).toBe('2026-12-31');
    f.setEndsNever(true);
    submit(f);
    expect(submitted).toHaveBeenCalledWith({
      command: 'schedule-update',
      input: { scheduleId: 's1', endDate: null },
    });
  });

  it('says when the roster goes to the leads in the schedule summary', () => {
    expect(describeScheduleTimings(SCHEDULE)).toBe(
      'Signups post 7 days ahead; reminders at 72h and 24h; roster to leads at 12h, due at 2h',
    );
    expect(
      describeScheduleTimings({ ...SCHEDULE, timings: { ...SCHEDULE.timings, digestHours: 6 } }),
    ).toContain('roster to leads at 6h');
  });

  it('edits when the roster goes to the leads, and only that', async () => {
    const { f, submitted } = await form(SCHEDULE);
    expect(f.shadowRoot?.querySelector<HTMLInputElement>('input#roster')?.value).toBe('12');
    f.digestHours = 8;
    submit(f);
    expect(submitted).toHaveBeenCalledWith({
      command: 'schedule-update',
      input: { scheduleId: 's1', digestHours: 8 },
    });
  });

  it('asks for the roster to go to the leads before it’s due', async () => {
    const { f, submitted } = await form(SCHEDULE);
    f.lockHours = 6;
    f.digestHours = 4;
    submit(f);
    await settle();
    expect(submitted).not.toHaveBeenCalled();
    expect(text(f.shadowRoot?.querySelector('.status') as Element)).toBe(
      'Send the roster to leads at or before it’s due.',
    );
  });

  it("edits a schedule's default notes, and only those", async () => {
    const { f, submitted } = await form(SCHEDULE);
    expect(f.shadowRoot?.querySelector<HTMLTextAreaElement>('textarea#notes')?.value).toBe('');
    f.notes = 'Fire resist. On at 7:45.';
    submit(f);
    expect(submitted).toHaveBeenCalledWith({
      command: 'schedule-update',
      input: { scheduleId: 's1', notes: 'Fire resist. On at 7:45.' },
    });
  });

  it('keeps any length the schedule has', async () => {
    const { f, submitted } = await form({ ...SCHEDULE, durationMinutes: 200 });
    expect(f.shadowRoot?.querySelector<HTMLInputElement>('#duration')?.value).toBe('200');
    f.time = '19:00';
    f.shadowRoot?.querySelector('form')?.requestSubmit();
    expect(submitted).toHaveBeenCalledWith({
      command: 'schedule-update',
      input: { scheduleId: 's1', time: '19:00' },
    });
  });

  it('sends only what changed when editing', async () => {
    const { f, submitted } = await form(SCHEDULE);
    expect(f.weekdays).toEqual(['wed', 'thu']);
    submit(f);
    expect(submitted).not.toHaveBeenCalled();
    expect(f.problem).toBe('Nothing changed.');
    f.time = '19:30';
    f.lockHours = 4;
    submit(f);
    expect(submitted).toHaveBeenCalledWith({
      command: 'schedule-update',
      input: { scheduleId: 's1', time: '19:30', lockHours: 4 },
    });
  });

  it('pre-fills tanks and healers, keeps melee and ranged blank until set, and follows size', async () => {
    const { f, submitted } = await form(null);
    expect([f.tanks, f.healers, f.melee, f.ranged]).toEqual([4, 10, null, null]);
    f.setKind('dungeon');
    expect(f.size).toBe(5);
    expect([f.tanks, f.healers, f.melee, f.ranged]).toEqual([1, 1, null, null]);
    await settle();
    expect(f.shadowRoot?.querySelector<HTMLInputElement>('#melee')?.value).toBe('');
    expect(f.shadowRoot?.querySelector<HTMLInputElement>('#ranged')?.value).toBe('');
    expect(text(f.shadowRoot?.querySelector('.counts-note') as Element)).toContain(
      '5-player dungeon',
    );
    f.name = 'SM Sundays';
    f.instance = 'Scarlet Monastery';
    f.toggleDay('sun', true);
    submit(f);
    // The usual comp goes out as null, so it keeps following the kind's default.
    expect(submitted).toHaveBeenLastCalledWith({
      command: 'schedule-create',
      input: expect.objectContaining({
        kind: 'dungeon',
        access: 'guild',
        size: 5,
        roleTargets: null,
      }),
    });

    f.setKind('battleground');
    f.setSize(15);
    expect([f.tanks, f.healers, f.melee, f.ranged]).toEqual([0, 3, null, null]);
    f.setCount('healers', 4);
    f.setSplitCount('melee', 6);
    f.setSplitCount('ranged', 6);
    f.setSize(10);
    expect([f.tanks, f.healers, f.melee, f.ranged]).toEqual([0, 4, 6, 6]);
    submit(f);
    expect(f.problem).toBe('The counts add up to more than 10 players.');
    f.setSplitCount('melee', 3);
    f.setSplitCount('ranged', 3);
    submit(f);
    expect(submitted).toHaveBeenLastCalledWith({
      command: 'schedule-create',
      input: expect.objectContaining({
        kind: 'battleground',
        size: 10,
        roleTargets: { tank: 0, healer: 4, melee: 3, ranged: 3 },
      }),
    });
  });

  it('says the counts are set by hand as soon as one is typed', async () => {
    const { f } = await form(null);
    const note = () => text(f.shadowRoot?.querySelector('.counts-note') as Element);
    await settle();
    expect(note()).toBe('The usual comp for a 40-player raid.');
    f.setCount('tanks', 5);
    await settle();
    expect(note()).toContain('Counts set by hand');
  });

  it('refuses a size the kind does not allow', async () => {
    const { f, submitted } = await form(null);
    f.name = 'Fishing';
    f.instance = 'Stranglethorn';
    f.setKind('other');
    f.setSize(41);
    submit(f);
    expect(f.problem).toBe('An event is 1 to 40 players, or leave the size empty for an open one.');
    expect(submitted).not.toHaveBeenCalled();
  });

  it('edits a schedule’s kind, split/legacy counts, and Open to pugs access', async () => {
    const { f, submitted } = await form({
      ...SCHEDULE,
      kind: 'dungeon',
      size: 5,
      roleTargets: { tank: 1, healer: 2, dps: 2 },
    });
    expect(f.kind).toBe('dungeon');
    // Legacy DPS-only targets keep melee and ranged blank until the officer sets them.
    expect([f.tanks, f.healers, f.melee, f.ranged]).toEqual([1, 2, null, null]);
    // Saving with only access changed preserves the legacy roleTargets without sending it.
    f.setAccess(true);
    submit(f);
    expect(submitted).toHaveBeenLastCalledWith({
      command: 'schedule-update',
      input: { scheduleId: 's1', access: 'open' },
    });
    f.setAccess(false);
    f.setCount('healers', 1);
    submit(f);
    // Back to the dungeon's usual 1/1/3: stored as null, the kind's default.
    expect(submitted).toHaveBeenLastCalledWith({
      command: 'schedule-update',
      input: { scheduleId: 's1', roleTargets: null },
    });

    // Loading a schedule with split melee/ranged targets pre-fills both boxes.
    const split = await form({
      ...SCHEDULE,
      access: 'open',
      kind: 'raid',
      size: 20,
      roleTargets: { tank: 2, healer: 5, melee: 6, ranged: 7 },
    });
    expect(split.f.access).toBe('open');
    expect([split.f.tanks, split.f.healers, split.f.melee, split.f.ranged]).toEqual([2, 5, 6, 7]);
    split.f.setSplitCount('melee', 7);
    split.f.setSplitCount('ranged', 6);
    submit(split.f);
    expect(split.submitted).toHaveBeenLastCalledWith({
      command: 'schedule-update',
      input: { scheduleId: 's1', roleTargets: { tank: 2, healer: 5, melee: 7, ranged: 6 } },
    });
  });
});

describe('vintage-raid-form', () => {
  it('refuses a time that has passed', async () => {
    const el = await desk();
    el.openRaid(null);
    await settle();
    const f = $<VintageRaidForm>(el, 'vintage-raid-form');
    const submitted = vi.fn();
    f.addEventListener('form-submit', submitted);
    Object.assign(f, {
      name: 'Alt run',
      instance: 'Barrow Deeps',
      date: '2026-10-25',
      time: '20:00',
    });
    f.shadowRoot?.querySelector('form')?.requestSubmit();
    expect(submitted).not.toHaveBeenCalled();
    expect(f.problem).toContain('already passed');
  });

  it('adds a one-off dungeon with its kind, split counts, and Open to pugs', async () => {
    const el = await desk();
    el.openRaid(null);
    await settle();
    const f = $<VintageRaidForm>(el, 'vintage-raid-form');
    const submitted = vi.fn();
    f.addEventListener('form-submit', (e) => submitted((e as CustomEvent).detail));
    f.setKind('dungeon');
    f.setCount('tanks', 1);
    f.setCount('healers', 1);
    f.setSplitCount('melee', 1);
    f.setSplitCount('ranged', 1);
    f.setAccess(true);
    Object.assign(f, {
      name: 'Cathedral run',
      instance: 'Scarlet Monastery',
      date: '2026-11-04',
      time: '20:00',
    });
    await settle();
    expect(text(f.shadowRoot?.querySelector('button.primary') as Element)).toBe('Add the dungeon');
    f.shadowRoot?.querySelector('form')?.requestSubmit();
    expect(submitted).toHaveBeenCalledWith({
      command: 'raid-create',
      input: expect.objectContaining({
        kind: 'dungeon',
        access: 'open',
        size: 5,
        roleTargets: { tank: 1, healer: 1, melee: 1, ranged: 1 },
      }),
    });
  });

  it('adds an open "other" event with no size or instance', async () => {
    const el = await desk();
    el.openRaid(null);
    await settle();
    const f = $<VintageRaidForm>(el, 'vintage-raid-form');
    const submitted = vi.fn();
    f.addEventListener('form-submit', (e) => submitted((e as CustomEvent).detail));
    f.setKind('other');
    await settle();
    expect(text(f.shadowRoot?.querySelector('label[for="instance"]') as Element)).toBe(
      'Where or what (optional)',
    );
    const size = f.shadowRoot?.querySelector<HTMLInputElement>('#size');
    expect(size?.type).toBe('number');
    size!.value = '';
    size!.dispatchEvent(new Event('input'));
    expect(f.size).toBeNull();
    Object.assign(f, { name: 'Westfall levelling', date: '2026-11-04', time: '20:00' });
    f.shadowRoot?.querySelector('form')?.requestSubmit();
    expect(submitted).toHaveBeenCalledWith({
      command: 'raid-create',
      input: expect.objectContaining({
        kind: 'other',
        instance: '',
        size: null,
        roleTargets: null,
      }),
    });
  });

  it('shows the kind on the agenda for everything but raids', async () => {
    const el = await desk({
      raids: [
        raid(),
        raid({
          id: 'r2',
          kind: 'dungeon',
          size: 5,
          instance: 'Scarlet Monastery',
          scheduleId: null,
        }),
      ],
    });
    const page = text(el.shadowRoot as unknown as Element);
    expect(page).toContain("40-player Onyxia's Lair");
    expect(page).not.toContain('Raid · 40-player');
    expect(page).toContain('Dungeon · 5-player Scarlet Monastery');
  });

  it('shows the size and kind it holds the first time it opens', async () => {
    const el = await desk();
    el.openRaid(null);
    await settle();
    const f = $<VintageRaidForm>(el, 'vintage-raid-form');
    // Default kind is "raid", so size comes from the raid-type dropdown (#418), not a select.
    expect(f.shadowRoot?.querySelector<HTMLSelectElement>('#size')).toBeNull();
    expect(f.shadowRoot?.querySelector('vintage-raid-type-select')).not.toBeNull();
    expect(f.shadowRoot?.querySelector<HTMLSelectElement>('#kind')?.value).toBe('raid');
    el.openSchedule({ ...SCHEDULE, kind: 'dungeon', size: 5 });
    await settle();
    const s = $<VintageScheduleForm>(el, 'vintage-schedule-form');
    expect(s.shadowRoot?.querySelector<HTMLSelectElement>('#kind')?.value).toBe('dungeon');
    expect(s.shadowRoot?.querySelector<HTMLSelectElement>('#size')?.value).toBe('5');
  });

  it('starts empty each time a one-off is opened', async () => {
    useClient(() => ({ success: true, data: {} }));
    const el = await desk();
    el.openRaid(null);
    await settle();
    const f = $<VintageRaidForm>(el, 'vintage-raid-form');
    Object.assign(f, {
      name: 'Cathedral run',
      instance: 'Scarlet Monastery',
      durationMinutes: 120,
      date: '2026-11-04',
      time: '20:00',
    });
    f.shadowRoot?.querySelector('form')?.requestSubmit();
    await vi.waitFor(() => expect($(el, 'vintage-raid-form')).toBeNull());
    el.openRaid(null);
    await settle();
    const again = $<VintageRaidForm>(el, 'vintage-raid-form');
    expect([again.name, again.instance, again.durationMinutes, again.date]).toEqual([
      '',
      '',
      180,
      '',
    ]);
  });

  it('words the calendar, the adding, and the cancelling by kind', async () => {
    useClient((_name, _input, token) =>
      token ? { success: true, data: {} } : { success: true, data: { confirmToken: 't' } },
    );
    const dungeon = raid({ id: 'r2', kind: 'dungeon', size: 5, scheduleId: null });
    const el = await desk({ raids: [raid(), dungeon] });
    expect(text($(el, 'h2'))).toBe('2 events coming up');
    expect(button(el, 'Add a one-off event')).toBeTruthy();
    await el.save({ command: 'raid-create', input: { name: 'Cathedral run', kind: 'dungeon' } });
    await settle();
    expect(text($(el, '.status'))).toBe('Dungeon added and open for signups');
    await el.cancel('r2');
    await settle();
    expect(button(el, 'Cancel the dungeon')).toBeTruthy();
    expect(text($(el, '.confirm'))).toContain('A cancelled dungeon can’t be reopened.');
  });

  it('keeps calling them raids while everything coming up is a raid', async () => {
    const gone = raid({ id: 'r2', kind: 'dungeon', size: 5, status: 'cancelled' });
    const el = await desk({ raids: [raid(), gone] });
    expect(text($(el, 'h2'))).toBe('1 raid coming up');
  });

  it('words the agent’s raid-create by kind too', async () => {
    useClient(() => ({ success: true, data: {} }));
    const el = await desk();
    await el.createRaid({ name: 'Warsong', kind: 'battleground' });
    await settle();
    expect(text($(el, '.status'))).toBe('Battleground added and open for signups');
  });

  it('shows an open event without a size, and its count without a cap', async () => {
    const open = raid({ id: 'r3', kind: 'other', size: null, instance: '', scheduleId: null });
    const el = await desk({ raids: [open] });
    const page = text(el.shadowRoot as unknown as Element);
    expect(page).toContain('Event · Open');
    expect(page).toContain('13 going');
    expect(page).not.toMatch(/null|of 40/);
    const { describeWhat } = await import('./calendar-shared');
    expect(describeWhat({ kind: 'other', size: null, instance: 'Westfall' })).toBe(
      'Event · Open · Westfall',
    );
  });
});

describe('clockShift', () => {
  it('flags both weeks a year the US and Europe disagree, and nothing else', async () => {
    const { clockShift } = await import('./calendar-shared');
    const at = (y: number, m: number, d: number) => Date.UTC(y, m, d, 0);
    const shift = (ms: number) => clockShift(ms, 'Europe/London', 'America/New_York');
    expect(shift(at(2026, 9, 29))).toMatch(/^An hour earlier/); // Oct 25 to Nov 1
    expect(shift(at(2027, 2, 18))).toMatch(/^An hour earlier/); // Mar 14 to Mar 28, 2027
    expect(shift(at(2026, 10, 12))).toBeNull();
    expect(shift(at(2027, 5, 10))).toBeNull();
    expect(clockShift(at(2026, 9, 29), 'America/New_York', 'America/New_York')).toBeNull();
  });
});

describe('calendar time zone display', () => {
  const ms = Date.UTC(2026, 10, 5, 1);
  const date = new Date(ms);
  const clock = { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' } as const;
  const shortDay = { weekday: 'short', month: 'short', day: 'numeric' } as const;

  it('groups raids in browser time when the viewer zone is unknown', async () => {
    const el = await desk({ zone: 'Not/A_Zone' });
    expect(el.viewerZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(shadowText(el)).toContain(formatClock(raid().startsAt, ''));
  });

  it.each(Object.entries({ formatClock, formatDay, formatShortDay, formatWhen }))(
    '%s falls back to browser time for an unknown zone',
    (_, format) => {
      expect(format(ms, 'Not/A_Zone')).toBe(format(ms, ''));
    },
  );

  it.each(['America/New_York', ''])('preserves native formatting for "%s"', (timeZone) => {
    const zone = timeZone ? { timeZone } : {};
    expect(formatClock(ms, timeZone)).toBe(
      date.toLocaleTimeString(undefined, { ...clock, ...zone }),
    );
    expect(formatDay(ms, timeZone)).toBe(
      date.toLocaleDateString(undefined, {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        ...zone,
      }),
    );
    expect(formatShortDay(ms, timeZone)).toBe(
      date.toLocaleDateString(undefined, { ...shortDay, ...zone }),
    );
    expect(formatWhen(ms, timeZone)).toBe(
      date.toLocaleString(undefined, { ...shortDay, ...clock, ...zone }),
    );
  });
});
