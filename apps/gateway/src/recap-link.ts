// A raid recap's link card: the page a link preview reads (/recaps/<post day>), and its picture
// (/recaps/<post day>/card.png). The site sends link-preview crawlers and the picture here
// (apps/web/vercel.json); people get the site itself.
import { markup, type RecapCard, recapCardSchema } from './recap-picture';

export interface RecapLinkOptions {
  convex?: { siteUrl: string; secret: string; fetch?: typeof fetch };
  /** The website, without a trailing slash. */
  siteUrl: string;
  guildName: string;
  /** Draws a PNG. */
  draw: (card: RecapCard) => Promise<Uint8Array>;
}

const PATH = /^\/recaps(?:\/(\d{4}-\d{2}-\d{2})(\/card\.png)?)?\/?$/;
const TIMEOUT_MS = 8_000;
/** Late exports change a recap, so nothing keeps one for long. */
const CACHE = 'public, max-age=60, s-maxage=300';
const TITLE = 'Weekly Raid Recap';
const DESCRIPTION = 'Standouts, boss times, personal bests, and BIS loot from the week’s raids.';

async function cardFor(
  week: string,
  convex: RecapLinkOptions['convex'],
): Promise<RecapCard | null> {
  if (!convex) return null;
  const url = `${convex.siteUrl.replace(/\/$/, '')}/gateway/recap-card?week=${week}`;
  try {
    const response = await (convex.fetch ?? fetch)(url, {
      headers: { authorization: `Bearer ${convex.secret}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return response.ok ? recapCardSchema.parse(await response.json()) : null;
  } catch {
    // The link still gets the site's own picture.
    return null;
  }
}

function page(path: string, card: RecapCard | null, { siteUrl, guildName }: RecapLinkOptions) {
  const title = card ? `${TITLE}, ${card.dates}` : TITLE;
  const image = card ? `${siteUrl}/recaps/${card.week}/card.png` : `${siteUrl}/og-image.jpg`;
  const totals = card?.stats.map(({ value, label }) => `${value} ${label}`).join(', ');
  const tags: [string, string][] = [
    ['og:type', 'website'],
    ['og:site_name', guildName],
    ['og:title', title],
    // The picture already says it all.
    ...(card ? [] : [['og:description', DESCRIPTION] as [string, string]]),
    ['og:url', `${siteUrl}${path}`],
    ['og:image', image],
    ['og:image:width', '1200'],
    ['og:image:height', '630'],
    ['og:image:alt', totals || title],
  ];
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    `<title>${markup(title)}</title>`,
    ...tags.map(([name, value]) => `<meta property="${name}" content="${markup(value)}">`),
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="theme-color" content="#e0ab58">',
    '</head><body></body></html>',
  ].join('');
}

export async function recapLinkResponse(
  request: Request,
  options: RecapLinkOptions,
): Promise<Response> {
  const match = PATH.exec(new URL(request.url).pathname);
  if (!match) return new Response('Not found', { status: 404 });
  const [, week, picture] = match;
  const card = week ? await cardFor(week, options.convex) : null;
  if (picture) {
    if (!card) {
      return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
    }
    const png = await options.draw(card);
    return new Response(new Uint8Array(png), {
      headers: { 'content-type': 'image/png', 'cache-control': CACHE },
    });
  }
  return new Response(page(week ? `/recaps/${week}` : '/recaps', card, options), {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': CACHE,
      vary: 'user-agent',
    },
  });
}
