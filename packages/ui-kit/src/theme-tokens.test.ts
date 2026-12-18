import {
  type ComposableStyles,
  ElementStyles,
  type FASTElement,
  FASTElementDefinition,
} from '@lushly-dev/fast-element';
import {
  type AccentColors,
  accentOverrides,
  buildOutputs,
  contrastRatio,
  cssVarName,
  flattenNode,
  mixHex,
  NODES,
  parseHex,
  type ThemeName,
  tokenValue,
} from '@vintage/design-tokens';
import { afterEach, describe, expect, it } from 'vitest';
import type { VintageBossLedger } from './elements/boss-ledger';
import './elements/boss-ledger';
import type { VintageFigure } from './elements/figure';
import './elements/figure';
import type { VintagePollCard } from './elements/poll-card';
import './elements/poll-card';
import type { PollsDeskPoll, VintagePollsDesk } from './elements/polls-desk';
import './elements/polls-desk';
import { cleanup, mount, settle } from './test-helpers';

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

function flattenStyles(styles: ComposableStyles | undefined): string {
  if (!styles) return '';
  if (typeof styles === 'string') return styles;
  if (styles instanceof ElementStyles) {
    return styles.styles.map((s) => flattenStyles(s)).join('\n');
  }
  return [...styles.cssRules].map((r) => r.cssText).join('\n');
}

function elementCss(el: FASTElement): string {
  return flattenStyles(FASTElementDefinition.getForInstance(el)?.styles);
}

function normalizeSelector(selector: string): string {
  return selector.replace(/\s+/g, ' ').replaceAll('"', "'").trim();
}

function ruleProperty(el: FASTElement, selector: string, property: string): string {
  const wanted = normalizeSelector(selector);
  const stripped = elementCss(el).replace(/\/\*[\s\S]*?\*\//g, '');
  let value = '';
  for (const match of stripped.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
    const selectors = match[1]!.split(',').map(normalizeSelector);
    if (!selectors.includes(wanted)) continue;
    for (const decl of match[2]!.matchAll(/([a-z-]+)\s*:\s*([^;]+);/gi)) {
      if (decl[1]!.toLowerCase() === property.toLowerCase()) value = decl[2]!.trim();
    }
  }
  if (!value) throw new Error(`no rule "${selector}" setting "${property}"`);
  return value;
}

function globalColorReads(el: FASTElement): string[] {
  const hits: string[] = [];
  for (const match of elementCss(el).matchAll(/var\(\s*(--[a-z0-9-]+)/g)) {
    if (GLOBAL_COLOR_VARS.has(match[1]!)) hits.push(match[1]!);
  }
  return hits;
}

/** Parse custom property declarations from the generated theme CSS fixture for one theme. */
function themeVarsFromCss(theme: ThemeName, override?: AccentColors): Map<string, string> {
  const vars = new Map<string, string>();
  const stripped = themesCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const blockRe = /([^{}]+)\{([^{}]+)\}/g;
  for (const match of stripped.matchAll(blockRe)) {
    const selectors = match[1]!.split(',').map((s) => s.trim());
    const applies = selectors.some(
      (s) => s === ':root' || s === `[data-theme="${theme}"]` || s === `[data-theme='${theme}']`,
    );
    if (!applies) continue;
    for (const decl of match[2]!.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
      vars.set(decl[1]!, decl[2]!.trim());
    }
  }
  if (override) {
    for (const [name, value] of Object.entries(accentOverrides(theme, override))) {
      vars.set(name, value);
    }
  }
  return vars;
}

function resolveColor(raw: string, vars: Map<string, string>, backdrop?: string): string {
  let value = raw.trim();
  const mix = /^color-mix\(\s*in srgb\s*,\s*([^,]+?)\s+(\d+(?:\.\d+)?)%\s*,\s*(.+)\)$/i.exec(value);
  if (mix) {
    const a = resolveColor(mix[1]!, vars, backdrop);
    const pct = Number(mix[2]!) / 100;
    const bExpr = mix[3]!.trim();
    const b = bExpr === 'transparent' ? (backdrop ?? '') : resolveColor(bExpr, vars, backdrop);
    if (!b) throw new Error(`transparent color-mix "${raw}" needs a backdrop`);
    return mixHex(b, a, pct);
  }
  for (let depth = 0; depth < 8; depth++) {
    const match = /^var\(\s*(--[a-z0-9-]+)\s*\)$/i.exec(value);
    if (!match) break;
    value = vars.get(match[1]!) ?? '';
  }
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  if (/^#[0-9a-f]{8}$/i.test(value) && backdrop) {
    const [, , , alpha] = parseHex(value);
    return mixHex(backdrop, value.slice(0, 7), alpha);
  }
  throw new Error(`could not resolve "${raw}" to #rrggbb (got "${value}")`);
}

function extractColorMix(expr: string): string {
  const start = expr.indexOf('color-mix(');
  if (start === -1) throw new Error(`expected color-mix(...) in "${expr}"`);
  let depth = 0;
  for (let i = start; i < expr.length; i++) {
    if (expr[i] === '(') depth++;
    else if (expr[i] === ')') {
      depth--;
      if (depth === 0) return expr.slice(start, i + 1);
    }
  }
  throw new Error(`unclosed color-mix(...) in "${expr}"`);
}

const POLL_FIXTURES: PollsDeskPoll[] = [
  {
    id: 'p-draft',
    question: 'Loot council start?',
    status: 'draft',
    method: 'single',
    eligibleTier: 'raider',
    anonymous: false,
    resultsVisible: 'live',
    quorum: null,
    opensAt: null,
    closesAt: null,
    closedAt: null,
    ballots: 0,
    options: [
      { id: 'd1', label: 'Week 1' },
      { id: 'd2', label: 'Week 2' },
    ],
    results: null,
  },
  {
    id: 'p-open',
    question: 'Off-night dungeons?',
    status: 'open',
    method: 'single',
    eligibleTier: 'raider',
    anonymous: false,
    resultsVisible: 'live',
    quorum: null,
    opensAt: null,
    closesAt: null,
    closedAt: null,
    ballots: 10,
    options: [
      { id: 'o1', label: 'Sunday' },
      { id: 'o2', label: 'Monday' },
    ],
    results: {
      ballots: 10,
      quorumMet: true,
      winners: ['o1'],
      options: [
        { optionId: 'o1', votes: 6 },
        { optionId: 'o2', votes: 4 },
      ],
    },
  },
  {
    id: 'p-closed',
    question: 'Raid night?',
    status: 'closed',
    method: 'single',
    eligibleTier: 'raider',
    anonymous: false,
    resultsVisible: 'live',
    quorum: null,
    opensAt: null,
    closesAt: null,
    closedAt: Date.UTC(2026, 9, 25),
    ballots: 20,
    options: [
      { id: 'o1', label: 'Tuesday' },
      { id: 'o2', label: 'Thursday' },
    ],
    results: {
      ballots: 20,
      quorumMet: true,
      winners: ['o1'],
      options: [
        { optionId: 'o1', votes: 12 },
        { optionId: 'o2', votes: 8 },
      ],
    },
  },
];

afterEach(cleanup);

describe('component contrast across themes and guild color overrides', () => {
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
    'vintage-figure[tone="good"] meets AA contrast and follows $name',
    async ({ theme, override }) => {
      const vars = themeVarsFromCss(theme, override);
      const el = await mount<VintageFigure>(
        '<vintage-figure value="3" unit="roles" caption="we need most" tone="good"></vintage-figure>',
      );
      expect(el.shadowRoot!.querySelector('.value')).toBeTruthy();
      expect(globalColorReads(el)).toEqual([]);

      const fg = resolveColor(ruleProperty(el, ":host([tone='good']) .value", 'color'), vars);
      const canvas = String(tokenValue(theme, 'color.surface.canvas'));
      const raised = String(tokenValue(theme, 'color.surface.raised'));

      expect(contrastRatio(fg, canvas)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(fg, raised)).toBeGreaterThanOrEqual(4.5);
      if (override?.secondary) expect(fg).toBe(override.secondary);
    },
  );

  it.each(cases)(
    'vintage-poll-card bars and controls meet contrast and follow $name',
    async ({ theme, override }) => {
      const vars = themeVarsFromCss(theme, override);
      const el = await mount<VintagePollCard>(
        '<vintage-poll-card poll-id="p1" method="ranked" question="Raid night?"></vintage-poll-card>',
      );
      el.options = [
        { id: 'o1', label: 'Tuesday', votes: 12 },
        { id: 'o2', label: 'Thursday', votes: 8 },
      ];
      el.myChoices = ['o1', 'o2'];
      await settle();
      expect(el.shadowRoot!.querySelector('.option.leading .track i')).toBeTruthy();
      expect(el.shadowRoot!.querySelector('.option:not(.leading) .track i')).toBeTruthy();
      expect(el.shadowRoot!.querySelector('.rank')).toBeTruthy();
      expect(el.shadowRoot!.querySelector('.btn.primary')).toBeTruthy();
      expect(globalColorReads(el)).toEqual([]);

      const raised = String(tokenValue(theme, 'color.surface.raised'));
      const trackBg = resolveColor(ruleProperty(el, '.track', 'background'), vars, raised);
      const barColor = resolveColor(ruleProperty(el, '.track i', 'background'), vars);
      const leadingBar = resolveColor(
        ruleProperty(el, '.option.leading .track i', 'background'),
        vars,
      );
      expect(contrastRatio(barColor, trackBg)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(leadingBar, trackBg)).toBeGreaterThanOrEqual(3);
      if (override?.secondary) expect(barColor).toBe(override.secondary);
      if (override?.accent) expect(leadingBar).toBe(override.accent);

      const rankBg = resolveColor(ruleProperty(el, '.rank', 'background'), vars);
      const rankFg = resolveColor(ruleProperty(el, '.rank', 'color'), vars);
      expect(contrastRatio(rankFg, rankBg)).toBeGreaterThanOrEqual(4.5);
      if (override?.accent) expect(rankBg).toBe(override.accent);
      else expect(rankFg).toBe(String(tokenValue(theme, 'color.accent.contrast')));

      const btnBg = resolveColor(ruleProperty(el, '.btn.primary', 'background'), vars);
      const btnFg = resolveColor(ruleProperty(el, '.btn.primary', 'color'), vars);
      expect(contrastRatio(btnFg, btnBg)).toBeGreaterThanOrEqual(4.5);
      if (override?.secondary) expect(btnBg).toBe(override.secondary);
      else expect(btnFg).toBe(String(tokenValue(theme, 'color.accent.on-secondary')));
    },
  );

  it.each(cases)(
    'vintage-polls-desk bars and primary button meet contrast and follow $name',
    async ({ theme, override }) => {
      const vars = themeVarsFromCss(theme, override);
      const el = await mount<VintagePollsDesk>(
        '<vintage-polls-desk time-zone="UTC"></vintage-polls-desk>',
      );
      el.polls = POLL_FIXTURES;
      await settle();
      expect(el.shadowRoot!.querySelector('.tally li.winner .bar i')).toBeTruthy();
      expect(el.shadowRoot!.querySelector('.tally li:not(.winner) .bar i')).toBeTruthy();
      expect(el.shadowRoot!.querySelector('.btn.primary')).toBeTruthy();
      expect(globalColorReads(el)).toEqual([]);

      const raised = String(tokenValue(theme, 'color.surface.raised'));
      const trackBg = resolveColor(ruleProperty(el, '.bar', 'background'), vars, raised);
      const barColor = resolveColor(ruleProperty(el, '.bar i', 'background'), vars);
      const winnerBar = resolveColor(ruleProperty(el, '.winner .bar i', 'background'), vars);
      expect(contrastRatio(barColor, trackBg)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(winnerBar, trackBg)).toBeGreaterThanOrEqual(3);
      if (override?.secondary) expect(barColor).toBe(override.secondary);
      if (override?.accent) expect(winnerBar).toBe(override.accent);

      const btnBg = resolveColor(ruleProperty(el, '.btn.primary', 'background'), vars);
      const btnFg = resolveColor(ruleProperty(el, '.btn.primary', 'color'), vars);
      expect(contrastRatio(btnFg, btnBg)).toBeGreaterThanOrEqual(4.5);
      if (override?.secondary) expect(btnBg).toBe(override.secondary);
      else expect(btnFg).toBe(String(tokenValue(theme, 'color.accent.on-secondary')));
    },
  );

  it.each(cases)(
    'vintage-boss-ledger callout and slots meet contrast and follow $name',
    async ({ theme, override }) => {
      const vars = themeVarsFromCss(theme, override);
      const el = await mount<VintageBossLedger>(
        '<vintage-boss-ledger open opens-on="2026-12-09"></vintage-boss-ledger>',
      );
      el.raids = [
        {
          id: 'barrow-deeps',
          name: 'Barrow Deeps',
          size: 10,
          bosses: [
            {
              id: 'a',
              name: 'Chillhowl',
              datamined: false,
              firstKillAt: Date.UTC(2026, 11, 10, 12),
              loot: [],
            },
            { id: 'b', name: 'Khalith', datamined: false, firstKillAt: null, loot: [] },
          ],
        },
      ];
      el.latest = {
        raidName: 'Barrow Deeps',
        bossName: 'Chillhowl',
        killedAt: Date.UTC(2026, 11, 10, 12),
        loot: [],
      };
      await settle();
      expect(el.shadowRoot!.querySelector('.callout')).toBeTruthy();
      expect(el.shadowRoot!.querySelector('.badge')).toBeTruthy();
      expect(el.shadowRoot!.querySelector('.slot.killed')).toBeTruthy();
      expect(el.shadowRoot!.querySelector('.slot.killed .mark')).toBeTruthy();
      expect(el.shadowRoot!.querySelector('.slot.next .initials')).toBeTruthy();
      expect(globalColorReads(el)).toEqual([]);

      const canvas = String(tokenValue(theme, 'color.surface.canvas'));
      const raised = String(tokenValue(theme, 'color.surface.raised'));
      const textSecondary = String(tokenValue(theme, 'color.text.secondary'));

      const calloutBorderRule = ruleProperty(el, '.callout', 'border-inline-start');
      const calloutBorderToken = [...calloutBorderRule.matchAll(/var\(\s*--[a-z0-9-]+\s*\)/gi)].at(
        -1,
      )![0];
      const calloutBorder = resolveColor(calloutBorderToken, vars);
      expect(contrastRatio(calloutBorder, raised)).toBeGreaterThanOrEqual(3);
      if (override?.secondary) expect(calloutBorder).toBe(override.secondary);

      const calloutBg = resolveColor(
        extractColorMix(ruleProperty(el, '.callout', 'background')),
        vars,
        raised,
      );
      expect(contrastRatio(textSecondary, calloutBg)).toBeGreaterThanOrEqual(4.5);

      const badgeBg = resolveColor(ruleProperty(el, '.badge', 'background'), vars);
      const badgeFg = resolveColor(ruleProperty(el, '.badge', 'color'), vars);
      expect(contrastRatio(badgeFg, badgeBg)).toBeGreaterThanOrEqual(4.5);
      if (override?.secondary) expect(badgeBg).toBe(override.secondary);

      const markBg = resolveColor(ruleProperty(el, '.mark', 'background'), vars);
      const markFg = resolveColor(ruleProperty(el, '.mark', 'color'), vars);
      expect(contrastRatio(markFg, markBg)).toBeGreaterThanOrEqual(4.5);
      if (override?.secondary) expect(markBg).toBe(override.secondary);

      const killedFaceBg = resolveColor(
        ruleProperty(el, '.slot.killed .face', 'background'),
        vars,
        canvas,
      );
      const killedInitials = resolveColor(
        ruleProperty(el, '.slot.killed .initials', 'color'),
        vars,
      );
      expect(contrastRatio(killedInitials, killedFaceBg)).toBeGreaterThanOrEqual(3);

      const nextBorder = resolveColor(ruleProperty(el, '.slot.next .face', 'border-color'), vars);
      const nextFaceBg = resolveColor(
        ruleProperty(el, '.slot.next .face', 'background'),
        vars,
        canvas,
      );
      const nextInitials = resolveColor(ruleProperty(el, '.slot.next .initials', 'color'), vars);
      expect(contrastRatio(nextBorder, canvas)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(nextInitials, nextFaceBg)).toBeGreaterThanOrEqual(4.5);
      if (override?.accent) expect(nextBorder).toBe(override.accent);
    },
  );
});
