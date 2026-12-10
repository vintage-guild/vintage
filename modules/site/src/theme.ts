// The guild's colors over Vintage's themes (`guild-theme-get` / `guild-theme-set`). Re-exported
// by ./contract; kept in its own file so the profile and the theme change independently.
import type { AccentColors } from '@vintage/design-tokens';

/** The themes a guild colors, by the name officers see, and the `data-theme` each one is. */
export const GUILD_THEMES = { dark: 'vintage-dark', light: 'vintage-parchment' } as const;
export type GuildThemeKey = keyof typeof GUILD_THEMES;
export type GuildThemeName = (typeof GUILD_THEMES)[GuildThemeKey];

/** A guild's colors per theme. A role left out (or a theme left empty) keeps Vintage's. */
export type GuildThemeColors = Record<GuildThemeKey, AccentColors>;

/** What `guild-theme-get` answers. */
export interface GuildTheme extends GuildThemeColors {
  /**
   * The CSS custom properties the site sets for each `data-theme`, derived from the colors
   * (`accentOverrides`): empty for a theme with no colors, so Vintage's tokens show.
   */
  css: Record<GuildThemeName, Record<string, string>>;
  /** Null while no officer has saved colors. */
  updatedAt: number | null;
}

/** The theme before any save: Vintage's colors everywhere. */
export const STARTER_THEME: GuildTheme = {
  dark: {},
  light: {},
  css: { 'vintage-dark': {}, 'vintage-parchment': {} },
  updatedAt: null,
};
