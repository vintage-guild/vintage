#!/usr/bin/env node
// Writes libs/wow-data/src/spells.ts from Wowhead's WoW: Forever tooltip API: each buff's max
// rank, its icon name, and the tooltip text the Tonight Buffs card shows on hover.
// Run `node scripts/fetch-wowhead-spells.mjs` after adding a spell to SPELLS below.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Max-rank player spells, checked against Wowhead's Forever search (rank from its listing). Where
 * Forever made its own version (a 7-digit id), that one, not Classic's.
 */
const SPELLS = [
  { id: 21850, rank: 2 }, // Gift of the Wild
  { id: 21564, rank: 2 }, // Prayer of Fortitude
  { id: 23028, rank: null }, // Arcane Brilliance
  { id: 25289, rank: 7 }, // Battle Shout
  { id: 20906, rank: 5 }, // Trueshot Aura
  { id: 24907, rank: null }, // Moonkin Aura
  { id: 17007, rank: null }, // Leader of the Pack
  { id: 25361, rank: 5 }, // Strength of Earth Totem
  { id: 25359, rank: 3 }, // Grace of Air Totem
  { id: 10614, rank: 3 }, // Windfury Totem
  { id: 11597, rank: 5 }, // Sunder Armor
  { id: 9907, rank: 4 }, // Faerie Fire
  { id: 1225841, rank: 4 }, // Curse of Recklessness (Forever)
  { id: 1311680, rank: 4 }, // Curse of the Elements (Forever)
  { id: 20355, rank: 3 }, // Judgement of Wisdom
  { id: 20346, rank: 4 }, // Judgement of Light
  { id: 10538, rank: 3 }, // Fire Resistance Totem
  { id: 10479, rank: 3 }, // Frost Resistance Totem
  { id: 10601, rank: 3 }, // Nature Resistance Totem
  { id: 19900, rank: 3 }, // Fire Resistance Aura
  { id: 19898, rank: 3 }, // Frost Resistance Aura
  { id: 19896, rank: 3 }, // Shadow Resistance Aura
  { id: 10497, rank: 4 }, // Mana Spring Totem
  { id: 1325256, rank: 4 }, // Mana Tide Totem (Forever)
  { id: 8143, rank: null }, // Tremor Totem
  { id: 10293, rank: 7 }, // Devotion Aura
  { id: 10301, rank: 5 }, // Retribution Aura
  { id: 19746, rank: null }, // Concentration Aura
  { id: 15286, rank: null }, // Vampiric Embrace
  { id: 1326159, rank: null }, // Dark Inspiration (Forever)
  { id: 11767, rank: 5 }, // Blood Pact
];

const API = 'https://nether.wowhead.com/forever/tooltip/spell/';
const OUT = fileURLToPath(new URL('../libs/wow-data/src/spells.ts', import.meta.url));

/** Never `&lt;` or `&gt;`: decoding them would put angle brackets back into the plain text. */
const ENTITIES = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&#39;': "'",
  '&quot;': '"',
};

/** Removes tags until none are left (one pass can leave `<script>` from `<scr<b>ipt>`), then any stray `<` or `>`. */
function stripTags(html) {
  let out = html;
  let before;
  do {
    before = out;
    out = out.replace(/<[^<>]*>/g, '');
  } while (out !== before);
  return out.replace(/[<>]/g, '');
}

const text = (html) =>
  stripTags(html)
    .replace(/&[#a-z0-9]+;/gi, (e) => ENTITIES[e] ?? e)
    .replace(/\s+/g, ' ')
    .trim();

/** Splits tooltip HTML into its lines: line breaks, divs, and spans each start or end one. */
const lines = (html) =>
  html
    .split(/<br\s*\/?>|<\/?div[^>]*>|<\/?span[^>]*>/i)
    .map(text)
    .filter(Boolean);

/** Marks a two-cell row ("40 Mana" | "30 yd range") so it survives splitting into lines. */
const PAIR = '\u0000';

/**
 * Wowhead's spell tooltip is two tables. The head has the name (sometimes in a nested table
 * beside "Level 60"), then rows: a nested `<td>left</td><th>right</th>` table is one row of two
 * cells (cost and range, or cast time and cooldown), and every other line is a row of one. The
 * body has "Reagents:" or "Tools:" with their items, then the description in `div.q`.
 */
export function parseTooltip(id, rank, data) {
  const html = data.tooltip ?? '';
  const [head = '', body = ''] = html.split(/<\/table>\s*<table>/i);
  const rows = lines(
    head
      .replace(/^[\s\S]*?<\/a>(\s*<\/td>\s*<th>[\s\S]*?<\/th>\s*<\/tr>\s*<\/table>)?/i, '')
      .replace(/<div class="whtt-rank">[\s\S]*?<\/div>/i, '')
      .replace(
        /<table[^>]*>\s*<tr>\s*<td>([\s\S]*?)<\/td>\s*<th>([\s\S]*?)<\/th>\s*<\/tr>\s*<\/table>/gi,
        (_, left, right) => `<br />${text(left)}${PAIR}${text(right)}<br />`,
      ),
  ).map((l) => l.split(PAIR).filter(Boolean));
  const needs = body.match(/(Reagents|Tools):([\s\S]*?)<div class="q">/i);
  return {
    id,
    name: data.name,
    rank,
    icon: data.icon,
    rows,
    needs: needs ? lines(needs[2]).map((item) => `${needs[1]}: ${item}`) : [],
    description: text(body.match(/<div class="q">([\s\S]*?)<\/div>/i)?.[1] ?? ''),
  };
}

async function main() {
  const spells = [];
  for (const { id, rank } of SPELLS) {
    const res = await fetch(`${API}${id}`, {
      headers: { 'User-Agent': 'vintage-guild-data-script' },
    });
    if (!res.ok) throw new Error(`Wowhead answered ${res.status} for spell ${id}`);
    spells.push(parseTooltip(id, rank, await res.json()));
  }
  const body = spells
    .map((s) => `  ${s.id}: ${JSON.stringify(s, null, 2).replace(/\n/g, '\n  ')},`)
    .join('\n');
  writeFileSync(
    OUT,
    `// Generated by scripts/fetch-wowhead-spells.mjs from Wowhead's WoW: Forever tooltip API.
// Don't edit by hand: add the spell to that script and run it again.

/** A spell's max rank as Wowhead's Forever tooltip shows it. */
export interface SpellTooltip {
  id: number;
  name: string;
  /** Null for a spell with one rank. */
  rank: number | null;
  /** Icon name on Wowhead's CDN: \`wow.zamimg.com/images/wow/icons/<size>/<icon>.jpg\`. */
  icon: string;
  /**
   * The tooltip's lines under the name, in order: one cell, or two shown left and right like
   * the game does ("40 Mana" | "30 yd range", "Instant" | "30 sec cooldown").
   */
  rows: string[][];
  /** Reagents and tools, e.g. "Tools: Earth Totem". */
  needs: string[];
  description: string;
}

export const SPELLS: Readonly<Record<number, SpellTooltip>> = {
${body}
};

/** A spell's icon on Wowhead's CDN, the same CDN as the class and spec icons. */
export function spellIconUrl(icon: string, size: 'small' | 'medium' | 'large' = 'medium'): string {
  return \`https://wow.zamimg.com/images/wow/icons/\${size}/\${icon}.jpg\`;
}
`,
  );
  spawnSync(`pnpm exec biome format --write "${OUT}"`, { shell: true, stdio: 'inherit' });
  console.log(`Wrote ${spells.length} spells to libs/wow-data/src/spells.ts`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
