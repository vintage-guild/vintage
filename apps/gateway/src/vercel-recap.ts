// The Vercel function for raid recap link cards (src/recap-link.ts). Separate from the others, which
// don't need its fonts, art, and renderer. scripts/build-vercel.mjs bundles those in.
//   VINTAGE_CONVEX_SITE_URL  Convex HTTP actions URL (/gateway/recap-card)
//   VINTAGE_GATEWAY_SECRET   shared secret with Convex
//   VINTAGE_SITE_URL         optional: the website (default https://vintageguild.gg)
//   VINTAGE_GUILD_NAME       optional: the guild's name on the card (default Vintage)
import type { IncomingMessage, ServerResponse } from 'node:http';
import bitter from '@fontsource/bitter/files/bitter-latin-800-normal.woff';
import plex from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import wasm from '@resvg/resvg-wasm/index_bg.wasm';
import background from '../assets/recap/background.jpg';
import barrowDeeps from '../assets/recap/barrow-deeps.jpg';
import hyjalSummit from '../assets/recap/hyjal-summit.jpg';
import logo from '../assets/recap/logo.png';
import onyxiasLair from '../assets/recap/onyxias-lair.jpg';
import { guildNameOf } from './mcp-metadata';
import { recapLinkResponse } from './recap-link';
import { type CardArt, type RecapCard, recapSvg, unpackWoff } from './recap-picture';

const picture = (bytes: Uint8Array, type: string) =>
  `data:image/${type};base64,${Buffer.from(bytes).toString('base64')}`;

const ART: CardArt = {
  background: picture(background, 'jpeg'),
  logo: picture(logo, 'png'),
  raids: {
    'barrow-deeps': picture(barrowDeeps, 'jpeg'),
    'hyjal-summit': picture(hyjalSummit, 'jpeg'),
    'onyxias-lair': picture(onyxiasLair, 'jpeg'),
  },
};
const FONTS = [unpackWoff(bitter), unpackWoff(plex)];

let ready: Promise<void> | undefined;

export async function draw(card: RecapCard): Promise<Uint8Array> {
  ready ??= initWasm(wasm);
  await ready;
  return new Resvg(recapSvg(card, ART), { font: { fontBuffers: FONTS } }).render().asPng();
}

export default async function vercelRecapHandler(
  req: IncomingMessage,
  res: ServerResponse,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl?: typeof fetch,
): Promise<void> {
  const convexUrl = env.VINTAGE_CONVEX_SITE_URL;
  const secret = env.VINTAGE_GATEWAY_SECRET;
  const response = await recapLinkResponse(new Request(`https://recap${req.url ?? '/'}`), {
    convex:
      convexUrl && secret
        ? { siteUrl: convexUrl, secret, ...(fetchImpl ? { fetch: fetchImpl } : {}) }
        : undefined,
    siteUrl: (env.VINTAGE_SITE_URL?.trim() || 'https://vintageguild.gg').replace(/\/$/, ''),
    guildName: guildNameOf(env),
    draw,
  });
  res.statusCode = response.status;
  response.headers.forEach((value, name) => {
    res.setHeader(name, value);
  });
  res.end(Buffer.from(await response.arrayBuffer()));
}
