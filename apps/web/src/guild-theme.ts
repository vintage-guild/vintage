// The guild's colors on the site (the site module's `guild-theme-get`; officers set them in the
// quarters' Theme tab). They arrive as CSS custom properties per theme, which go in one <style>
// after Vintage's tokens. The last theme is kept in localStorage so public/first-paint.js can
// apply it before the first paint, and a later visit never flashes Vintage's colors.
import type { GuildTheme } from '@vintage/site/contract';
import { getCommandClient } from '@vintage/ui-kit/client';

/** localStorage key; public/first-paint.js reads it (and keeps its own copy of these rules). */
export const GUILD_THEME_STORAGE_KEY = 'vintage-guild-theme';
/** The <style> element both this file and first-paint.js write. */
export const GUILD_THEME_STYLE_ID = 'guild-theme';

/**
 * Each theme's rule. `:root` plus an attribute outranks the token stylesheet's own selectors
 * (`:root`, `[data-theme=…]`), so the order the sheets load in never matters. Dark is the
 * default, so it also covers a page with no data-theme.
 */
const SELECTORS: Record<keyof GuildTheme['css'], string> = {
  'vintage-dark': ':root:not([data-theme="vintage-parchment"])',
  'vintage-parchment': ':root[data-theme="vintage-parchment"]',
};

const NAME = /^--[a-z0-9-]+$/;
const HEX = /^#[0-9a-f]{6}$/;

/**
 * The stylesheet for a theme's custom properties, or '' when nothing is set. Anything but a
 * custom property set to a `#rrggbb` is dropped, so even a tampered cache can't inject CSS.
 */
export function guildThemeCss(css: Partial<GuildTheme['css']> | null | undefined): string {
  const rules: string[] = [];
  for (const [theme, selector] of Object.entries(SELECTORS)) {
    const props = css?.[theme as keyof GuildTheme['css']];
    if (!props || typeof props !== 'object') continue;
    const lines = Object.entries(props)
      .filter(([name, value]) => NAME.test(name) && typeof value === 'string' && HEX.test(value))
      .map(([name, value]) => `${name}: ${value};`);
    if (lines.length > 0) rules.push(`${selector} { ${lines.join(' ')} }`);
  }
  return rules.join('\n');
}

/** Put the guild's colors on the page (or take them off) and remember them for the next visit. */
export function applyGuildTheme(css: GuildTheme['css'] | null, doc: Document = document): void {
  const text = guildThemeCss(css);
  let style = doc.getElementById(GUILD_THEME_STYLE_ID);
  if (!text) {
    style?.remove();
  } else {
    if (!style) {
      style = doc.createElement('style');
      style.id = GUILD_THEME_STYLE_ID;
      doc.head.append(style);
    }
    if (style.textContent !== text) style.textContent = text;
  }
  try {
    if (text) localStorage.setItem(GUILD_THEME_STORAGE_KEY, JSON.stringify(css));
    else localStorage.removeItem(GUILD_THEME_STORAGE_KEY);
  } catch {
    // Private mode or blocked storage: the colors still apply to this page.
  }
}

/**
 * Read the guild's colors and apply them. When the server can't answer, the cached colors
 * first-paint.js applied stay, so a hiccup never swaps the guild's colors for Vintage's.
 */
export async function loadGuildTheme(): Promise<void> {
  try {
    const result = await getCommandClient().read<GuildTheme>('guild-theme-get');
    if (result.success && result.data) applyGuildTheme(result.data.css);
  } catch {
    // Keep whatever is on the page.
  }
}
