// A character's crafting page: `#<profession>` (a profession linked from the roster) scrolls to
// that profession once it has rendered, and each recipe's name takes its item's quality color.
import { vi } from 'vitest';

// A browser's frame is ~16ms away, later than a zero timeout; happy-dom's comes sooner. FAST reads
// requestAnimationFrame when it loads, so set it before the imports.
vi.hoisted(() => {
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16) as never;
});

import { Updates } from '@lushly-dev/fast-element';
import type { CharacterRecipes, RecipeDetail } from '@vintage/armory/contract';
import type { CommandResult } from '@vintage/guild-kit';
import { type CommandClient, setCommandClient } from '@vintage/ui-kit/client';
import { afterEach, describe, expect, it } from 'vitest';

const ICON = 'https://render.worldofwarcraft.com/forever-us/icons/56/133122.jpg';

const character: CharacterRecipes = {
  name: 'Cast',
  surname: 'Iron',
  slug: 'cast-iron',
  level: 25,
  className: 'Warrior',
  profileUrl: null,
  professions: ['Mining', 'Blacksmithing'].map((profession) => ({
    profession,
    skill: 150,
    maxSkill: 150,
    known:
      profession === 'Blacksmithing'
        ? [
            {
              id: 1,
              name: 'Lionheart Helm',
              itemId: 12640,
              quality: 'epic',
              iconUrl: ICON,
              summary: 'Head, Plate · +18 Strength',
            },
            {
              id: 2,
              name: 'Rough Sharpening Stone',
              itemId: 2862,
              quality: 'common',
              iconUrl: null,
              summary: null,
            },
            {
              id: 3,
              name: 'Not Synced Yet',
              itemId: null,
              quality: null,
              iconUrl: null,
              summary: null,
            },
          ]
        : [],
    missing: [],
  })),
};

/** An enchant: no item, so its lines are what it does. */
const detail: RecipeDetail = {
  id: 'd1',
  guildId: 'vintage',
  recipeId: 3,
  itemId: null,
  itemName: null,
  quality: null,
  quantity: 1,
  lines: ['~Permanently enchant a necklace to increase Strength by 5.'],
  reagents: [{ name: 'Mote of Magic', quantity: 2 }],
  syncedAt: 1,
};

let restore: CommandClient | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

/** Open Cast Iron's crafting page at `url`. */
async function open(url: string): Promise<Element | null> {
  restore = setCommandClient({
    read: async <T>(name: string) =>
      ({
        success: true,
        data: name === 'armory-recipe-get' ? { detail } : character,
      }) as CommandResult<T>,
    run: async <T>() => ({ success: false }) as CommandResult<T>,
  });
  history.replaceState(null, '', url);
  await import('./professions');
  document.body.innerHTML = '<vintage-professions-page></vintage-professions-page>';
  return document.querySelector('vintage-professions-page');
}

describe('a character’s crafting page', () => {
  it('scrolls to the profession in the link once it renders', async () => {
    const scrolled: string[] = [];
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {
      scrolled.push(location.hash);
    });
    const page = await open('/professions/character/cast-iron#blacksmithing');
    const section = () => page?.shadowRoot?.getElementById('blacksmithing');

    for (let i = 0; i < 20 && scrolled.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 0));
      await Updates.next();
    }
    expect(section()).toBeTruthy();
    expect(scrolled).toEqual(['#blacksmithing']);
  });

  it('colors each recipe name by its item’s quality', async () => {
    const page = await open('/professions/character/cast-iron');
    const links = () => [...(page?.shadowRoot?.querySelectorAll('a.recipe-link') ?? [])];
    for (let i = 0; i < 20 && links().length === 0; i++) {
      await new Promise((r) => setTimeout(r, 0));
      await Updates.next();
    }
    const link = (name: string) => links().find((a) => a.textContent?.includes(name));
    const quality = (name: string) =>
      link(name)?.querySelector('.item-name')?.classList.value.trim();
    expect(quality('Lionheart Helm')).toBe('item-name epic');
    expect(quality('Rough Sharpening Stone')).toBe('item-name common');
    expect(quality('Not Synced Yet')).toBe('item-name');
    // The item's icon in its quality color and what it is; the profession's icon until it syncs.
    const icon = link('Lionheart Helm')?.querySelector('img');
    expect(icon?.getAttribute('src')).toBe(ICON);
    expect(icon?.classList.contains('epic')).toBe(true);
    expect(link('Lionheart Helm')?.querySelector('.summary')?.textContent).toBe(
      'Head, Plate · +18 Strength',
    );
    expect(link('Not Synced Yet')?.querySelector('img')?.getAttribute('src')).toBeTruthy();
    expect(link('Not Synced Yet')?.querySelector('.summary')).toBeNull();
  });

  it('shows what an enchant does before what it takes', async () => {
    const page = await open('/professions/character/cast-iron');
    const link = () => page?.shadowRoot?.querySelector('[data-recipe="3"]');
    for (let i = 0; i < 20 && !link(); i++) {
      await new Promise((r) => setTimeout(r, 0));
      await Updates.next();
    }
    link()?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, composed: true }));
    const tip = page?.shadowRoot?.querySelector('#item-tip');
    expect(tip?.textContent).toContain('Loading');
    await vi.waitFor(() => expect(tip?.querySelector('.effect-text')).toBeTruthy());
    expect([...(tip?.children ?? [])].map((line) => line.textContent)).toEqual([
      'Not Synced Yet',
      'Permanently enchant a necklace to increase Strength by 5.',
      'Reagents',
      '2 × Mote of Magic',
      'Open it on Wowhead to see where it’s learned.',
    ]);
  });
});
