import { describe, expect, it } from 'vitest';
import { tokens } from '../generated/tokens';
import {
  ACCENT_ROLES,
  ACCENT_TOKENS,
  accentChecks,
  accentOverrides,
  mixHex,
  vintageAccent,
} from './accent-theme';
import { THEMES } from './nodes';
import { cssVarName } from './resolve';

const tan = { accent: '#D19A55', highlight: '#e0ae6e', secondary: '#f0705a' };

describe('accentOverrides', () => {
  it('sets nothing for a theme the guild leaves alone', () => {
    expect(accentOverrides('vintage-dark', {})).toEqual({});
  });

  it('sets each role and what it paints, lowercased', () => {
    expect(accentOverrides('vintage-dark', tan)).toEqual({
      '--color-accent-primary': '#d19a55',
      '--color-accent-contrast': '#100f15',
      '--button-primary-hover-bg': '#d7a86b',
      '--color-focus-ring': '#d19a55',
      '--color-text-accent': '#e0ae6e',
      '--color-accent-secondary': '#f0705a',
      '--color-accent-on-secondary': '#100f15',
    });
  });

  it('puts light text on a dark button and dark text on a light one', () => {
    expect(accentOverrides('vintage-parchment', { accent: '#a62f1a' })).toMatchObject({
      '--color-accent-contrast': '#f3ead7',
    });
    expect(accentOverrides('vintage-parchment', { accent: '#e0ae6e' })).toMatchObject({
      '--color-accent-contrast': '#2b2118',
    });
  });

  it('only names custom properties both themes declare', () => {
    const all = { accent: '#d19a55', highlight: '#e0ae6e', secondary: '#f0705a' };
    for (const { node } of THEMES) {
      const declared = new Set(Object.keys(tokens[node]).map(cssVarName));
      for (const name of Object.keys(accentOverrides(node, all))) expect(declared).toContain(name);
    }
  });
});

describe('accentChecks', () => {
  it.each([
    ['vintage-dark', tan],
    ['vintage-parchment', { accent: '#a62f1a', highlight: '#a62f1a', secondary: '#7a4e1c' }],
  ] as const)('passes a readable palette in %s', (theme, palette) => {
    const checks = accentChecks(theme, palette);
    expect(checks).toHaveLength(9);
    expect(checks.every((c) => c.pass)).toBe(true);
  });

  it.each(THEMES)('keeps the default accent readable in $node', ({ node }) => {
    expect(accentChecks(node, {})).toEqual([]);
    const checks = accentChecks(node, { accent: vintageAccent(node, 'accent') });
    expect(checks.map((c) => c.pass)).toEqual([true, true, true, true]);
  });

  it.each([
    ['vintage-dark', '#803ffa'],
    ['vintage-parchment', '#8081fa'],
  ] as const)('uses unrounded card contrast in %s', (theme, accent) => {
    const card = accentChecks(theme, { accent }).find(
      (c) => c.bg === tokens[theme]['color.surface.raised'],
    );
    expect(card).toMatchObject({ fg: accent, min: 3, pass: false });
    expect(card!.ratio).toBeLessThan(3);
    expect(card!.ratio.toFixed(2)).toBe('3.00');
  });

  it('fails only the card for a blue with readable button and hover text', () => {
    const checks = accentChecks('vintage-dark', { accent: '#1048f8' });
    expect(checks).toMatchObject([
      { min: 4.5, pass: true, ratio: expect.closeTo(5.84, 2) },
      { min: 4.5, pass: true, ratio: expect.closeTo(4.58, 2) },
      { min: 3, pass: true, bg: '#100f15' },
      { min: 3, pass: false, bg: '#23222c' },
    ]);
  });

  it('checks only the roles that are set', () => {
    expect(accentChecks('vintage-dark', { highlight: '#e0ae6e' }).map((c) => c.label)).toEqual([
      'Highlighted words on the page',
      'Highlighted words on a card',
    ]);
  });

  it('fails a highlight too dark for the dark page', () => {
    const [page, card] = accentChecks('vintage-dark', { highlight: '#7a4e1c' });
    expect(page).toMatchObject({ pass: false, min: 4.5, fg: '#7a4e1c', bg: '#100f15' });
    expect(page!.ratio).toBeCloseTo(2.66, 2);
    expect(card!.pass).toBe(false);
  });

  it('fails a mid-tone button no text reads on', () => {
    const failed = accentChecks('vintage-dark', { accent: '#777777' }).filter((c) => !c.pass);
    expect(failed.map((c) => c.label)).toContain('Button text on the button');
  });

  it('holds the accent to 3:1 against the page, for the focus ring', () => {
    const [, , edge] = accentChecks('vintage-parchment', { accent: '#e0ae6e' });
    expect(edge).toMatchObject({ label: 'Buttons and focus ring against the page', min: 3 });
    expect(edge!.pass).toBe(false);
  });
});

describe('helpers', () => {
  it('mixes like color-mix in srgb', () => {
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mixHex('#d19a55', '#faf5ea', 0)).toBe('#d19a55');
  });

  it("reads Vintage's color for each role", () => {
    for (const { node } of THEMES) {
      for (const role of ACCENT_ROLES) {
        expect(vintageAccent(node, role)).toBe(tokens[node][ACCENT_TOKENS[role] as never]);
      }
    }
    expect(vintageAccent('vintage-dark', 'accent')).toBe('#4aa5ad');
  });
});
