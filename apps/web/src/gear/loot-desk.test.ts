import { Updates } from '@lushly-dev/fast-element';
import { findGearItem } from '@vintage/loot-table';
import { getCommandClient } from '@vintage/ui-kit/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFixtures } from '../fixtures';
import type { FixturePersona } from '../fixtures/persona';
import type { Page as CharacterLoot } from '../pages/character-loot';
import '../pages/character-loot';
import '../pages/loot';
import { setSession } from '../session';
import type { LootDesk } from './loot-desk';
import './loot-desk';

const flush = async () => {
  for (let i = 0; i < 10; i++) {
    await Updates.next();
    await new Promise((r) => setTimeout(r, 0));
  }
};
const clean = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim();

const openDesk = async () => {
  await installFixtures('officer');
  document.body.innerHTML = '<vintage-loot-desk></vintage-loot-desk>';
  await flush();
  const desk = document.querySelector<LootDesk>('vintage-loot-desk')!;
  const root = desk.shadowRoot!;
  return {
    desk,
    root,
    row: (item: string) =>
      [...root.querySelectorAll<HTMLElement>('.row')].find((r) => clean(r)?.includes(item)),
    button: (within: ParentNode, label: string) =>
      [...within.querySelectorAll('button')].find((b) => clean(b) === label)!,
    form: () => root.querySelector('vintage-award-form')?.shadowRoot,
    status: () => clean(root.querySelector('.status')),
  };
};
const gridIn = (page: ShadowRoot) =>
  page.querySelector('vintage-loot-desk')!.shadowRoot!.querySelector('vintage-bis-grid')!
    .shadowRoot!;
const submit = () => new Event('submit');

beforeEach(() => {
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({}) }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  setSession(null);
  document.body.replaceChildren();
  history.replaceState(null, '', '/');
});

describe('the loot desk for officers', () => {
  it('opens on the whole tier by raid, and narrows to one', async () => {
    const { desk, root } = await openDesk();
    const raid = root.querySelector<HTMLSelectElement>('select[aria-label="Raid"]')!;
    const headings = () => [...root.querySelectorAll('.night .raid')].map(clean);
    expect([...raid.options].map(clean)).toEqual([
      'All events',
      'Mon, Dec 14',
      'Barrow Deeps, first pull · Wed, Dec 9',
    ]);
    expect(desk.night).toBe('');
    expect(headings()).toEqual(['Mon, Dec 14', 'Barrow Deeps, first pull · Wed, Dec 9']);
    expect(root.querySelectorAll('.row:not(.head)')).toHaveLength(16);

    raid.value = '2026-12-09';
    raid.dispatchEvent(new Event('change'));
    await flush();
    expect(headings()).toEqual([]);
    expect(root.querySelectorAll('.row:not(.head)')).toHaveLength(8);

    await desk.selectTier('first');
    await flush();
    expect(desk.night).toBe('');
    expect(root.querySelectorAll('.row:not(.head)')).toHaveLength(16);
  });

  it('lists awards, their rolls, and what needs a look', async () => {
    const { root, row, button } = await openDesk();
    expect(clean(row('Parallax'))).toBe('Parallax Nimue BIS Rolls Edit');
    expect(clean(row('Earthshaker Sabatons'))).toBe(
      'Earthshaker Sabatons Disenchanted Disenchanted Rolls Edit',
    );
    button(root, 'Needs a look · 1').click();
    await flush();
    expect(root.querySelectorAll('.row:not(.head)')).toHaveLength(1);
    expect(clean(row('Corrupted Helm'))).toContain('No roll recorded');
    button(root, 'Show all').click();
    await flush();
    button(row('Parallax')!, 'Rolls').click();
    await flush();
    const panel = clean(root.querySelector('.panel'));
    expect(panel).toContain('47 Nimue BIS 12 Ysolde Mainspec');
    expect(panel).toContain('Same as the export.');
  });

  it('draws an item the table doesn’t have from what was looked up', async () => {
    const { desk, root, row } = await openDesk();
    const client = getCommandClient();
    const read = client.read.bind(client);
    const icon = 'https://wow.zamimg.com/images/wow/icons/large/inv_scroll_06.jpg';
    client.read = (async (name: string, input: unknown) => {
      const result = await read(name, input);
      if (name !== 'gargul-list') return result;
      const data = result.data as { awards: { itemId: number; itemName: string | null }[] };
      const [first, second, ...rest] = data.awards;
      const awards = [
        { ...first, itemId: 279318, itemName: null },
        { ...second, itemId: 999001, itemName: 'Strange Bag' },
        ...rest,
      ];
      const items = [
        {
          itemId: 279318,
          name: 'Pattern: Fel Cape',
          quality: 'epic',
          itemLevel: 60,
          slot: null,
          lines: ['Binds when picked up', '~Use: Teaches you how to sew a Fel Cape.'],
          iconUrl: icon,
          droppedBy: 'Umbrinoth',
          source: 'wowhead',
          checkedAt: 1,
        },
      ];
      return { ...result, data: { ...data, awards, items } };
    }) as typeof client.read;
    await desk.load();
    await flush();

    const tip = () => clean(root.querySelector('#item-tip'));
    const hover = (item: string) =>
      row(item)
        ?.querySelector('[data-item]')
        ?.dispatchEvent(new Event('mouseover', { bubbles: true }));
    expect(row('Pattern: Fel Cape')?.querySelector('.icon')?.getAttribute('style')).toContain(icon);
    expect(row('Pattern: Fel Cape')?.querySelector('.item-name.epic')).not.toBeNull();
    hover('Pattern: Fel Cape');
    for (const text of ['Item Level 60', 'Use: Teaches you', 'Dropped by Umbrinoth']) {
      expect(tip()).toContain(text);
    }
    hover('Strange Bag');
    expect(tip()).toContain('No details for this item yet');
  });

  it('filters by player, roll type, and slot, together and with the raid', async () => {
    const { desk, root, button } = await openDesk();
    const select = (label: string) =>
      root.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
    const pick = async (label: string, option: string) => {
      const field = select(label);
      field.value = [...field.options].find((o) => clean(o) === option)!.value;
      field.dispatchEvent(new Event('change'));
      await flush();
    };
    const items = () => [...root.querySelectorAll('.row .item-name')].map(clean);
    const options = (label: string) => [...select(label).options].map(clean);

    expect(options('Roll type')).toEqual([
      'All roll types',
      'BIS',
      'Mainspec',
      'Offspec',
      'No roll',
      'Disenchanted',
    ]);
    // Only winners: Tamsin rolled and won nothing.
    expect(options('Player')).toContain('Kaelthir');
    expect(options('Player')).not.toContain('Tamsin');
    expect(options('Item slot')).toContain('Ring');
    expect(options('Item slot')).not.toContain('Neck');
    expect(button(root, 'Clear filters')).toBeUndefined();

    await pick('Player', 'Kaelthir');
    expect(items()).toHaveLength(4);
    await pick('Item slot', 'Ring');
    expect(items()).toEqual(['Ring of Feral Hunger', 'Band of Fallen Ambition']);
    await pick('Raid', 'Mon, Dec 14');
    expect(items()).toEqual([]);
    expect(clean(root.querySelector('.list .note'))).toBe('No loot matches these filters.');

    button(root, 'Clear filters').click();
    await flush();
    expect(['Player', 'Roll type', 'Item slot'].map((label) => select(label).value)).toEqual([
      '',
      '',
      '',
    ]);
    expect(items()).toHaveLength(8);
    await pick('Raid', 'All events');
    await pick('Roll type', 'Offspec');
    expect(items()).toEqual(['Webwoven Sash']);
    await pick('Roll type', 'No roll');
    expect(items()).toEqual(['Corrupted Helm of the Harbinger']);
    await pick('Roll type', 'Disenchanted');
    expect(items()).toEqual(['Earthshaker Sabatons']);

    // A one-hander fits either hand; a two-hander is a main hand.
    await pick('Roll type', 'All roll types');
    await pick('Item slot', 'Main hand');
    expect(items()).toEqual(['Parallax', 'Edge of Obsession', "Dream's Divide"]);
    await pick('Item slot', 'Off hand');
    expect(items()).toEqual(['Edge of Obsession', 'Barrow Bastion']);

    await desk.selectTier('first');
    await flush();
    expect(select('Item slot').value).toBe('');
    expect(items()).toHaveLength(16);
  });

  it('counts each raid’s loot in its heading, and folds the raid', async () => {
    const { desk, root, button } = await openDesk();
    const totals = () => [...root.querySelectorAll('.night .total')].map(clean);
    const rows = () => root.querySelectorAll('.row:not(.head)').length;
    const heading = () => root.querySelector<HTMLButtonElement>('.night button')!;
    expect(totals()).toEqual(['8 items', '8 items']);

    heading().click();
    await flush();
    expect(heading().getAttribute('aria-expanded')).toBe('false');
    expect(rows()).toBe(8);
    expect(totals()).toEqual(['8 items', '8 items']);

    // A filter counts what it leaves, folded or not; the raid on its own always shows.
    desk.filterBy('player', 'kaelthir');
    await flush();
    expect(totals()).toEqual(['1 of 8 items', '3 of 8 items']);
    expect(rows()).toBe(3);
    desk.selectNight('2026-12-14');
    await flush();
    expect(rows()).toBe(1);
    desk.selectNight('');
    button(root, 'Clear filters').click();
    await flush();
    expect(rows()).toBe(8);

    heading().click();
    await flush();
    expect(heading().getAttribute('aria-expanded')).toBe('true');
    expect(rows()).toBe(16);
  });

  it('unfolds a raid when an award is added to it', async () => {
    const { desk, root, row } = await openDesk();
    desk.toggleNight('2026-12-14');
    desk.add();
    desk.typeItem('Riftbite');
    desk.change({ winner: 'Caddoc', rollType: 'ms', reason: 'Missing from the export' });
    await desk.saveDraft(submit());
    await flush();
    expect(clean(row('Riftbite'))).toContain('Caddoc Added Mainspec');
    expect(clean(root.querySelector('.night .total'))).toBe('9 items');
  });

  it('drops a player filter once a correction leaves them with no loot', async () => {
    const { desk, root, row, button } = await openDesk();
    desk.filterBy('player', 'elowen');
    await flush();
    button(row('Gemcutter')!, 'Edit').click();
    desk.change({ winner: 'Oswyn', reason: 'Traded after the raid' });
    await desk.saveDraft(submit());
    await flush();
    expect(desk.filtered).toBe(false);
    expect(root.querySelectorAll('.row:not(.head)')).toHaveLength(16);
  });

  it('corrects an award, keeps the history, and goes back to the export', async () => {
    const { desk, root, row, button, form, status } = await openDesk();
    button(row('Inverted Stopwatch')!, 'Edit').click();
    await flush();
    const save = () => button(form()!, 'Save');
    expect(save().disabled).toBe(true);
    desk.change({ winner: 'Fenwick', reason: 'Traded after the raid' });
    await flush();
    expect(clean(form()!.querySelector('.effect'))).toBe('Uses Fenwick’s BIS for one trinket.');
    expect(save().disabled).toBe(false);
    await desk.saveDraft(submit());
    await flush();
    expect(status()).toBe('Saved Inverted Stopwatch.');
    expect(clean(row('Inverted Stopwatch'))).toContain('Fenwick Edited BIS');

    button(row('Inverted Stopwatch')!, 'Rolls').click();
    await flush();
    expect(clean(root.querySelector('.panel'))).toContain(
      'Aeryn changed Inverted Stopwatch, Bloodfen Il, BIS to Inverted Stopwatch, Fenwick, BIS. Traded after the raid',
    );
    button(root, 'Back to the export').click();
    await flush();
    expect(clean(row('Inverted Stopwatch'))).toContain('Bloodfen Il BIS');
  });

  it('won’t save a second BIS win for a slot', async () => {
    const { desk, row, button, form } = await openDesk();
    button(row('Edge of Obsession')!, 'Edit').click();
    desk.change({ winner: 'Nimue', reason: 'Wrong person' });
    await flush();
    expect(clean(form()!.querySelector('.effect.blocked'))).toBe(
      'Nimue already used BIS for weapons on Parallax. Change the winner or roll type.',
    );
    expect(button(form()!, 'Save').disabled).toBe(true);
    desk.change({ rollType: 'ms' });
    await flush();
    expect(clean(form()!.querySelector('.effect'))).toBe(
      'Kaelthir gets their BIS for weapons back.',
    );
    expect(button(form()!, 'Save').disabled).toBe(false);
  });

  it('removes and restores an award', async () => {
    const { desk, row, button, status } = await openDesk();
    button(row('Webwoven Sash')!, 'Edit').click();
    desk.change({ reason: 'Never dropped' });
    await desk.removeAward();
    await flush();
    expect(clean(row('Webwoven Sash'))).toContain('Removed · Officers only');
    button(row('Webwoven Sash')!, 'Restore').click();
    await flush();
    expect(status()).toBe('Restored Webwoven Sash.');
    expect(clean(row('Webwoven Sash'))).not.toContain('Officers only');
  });

  it('adds a missing award by item name or id', async () => {
    const { desk, row, form } = await openDesk();
    desk.add();
    desk.typeItem('riftb');
    await flush();
    expect(desk.itemMatches).toEqual(['Riftbite']);
    desk.typeItem('not an item at all');
    await flush();
    expect(clean(form()!.querySelector('.effect'))).toBe('No item by that name. Try its item ID.');
    expect(form()!.querySelector<HTMLSelectElement>('[name="night"]')?.value).toBe('2026-12-14');
    desk.typeItem('Riftbite');
    desk.change({
      night: '2026-12-09',
      winner: 'Caddoc',
      rollType: 'bis',
      reason: 'Missing from the export',
    });
    await desk.saveDraft(submit());
    await flush();
    expect(clean(row('Riftbite'))).toContain('Caddoc Added BIS');
    expect(desk.awards.find((a) => a.itemName === 'Riftbite')?.night).toBe('2026-12-09');
  });

  it('imports a night twice without doubling it, and explains a wrong paste', async () => {
    const { desk, root, button, status } = await openDesk();
    const paste = async (text: string) => {
      if (!desk.importing) button(root, 'Import from Gargul').click();
      await flush();
      const form = root.querySelector<HTMLFormElement>('form.box')!;
      form.querySelector('textarea')!.value = text;
      await desk.importLoot({ preventDefault() {}, target: form } as unknown as Event);
      await flush();
    };
    await paste('2026-12-21;Bram;279036');
    expect(clean(root.querySelector('.error'))).toContain('complete Gargul export');
    const { gargulExport } = await import('../fixtures/loot');
    await paste(gargulExport());
    expect(status()).toBe('No new awards, 16 already here.');
    expect(root.querySelectorAll('.row:not(.head)')).toHaveLength(16);
  });

  it('starts a tier, archives the last one, and keeps its awards', async () => {
    const { desk, root } = await openDesk();
    desk.openTier('new');
    expect(desk.tierName).toBe('Tier 2');
    desk.tierStartsOn = '2026-12-14';
    await desk.saveTier(submit());
    await flush();
    // The demo's clock is before that night, so Tier 1 runs until then.
    expect(desk.tiers.map((t) => t.name)).toEqual(['Tier 2', 'Tier 1']);
    expect(desk.nights.map((n) => n.night)).toEqual(['2026-12-14']);
    await desk.selectTier('first');
    await flush();
    expect(desk.nights.map((n) => n.night)).toEqual(['2026-12-09']);
    expect(root.querySelectorAll('.row:not(.head)')).toHaveLength(8);
  });

  it('links each winner to their loot log, on both views', async () => {
    const { root, row, button } = await openDesk();
    expect(row('Inverted Stopwatch')?.querySelector('a')?.getAttribute('href')).toBe(
      '/loot/bloodfen-il',
    );
    expect(row('Earthshaker Sabatons')?.querySelector('a')).toBeNull();
    button(root, 'BIS slots').click();
    await flush();
    const grid = root.querySelector('vintage-bis-grid')!.shadowRoot!;
    const links = [...grid.querySelectorAll('tbody th a')].map((a) => a.getAttribute('href'));
    expect(links).toContain('/loot/bloodfen-il');
    expect(links).toHaveLength(grid.querySelectorAll('tbody tr').length);
  });

  it('keeps recruits and pugs in a collapsed table of their own', async () => {
    const { desk, root } = await openDesk();
    desk.show('slots');
    await flush();
    expect(root.querySelector('.others')).toBeNull();
    await getCommandClient().run('gargul-award-add', {
      night: '2026-12-14',
      itemId: 278311,
      winner: 'Pug Ger',
      rollType: 'bis',
      reason: 'Missing from the export',
    });
    await desk.load();
    await flush();
    const others = root.querySelector<HTMLDetailsElement>('details.others')!;
    expect(others.open).toBe(false);
    expect(clean(others.querySelector('summary'))).toBe('Recruits and pugs · 1');
    const names = (grid: Element) =>
      [...grid.shadowRoot!.querySelectorAll('tbody th')].map(clean).join();
    expect(names(others.querySelector('vintage-bis-grid')!)).toBe('Pug Ger');
    expect(names(root.querySelector('vintage-bis-grid')!)).not.toContain('Pug Ger');
  });

  it('marks each item icon with the item’s quality', async () => {
    const { desk, root } = await openDesk();
    desk.show('slots');
    await flush();
    const grid = root.querySelector('vintage-bis-grid')!.shadowRoot!;
    const items = [...grid.querySelectorAll<HTMLElement>('.won-item')];
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      const quality = findGearItem(Number(item.dataset.item))!.quality;
      expect(item.querySelector('.icon')?.classList.contains(quality)).toBe(true);
    }
  });

  it('opens the award behind a used slot', async () => {
    const { desk, root, button, form } = await openDesk();
    button(root, 'BIS slots').click();
    await flush();
    const grid = root.querySelector('vintage-bis-grid')!.shadowRoot!;
    grid.querySelector<HTMLElement>('[aria-label="Barrow Bastion"]')!.click();
    await flush();
    expect(desk.night).toBe('2026-12-09');
    expect(form()!.querySelector('input')?.value).toBe('Barrow Bastion');
  });
});

describe('/loot', () => {
  const openPage = async (persona: FixturePersona) => {
    await installFixtures(persona);
    document.body.innerHTML = '<vintage-loot-page></vintage-loot-page>';
    await flush();
    return document.querySelector('vintage-loot-page')!.shadowRoot!;
  };
  const openSlots = async (persona: FixturePersona) => {
    history.replaceState(null, '', '/loot?view=slots');
    return openPage(persona);
  };

  beforeEach(() => history.replaceState(null, '', '/loot'));

  it('shows raiders everyone’s used slots, with a two-hander in both hands', async () => {
    const root = await openSlots('raider');
    const grid = gridIn(root);
    const row = [...grid.querySelectorAll('tbody tr')].find((r) => clean(r)?.startsWith('Nimue'))!;
    expect(row.querySelector('.won-item')?.getAttribute('aria-label')).toBe('Parallax');
    expect(clean(row.querySelector('.held'))).toBe('2H');
  });

  it('links to the raider’s own list', async () => {
    const root = await openPage('raider');
    expect(root.querySelector('a[href="/gear"]')?.textContent).toBe('My BIS list');
  });

  it('counts each raider’s BIS wins and sorts by them, a two-hander once', async () => {
    const root = await openSlots('raider');
    const grid = gridIn(root);
    const rows = () =>
      [...grid.querySelectorAll('tbody tr')].map((r) => ({
        name: clean(r.querySelector('th')) ?? '',
        count: Number(clean(r.querySelector('.count'))),
        items: r.querySelectorAll('.won-item').length,
      }));
    const byName = rows();
    expect(byName.every((r) => r.count === r.items)).toBe(true);
    expect(byName.some((r) => r.count === 0)).toBe(true);

    const [name, count] = [...grid.querySelectorAll<HTMLElement>('.sort')];
    const sorted = (direction: number) =>
      [...byName].sort((a, b) => direction * (a.count - b.count) || a.name.localeCompare(b.name));
    count!.click();
    await flush();
    expect(rows()).toEqual(sorted(-1));
    expect(count!.closest('th')?.getAttribute('aria-sort')).toBe('descending');
    count!.click();
    await flush();
    expect(rows()).toEqual(sorted(1));
    name!.click();
    await flush();
    expect(rows()).toEqual(byName);
  });

  it('gives officers their controls, on the same two views', async () => {
    const root = await openPage('officer');
    const desk = root.querySelector('vintage-loot-desk')!.shadowRoot!;
    const labels = () => [...desk.querySelectorAll('button')].map(clean);
    expect(labels()).toEqual(
      expect.arrayContaining([
        'Loot log',
        'BIS slots',
        'Edit tier',
        'Start new tier',
        'Needs a look · 1',
        'Add award',
        'Import from Gargul',
        'Rolls',
        'Edit',
      ]),
    );

    // Correcting from BIS slots goes to the log, and so does the address.
    desk.querySelectorAll<HTMLElement>('.views button')[1]!.click();
    await flush();
    expect(location.search).toBe('?view=slots');
    gridIn(root).querySelector<HTMLElement>('[aria-label="Barrow Bastion"]')!.click();
    await flush();
    expect(location.search).toBe('');
    expect(desk.querySelector('vintage-award-form')).not.toBeNull();
  });

  it.each(['raider', 'leader'] as const)(
    'opens on a loot log a %s can only read',
    async (persona) => {
      const root = await openPage(persona);
      const desk = root.querySelector('vintage-loot-desk')!.shadowRoot!;
      const labels = () =>
        [...desk.querySelectorAll('button')].filter((b) => !b.closest('.night')).map(clean);
      expect(desk.querySelectorAll('.row:not(.head)')).toHaveLength(16);
      expect(labels().slice(0, 2)).toEqual(['Loot log', 'BIS slots']);
      expect(new Set(labels())).toEqual(new Set(['BIS slots', 'Loot log', 'Rolls']));
      expect(desk.querySelector('.issue, .tag, .ask, .gone')).toBeNull();
      desk.querySelector<HTMLElement>('.row-actions button')!.click();
      await flush();
      expect([...desk.querySelectorAll('.panel h3')].map(clean)).toEqual(['Rolls']);

      // The address keeps BIS slots, so Back from a character's page returns to it.
      desk.querySelectorAll<HTMLElement>('.views button')[1]!.click();
      await flush();
      expect(location.search).toBe('?view=slots');
      expect(gridIn(await openPage(persona))).toBeTruthy();
    },
  );

  it('is closed to recruits', async () => {
    const root = await openPage('recruit');
    expect(root.querySelector('vintage-loot-desk')).toBeNull();
    const direct = await getCommandClient().read('bis-slots-get', {});
    expect(direct.success).toBe(false);
  });
});

describe('/loot/<name>', () => {
  const openLog = async (persona: FixturePersona, name: string) => {
    await installFixtures(persona);
    const page = document.createElement('vintage-character-loot-page') as CharacterLoot;
    page.character = name;
    document.body.replaceChildren(page);
    await flush();
    return page.shadowRoot!;
  };

  it('shows a raider everything a character won', async () => {
    const root = await openLog('raider', 'nimue');
    expect(clean(root.querySelector('h1'))).toBe('Nimue');
    expect(clean(root.querySelector('h2'))).toBe('Tier 1');
    const items = [...root.querySelectorAll('li')].map(clean);
    expect(items).toContain('Parallax Mon, Dec 14 BIS');
    expect(items).toContain('Webwoven Sash Mon, Dec 14 Offspec');
    expect(root.querySelector('.head a')?.getAttribute('href')).toMatch(/^\/gear\/./);
  });

  it('says when there is nothing for that name, and is closed to recruits', async () => {
    const none = await openLog('raider', 'nobody-here');
    expect(clean(none.querySelector('.error'))).toBe('No loot recorded for nobody-here.');
    const closed = await openLog('recruit', 'nimue');
    expect(closed.querySelector('h1')).toBeNull();
    expect(clean(closed.querySelector('.lead'))).toBe('Loot is for raiders and officers.');
  });
});
