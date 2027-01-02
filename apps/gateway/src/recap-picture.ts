// The picture on a raid recap's link card and its Discord post: the week's totals over the raids'
// art. Drawn as an SVG at the size link previews use; `vercel-recap.ts` turns it into a PNG.
import { inflateSync } from 'node:zlib';
import { z } from 'zod';

/** What Convex answers for one week (apps/api src/recap-card.ts). Totals only, never names. */
export const recapCardSchema = z.object({
  week: z.iso.date(),
  dates: z.string(),
  stats: z.array(z.object({ value: z.number().int(), label: z.string() })),
  raids: z.array(
    z.object({
      place: z.string(),
      half: z.string().nullable(),
      art: z.string().nullable(),
      killed: z.number().int().nullable(),
      total: z.number().int().nullable(),
    }),
  ),
});
export type RecapCard = z.infer<typeof recapCardSchema>;
type CardRaid = RecapCard['raids'][number];

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;

/** Pictures as data URLs: each raid's art by its slug, the one behind everything, and the logo. */
export interface CardArt {
  raids: Readonly<Record<string, string>>;
  background: string;
  logo: string;
}

const LEFT = 48;
const INNER = CARD_WIDTH - LEFT * 2;
const GAP = 16;
const GOLD = '#e0a53a';
/** More tiles than this can't be read at the size Discord shows. */
const TILES_MAX = 8;
/** Tiles in one row; a bigger week takes two. */
const ROW_MAX = 4;

/** Text made safe inside an SVG or HTML tag. */
export const markup = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Words on up to `max` lines of about `chars` letters; whatever doesn't fit ends in "…". */
export function wrap(text: string, chars: number, max: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(' ')) {
    const last = lines.at(-1);
    if (last !== undefined && `${last} ${word}`.length <= chars) {
      lines[lines.length - 1] = `${last} ${word}`;
    } else lines.push(word);
  }
  if (lines.length <= max) return lines;
  return [...lines.slice(0, max - 1), `${lines[max - 1]}…`];
}

/** About how wide a score is in the display face, in font sizes. */
const scoreWidth = (score: string) =>
  [...score].reduce((n, c) => n + (c === '1' ? 0.44 : c === '/' ? 0.4 : 0.58), 0);

const display = (x: number, y: number, size: number, fill: string, text: string) =>
  `<text x="${x}" y="${y}" font-family="Bitter" font-weight="800" font-size="${size}" fill="${fill}" filter="url(#shadow)">${markup(text)}</text>`;
const words = (x: number, y: number, size: number, text: string) =>
  `<text x="${x}" y="${y}" font-family="IBM Plex Sans SemiBold, IBM Plex Sans" font-weight="600" font-size="${size}" fill="#fff" filter="url(#shadow)">${markup(text)}</text>`;
const cover = (href: string, x: number, y: number, width: number, height: number) =>
  `<image href="${href}" x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice"/>`;

/** Sizes of a tile when they're all in one row, and when there are two. */
const TILE = {
  one: { height: 132, score: 46, text: 26, lines: 3 },
  two: { height: 84, score: 38, text: 22, lines: 2 },
};
type TileSize = (typeof TILE)['one'];

/** The score, then the place and team beside it, in the middle of the tile. */
function tileWords(raid: CardRaid, size: TileSize, x: number, y: number, width: number): string {
  const score = raid.killed === null ? '' : `${raid.killed}/${raid.total ?? '?'}`;
  const left = x + 18;
  const at = score ? left + scoreWidth(score) * size.score + 14 : left;
  const room = Math.floor((x + width - at - 8) / (size.text * 0.53));
  const lines = raid.half
    ? [...wrap(raid.place, room, size.lines - 1), raid.half]
    : wrap(raid.place, room, size.lines);
  const step = size.text * 1.15;
  const middle = y + size.height / 2;
  const first = middle - ((lines.length - 1) * step) / 2 + size.text * 0.35;
  return [
    score ? display(left, middle + size.score * 0.35, size.score, '#fff', score) : '',
    ...lines.map((line, n) => words(at, first + n * step, size.text, line)),
  ].join('');
}

function tiles(raids: readonly CardRaid[], art: CardArt): string {
  const shown = raids.slice(0, TILES_MAX);
  const rows = shown.length > ROW_MAX ? 2 : 1;
  const size = rows === 1 ? TILE.one : TILE.two;
  const { height } = size;
  const columns = Math.max(Math.ceil(shown.length / rows), 2);
  const width = (INNER - GAP * (columns - 1)) / columns;
  const top = CARD_HEIGHT - 40 - height * rows - GAP * (rows - 1);
  return shown
    .map((raid, i) => {
      const x = LEFT + (i % columns) * (width + GAP);
      const y = top + Math.floor(i / columns) * (height + GAP);
      const box = `x="${x}" y="${y}" width="${width}" height="${height}"`;
      const scene = raid.art === null ? undefined : art.raids[raid.art];
      return [
        `<clipPath id="tile${i}"><rect ${box} rx="12"/></clipPath>`,
        `<g clip-path="url(#tile${i})"><rect ${box} fill="#1e1d28"/>`,
        scene ? cover(scene, x, y, width, height) : '',
        `<rect ${box} fill="#0b0a10" opacity="0.5"/></g>`,
        `<rect x="${x + 1}" y="${y + 1}" width="${width - 2}" height="${height - 2}" rx="11" fill="none" stroke="#e0ab58" stroke-opacity="0.67" stroke-width="2"/>`,
        tileWords(raid, size, x, y, width),
      ].join('');
    })
    .join('');
}

export function recapSvg(card: RecapCard, art: CardArt): string {
  const column = INNER / Math.max(card.stats.length, 4);
  // A second row of tiles pushes the totals up.
  const y = card.raids.length > ROW_MAX ? 312 : 338;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${CARD_HEIGHT}" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}">`,
    `<defs><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b0a10" stop-opacity="0.69"/><stop offset="0.45" stop-color="#0b0a10" stop-opacity="0.4"/><stop offset="1" stop-color="#0b0a10" stop-opacity="0.85"/></linearGradient>`,
    `<filter id="shadow" x="-10%" y="-20%" width="120%" height="150%"><feDropShadow dx="0" dy="3" stdDeviation="5" flood-color="#000" flood-opacity="0.9"/></filter></defs>`,
    `<rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="#100f15"/>`,
    cover(art.background, 0, 0, CARD_WIDTH, CARD_HEIGHT),
    `<rect width="${CARD_WIDTH}" height="${CARD_HEIGHT}" fill="url(#shade)"/>`,
    display(LEFT, 104, 76, '#fff', 'Weekly Raid Recap'),
    words(LEFT, 166, 36, card.dates),
    `<image href="${art.logo}" x="942" y="44" width="210" height="140" preserveAspectRatio="xMaxYMin meet"/>`,
    ...card.stats.map(({ value, label }, i) => {
      const x = LEFT + i * column;
      return display(x, y, 116, GOLD, String(value)) + words(x, y + 46, 34, label);
    }),
    tiles(card.raids, art),
    '</svg>',
  ].join('');
}

/** A WOFF font as the plain TrueType file the renderer reads: the same tables, unpacked. */
export function unpackWoff(woff: Uint8Array): Uint8Array {
  const from = new DataView(woff.buffer, woff.byteOffset, woff.byteLength);
  if (from.getUint32(0) !== 0x774f4646) throw new Error('not a WOFF font');
  const count = from.getUint16(12);
  const tables = Array.from({ length: count }, (_, i) => {
    const at = 44 + i * 20;
    const offset = from.getUint32(at + 4);
    const packed = from.getUint32(at + 8);
    const size = from.getUint32(at + 12);
    const bytes = woff.subarray(offset, offset + packed);
    return {
      tag: from.getUint32(at),
      sum: from.getUint32(at + 16),
      bytes: packed < size ? new Uint8Array(inflateSync(bytes)) : bytes,
    };
  });
  const padded = (n: number) => (n + 3) & ~3;
  const head = 12 + count * 16;
  const out = new Uint8Array(head + tables.reduce((n, t) => n + padded(t.bytes.length), 0));
  const to = new DataView(out.buffer);
  const power = Math.floor(Math.log2(count));
  to.setUint32(0, from.getUint32(4));
  to.setUint16(4, count);
  to.setUint16(6, 16 * 2 ** power);
  to.setUint16(8, power);
  to.setUint16(10, count * 16 - 16 * 2 ** power);
  let offset = head;
  tables.forEach(({ tag, sum, bytes }, i) => {
    const at = 12 + i * 16;
    to.setUint32(at, tag);
    to.setUint32(at + 4, sum);
    to.setUint32(at + 8, offset);
    to.setUint32(at + 12, bytes.length);
    out.set(bytes, offset);
    offset += padded(bytes.length);
  });
  return out;
}
