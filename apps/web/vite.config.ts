import { existsSync, readFileSync } from 'node:fs';
import { basename, extname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { brandIndexHtml, rasterLogo, type SiteBrand, siteBrand } from './src/brand-env';

const here = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

// The single-color trace: `fill="currentColor"` takes the header's text color and the letters
// are knockouts, so it reads as a mark rather than the painted emblem.
const VINTAGE_LOGO = 'assets/brand/vintage-logo.svg';

const RASTER_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

/** The logo file: VITE_BRAND_LOGO (repo-relative, or absolute), else Vintage's. */
function logoFile(brand: SiteBrand): string {
  const path = brand.logo ?? VINTAGE_LOGO;
  const file = isAbsolute(path) ? path : resolve(repoRoot, path);
  if (!existsSync(file)) throw new Error(`VITE_BRAND_LOGO: no file at ${file}`);
  const ext = extname(file).toLowerCase();
  if (ext !== '.svg' && !RASTER_TYPES[ext]) {
    throw new Error(`VITE_BRAND_LOGO: use an .svg, .png, .webp, or .jpg file, not ${file}`);
  }
  return file;
}

/**
 * The guild's identity in index.html: the `{{brand.*}}` placeholders (title, description, link
 * previews, footer) and the header logo.
 *
 * An SVG logo is inlined. It has to be inline (not an <img>) so its ink and paper can follow the
 * theme's --logo-ink / --logo-paper tokens. A raster logo (PNG, WebP, JPEG) can't follow the
 * theme, so it is an <img> served at /brand/<file>. The link around it carries the accessible
 * name, so the logo itself is hidden from assistive tech either way.
 */
function brandHtml(brand: SiteBrand): Plugin {
  const file = logoFile(brand);
  const raster = RASTER_TYPES[extname(file).toLowerCase()];
  const name = basename(file);
  // Every raster brand file, served and emitted at /brand/<name> (brandFileUrl in the app).
  const served = new Map<string, string>();
  const serve = (path: string) => {
    const taken = served.get(basename(path));
    if (taken && taken !== path) {
      throw new Error(`Two brand files share the name ${basename(path)}: ${taken} and ${path}`);
    }
    served.set(basename(path), path);
  };
  if (raster) serve(file);
  if (brand.heroArt) serve(rasterFile('VITE_HERO_ART', brand.heroArt));
  if (brand.heroArtPhone) serve(rasterFile('VITE_HERO_ART_PHONE', brand.heroArtPhone));
  if (brand.botArt) serve(rasterFile('VITE_BOT_ART', brand.botArt));
  return {
    name: 'vintage-brand',
    transformIndexHtml: (html) => {
      // width/height give it an intrinsic size (the header's 5.4rem at the viewBox's ratio), so
      // even before any CSS loads it can't paint page-wide.
      const logo = raster
        ? rasterLogo(name)
        : readFileSync(file, 'utf8')
            .trim()
            .replace('<svg ', '<svg aria-hidden="true" focusable="false" width="86" height="47" ');
      return brandIndexHtml(html, brand, logo);
    },
    configureServer(server) {
      for (const [fileName, path] of served) {
        server.middlewares.use(`/brand/${encodeURIComponent(fileName)}`, (_req, res) => {
          res.setHeader('Content-Type', RASTER_TYPES[extname(path).toLowerCase()] ?? '');
          res.end(readFileSync(path));
        });
      }
    },
    generateBundle() {
      for (const [fileName, path] of served) {
        this.emitFile({ type: 'asset', fileName: `brand/${fileName}`, source: readFileSync(path) });
      }
    },
  };
}

/** A raster brand file named by `name` (VITE_HERO_ART, VITE_HERO_ART_PHONE), repo-relative or absolute. */
function rasterFile(name: string, path: string): string {
  const file = isAbsolute(path) ? path : resolve(repoRoot, path);
  if (!existsSync(file)) throw new Error(`${name}: no file at ${file}`);
  if (!RASTER_TYPES[extname(file).toLowerCase()]) {
    throw new Error(`${name}: use a .png, .webp, or .jpg file, not ${file}`);
  }
  return file;
}

/**
 * `@vintage/wow-data`'s GAME_FLAVORS. Node loads this config without a TS loader, so it can't import
 * that package; `src/game-flavor.test.ts` keeps the two lists equal.
 */
const BUILD_GAME_FLAVORS: readonly string[] = ['forever', 'retail'];

/**
 * Checks VITE_GAME_FLAVOR when the build starts. The site only parses it in the browser, so
 * without this a typo in Vercel's env would build fine and ship a page that never loads.
 */
function requireGameFlavor(env: Record<string, string>): void {
  const value = env.VITE_GAME_FLAVOR?.trim().toLowerCase();
  if (value && !BUILD_GAME_FLAVORS.includes(value)) {
    throw new Error(
      `VITE_GAME_FLAVOR "${value}" is not a game flavor: use ${BUILD_GAME_FLAVORS.join(' or ')}`,
    );
  }
}

/**
 * A production build on Vercel has to name its guild server: without VITE_CONVEX_URL the site
 * would ship unable to sign anyone in. Other builds (CI, local) only warn; the site then stays
 * signed out (src/main.ts).
 */
function requireConvexUrl(env: Record<string, string>, mode: string): void {
  if (mode !== 'production' || env.VITE_CONVEX_URL) return;
  const message =
    "VITE_CONVEX_URL is not set: set it to the guild's Convex deployment (https://<name>.convex.cloud) in the Vercel project's environment variables.";
  if (process.env.VERCEL) throw new Error(message);
  console.warn(`warning: ${message} Building anyway: this is not a Vercel build.`);
}

export default defineConfig(({ mode }) => {
  // VITE_* from .env files and the process (Vercel's project env).
  const env = loadEnv(mode, here, 'VITE_');
  requireGameFlavor(env);
  requireConvexUrl(env, mode);
  return {
    plugins: [brandHtml(siteBrand(env))],
    define: { __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
    // violet-elements and fast-router use top-level await to register their elements.
    build: { target: 'es2022' },
    server: { port: 5173, strictPort: true },
  };
});
