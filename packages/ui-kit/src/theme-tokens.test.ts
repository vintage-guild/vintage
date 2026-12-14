import {
  type AccentColors,
  accentOverrides,
  buildOutputs,
  contrastRatio,
  cssVarName,
  flattenNode,
  mixHex,
  NODES,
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

function globalColorReads(root: ShadowRoot): string[] {
  const hits: string[] = [];
  const varRef = /var\(\s*(--[a-z0-9-]+)/g;
  for (const sheet of root.adoptedStyleSheets) {
    for (const rule of sheet.cssRules) {
      for (const match of rule.cssText.matchAll(varRef)) {
        if (GLOBAL_COLOR_VARS.has(match[1]!)) hits.push(match[1]!);
      }
    }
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

const POLL_FIXTURES: PollsDeskPoll[] = [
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
      expect(globalColorReads(el.shadowRoot!)).toEqual([]);

      const fg = resolveColor(
        ruleProperty(el.shadowRoot!, ":host([tone='good']) .value", 'color'),
        vars,
      );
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
      expect(el.shadowRoot!.querySelector('.option:not(.leading) .track i')).toBeTruthy();
      expect(el.shadowRoot!.querySelector('.rank')).toBeTruthy();
      expect(el.shadowRoot!.querySelector('.btn.primary')).toBeTruthy();
      expect(globalColorReads(el.shadowRoot!)).toEqual([]);

      const raised = String(tokenValue(theme, 'color.surface.raised'));
      const barColor = resolveColor(ruleProperty(el.shadowRoot!, '.track i', 'background'), vars);
      expect(contrastRatio(barColor, raised)).toBeGreaterThanOrEqual(3);
      if (override?.secondary) expect(barColor).toBe(override.secondary);

      const rankBg = resolveColor(ruleProperty(el.shadowRoot!, '.rank', 'background'), vars);
      const rankFg = resolveColor(ruleProperty(el.shadowRoot!, '.rank', 'color'), vars);
      expect(contrastRatio(rankFg, rankBg)).toBeGreaterThanOrEqual(4.5);
      if (override?.accent) expect(rankBg).toBe(override.accent);
      else expect(rankFg).toBe(String(tokenValue(theme, 'color.accent.contrast')));

      const btnBg = resolveColor(ruleProperty(el.shadowRoot!, '.btn.primary', 'background'), vars);
      const btnFg = resolveColor(ruleProperty(el.shadowRoot!, '.btn.primary', 'color'), vars);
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
      expect(el.shadowRoot!.querySelector('.tally li:not(.winner) .bar i')).toBeTruthy();
      expect(globalColorReads(el.shadowRoot!)).toEqual([]);

      const raised = String(tokenValue(theme, 'color.surface.raised'));
      const barColor = resolveColor(ruleProperty(el.shadowRoot!, '.bar i', 'background'), vars);
      expect(contrastRatio(barColor, raised)).toBeGreaterThanOrEqual(3);
      if (override?.secondary) expect(barColor).toBe(override.secondary);

      const btnBg = resolveColor(ruleProperty(el.shadowRoot!, '.btn.primary', 'background'), vars);
      const btnFg = resolveColor(ruleProperty(el.shadowRoot!, '.btn.primary', 'color'), vars);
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
      expect(el.shadowRoot!.querySelector('.badge')).toBeTruthy();
      expect(el.shadowRoot!.querySelector('.slot.killed')).toBeTruthy();
      expect(el.shadowRoot!.querySelector('.slot.next .index')).toBeTruthy();
      expect(globalColorReads(el.shadowRoot!)).toEqual([]);

      const badgeBg = resolveColor(ruleProperty(el.shadowRoot!, '.badge', 'background'), vars);
      const badgeFg = resolveColor(ruleProperty(el.shadowRoot!, '.badge', 'color'), vars);
      expect(contrastRatio(badgeFg, badgeBg)).toBeGreaterThanOrEqual(4.5);
      if (override?.secondary) expect(badgeBg).toBe(override.secondary);

      const killedBg = resolveColor(
        ruleProperty(el.shadowRoot!, '.slot.killed', 'background'),
        vars,
      );
      const killedFg = resolveColor(ruleProperty(el.shadowRoot!, '.slot.killed', 'color'), vars);
      expect(contrastRatio(killedFg, killedBg)).toBeGreaterThanOrEqual(4.5);
      if (override?.secondary) expect(killedBg).toBe(override.secondary);

      const nextBorder = resolveColor(
        ruleProperty(el.shadowRoot!, '.slot.next', 'border-color'),
        vars,
      );
      const nextIndexFg = resolveColor(
        ruleProperty(el.shadowRoot!, '.slot.next .index', 'color'),
        vars,
      );
      const canvas = String(tokenValue(theme, 'color.surface.canvas'));
      const nextSlotBg = mixHex(canvas, nextBorder, 0.14);
      expect(contrastRatio(nextIndexFg, nextSlotBg)).toBeGreaterThanOrEqual(4.5);
      if (override?.accent) expect(nextBorder).toBe(override.accent);
    },
  );
});
