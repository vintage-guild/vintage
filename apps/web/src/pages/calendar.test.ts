import { Updates } from '@lushly-dev/fast-element';
import type { RaidEvent } from '@vintage/raids/contract';
import { type CommandClient, setCommandClient } from '@vintage/ui-kit/client';
import { afterEach, describe, expect, it } from 'vitest';
import { monthWindow } from '../calendar';
import { setSession } from '../session';
import { monthOf } from './calendar';

const flush = async () => {
  for (let i = 0; i < 8; i++) {
    await Updates.next();
    await new Promise((r) => setTimeout(r, 0));
  }
};

const DAY = 86_400_000;

const event = (over: Partial<RaidEvent> = {}): RaidEvent => ({
  id: 'r1',
  guildId: 'g',
  scheduleId: 's1',
  name: 'Raid night',
  instance: 'Molten Core',
  kind: 'raid',
  access: 'guild',
  size: 40,
  startsAt: Date.now() + 2 * DAY,
  durationMinutes: 180,
  status: 'open',
  roleTargets: null,
  lootMethodId: null,
  notes: null,
  rosterApprovedAt: null,
  rosterApprovedBy: null,
  configVersion: 1,
  ...over,
});

let restore: CommandClient | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
  setSession(null);
  document.body.replaceChildren();
});

/** A client answering `raid-list` with `rows`, recording every read. */
function stub(rows: unknown[]) {
  const reads: { name: string; input: Record<string, unknown> }[] = [];
  restore = setCommandClient({
    read: (async (name: string, input: Record<string, unknown>) => {
      reads.push({ name, input });
      return { success: true, data: name === 'raid-list' ? rows : null };
    }) as never,
    run: async () => ({ success: false, error: { code: 'FORBIDDEN', message: 'No' } }),
  });
  return reads;
}

async function mount() {
  await import('./calendar');
  document.body.innerHTML = '<vintage-calendar-page></vintage-calendar-page>';
  await flush();
  const page = document.querySelector('vintage-calendar-page') as HTMLElement;
  const desk = page.shadowRoot?.querySelector('vintage-calendar-desk') as
    | (HTMLElement & { show(view: 'agenda' | 'month'): void })
    | null;
  return { page, desk };
}

const deskRoot = (desk: HTMLElement | null) => desk?.shadowRoot as ShadowRoot;

describe('/calendar', () => {
  it('gives visitors the sign-in card and reads nothing', async () => {
    const reads = stub([]);
    const { page, desk } = await mount();
    expect(page.shadowRoot?.querySelector('vintage-sign-in-card')).not.toBeNull();
    expect(desk).toBeNull();
    expect(reads).toHaveLength(0);
  });

  it('is read-only for a raider: no leader actions, no coordinator read', async () => {
    setSession({ memberId: 'm1', tier: 'raider', rank: 'raider' } as never);
    const reads = stub([{ event: event(), posted: true, postsAt: Date.now() - DAY }]);
    const { desk } = await mount();
    expect(desk).not.toBeNull();
    expect(desk?.hasAttribute('can-edit')).toBe(false);
    desk?.show('agenda');
    await flush();
    const root = deskRoot(desk);
    const labels = [...root.querySelectorAll('button')].map((b) => b.textContent?.trim());
    for (const action of [
      'New',
      'Edit',
      'Cancel',
      'Delete',
      'Mark done',
      'Add a one-off event',
      'Create raids now',
      'Replace the signup post',
    ]) {
      expect(labels).not.toContain(action);
    }
    expect(root.querySelector('.schedules')).toBeNull();
    expect(reads.map((r) => r.name)).toEqual(['raid-list']);
  });

  it('reads raid-list over the month in view, and the next month when it moves', async () => {
    setSession({ memberId: 'm1', tier: 'member', rank: 'member' } as never);
    const reads = stub([]);
    const { desk } = await mount();
    const month = monthOf(Date.now());
    expect(reads[0]?.input).toMatchObject({
      ...monthWindow(month),
      statuses: ['open', 'locked', 'cancelled', 'completed'],
    });
    const raidMonth = deskRoot(desk).querySelector('vintage-raid-month') as HTMLElement;
    raidMonth.shadowRoot?.querySelector<HTMLButtonElement>('[aria-label="Next month"]')?.click();
    await flush();
    expect(reads).toHaveLength(2);
    expect(reads[1]?.input.from).toBeGreaterThan(reads[0]?.input.from as number);
    expect(reads[1]?.input.from).toBe(monthWindow(monthOf(Number(reads[0]?.input.to))).from);
  });

  it('links each raid to its page and marks one not posted yet with when it posts', async () => {
    setSession({ memberId: 'm1', tier: 'friend', rank: 'friend' } as never);
    const postsAt = Date.now() + DAY;
    stub([
      { event: event({ id: 'later', access: 'open' }), posted: false, postsAt },
      {
        event: event({ id: 'posted', access: 'open', startsAt: Date.now() + 3 * DAY }),
        posted: true,
        postsAt: Date.now() - DAY,
      },
    ]);
    const { desk } = await mount();
    desk?.show('agenda');
    await flush();
    const root = deskRoot(desk);
    expect(root.querySelector('#raid-later strong a')?.getAttribute('href')).toBe('/raids/later');
    expect(root.querySelector('#raid-posted strong a')?.getAttribute('href')).toBe('/raids/posted');
    const marker = root.querySelector('#raid-later .badge.unposted')?.textContent ?? '';
    expect(marker).toContain('Not on Discord yet');
    expect(marker).toContain('posts');
    expect(root.querySelector('#raid-posted .badge.unposted')).toBeNull();
  });

  it('shows the server’s refusal instead of an empty calendar', async () => {
    setSession({ memberId: 'm1', tier: 'member', rank: 'member' } as never);
    restore = setCommandClient({
      read: (async () => ({
        success: false,
        error: { code: 'FORBIDDEN', message: 'The calendar is for members' },
      })) as never,
      run: async () => ({ success: true }),
    });
    const { desk } = await mount();
    expect(desk?.getAttribute('error')).toBe('The calendar is for members');
  });
});

describe('monthWindow', () => {
  it('covers the whole month in every zone', () => {
    const { from, to } = monthWindow('2026-12');
    expect(from).toBeLessThanOrEqual(Date.parse('2026-12-01T00:00:00+14:00'));
    expect(to).toBeGreaterThanOrEqual(Date.parse('2027-01-01T00:00:00-12:00'));
  });
});
