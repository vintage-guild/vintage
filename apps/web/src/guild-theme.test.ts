// The guild's colors on the page: applied from guild-theme-get, cached, and re-applied by
// public/first-paint.js before the next first paint.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CommandResult } from '@vintage/guild-kit';
import type { GuildTheme } from '@vintage/site/contract';
import { type CommandClient, setCommandClient } from '@vintage/ui-kit/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyGuildTheme,
  GUILD_THEME_STORAGE_KEY,
  GUILD_THEME_STYLE_ID,
  guildThemeCss,
  loadGuildTheme,
} from './guild-theme';

const CSS: GuildTheme['css'] = {
  'vintage-dark': { '--color-accent-primary': '#d19a55', '--color-text-accent': '#e0ae6e' },
  'vintage-parchment': { '--color-accent-primary': '#a62f1a' },
};

const style = () => document.getElementById(GUILD_THEME_STYLE_ID);

let restore: CommandClient | undefined;
beforeEach(() => {
  style()?.remove();
  localStorage.clear();
});
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
});

describe('guildThemeCss', () => {
  it('writes one rule per theme that outranks the token stylesheet', () => {
    expect(guildThemeCss(CSS)).toBe(
      ':root:not([data-theme="vintage-parchment"]) { --color-accent-primary: #d19a55; --color-text-accent: #e0ae6e; }\n' +
        ':root[data-theme="vintage-parchment"] { --color-accent-primary: #a62f1a; }',
    );
  });

  it('is empty when no theme has colors', () => {
    expect(guildThemeCss({ 'vintage-dark': {}, 'vintage-parchment': {} })).toBe('');
    expect(guildThemeCss(null)).toBe('');
  });

  it('drops anything but a custom property set to #rrggbb', () => {
    const bad = {
      'vintage-dark': {
        '--color-accent-primary': 'red; } body { display: none',
        color: '#ffffff',
        '--color-text-accent': '#E0AE6E',
        '--ok': '#123456',
      },
    } as unknown as GuildTheme['css'];
    expect(guildThemeCss(bad)).toBe(
      ':root:not([data-theme="vintage-parchment"]) { --ok: #123456; }',
    );
  });
});

describe('applyGuildTheme', () => {
  it('puts the colors in one <style> in the head and remembers them', () => {
    applyGuildTheme(CSS);
    applyGuildTheme(CSS);
    expect(document.querySelectorAll(`#${GUILD_THEME_STYLE_ID}`)).toHaveLength(1);
    expect(style()?.parentElement).toBe(document.head);
    expect(style()?.textContent).toBe(guildThemeCss(CSS));
    expect(JSON.parse(localStorage.getItem(GUILD_THEME_STORAGE_KEY) ?? 'null')).toEqual(CSS);
  });

  it('takes them off, and forgets them, when the guild goes back to the default colors', () => {
    applyGuildTheme(CSS);
    applyGuildTheme({ 'vintage-dark': {}, 'vintage-parchment': {} });
    expect(style()).toBeNull();
    expect(localStorage.getItem(GUILD_THEME_STORAGE_KEY)).toBeNull();
  });
});

describe('loadGuildTheme', () => {
  const answer = (result: CommandResult) => {
    restore = setCommandClient({
      read: (async () => result) as never,
      run: vi.fn(),
    } as CommandClient);
  };

  it('applies what guild-theme-get answers', async () => {
    answer({ success: true, data: { dark: {}, light: {}, css: CSS, updatedAt: 1 } });
    await loadGuildTheme();
    expect(style()?.textContent).toBe(guildThemeCss(CSS));
  });

  it('keeps the cached colors when the server cannot answer', async () => {
    applyGuildTheme(CSS);
    answer({ success: false, error: { code: 'COMMAND_NOT_FOUND', message: 'Unknown command' } });
    await loadGuildTheme();
    expect(style()?.textContent).toBe(guildThemeCss(CSS));
  });
});

describe('first paint', () => {
  const firstPaint = readFileSync(join(__dirname, '../public/first-paint.js'), 'utf8');
  const run = () => new Function(firstPaint)();

  it('applies the cached colors exactly as the app does', () => {
    localStorage.setItem(GUILD_THEME_STORAGE_KEY, JSON.stringify(CSS));
    run();
    expect(style()?.textContent).toBe(guildThemeCss(CSS));
  });

  it('drops tampered values the same way', () => {
    const bad = { 'vintage-dark': { '--a': 'red', '--b': '#abcdef', c: '#000000' } };
    localStorage.setItem(GUILD_THEME_STORAGE_KEY, JSON.stringify(bad));
    run();
    expect(style()?.textContent).toBe(guildThemeCss(bad as never));
  });

  it('adds nothing without a cached theme, or with a broken one', () => {
    run();
    expect(style()).toBeNull();
    localStorage.setItem(GUILD_THEME_STORAGE_KEY, '{not json');
    run();
    expect(style()).toBeNull();
  });
});
