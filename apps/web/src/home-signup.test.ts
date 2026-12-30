// The home page's signup card gets signup-suggest's guess and the "needed" hints (#148).
import type { CommandResult } from '@vintage/guild-kit';
import type { RaidEvent, Signup } from '@vintage/raids/contract';
import { type CommandClient, getCommandClient, setCommandClient } from '@vintage/ui-kit/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFixtures } from './fixtures';
import { setSession } from './session';

// The shell resolves the session before the router imports home.
setSession({ memberId: 'm1', displayName: 'Bloodfen', tier: 'raider', rank: 'raider' });
await import('./pages/home');
setSession(null);

it('registers the signup card and raid post before the member route resolves', () => {
  expect(customElements.get('vintage-signup-card')).toBeDefined();
  expect(customElements.get('vintage-raid-post')).toBeDefined();
});

let restore: CommandClient | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
  setSession(null);
});

describe('member attendance', () => {
  afterEach(() => document.body.replaceChildren());

  it('shows an existing absence in the profile panel', async () => {
    await installFixtures('raider');
    const added = await getCommandClient().run('absence-add', {
      from: '2026-12-09',
      reason: 'Travel',
    });
    expect(added.success).toBe(true);
    const { Page } = await import('./pages/profile');
    const page = new Page();
    document.body.append(page);
    await vi.waitFor(() => expect(page.loaded).toBe(true));
    expect(page.absences).toMatchObject([{ reason: 'Travel' }]);
    expect(
      page.shadowRoot?.querySelector('vintage-absences-panel')?.shadowRoot?.textContent,
    ).toContain('Travel');
  });

  it('honors opt-out on the live home signup card', async () => {
    const { host } = await installFixtures('raider');
    expect(
      (await host.run(host.system, 'coordinator-config-set', { attendance: 'opt-out' })).success,
    ).toBe(true);
    const { Page } = await import('./pages/home');
    const page = new Page();
    document.body.append(page);
    await vi.waitFor(() =>
      expect(page.shadowRoot?.querySelector('vintage-signup-card')).toBeTruthy(),
    );
    expect(page.optOut).toBe(true);
    expect(page.shadowRoot?.querySelector('vintage-signup-card')?.getAttribute('attendance')).toBe(
      'opt-out',
    );
  });
});

const event = {
  id: 'r1',
  name: 'Scarlet run',
  instance: 'Scarlet Monastery',
  kind: 'dungeon',
  size: 5,
  startsAt: Date.now() + 86_400_000,
  status: 'open',
  roleTargets: { tank: 1, healer: 1, dps: 3 },
} as RaidEvent;
const signup = (memberId: string, role: Signup['role']) =>
  ({
    memberId,
    characterName: memberId,
    class: 'warrior',
    spec: 'protection',
    role,
    status: 'accepted',
    roster: 'pending',
    queued: false,
    lateMinutes: null,
  }) as Signup;

type HomePage = HTMLElement & {
  loadRaids(): Promise<void>;
  guess: { characterId: string; reason: string } | null;
  nextNeeded: string[];
};

function client(read: (name: string, input: unknown) => CommandResult) {
  const reads: string[] = [];
  restore = setCommandClient({
    read: (async (name: string, input?: unknown) => {
      reads.push(name);
      return read(name, input);
    }) as CommandClient['read'],
    run: async () => ({ success: true }),
  });
  return reads;
}

const reader = (name: string): CommandResult => {
  if (name === 'raid-list') {
    return {
      success: true,
      data: [
        {
          event,
          counts: { accepted: 2, late: 0, tentative: 0, bench: 0, declined: 0 },
          myStatus: 'accepted',
        },
      ],
    };
  }
  if (name === 'signup-list') {
    return { success: true, data: [signup('m1', 'tank'), signup('m2', 'healer')] };
  }
  if (name === 'signup-suggest') {
    return { success: true, data: { characterId: 'c2', spec: 'feral', reason: 'your main' } };
  }
  return { success: true, data: null };
};

it('reads the home feed once for four raids', async () => {
  const eventIds = ['r1', 'r2', 'r3', 'r4'];
  const inputs: unknown[] = [];
  client((name, input) => {
    if (name === 'raid-list') {
      const [row] = reader(name).data as object[];
      return {
        success: true,
        data: eventIds.map((id) => ({ ...row, event: { ...event, id, name: id } })),
      };
    }
    if (name === 'coordinator-log') {
      inputs.push(input);
      return {
        success: true,
        data: [
          { eventId: 'r1', rule: 'post', status: 'sent', claimedAt: 1 },
          { eventId: 'r4', rule: 'post', status: 'sent', claimedAt: 2 },
          { eventId: 'r2', rule: 'test-dm', status: 'sent', claimedAt: 3 },
        ],
      };
    }
    return reader(name);
  });
  const page = document.createElement('vintage-home-page') as HomePage & {
    feedLoaded: boolean;
    feed: { title: string }[];
  };
  await page.loadRaids();
  await vi.waitFor(() => expect(page.feedLoaded).toBe(true));
  expect(inputs).toHaveLength(1);
  expect(inputs).toEqual([{ eventIds, limit: 20 }]);
  expect(page.feed.map((item) => item.title)).toEqual([
    expect.stringContaining('r4'),
    expect.stringContaining('r1'),
  ]);
});

describe('the home signup card', () => {
  it("reads the guess for the next raid and the roles it's short of, not counting me", async () => {
    const reads = client(reader);
    setSession({ memberId: 'm1', tier: 'raider', rank: 'raider' } as never);
    const page = document.createElement('vintage-home-page') as HomePage;
    await page.loadRaids();
    expect(reads).toContain('signup-suggest');
    expect(page.guess).toMatchObject({ characterId: 'c2', reason: 'your main' });
    // m1's tank signup doesn't count: switching away would leave the raid short of a tank.
    expect(page.nextNeeded).toEqual(['tank', 'dps']);
  });

  it('hands the card a role picked for the raid, and nothing when the role follows the spec', async () => {
    let picked = true;
    client((name) =>
      name === 'signup-list'
        ? {
            success: true,
            data: [{ ...signup('m1', 'tank'), rolePicked: picked }, signup('m2', 'healer')],
          }
        : reader(name),
    );
    setSession({ memberId: 'm1', tier: 'raider', rank: 'raider' } as never);
    const page = document.createElement('vintage-home-page') as HomePage & {
      mySignup: Signup | null;
    };
    await page.loadRaids();
    expect(page.mySignup).toMatchObject({ memberId: 'm1', role: 'tank', rolePicked: true });
    picked = false;
    await page.loadRaids();
    expect(page.mySignup?.rolePicked).toBe(false);
  });

  it('lists only raids whose signup Vintage has posted, as Discord does', async () => {
    const later = { ...event, id: 'r2', startsAt: event.startsAt + 7 * 86_400_000 };
    const farOut = { ...event, id: 'r3', startsAt: event.startsAt + 30 * 86_400_000 };
    const counts = { accepted: 0, late: 0, tentative: 0, bench: 0, declined: 0 };
    let listInput: unknown;
    client((name, input) => {
      if (name === 'raid-list') listInput = input;
      return name === 'raid-list'
        ? {
            success: true,
            data: [
              { event, counts, myStatus: null, posted: true },
              { event: later, counts, myStatus: null, posted: false },
              { event: farOut, counts, myStatus: null, posted: true },
            ],
          }
        : reader(name);
    });
    setSession({ memberId: 'm1', tier: 'raider', rank: 'raider' } as never);
    const page = document.createElement('vintage-home-page') as HomePage & {
      raids: { event: RaidEvent }[];
      raidsNote: string;
    };
    await page.loadRaids();
    expect(listInput).toMatchObject({ postedOnly: true });
    expect(page.raids.map((r) => r.event.id)).toEqual(['r1', 'r3']);
    expect(page.raidsNote).toBe('2 raids posted');
  });

  it('counts down in days, then hours under a day, then minutes', async () => {
    const { countdown } = await import('./dates');
    const now = Date.UTC(2026, 11, 9, 15);
    const hour = 3_600_000;
    expect(countdown(now + 47 * hour, now)).toEqual({ value: '2', unit: 'days' });
    expect(countdown(now + 25 * hour, now)).toEqual({ value: '1', unit: 'day' });
    expect(countdown(now + 10 * hour + 59 * 60_000, now)).toEqual({ value: '10', unit: 'hours' });
    expect(countdown(now + hour, now)).toEqual({ value: '1', unit: 'hour' });
    expect(countdown(now + 45 * 60_000, now)).toEqual({ value: '45', unit: 'min' });
    expect(countdown(now + 10_000, now)).toEqual({ value: '1', unit: 'min' });
  });

  it('asks for no guess when the viewer cannot sign up', async () => {
    const reads = client(reader);
    setSession({ memberId: 'm9', tier: 'member', rank: 'member' } as never);
    const page = document.createElement('vintage-home-page') as HomePage;
    await page.loadRaids();
    expect(reads).not.toContain('signup-suggest');
    expect(page.guess).toBeNull();
  });
});

describe('the home signup card on raid day', () => {
  it('says when to sign up by and hands the card my place in line', async () => {
    const locksAt = event.startsAt - 2 * 3_600_000;
    client((name) => {
      if (name === 'raid-list') {
        const [row] = (reader(name).data as object[]) ?? [];
        return { success: true, data: [{ ...row, locksAt }] };
      }
      if (name === 'signup-list') {
        return {
          success: true,
          data: [
            { ...signup('m2', 'healer'), queuePosition: null },
            { ...signup('m1', 'tank'), queued: true, queuePosition: 2 },
          ],
        };
      }
      return reader(name);
    });
    setSession({ memberId: 'm1', tier: 'raider', rank: 'raider', timezone: 'UTC' } as never);
    const page = document.createElement('vintage-home-page') as HomePage & { lockLabel: string };
    document.body.append(page);
    try {
      await page.loadRaids();
      await new Promise((r) => setTimeout(r, 50));
      expect(page.lockLabel).toMatch(/^sign up by \w{3} \d{1,2}:\d{2}\s?[AP]M UTC$/);
      const card = page.shadowRoot?.querySelector('vintage-signup-card');
      expect(card?.getAttribute('queue-position')).toBe('2');
      expect(card?.getAttribute('lock-label')).toBe(page.lockLabel);
    } finally {
      page.remove();
    }
  });

  it("puts the raid's notes on the card, a paragraph per blank line, and nothing without", async () => {
    let notes: string | null =
      'Fire resist and flasks.\nBring a fire pot.\n\nOn at 7:45 for buffs.';
    client((name) => {
      if (name === 'raid-list') {
        const [row] = (reader(name).data as { event: RaidEvent }[]) ?? [];
        return { success: true, data: [{ ...row, event: { ...row?.event, notes } }] };
      }
      return reader(name);
    });
    setSession({ memberId: 'm1', tier: 'raider', rank: 'raider' } as never);
    const page = document.createElement('vintage-home-page') as HomePage;
    document.body.append(page);
    const paras = () =>
      [...(page.shadowRoot?.querySelectorAll('vintage-signup-card .raid-notes p') ?? [])].map(
        (p) => p.textContent,
      );
    try {
      await page.loadRaids();
      await new Promise((r) => setTimeout(r, 50));
      expect(paras()).toEqual([
        'Fire resist and flasks.\nBring a fire pot.',
        'On at 7:45 for buffs.',
      ]);
      notes = null;
      await page.loadRaids();
      await new Promise((r) => setTimeout(r, 50));
      expect(page.shadowRoot?.querySelector('vintage-signup-card .raid-notes')).toBeNull();
    } finally {
      page.remove();
    }
  });

  it('updates upcoming raids and next-raid counts live, and unsubscribes on remove (#17)', async () => {
    let listInput: unknown;
    const watchers = new Map<string, (r: CommandResult) => void>();
    const unsubs: (() => void)[] = [];
    let unsubCount = 0;
    restore = setCommandClient({
      read: (async (name: string) => reader(name)) as CommandClient['read'],
      run: async () => ({ success: true }),
      watch: ((name: string, input: unknown, onUpdate: (r: CommandResult) => void) => {
        if (name === 'raid-list') listInput = input;
        watchers.set(name, onUpdate);
        onUpdate(reader(name));
        const stop = () => {
          unsubCount++;
        };
        unsubs.push(stop);
        return stop;
      }) as CommandClient['watch'],
    });
    setSession({ memberId: 'm1', tier: 'raider', rank: 'raider' } as never);
    const page = document.createElement('vintage-home-page') as HomePage & {
      nextCounts: { accepted: number; tentative: number };
    };
    document.body.append(page);
    try {
      await new Promise((r) => setTimeout(r, 20));
      expect(listInput).toMatchObject({ postedOnly: true });
      expect(page.nextCounts.accepted).toBe(2);
      expect(page.nextCounts.tentative).toBe(0);

      // Two more answer, one going and one tentative: live updates push through without loadRaids().
      watchers.get('raid-list')?.({
        success: true,
        data: [
          {
            event,
            counts: { accepted: 3, late: 0, tentative: 1, bench: 0, declined: 0 },
            myStatus: 'accepted',
          },
        ],
      });
      watchers.get('signup-list')?.({
        success: true,
        data: [signup('m1', 'tank'), signup('m2', 'healer'), signup('m3', 'melee')],
      });
      await new Promise((r) => setTimeout(r, 20));
      expect(page.nextCounts.accepted).toBe(3);
      expect(page.nextCounts.tentative).toBe(1);
    } finally {
      page.remove();
    }
    expect(unsubCount).toBe(unsubs.length);
    expect(unsubs.length).toBeGreaterThanOrEqual(2);
  });
});

describe('the home signup card laid out like the Discord post', () => {
  type PostPage = HomePage & {
    nextRosterOk: boolean;
    nextRows: Signup[];
    nextTargets: unknown;
  };

  it('hands the post the next raid’s signups and role targets when signup-list answers', async () => {
    client(reader);
    setSession({ memberId: 'm1', tier: 'raider', rank: 'raider' } as never);
    const page = document.createElement('vintage-home-page') as PostPage;
    await page.loadRaids();
    expect(page.nextRosterOk).toBe(true);
    expect(page.nextRows.map((s) => s.memberId)).toEqual(['m1', 'm2']);
    expect(page.nextTargets).toEqual({ tank: 1, healer: 1, dps: 3 });
  });

  it('keeps the card’s own counts when signup-list is refused', async () => {
    client((name) =>
      name === 'signup-list'
        ? { success: false, error: { code: 'COMMAND_NOT_FOUND', message: 'No command' } }
        : reader(name),
    );
    setSession({ memberId: 'm9', tier: 'member', rank: 'member' } as never);
    const page = document.createElement('vintage-home-page') as PostPage;
    await page.loadRaids();
    expect(page.nextRosterOk).toBe(false);
    expect(page.nextRows).toEqual([]);
  });
});
