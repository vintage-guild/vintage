import { accentChecks, accentOverrides, HEX_COLOR } from '@vintage/design-tokens';
import { error, success } from '@vintage/guild-kit';
import { z } from 'zod';
import {
  GUILD_THEMES,
  type GuildTheme,
  type GuildThemeColors,
  type GuildThemeKey,
  STARTER_THEME,
} from '../contract';
import { command, type StoredTheme } from '../store';

const KEYS = Object.keys(GUILD_THEMES) as GuildThemeKey[];

/** The public view: the colors and the CSS they set, without who saved them. */
function toTheme(stored: StoredTheme | null): GuildTheme {
  if (!stored) return STARTER_THEME;
  return {
    dark: stored.dark,
    light: stored.light,
    css: {
      'vintage-dark': accentOverrides('vintage-dark', stored.dark),
      'vintage-parchment': accentOverrides('vintage-parchment', stored.light),
    },
    updatedAt: stored.updatedAt,
  };
}

export const guildThemeGet = command({
  name: 'guild-theme-get',
  description:
    'The guild’s colors over the site’s two themes (dark and light): per theme, the `accent` ' +
    '(buttons and focus), `highlight` (highlighted words and links), and `secondary` (the second ' +
    'accent), each a #rrggbb or absent for the default. `css` is the custom properties the site ' +
    'sets from them. `updatedAt` is null while the site shows its default colors.',
  tier: 'public',
  input: z.object({}),
  handler: async (_input, { guildId, deps }) => success(toTheme(await deps.site.getTheme(guildId))),
});

const hex = z
  .string()
  .trim()
  .regex(HEX_COLOR, 'Use a #rrggbb color, e.g. #d19a55')
  .transform((v) => v.toLowerCase());
const colors = z
  .object({ accent: hex.optional(), highlight: hex.optional(), secondary: hex.optional() })
  .strict();

export const guildThemeSet = command({
  name: 'guild-theme-set',
  description:
    'Set the guild’s colors on the site. Give the whole theme: `dark` and `light`, each with any ' +
    'of `accent` (buttons and focus), `highlight` (highlighted words and links), `secondary` (the ' +
    'second accent) as #rrggbb. A color left out uses the site’s default, so {} resets every ' +
    'color. Text on a button is chosen to read; every color must reach WCAG AA (4.5:1 for text, ' +
    '3:1 for the accent against the page) on the theme’s surfaces, or nothing is saved.',
  tier: 'officer',
  mutation: true,
  input: z.object({ dark: colors.optional(), light: colors.optional() }).strict(),
  handler: async (input, { caller, guildId, deps, now }) => {
    const next: GuildThemeColors = { dark: input.dark ?? {}, light: input.light ?? {} };
    const failures = KEYS.flatMap((key) =>
      accentChecks(GUILD_THEMES[key], next[key])
        .filter((c) => !c.pass)
        .map(
          (c) =>
            `${key}: ${c.label}: ${c.fg} on ${c.bg} is ${c.ratio.toFixed(2)}:1, needs ${c.min}:1`,
        ),
    );
    if (failures.length > 0) {
      return error('LOW_CONTRAST', `Some colors are hard to read: ${failures.join('; ')}`, {
        suggestion:
          'Pick a lighter color for the dark theme or a darker one for the light theme, and try again',
        retryable: false,
      });
    }
    const set = KEYS.flatMap((key) =>
      Object.entries(next[key]).map(([role, value]) => `${key} ${role} ${value}`),
    );
    const saved = await deps.site.putTheme({
      guildId,
      ...next,
      updatedAt: now(),
      updatedBy: caller.memberId ?? caller.surface,
    });
    return success(toTheme(saved), {
      reasoning: set.length ? `Set the guild colors: ${set.join(', ')}` : 'Reset the guild colors',
    });
  },
});
