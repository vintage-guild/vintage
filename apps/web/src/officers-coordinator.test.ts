import type { CoordinatorAction } from '@vintage/coordinator/contract';
import type { Caller, CommandResult } from '@vintage/guild-kit';
import type { RaidEvent } from '@vintage/raids/contract';
import { type CommandClient, setCommandClient } from '@vintage/ui-kit/client';
import type {
  CoordinatorDeskConfig,
  VintageCoordinatorDesk,
} from '@vintage/ui-kit/elements/coordinator-desk';
import type { VintageWeeklyPlan, WeeklyPlanPreview } from '@vintage/ui-kit/elements/weekly-plan';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFixtureHost, createHostClient } from './fixtures/host';

const { coordinatorEntry } = await import('./pages/officers');

const action = (over: Partial<CoordinatorAction> = {}): CoordinatorAction => ({
  id: 'a1',
  guildId: 'g',
  eventId: 'r1',
  rule: 'post',
  target: '111111111111111111',
  status: 'sent',
  discordMessageId: 'm1',
  detail: null,
  renderHash: null,
  claimedAt: 100,
  finishedAt: 200,
  ...over,
});

const event = (id: string, name: string): RaidEvent => ({
  id,
  guildId: 'g',
  scheduleId: null,
  name,
  instance: "Onyxia's Lair",
  kind: 'raid',
  access: 'guild',
  size: 40,
  startsAt: Date.now() - 86_400_000,
  durationMinutes: 180,
  status: 'completed',
  roleTargets: null,
  lootMethodId: null,
  notes: null,
  rosterApprovedAt: null,
  rosterApprovedBy: null,
  configVersion: 1,
});

const CONFIG = {
  signupChannelId: '111111111111111111',
  opsChannelId: null,
  expectedRanks: ['raider'],
  dmReminders: true,
  paused: false,
  updatedAt: 1,
};

type Page = HTMLElement & {
  loadCoordinator(): Promise<void>;
  coordinatorEntries: { eventId: string; raidName: string; who?: string | null }[];
  coordinatorConfig: { paused: boolean } | null;
  coordinatorError: string;
};

let restore: CommandClient | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
});

/** What the tab's weekly plan, raid recap, and raid groups read, empty. */
const OTHER_READS: Record<string, unknown> = {
  'coordinator-plan-preview': null,
  'coordinator-recap-preview': null,
  'raid-group-list': [],
  'schedule-list': [],
  'character-list': [],
};

describe('the Bot tab’s reads', () => {
  it('maps a log row, timing it by when it finished or else when it was claimed', () => {
    expect(coordinatorEntry(action(), 'Raid night')).toEqual({
      id: 'a1',
      eventId: 'r1',
      raidName: 'Raid night',
      rule: 'post',
      status: 'sent',
      detail: null,
      at: 200,
      who: null,
    });
    expect(coordinatorEntry(action({ finishedAt: null }), 'Raid night').at).toBe(100);
  });

  it('names who a DM went to from the member list', () => {
    const names = new Map([['m1', 'Aeryn']]);
    const dm = action({ rule: 'dm-24h', target: 'm1' });
    expect(coordinatorEntry(dm, 'Raid night', names).who).toBe('Aeryn');
    expect(coordinatorEntry(action(), 'Raid night', names).who).toBeNull();
    expect(
      coordinatorEntry(action({ rule: 'dm-24h', target: 'gone' }), 'Raid night', names).who,
    ).toBeNull();
  });

  it('logs the upcoming raids and last week’s, each once', async () => {
    const asked: unknown[] = [];
    restore = setCommandClient({
      read: (async (name: string, input?: { eventIds?: string[] }) => {
        if (name === 'coordinator-status') {
          return {
            success: true,
            data: {
              config: CONFIG,
              upcoming: [
                {
                  eventId: 'r1',
                  name: 'Raid night',
                  startsAt: 0,
                  status: 'open',
                  done: [],
                  dueNow: [],
                  waiting: [],
                },
              ],
            },
          };
        }
        if (name === 'raid-list') {
          return {
            success: true,
            data: [{ event: event('r0', 'Last Wednesday') }, { event: event('r1', 'Raid night') }],
          };
        }
        if (name === 'member-list') {
          return { success: true, data: [{ id: 'm1', displayName: 'Aeryn' }] };
        }
        if (name in OTHER_READS) return { success: true, data: OTHER_READS[name] };
        expect(name).toBe('coordinator-log');
        asked.push(input);
        return {
          success: true,
          data: (input?.eventIds ?? []).flatMap((eventId) => [
            action({ id: `a-${eventId}`, eventId }),
            action({ id: `d-${eventId}`, eventId, rule: 'dm-24h', target: 'm1' }),
          ]),
        };
      }) as never,
      run: async () => ({ success: true }),
    });
    const page = document.createElement('vintage-officers-page') as Page;
    await page.loadCoordinator();
    expect(asked).toHaveLength(1);
    expect(asked).toEqual([{ eventIds: ['r1', 'r0'], limit: 50 }]);
    expect([...new Set(page.coordinatorEntries.map((e) => e.raidName))].sort()).toEqual([
      'Last Wednesday',
      'Raid night',
    ]);
    expect(page.coordinatorEntries.filter((e) => e.who === 'Aeryn')).toHaveLength(2);
    expect(page.coordinatorConfig?.paused).toBe(false);
  });

  it('keeps the newest status when an older read finishes last', async () => {
    const answers: ((r: CommandResult) => void)[] = [];
    restore = setCommandClient({
      read: ((name: string) =>
        new Promise<CommandResult>((resolve) => {
          if (name === 'coordinator-status') answers.push(resolve);
          else resolve({ success: true, data: [] });
        })) as never,
      run: async () => ({ success: true }),
    });
    const page = document.createElement('vintage-officers-page') as Page;
    const older = page.loadCoordinator();
    const newer = page.loadCoordinator();
    await Promise.resolve();
    answers[1]?.({ success: true, data: { config: { ...CONFIG, paused: true }, upcoming: [] } });
    await newer;
    answers[0]?.({ success: true, data: { config: CONFIG, upcoming: [] } });
    await older;
    expect(page.coordinatorConfig?.paused).toBe(true);
  });

  it('says why when Vintage’s status can’t be read', async () => {
    restore = setCommandClient({
      read: (async (name: string) =>
        name === 'coordinator-status'
          ? { success: false, error: { code: 'COMMAND_NOT_FOUND', message: 'Unknown command' } }
          : { success: true, data: [] }) as never,
      run: async () => ({ success: true }),
    });
    const page = document.createElement('vintage-officers-page') as Page;
    await page.loadCoordinator();
    expect(page.coordinatorError).toBe('Couldn’t ask Vintage how it’s doing: Unknown command.');
  });
});

type PlanPage = Page & {
  loadPlan(): Promise<void>;
  showPlanWeek(week: string): void;
  planWeek: string;
  planPreview: WeeklyPlanPreview | null;
  planError: string;
  planLoaded: boolean;
};

describe('the Bot tab’s weekly plan', () => {
  it('saves opt-out, the plan post, and a plan through the real commands, and reads them back', async () => {
    const host = createFixtureHost();
    const as = (tier: Caller['tier']): Caller => ({ surface: 'web', guildId: host.guildId, tier });
    restore = setCommandClient(createHostClient(host, as('officer')));
    const page = document.createElement('vintage-officers-page') as PlanPage;
    await page.loadCoordinator();
    const desk = document.createElement('vintage-coordinator-desk') as VintageCoordinatorDesk;
    desk.canConfigure = true;
    desk.config = page.coordinatorConfig as CoordinatorDeskConfig;
    desk.edit('signupChannel', '1300000000000000001');
    desk.edit('attendance', 'opt-out');
    desk.edit('planPost', true);
    desk.edit('planPostDay', 'mon');
    desk.edit('planPostTime', '19:30');
    expect(await desk.save()).toMatchObject({ success: true });
    await page.loadCoordinator();
    expect(page.coordinatorConfig).toMatchObject({
      attendance: 'opt-out',
      planPost: true,
      planPostDay: 'mon',
      planPostTime: '19:30',
    });

    await page.loadPlan();
    expect(page.planError).toBe('');
    expect(page.planPreview).toMatchObject({ planPost: true, posted: null, plan: null, raids: [] });
    // The week is named by its post day, a Monday now.
    expect(new Date(`${page.planPreview?.week}T12:00:00Z`).getUTCDay()).toBe(1);

    const plan = document.createElement('vintage-weekly-plan') as VintageWeeklyPlan;
    plan.canEdit = true;
    plan.preview = page.planPreview;
    plan.edit('Kara Thursday, full clear.');
    expect(await plan.save()).toMatchObject({ success: true });
    await page.loadPlan();
    expect(page.planPreview?.plan?.text).toBe('Kara Thursday, full clear.');

    // A raid leader reads the week, but the server refuses their save whatever the page shows.
    setCommandClient(createHostClient(host, as('leader')));
    await page.loadPlan();
    expect(page.planPreview?.plan?.text).toBe('Kara Thursday, full clear.');
    plan.preview = page.planPreview;
    plan.edit('Leader’s plan');
    expect(await plan.save()).toMatchObject({ success: false });
  });

  /** A client that answers `coordinator-plan-preview` per week and records what was asked. */
  function planClient(answer?: (week: string) => CommandResult | Promise<CommandResult>) {
    const asked: string[] = [];
    restore = setCommandClient({
      read: (async (name: string, input?: { week?: string }) => {
        if (name !== 'coordinator-plan-preview') {
          return name === 'coordinator-status'
            ? { success: true, data: { config: CONFIG, upcoming: [] } }
            : { success: true, data: [] };
        }
        const week = input?.week ?? '';
        asked.push(week);
        return answer
          ? answer(week)
          : { success: true, data: { week: week === 'next' ? '2026-12-23' : '2026-12-16' } };
      }) as never,
      run: async () => ({ success: true }),
    });
    return asked;
  }

  it('reads this week’s plan with the Bot tab, so a settings change shows in it', async () => {
    const asked = planClient();
    const page = document.createElement('vintage-officers-page') as PlanPage;
    await page.loadCoordinator();
    await vi.waitFor(() => expect(page.planLoaded).toBe(true));
    expect(asked).toEqual(['this']);
    expect(page.planPreview?.week).toBe('2026-12-16');
  });

  it('clears the last week before reading the next, so nothing is saved to the wrong one', async () => {
    let finish: ((r: CommandResult) => void) | undefined;
    const asked = planClient((week) =>
      week === 'next'
        ? new Promise<CommandResult>((resolve) => {
            finish = resolve;
          })
        : { success: true, data: { week: '2026-12-16' } },
    );
    const page = document.createElement('vintage-officers-page') as PlanPage;
    await page.loadPlan();
    expect(page.planPreview?.week).toBe('2026-12-16');
    page.showPlanWeek('next');
    expect(page.planWeek).toBe('next');
    expect(page.planPreview).toBeNull();
    expect(page.planLoaded).toBe(false);
    await vi.waitFor(() => expect(finish).toBeDefined());
    finish?.({ success: true, data: { week: '2026-12-23' } });
    await vi.waitFor(() => expect(page.planLoaded).toBe(true));
    expect(page.planPreview?.week).toBe('2026-12-23');
    expect(asked).toEqual(['this', 'next']);
    page.showPlanWeek('last');
    expect(page.planWeek).toBe('next');
  });

  it('keeps the newest week when an older read finishes last', async () => {
    const answers: ((r: CommandResult) => void)[] = [];
    planClient(
      () =>
        new Promise<CommandResult>((resolve) => {
          answers.push(resolve);
        }),
    );
    const page = document.createElement('vintage-officers-page') as PlanPage;
    const older = page.loadPlan();
    const newer = page.loadPlan();
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[1]?.({ success: true, data: { week: '2026-12-23' } });
    await newer;
    answers[0]?.({ success: true, data: { week: '2026-12-16' } });
    await older;
    expect(page.planPreview?.week).toBe('2026-12-23');
  });

  it('says why when the week can’t be read', async () => {
    planClient(() => ({
      success: false,
      error: { code: 'COMMAND_NOT_FOUND', message: 'Unknown command' },
    }));
    const page = document.createElement('vintage-officers-page') as PlanPage;
    await page.loadPlan();
    expect(page.planError).toBe('Couldn’t read the week’s plan: Unknown command.');
    expect(page.planLoaded).toBe(true);
  });
});
