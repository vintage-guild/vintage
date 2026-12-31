import type { Caller } from '@vintage/guild-kit';
import { type CommandClient, setCommandClient } from '@vintage/ui-kit/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFixtureHost, createHostClient } from '../fixtures/host';
import { seedFixtures } from '../fixtures/seed';
import { type RecapPageData, sideOf } from './recap';

let restore: CommandClient | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
});

async function client(tier: Caller['tier']) {
  const host = createFixtureHost();
  await seedFixtures(host);
  return createHostClient(host, { surface: 'web', guildId: host.guildId, tier });
}

describe('the raid recap page', () => {
  it('puts each raid’s kills and loot in its chapter, with the OnO Raiders apart', async () => {
    const read = await (await client('officer')).read<RecapPageData>('coordinator-recap-get', {
      week: '2026-10-30',
    });
    const data = read.data as RecapPageData;
    const main = sideOf(data, false);
    expect(main.figures).toEqual([
      { value: '28', label: 'bosses down' },
      { value: '2', label: 'first kills' },
      { value: '4', label: 'BIS wins' },
    ]);
    expect(main.chapters.map((c) => [c.raid?.place, c.kills.length, c.wins.length])).toEqual([
      ['Hyjal Summit', 2, 4],
      ['Barrow Deeps', 0, 0],
      ['Barrow Deeps', 0, 0],
    ]);
    const raid = main.chapters[0]?.raid;
    expect(raid?.lessons.map((l) => l.boss)).toEqual(['Nythus the Dreambound']);
    expect(raid?.highlights.parses.map((p) => [p.name, p.percent, p.before])).toEqual([
      ['Morwenna', 98, 95],
      ['Kaelthir', 93, 71],
      ['Caddoc', 88, 82],
    ]);
    const ono = sideOf(data, true);
    expect(ono.chapters).toHaveLength(1);
    expect(ono.chapters[0]?.wins.map((w) => w.winner)).toEqual(['Maelis', 'Ulfric']);
  });

  it('keeps what no single raid can claim', () => {
    const loose = {
      raidId: 'barrow-deeps',
      raid: 'Barrow Deeps',
      bossId: 'chillhowl',
      boss: 'Chillhowl',
      ono: false,
      run: null,
    };
    const side = sideOf(
      {
        week: '',
        dates: '',
        postsAt: 0,
        posted: true,
        raids: [],
        firstKills: [loose],
        bis: [],
        others: [],
      },
      false,
    );
    expect(side.chapters).toEqual([{ raid: null, kills: [loose], wins: [] }]);
  });

  it('shows the hero, loot, and team to an officer', async () => {
    restore = setCommandClient(await client('officer'));
    const page = document.createElement('vintage-recap-page') as HTMLElement & {
      week: string;
      data: RecapPageData | null;
      heroArt: string | null;
      load(): Promise<void>;
    };
    page.week = '2026-10-30';
    await page.load();
    expect(page.data?.posted).toBe(false);
    expect(page.heroArt).toBe('hyjal-summit');
  });

  it('opens a raider’s other personal bests', async () => {
    restore = setCommandClient(await client('raider'));
    const page = document.createElement('vintage-recap-page') as HTMLElement & {
      week: string;
      load(): Promise<void>;
    };
    page.week = '2026-10-30';
    document.body.append(page);
    await page.load();
    const root = page.shadowRoot!;
    await vi.waitFor(() => expect(root.querySelector('button.more')).not.toBeNull());
    const button = root.querySelector<HTMLButtonElement>('button.more')!;
    const bests = button.closest('tbody')!;
    expect(button.textContent).toBe('+1 more');
    button.click();
    expect([bests.hasAttribute('data-open'), button.getAttribute('aria-expanded')]).toEqual([
      true,
      'true',
    ]);
    expect(bests.querySelector('.other')?.textContent).toContain('Tracker Stillwind');
    // Raider, boss, parse, and what it was, in every row.
    expect(
      [...bests.querySelectorAll('tr')].map((row) => row.querySelectorAll('td').length),
    ).toEqual([4, 4]);
    expect(bests.querySelector<HTMLAnchorElement>('.other a')?.href).toContain('view=rankings');
    button.click();
    expect(bests.hasAttribute('data-open')).toBe(false);
    page.remove();
  });

  it('turns a recruit away from a recap that hasn’t posted', async () => {
    const read = await (await client('recruit')).read('coordinator-recap-get', {
      week: '2026-10-30',
    });
    expect(read.error?.code).toBe('RECAP_NOT_FOUND');
  });
});
