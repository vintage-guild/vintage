import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { recapLinkResponse } from './recap-link';
import { type CardArt, type RecapCard, recapSvg, unpackWoff, wrap } from './recap-picture';

const CARD: RecapCard = {
  week: '2027-01-01',
  dates: 'Dec 25 to Jan 1',
  stats: [
    { value: 29, label: 'bosses down' },
    { value: 22, label: 'BIS wins' },
  ],
  raids: [
    { place: 'Hyjal Summit', half: null, art: 'hyjal-summit', killed: 13, total: 13 },
    { place: 'Barrow Deeps', half: 'Team <1>', art: 'barrow-deeps', killed: null, total: null },
  ],
};
const ART: CardArt = {
  background: 'data:bg',
  logo: 'data:logo',
  raids: { 'hyjal-summit': 'data:h' },
};
const site = 'https://v.test';

function ask(path: string, answer: () => Response) {
  const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => answer());
  const draw = vi.fn(async () => new Uint8Array([1, 2, 3]));
  const response = recapLinkResponse(new Request(`https://recap${path}`), {
    convex: { siteUrl: 'https://x.convex.site/', secret: 's3cret', fetch },
    siteUrl: site,
    guildName: 'Vintage',
    draw,
  });
  return { response, fetch, draw };
}

describe('a recap link', () => {
  it('gets its own title and picture', async () => {
    const { response, fetch } = ask('/recaps/2027-01-01', () => Response.json(CARD));
    const html = await (await response).text();
    expect(html).toContain('property="og:title" content="Weekly Raid Recap, Dec 25 to Jan 1"');
    expect(html).toContain(`property="og:image" content="${site}/recaps/2027-01-01/card.png"`);
    expect(html).toContain('content="29 bosses down, 22 BIS wins"');
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://x.convex.site/gateway/recap-card?week=2027-01-01');
    expect(init?.headers).toEqual({ authorization: 'Bearer s3cret' });
  });

  it('falls back to the site’s picture when there’s no recap or no answer', async () => {
    const broken = () => {
      throw new Error('down');
    };
    for (const answer of [
      () => new Response('', { status: 404 }),
      broken,
      () => Response.json({}),
    ]) {
      const response = await ask('/recaps/2027-01-01', answer).response;
      expect(response.status).toBe(200);
      expect(await response.text()).toContain(`content="${site}/og-image.jpg"`);
      expect((await ask('/recaps/2027-01-01/card.png', answer).response).status).toBe(404);
    }
  });

  it('draws the picture from the week’s totals', async () => {
    const { response, draw } = ask('/recaps/2027-01-01/card.png', () => Response.json(CARD));
    expect((await response).headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await (await response).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(draw).toHaveBeenCalledWith(CARD);
  });

  it('answers nothing else', async () => {
    const { response, fetch } = ask('/recaps/../secrets', () => Response.json(CARD));
    expect((await response).status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('the recap picture', () => {
  it('shows the totals, each raid, and its team', () => {
    const svg = recapSvg(CARD, ART);
    for (const words of ['Weekly Raid Recap', 'Dec 25 to Jan 1', '>29<', '>13/13<', 'data:h']) {
      expect(svg).toContain(words);
    }
    expect(svg).toContain('Team &#60;1&#62;');
    expect(svg).not.toContain('null');
  });

  it('puts more than four raids in two rows, and stops at eight', () => {
    const raid = CARD.raids[0]!;
    const rows = (n: number) => {
      const svg = recapSvg({ ...CARD, raids: Array.from({ length: n }, () => raid) }, ART);
      const tops = [...svg.matchAll(/<clipPath id="tile\d+"><rect x="[\d.]+" y="([\d.]+)"/g)];
      return [tops.length, new Set(tops.map((m) => m[1])).size];
    };
    expect([rows(4), rows(5), rows(12)]).toEqual([
      [4, 1],
      [5, 2],
      [8, 2],
    ]);
  });

  it('wraps long names', () => {
    expect(wrap('Barrow Deeps', 20, 2)).toEqual(['Barrow Deeps']);
    expect(wrap('Barrow Deeps', 8, 2)).toEqual(['Barrow', 'Deeps']);
    expect(wrap('The Very Long Raid', 5, 2)).toEqual(['The', 'Very…']);
  });

  it('unpacks its fonts', () => {
    const file = createRequire(import.meta.url).resolve(
      '@fontsource/bitter/files/bitter-latin-800-normal.woff',
    );
    const font = unpackWoff(readFileSync(file));
    expect([...font.subarray(0, 4)]).toEqual([0, 1, 0, 0]);
    expect(() => unpackWoff(new Uint8Array(64))).toThrow('not a WOFF font');
  });
});
