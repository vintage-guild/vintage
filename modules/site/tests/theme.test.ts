import { contrastRatio, tokens } from '@vintage/design-tokens';
import type { Caller } from '@vintage/guild-kit';
import { fixedClock, makeCaller, testRegistry } from '@vintage/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { siteCommands } from '../src/commands';
import { type GuildTheme, STARTER_THEME } from '../src/contract';
import type { SiteDeps } from '../src/store';
import { createMemorySiteDeps } from '../src/testing';

const NOW = Date.UTC(2026, 11, 10, 19);

const officer = makeCaller('officer');
const leader = makeCaller('leader');
const visitor = makeCaller('public');

let deps: ReturnType<typeof createMemorySiteDeps>;
let registry: ReturnType<typeof testRegistry<SiteDeps>>;

beforeEach(() => {
  deps = createMemorySiteDeps();
  registry = testRegistry<SiteDeps>([...siteCommands], fixedClock(NOW));
});

const run = (name: string, input: unknown, caller: Caller) =>
  registry.execute({ name, input, caller }, deps);

const code = (result: Awaited<ReturnType<typeof run>>) =>
  result.success ? 'OK' : result.error?.code;

const read = async () => {
  const result = await run('guild-theme-get', {}, visitor);
  if (!result.success) throw new Error(`guild-theme-get failed: ${result.error?.code}`);
  return result.data as GuildTheme;
};

/** A bone, tan and ink guild's colors, every pair AA on Vintage's surfaces. */
const TAN = {
  dark: { accent: '#D19A55', highlight: '#e0ae6e', secondary: '#f0705a' },
  light: { accent: '#a62f1a', highlight: '#a62f1a', secondary: '#7a4e1c' },
};

describe('guild-theme-get', () => {
  it("answers Vintage's colors (no overrides) to anyone until an officer saves some", async () => {
    expect(await read()).toEqual(STARTER_THEME);
  });
});

describe('guild-theme-set', () => {
  it('saves both themes, lowercased, and answers the CSS the site sets', async () => {
    const result = await run('guild-theme-set', TAN, officer);
    expect(code(result)).toBe('OK');
    const theme = await read();
    expect(theme.dark).toEqual({ accent: '#d19a55', highlight: '#e0ae6e', secondary: '#f0705a' });
    expect(theme.updatedAt).toBe(NOW);
    expect(theme.css['vintage-dark']).toMatchObject({
      '--color-accent-primary': '#d19a55',
      '--color-accent-contrast': '#100f15',
      '--color-text-accent': '#e0ae6e',
    });
    expect(theme.css['vintage-parchment']).toMatchObject({
      '--color-accent-primary': '#a62f1a',
      '--color-accent-contrast': '#f3ead7',
    });
    expect(theme).not.toHaveProperty('updatedBy');
  });

  it('replaces the whole theme: a color left out goes back to the default', async () => {
    await run('guild-theme-set', TAN, officer);
    await run('guild-theme-set', { dark: { highlight: '#e0ae6e' } }, officer);
    const theme = await read();
    expect(theme.dark).toEqual({ highlight: '#e0ae6e' });
    expect(theme.light).toEqual({});
    expect(theme.css['vintage-parchment']).toEqual({});
  });

  it('resets to the default colors with {}', async () => {
    await run('guild-theme-set', TAN, officer);
    expect(code(await run('guild-theme-set', {}, officer))).toBe('OK');
    const theme = await read();
    expect(theme.css).toEqual(STARTER_THEME.css);
    expect(theme.updatedAt).toBe(NOW);
  });

  it('rejects blue only on dark cards without overwriting the saved palette', async () => {
    const accent = '#1048f8';
    const dark = tokens['vintage-dark'];
    expect(contrastRatio(accent, dark['color.surface.canvas'])).toBeCloseTo(3.001, 3);
    expect(contrastRatio(accent, dark['color.surface.raised'])).toBeCloseTo(2.472, 3);

    expect(code(await run('guild-theme-set', TAN, officer))).toBe('OK');
    const before = await read();
    const put = vi.spyOn(deps.site, 'putTheme');
    const result = await run('guild-theme-set', { dark: { accent } }, officer);
    expect(code(result)).toBe('LOW_CONTRAST');
    expect(result.error?.message).toContain('dark: Buttons and focus ring against a card');
    expect(result.error?.message).not.toContain('against the page');
    expect(put).not.toHaveBeenCalled();
    expect(await read()).toEqual(before);
  });

  it('reads a previously saved blue accent without rewriting it', async () => {
    const dark = { accent: '#1048f8' };
    await deps.site.putTheme({
      guildId: officer.guildId,
      dark,
      light: {},
      updatedAt: NOW,
      updatedBy: 'officer',
    });
    const put = vi.spyOn(deps.site, 'putTheme');
    const theme = await read();
    expect(theme.dark).toEqual(dark);
    expect(theme.css['vintage-dark']['--color-focus-ring']).toBe(dark.accent);
    expect(put).not.toHaveBeenCalled();
  });

  it('rejects insufficient parchment contrast on both surfaces', async () => {
    const result = await run('guild-theme-set', { light: { accent: '#e0ae6e' } }, officer);
    expect(code(result)).toBe('LOW_CONTRAST');
    expect(result.error?.message).toContain('light: Buttons and focus ring against the page');
    expect(result.error?.message).toContain('light: Buttons and focus ring against a card');
    expect(deps.site.themes.size).toBe(0);
  });

  it('refuses button text that would not read on the button', async () => {
    const result = await run('guild-theme-set', { dark: { accent: '#777777' } }, officer);
    expect(code(result)).toBe('LOW_CONTRAST');
    expect(result.error?.message).toContain('dark: Button text on the button');
    expect(result.error?.suggestion).toBeTruthy();
    expect(deps.site.themes.size).toBe(0);
  });

  it('refuses a highlight too dark for the dark page or a card', async () => {
    const result = await run('guild-theme-set', { dark: { highlight: '#7a4e1c' } }, officer);
    expect(code(result)).toBe('LOW_CONTRAST');
    expect(result.error?.message).toContain('dark: Highlighted words on the page');
    expect(result.error?.message).toContain('dark: Highlighted words on a card');
  });

  it('refuses a highlight too light for the light page', async () => {
    const result = await run('guild-theme-set', { light: { highlight: '#e0ae6e' } }, officer);
    expect(code(result)).toBe('LOW_CONTRAST');
    expect(result.error?.message).toMatch(/^Some colors are hard to read: light: /);
  });

  it('refuses a second accent its text, or the page, would not read on', async () => {
    const result = await run('guild-theme-set', { light: { secondary: '#d19a55' } }, officer);
    expect(code(result)).toBe('LOW_CONTRAST');
    expect(result.error?.message).toContain('light: Second accent as text on the page');
  });

  it.each([
    ['a named color', { dark: { accent: 'tan' } }],
    ['a short hex', { dark: { accent: '#d95' } }],
    ['alpha', { dark: { accent: '#d19a55ff' } }],
    ['a misspelled role', { dark: { highlite: '#e0ae6e' } }],
    ['an unknown theme', { parchment: { accent: '#a62f1a' } }],
  ])('rejects %s', async (_what, input) => {
    expect(code(await run('guild-theme-set', input, officer))).toBe('VALIDATION_ERROR');
  });

  it('is for officers only', async () => {
    expect(code(await run('guild-theme-set', TAN, leader))).toBe('COMMAND_NOT_FOUND');
    expect(code(await run('guild-theme-set', TAN, visitor))).toBe('COMMAND_NOT_FOUND');
  });

  it('keeps each guild to its own colors', async () => {
    await run('guild-theme-set', TAN, officer);
    const other = makeCaller('public', { guildId: 'other-guild' });
    const result = await run('guild-theme-get', {}, other);
    expect(result.data).toEqual(STARTER_THEME);
  });
});
