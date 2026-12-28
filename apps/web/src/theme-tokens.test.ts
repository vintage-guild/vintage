import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  type AccentColors,
  accentOverrides,
  buildOutputs,
  contrastRatio,
  cssVarName,
  flattenNode,
  NODES,
  type ThemeName,
  tokenValue,
} from '@vintage/design-tokens';
import type { CommandResult } from '@vintage/guild-kit';
import { type Recruiting, STARTER_PROFILE } from '@vintage/site/contract';
import { type CommandClient, setCommandClient } from '@vintage/ui-kit/client';
import { afterEach, describe, expect, it } from 'vitest';
import { guildThemeCss } from './guild-theme';

await import('./pages/home');
await import('./pages/recruitment');

const themesCss = buildOutputs()['generated/css/themes.css']!;

const GUILD_OVERRIDE: Record<ThemeName, AccentColors> = {
  'vintage-dark': { accent: '#d19a55', highlight: '#e0ae6e', secondary: '#f0705a' },
  'vintage-parchment': { accent: '#a62f1a', highlight: '#a62f1a', secondary: '#7a4e1c' },
};

const GLOBAL_COLOR_VARS = new Set(
  Object.values(NODES)
    .flatMap(flattenNode)
    .filter((token) => token.tier === 'global' && token.type === 'color')
    .map((token) => cssVarName(token.id)),
);

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(ts|css)$/.test(entry.name) && !entry.name.endsWith('.test.ts')) out.push(full);
  }
  return out;
}

function normalizeSelector(selector: string): string {
  return selector.replace(/\s+/g, ' ').replaceAll('"', "'").trim();
}

function ruleProperty(root: ShadowRoot, selector: string, property: string): string {
  const wanted = normalizeSelector(selector);
  let value = '';
  for (const sheet of root.adoptedStyleSheets) {
    for (const rule of sheet.cssRules) {
      if (!('selectorText' in rule) || !('style' in rule)) continue;
      const cssRule = rule as CSSStyleRule;
      const selectors = cssRule.selectorText.split(',').map(normalizeSelector);
      if (selectors.includes(wanted)) {
        const next = cssRule.style.getPropertyValue(property).trim();
        if (next) value = next;
      }
    }
  }
  if (!value) throw new Error(`no rule "${selector}" setting "${property}"`);
  return value;
}

function applyBlocks(css: string, theme: ThemeName, vars: Map<string, string>): void {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const match of stripped.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
    const selectors = match[1]!.split(',').map((s) => s.trim());
    const applies = selectors.some((s) =>
      theme === 'vintage-parchment'
        ? s === ':root' ||
          s === '[data-theme="vintage-parchment"]' ||
          s === ':root[data-theme="vintage-parchment"]'
        : s === ':root' ||
          s === '[data-theme="vintage-dark"]' ||
          s === ':root:not([data-theme="vintage-parchment"])',
    );
    if (!applies) continue;
    for (const decl of match[2]!.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
      vars.set(decl[1]!, decl[2]!.trim());
    }
  }
}

function themeVarsFromCss(theme: ThemeName, override?: AccentColors): Map<string, string> {
  const vars = new Map<string, string>();
  applyBlocks(themesCss, theme, vars);
  if (override) {
    // Emit both themes together just as applyGuildTheme does at runtime.
    const css = guildThemeCss({
      'vintage-dark': accentOverrides(
        'vintage-dark',
        theme === 'vintage-dark' ? override : GUILD_OVERRIDE['vintage-dark'],
      ),
      'vintage-parchment': accentOverrides(
        'vintage-parchment',
        theme === 'vintage-parchment' ? override : GUILD_OVERRIDE['vintage-parchment'],
      ),
    });
    applyBlocks(css, theme, vars);
  }
  return vars;
}

function resolveColor(raw: string, vars: Map<string, string>): string {
  let value = raw.trim();
  for (let depth = 0; depth < 8; depth++) {
    const match = /^var\(\s*(--[a-z0-9-]+)\s*\)$/i.exec(value);
    if (!match) break;
    value = vars.get(match[1]!) ?? '';
  }
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  throw new Error(`could not resolve "${raw}" to #rrggbb (got "${value}")`);
}

let restore: CommandClient | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
  document.body.replaceChildren();
});

const RECRUITING_BAND: Recruiting = {
  headline: 'We need a second main tank.',
  pitch: 'Come prepared.',
  needs: [
    { wowClass: 'warrior', role: 'tank', specs: 'protection', need: 'high' },
    { wowClass: 'mage', role: 'any', specs: 'any', need: 'medium' },
  ],
  updatedAt: Date.UTC(2026, 10, 23, 18),
};

describe('semantic token guardrail', () => {
  it('reads only semantic and component color tokens across web and ui-kit, never raw global palette steps', () => {
    const repoRoot = resolve(__dirname, '../../..');
    const roots = [__dirname, resolve(repoRoot, 'packages/ui-kit/src')];
    const hits: string[] = [];
    const varRef = /var\(\s*(--[a-z0-9-]+)/g;
    for (const root of roots) {
      for (const file of sourceFiles(root)) {
        const text = readFileSync(file, 'utf8');
        text.split('\n').forEach((line, idx) => {
          for (const match of line.matchAll(varRef)) {
            if (GLOBAL_COLOR_VARS.has(match[1]!)) {
              hits.push(`${relative(repoRoot, file)}:${idx + 1} reads ${match[1]}`);
            }
          }
        });
      }
    }
    expect(hits).toEqual([]);
  });
});

describe('web page contrast across themes and guild color overrides', () => {
  const cases: { name: string; theme: ThemeName; override?: AccentColors }[] = [
    { name: 'vintage-dark', theme: 'vintage-dark' },
    { name: 'vintage-parchment', theme: 'vintage-parchment' },
    {
      name: 'vintage-dark + guild override',
      theme: 'vintage-dark',
      override: GUILD_OVERRIDE['vintage-dark'],
    },
    {
      name: 'vintage-parchment + guild override',
      theme: 'vintage-parchment',
      override: GUILD_OVERRIDE['vintage-parchment'],
    },
  ];

  it.each(cases)(
    'home upcoming raid summary (.ev .s) meets AA contrast and follows $name',
    async ({ theme, override }) => {
      const vars = themeVarsFromCss(theme, override);
      const page = document.createElement('vintage-home-page');
      document.body.append(page);

      const fg = resolveColor(ruleProperty(page.shadowRoot!, '.ev .s', 'color'), vars);
      const mineFg = resolveColor(ruleProperty(page.shadowRoot!, '.ev .s.mine', 'color'), vars);
      const canvas = String(tokenValue(theme, 'color.surface.canvas'));
      const raised = String(tokenValue(theme, 'color.surface.raised'));

      expect(contrastRatio(fg, canvas)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(fg, raised)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(mineFg, canvas)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(mineFg, raised)).toBeGreaterThanOrEqual(4.5);
      expect(fg).not.toBe(mineFg);
      if (override?.secondary) expect(fg).toBe(override.secondary);
      if (override?.highlight) expect(mineFg).toBe(override.highlight);
    },
  );

  it.each(cases)(
    'recruitment demand badges meet AA contrast and follow $name',
    async ({ theme, override }) => {
      const vars = themeVarsFromCss(theme, override);
      restore = setCommandClient({
        read: (async (name: string): Promise<CommandResult> => {
          if (name === 'recruiting-get') return { success: true, data: RECRUITING_BAND };
          if (name === 'guild-profile-get') return { success: true, data: STARTER_PROFILE };
          return {
            success: false,
            error: { code: 'COMMAND_NOT_FOUND', message: 'Unknown command' },
          };
        }) as never,
        run: async () => ({ success: true }),
      });
      const page = document.createElement('vintage-recruitment-page');
      document.body.append(page);
      await new Promise((r) => setTimeout(r, 50));
      expect(page.shadowRoot!.querySelector('.need.high')).toBeTruthy();
      expect(page.shadowRoot!.querySelector('.need.medium')).toBeTruthy();

      const highBg = resolveColor(ruleProperty(page.shadowRoot!, '.need.high', 'background'), vars);
      const highFg = resolveColor(ruleProperty(page.shadowRoot!, '.need.high', 'color'), vars);
      expect(contrastRatio(highFg, highBg)).toBeGreaterThanOrEqual(4.5);
      if (override?.accent) expect(highBg).toBe(override.accent);

      const medBg = resolveColor(
        ruleProperty(page.shadowRoot!, '.need.medium', 'background'),
        vars,
      );
      const medFg = resolveColor(ruleProperty(page.shadowRoot!, '.need.medium', 'color'), vars);
      expect(contrastRatio(medFg, medBg)).toBeGreaterThanOrEqual(4.5);
    },
  );
});
