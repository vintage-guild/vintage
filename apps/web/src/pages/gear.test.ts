import { Updates } from '@lushly-dev/fast-element';
import { getCommandClient } from '@vintage/ui-kit/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFixtures } from '../fixtures';
import type { FixturePersona } from '../fixtures/persona';
import { setSession } from '../session';
import type { Page } from './gear';
import './gear';

const HUNTER_LINK =
  'https://www.wowhead.com/forever/gear-planner/hunter/orc/FQBgcL8BRvgwXhGwXlQ8A4Ci64XiRGvgakgdATAA0dXBB47u41UYBC47-q8AosDAD48UhBF47130oZAG47sEBH47uE1UYBI48Ue0oXBJ47vD8Aok3BK47qd13YAL472BAM47uBAN1MRAO0c5BP0L8zIaBQz6MzIqBR0L61jYBS47xq8A22KAY46uz';

const flush = async () => {
  for (let i = 0; i < 10; i++) {
    await Updates.next();
    await new Promise((r) => setTimeout(r, 0));
  }
};

const open = async (persona: FixturePersona, path = '/gear') => {
  await installFixtures(persona);
  history.replaceState(null, '', path);
  document.body.innerHTML = '<vintage-gear-page></vintage-gear-page>';
  await flush();
  const page = document.querySelector<Page>('vintage-gear-page')!;
  const root = page.shadowRoot!;
  const slot = (name: string) => root.querySelector<HTMLElement>(`[data-slot="${name}"]`)!;
  const text = (name: string) => slot(name).textContent?.replace(/\s+/g, ' ').trim();
  return { page, root, slot, text };
};

/** A raider's character id, as a link to their list has it. */
const characterOf = async (name: string) => {
  const slots = await getCommandClient().read<{
    raiders: { characterId: string; name: string }[];
  }>('bis-slots-get', {});
  return slots.data!.raiders.find((r) => r.name === name)!.characterId;
};

beforeEach(() => {
  vi.stubGlobal('fetch', async () => ({
    ok: true,
    json: async () => ({ 278932: [41, 'Legs\tPlate', '~Equip: Hits hard.'] }),
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  setSession(null);
  document.body.replaceChildren();
});

describe('/gear', () => {
  it('clears a location with no drops for the newly opened slot', async () => {
    const { page } = await open('raider');
    page.openSlot('head');
    page.place = "Onyxia's Lair";
    expect(page.found.length).toBeGreaterThan(0);
    page.openSlot('chest');
    expect(page.place).toBe('');
    expect(page.found.length).toBeGreaterThan(0);
  });

  it('shows visitors the sign-in card', async () => {
    const { root } = await open('visitor');
    expect(root.querySelector('vintage-sign-in-card')).not.toBeNull();
  });

  it('shows the list with the slots a BIS win used, and when', async () => {
    const { root, slot, text } = await open('raider');
    expect(text('legs')).toBe('LegsBIS used Undertow Legplates Well of Sorrow, The Barrow Deeps');
    expect(text('head')).toBe('Head Empty');
    // The win sits beside the trinket it is for, though the list has it second.
    expect(text('trinket-2')).toContain('BIS used');
    expect(text('trinket-1')).toBe('Trinket 1 Empty');

    slot('legs').dispatchEvent(new Event('focusin', { bubbles: true }));
    const tip = root.querySelector<HTMLElement>('.item-tip')!;
    expect(tip.hidden).toBe(false);
    expect([...tip.children].map((el) => el.textContent)).toEqual([
      'Undertow Legplates',
      'Item Level 68',
      'LegsPlate',
      'Equip: Hits hard.',
      'Well of Sorrow, The Barrow Deeps',
      'Won on December 9, 2026',
    ]);
    expect(slot('legs').getAttribute('aria-describedby')).toBe(tip.id);
  });

  it('picks, replaces, and clears by hand', async () => {
    const { page, root, slot, text } = await open('raider');
    slot('chest').click();
    page.query = 'onyxia';
    await flush();
    const names = () =>
      [...root.querySelectorAll('.pick .item-name')].map((el) => el.textContent?.trim());
    expect(names().length).toBeGreaterThan(0);
    page.query = 'no such item';
    await flush();
    expect(root.querySelector('.none-found')?.textContent).toBe('No items match.');

    // A two-hander empties the off hand.
    expect(text('off-hand')).toContain('Barrow Bastion');
    slot('main-hand').click();
    page.query = 'Key to the Kingdom';
    await flush();
    root.querySelector<HTMLElement>('.pick')!.click();
    await flush();
    expect(text('off-hand')).toBe('Off hand Two-hander');
    expect(root.querySelector('.status')?.textContent).toBe('Saved.');

    await page.clearSlot();
    await flush();
    expect(text('off-hand')).toBe('Off hand Empty');
  });

  it('moves a ring over rather than wearing it twice', async () => {
    const { page, slot, text } = await open('raider');
    slot('finger-2').click();
    await page.choose(280212);
    await flush();
    expect(text('finger-1')).toBe('Ring 1 Empty');
    expect(text('finger-2')).toContain('Band of Fallen Ambition');
  });

  it('offers no tier tokens and nothing for another class', async () => {
    const { page, slot } = await open('raider');
    slot('head').click();
    page.query = 'corrupted helm';
    expect(page.found).toEqual([]);
    page.query = '';
    expect(page.found.every((i) => !i.classes.length || i.classes.includes('warrior'))).toBe(true);
  });

  it('says what is wrong with a link', async () => {
    // A recruit keeps a list too, though used slots are for raiders.
    const { page, root } = await open('recruit');
    const submit = () => page.readLink(new Event('submit'));
    page.link = 'https://www.wowhead.com/forever/guide/classes/hunter/survival/bis-gear';
    await submit();
    await flush();
    expect(root.querySelector('#link-error')?.textContent).toContain('Open in Gear Planner');
    page.link = HUNTER_LINK;
    await submit();
    await flush();
    expect(root.querySelector('#link-error')?.textContent).toBe(
      'That set is for a hunter and Wendeline is a priest.',
    );
  });

  it('is read-only for someone else’s character, except for officers', async () => {
    await installFixtures('raider');
    const id = await characterOf('Kaelthir');
    const other = await open('raider', `/gear/${id}`);
    expect(other.root.querySelector('h2')?.textContent?.trim()).toBe('Kaelthir');
    expect(other.text('finger-1')).toContain('Ring of Feral Hunger');
    expect(other.root.querySelector('.import, .picker')).toBeNull();
    setSession(null);
    const officer = await open('officer', `/gear/${id}`);
    expect(officer.root.querySelector('.picker')).not.toBeNull();
  });

  it('shows the changes from a link and replaces the list', async () => {
    await installFixtures('officer');
    const id = await characterOf('Elowen');
    const { page, root, text } = await open('officer', `/gear/${id}`);
    page.link = HUNTER_LINK;
    await page.readLink(new Event('submit'));
    await flush();
    expect(root.querySelectorAll('.change')).toHaveLength(18);
    expect(text('head')).toBe('Head Empty');
    await page.replaceList();
    await flush();
    expect(text('head')).not.toBe('Head Empty');
    expect(root.querySelector('.changes')).toBeNull();
    page.link = HUNTER_LINK;
    await page.readLink(new Event('submit'));
    await flush();
    expect(root.querySelector('.status')?.textContent).toBe('Your list already matches that link.');
  });
});
