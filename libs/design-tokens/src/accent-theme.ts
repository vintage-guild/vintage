import { tokens } from '../generated/tokens';
import { contrastRatio, parseHex } from './color';
import type { ThemeName } from './nodes';

// A guild's accent colors over Vintage's themes (the site module's `guild-theme-set`). Another
// guild running this codebase keeps Vintage's surfaces and text, and picks the three colors its
// brand shows: the buttons, the highlighted words, and the second accent. Everything those colors
// paint is derived here, once, so the command that validates them, the site that applies them,
// and the officers' editor that previews them all agree.

/** The colors a guild sets per theme. */
export const ACCENT_ROLES = ['accent', 'highlight', 'secondary'] as const;
export type AccentRole = (typeof ACCENT_ROLES)[number];

/** A guild's colors for one theme: `#rrggbb`, lowercase. A role left out keeps Vintage's. */
export type AccentColors = Partial<Record<AccentRole, string>>;

/** The token each role replaces. */
export const ACCENT_TOKENS: Record<AccentRole, string> = {
  accent: 'color.accent.primary',
  highlight: 'color.text.accent',
  secondary: 'color.accent.secondary',
};

/** What each role paints, for people choosing one. */
export const ACCENT_ROLE_LABELS: Record<AccentRole, string> = {
  accent: 'Buttons and focus',
  highlight: 'Highlighted words and links',
  secondary: 'Second accent',
};

/** `#rrggbb`, either case. */
export const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** How much of the theme's text color a primary button mixes in under the pointer. */
const HOVER_MIX = 0.15;

/** One text-on-ground pair the guild's colors make, with its WCAG 2.x ratio. */
export interface AccentCheck {
  /** What a person sees, e.g. "Button text on the button". */
  label: string;
  role: AccentRole;
  fg: string;
  bg: string;
  ratio: number;
  min: number;
  pass: boolean;
}

const vintage = (theme: ThemeName, id: string): string => {
  const value = (tokens[theme] as Record<string, unknown>)[id];
  if (typeof value !== 'string') throw new Error(`${theme} has no color ${id}`);
  return value;
};

/** Vintage's color for a role in a theme. */
export function vintageAccent(theme: ThemeName, role: AccentRole): string {
  return vintage(theme, ACCENT_TOKENS[role]);
}

/** `a` with `share` of `b` mixed in, channel by channel in sRGB (CSS `color-mix(in srgb, …)`). */
export function mixHex(a: string, b: string, share: number): string {
  const [ar, ag, ab] = parseHex(a);
  const [br, bg, bb] = parseHex(b);
  const channel = (x: number, y: number) =>
    Math.round((x * (1 - share) + y * share) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${channel(ar, br)}${channel(ag, bg)}${channel(ab, bb)}`;
}

/** The theme's canvas or primary text, whichever reads better on every ground given. */
function inkFor(theme: ThemeName, grounds: string[]): string {
  const candidates = [vintage(theme, 'color.surface.canvas'), vintage(theme, 'color.text.primary')];
  const worst = (ink: string) => Math.min(...grounds.map((g) => contrastRatio(ink, g)));
  return candidates.reduce((best, ink) => (worst(ink) > worst(best) ? ink : best));
}

const lower = (colors: AccentColors): AccentColors =>
  Object.fromEntries(
    Object.entries(colors)
      .filter(([, v]) => typeof v === 'string')
      .map(([k, v]) => [k, (v as string).toLowerCase()]),
  );

/** The primary button's fill under the pointer: the accent, a step toward the theme's text. */
export const accentHover = (theme: ThemeName, accent: string): string =>
  mixHex(accent.toLowerCase(), vintage(theme, 'color.text.primary'), HOVER_MIX);

/**
 * The CSS custom properties a guild's colors set in one theme. Unset roles set nothing, so
 * Vintage's tokens show through. The text on a filled color (buttons, the second accent's
 * badges) is derived: the theme's canvas or its primary text, whichever reads better.
 */
export function accentOverrides(theme: ThemeName, colors: AccentColors): Record<string, string> {
  const { accent, highlight, secondary } = lower(colors);
  const out: Record<string, string> = {};
  if (accent) {
    const hover = accentHover(theme, accent);
    out['--color-accent-primary'] = accent;
    out['--color-accent-contrast'] = inkFor(theme, [accent, hover]);
    out['--button-primary-hover-bg'] = hover;
    out['--color-focus-ring'] = accent;
  }
  if (highlight) out['--color-text-accent'] = highlight;
  if (secondary) {
    out['--color-accent-secondary'] = secondary;
    out['--color-accent-on-secondary'] = inkFor(theme, [secondary]);
  }
  return out;
}

/**
 * Every pair the guild's colors make in one theme, with its contrast: text on its ground at
 * WCAG AA (4.5:1), and the accent against the page and cards at 3:1 (it is the focus ring and button
 * edge, WCAG 1.4.11). Only set roles are checked; Vintage's own pass its token tests.
 */
export function accentChecks(theme: ThemeName, colors: AccentColors): AccentCheck[] {
  const { accent, highlight, secondary } = lower(colors);
  const set = accentOverrides(theme, colors);
  const canvas = vintage(theme, 'color.surface.canvas');
  const raised = vintage(theme, 'color.surface.raised');
  const checks: AccentCheck[] = [];
  const check = (role: AccentRole, label: string, fg: string, bg: string, min = 4.5) => {
    const ratio = contrastRatio(fg, bg);
    checks.push({ label, role, fg, bg, ratio, min, pass: ratio >= min });
  };
  if (accent) {
    const ink = set['--color-accent-contrast']!;
    check('accent', 'Button text on the button', ink, accent);
    check(
      'accent',
      'Button text on the button under the pointer',
      ink,
      set['--button-primary-hover-bg']!,
    );
    check('accent', 'Buttons and focus ring against the page', accent, canvas, 3);
    check('accent', 'Buttons and focus ring against a card', accent, raised, 3);
  }
  if (highlight) {
    check('highlight', 'Highlighted words on the page', highlight, canvas);
    check('highlight', 'Highlighted words on a card', highlight, raised);
  }
  if (secondary) {
    check('secondary', 'Text on the second accent', set['--color-accent-on-secondary']!, secondary);
    check('secondary', 'Second accent as text on the page', secondary, canvas);
    check('secondary', 'Second accent as text on a card', secondary, raised);
  }
  return checks;
}
