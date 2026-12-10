import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';

// The single-color trace: `fill="currentColor"` takes the header's text color and the letters
// are knockouts, so it reads as a mark rather than the painted emblem.
const logoPath = fileURLToPath(new URL('../../assets/brand/vintage-logo.svg', import.meta.url));

/**
 * Inlines the two-tone logo into index.html at build time. It has to be inline SVG (not an
 * <img>) so its ink and paper can follow the theme's --logo-ink / --logo-paper tokens. The
 * link around it carries the accessible name, so the SVG itself is hidden from assistive tech.
 */
function brandLogo(): Plugin {
  return {
    name: 'vintage-brand-logo',
    transformIndexHtml: (html) => {
      // width/height give it an intrinsic size (the header's 5.4rem at the viewBox's ratio), so
      // even before any CSS loads it can't paint page-wide.
      const svg = readFileSync(logoPath, 'utf8')
        .trim()
        .replace('<svg ', '<svg aria-hidden="true" focusable="false" width="86" height="47" ');
      return html.replace('<!-- brand:logo -->', svg);
    },
  };
}

/**
 * `@vintage/wow-data`'s GAME_FLAVORS. Node loads this config without a TS loader, so it can't import
 * that package; `src/game-flavor.test.ts` keeps the two lists equal.
 */
const BUILD_GAME_FLAVORS: readonly string[] = ['forever', 'retail'];

/**
 * Checks `VITE_GAME_FLAVOR` when the build starts. The site only parses it in the browser, so
 * without this a typo in Vercel's env would build fine and ship a page that never loads.
 */
function gameFlavorCheck(): Plugin {
  return {
    name: 'vintage-game-flavor',
    config: (_, { mode }) => {
      const value = loadEnv(mode, process.cwd(), 'VITE_').VITE_GAME_FLAVOR?.trim().toLowerCase();
      if (value && !BUILD_GAME_FLAVORS.includes(value)) {
        throw new Error(
          `VITE_GAME_FLAVOR "${value}" is not a game flavor: use ${BUILD_GAME_FLAVORS.join(' or ')}`,
        );
      }
    },
  };
}

export default defineConfig({
  plugins: [brandLogo(), gameFlavorCheck()],
  define: { __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
  // violet-elements and fast-router use top-level await to register their elements.
  build: { target: 'es2022' },
  server: { port: 5173, strictPort: true },
});
