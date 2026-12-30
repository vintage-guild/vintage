import type { CommandResult } from '@vintage/guild-kit';
import { type CommandClient, setCommandClient } from '@vintage/ui-kit/client';
import { afterEach, expect, it, vi } from 'vitest';
import { setSession } from './session';

vi.mock('@vintage/features', () => ({ featureOn: (name: string) => name === 'polls' }));

it('registers the officer strip and enabled polls before the officer route resolves', async () => {
  setSession({ memberId: 'm1', displayName: 'Aeryn', tier: 'officer', rank: 'officer' });
  try {
    await import('./pages/home');
    expect(customElements.get('vintage-officer-strip')).toBeDefined();
    expect(customElements.get('vintage-poll-card')).toBeDefined();
  } finally {
    setSession(null);
  }
});

let restore: CommandClient | undefined;
afterEach(() => {
  document.body.replaceChildren();
  if (restore) setCommandClient(restore);
  setSession(null);
});

async function mountOfficer(delayA?: Promise<void>) {
  setSession({ memberId: 'm1', displayName: 'Aeryn', tier: 'officer', rank: 'officer' });
  const { Page } = await import('./pages/home');
  const updates = new Map<string, (result: CommandResult) => void>();
  const read = vi.fn(
    async (name: string, input: { eventId?: string; eventIds?: string[] } = {}) => {
      const { eventId: id = 'A' } = input;
      if (name === 'coordinator-status') {
        await (id === 'A' ? delayA : undefined);
        return {
          success: true,
          data: {
            config: { paused: id === 'A', signupChannelId: 'channel' },
            upcoming: [
              {
                eventId: id,
                waiting: [{ displayName: `Member ${id}` }],
                dueNow: id === 'A' ? ['post'] : [],
                done: [],
              },
            ],
          },
        };
      }
      if (name === 'comp-suggest')
        return { success: true, data: { gaps: [{ reason: `Gap ${id}` }] } };
      if (name === 'coordinator-log') {
        if (input.eventIds?.includes('A')) await delayA;
        return {
          success: true,
          data: input.eventIds?.map((eventId) => ({
            eventId,
            rule: 'post',
            status: 'sent',
            claimedAt: 1,
          })),
        };
      }
      return { success: false, error: { code: 'COMMAND_NOT_FOUND', message: 'Unknown' } };
    },
  );
  const watch = vi.fn((name: string, _input: unknown, update: (result: CommandResult) => void) => {
    updates.set(name, update);
    return () => updates.delete(name);
  });
  restore = setCommandClient({
    read: read as CommandClient['read'],
    watch: watch as CommandClient['watch'],
    run: async () => ({ success: true }),
  });
  const page = new Page();
  document.body.append(page);
  function list(ids: string[], accepted = 0) {
    updates.get('raid-list')?.({
      success: true,
      data: ids.map((id) => ({
        event: {
          id,
          name: `Raid ${id}`,
          instance: 'Molten Core',
          kind: 'raid',
          size: 40,
          startsAt: Date.now() + 86400000,
          status: 'open',
        },
        counts: { accepted, late: 0, tentative: 0, bench: 0, declined: 0 },
      })),
    });
  }
  return { page, list, read, watch, updates };
}

it('clears A immediately and shows only B after A is cancelled', async () => {
  const { page, list, read } = await mountOfficer();
  list(['A', 'B']);
  await vi.waitFor(() => expect(page.officerWaiting).toEqual(['Member A']));
  expect(page.coordinator.detail).not.toBe('');
  list(['B']);
  expect(page.officerLoaded).toBe(false);
  expect(page.officerWaiting).toEqual([]);
  expect(page.officerGaps).toEqual([]);
  expect(page.coordinator.detail).toBe('');
  expect(page.feed).toEqual([]);
  await vi.waitFor(() => expect(page.officerLoaded && page.feedLoaded).toBe(true));
  expect(page.officerWaiting).toEqual(['Member B']);
  expect(page.officerGaps).toEqual(['Gap B']);
  expect(page.coordinator).toEqual({ state: 'running', detail: '' });
  expect(page.feed.map((item) => item.title)).toEqual([expect.stringContaining('Raid B')]);
  expect(read).toHaveBeenCalledWith('coordinator-status', { eventId: 'B' });
});

it('drops the last raid without reading another raid', async () => {
  const { page, list, read } = await mountOfficer();
  list(['A']);
  await vi.waitFor(() => expect(page.officerWaiting).toEqual(['Member A']));
  read.mockClear();
  list([]);
  expect(page.officerWaiting).toEqual([]);
  expect(page.officerGaps).toEqual([]);
  expect(page.coordinator.detail).toBe('');
  expect(page.officerLoaded).toBe(true);
  expect(page.coordinator.state).toBe('unknown');
  expect(page.feed).toEqual([]);
  expect(read).not.toHaveBeenCalled();
});

it('ignores late officer and activity answers from A after B loads', async () => {
  let releaseA!: () => void;
  const delay = new Promise<void>((resolve) => {
    releaseA = resolve;
  });
  const { page, list } = await mountOfficer(delay);
  list(['A', 'B']);
  list(['B']);
  await vi.waitFor(() => expect(page.officerWaiting).toEqual(['Member B']));
  releaseA();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(page.officerWaiting).toEqual(['Member B']);
  expect(page.officerGaps).toEqual(['Gap B']);
  expect(page.coordinator.state).toBe('running');
  expect(page.feed.map((item) => item.title)).toEqual([expect.stringContaining('Raid B')]);
});

it('adds no reads or subscriptions for signup updates and only reloads activity for a later raid change', async () => {
  const { page, list, read, watch, updates } = await mountOfficer();
  list(['A', 'B']);
  await vi.waitFor(() => expect(page.officerLoaded && page.feedLoaded).toBe(true));
  expect(read).toHaveBeenCalledWith('coordinator-status', { eventId: 'A' });
  read.mockClear();
  watch.mockClear();
  list(['A', 'B'], 1);
  updates.get('signup-list')?.({ success: true, data: [] });
  expect(read).not.toHaveBeenCalled();
  expect(watch).not.toHaveBeenCalled();
  list(['A', 'C'], 1);
  expect(read.mock.calls).toEqual([['coordinator-log', { eventIds: ['A', 'C'], limit: 20 }]]);
});
