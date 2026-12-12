import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// By path: happy-dom (this file parses index.html with its DOMParser) replaces the global URL.
const here = dirname(fileURLToPath(import.meta.url));
const read = (path: string) => readFileSync(join(here, path), 'utf8');

// The session token lives in localStorage (@vintage/web-session), so a script injected into the
// page could take it. The Content-Security-Policy in vercel.json only lets our own scripts run
// and only lets the page talk to Convex cloud deployments (each guild's copy of the site has its
// own, from VITE_CONVEX_URL); these checks keep it that way.
interface HeaderRule {
  source: string;
  headers: { key: string; value: string }[];
}
const vercel = JSON.parse(read('../vercel.json')) as {
  headers: HeaderRule[];
};
const html = read('../index.html');

const everyPage = vercel.headers.find((r) => r.source === '/(.*)');
const header = (key: string) => everyPage?.headers.find((h) => h.key === key)?.value;

/** The CSP as directive → sources. */
function directives(): Map<string, string[]> {
  const policy = header('Content-Security-Policy') ?? '';
  return new Map(
    policy
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .filter(([name]) => name)
      .map(([name, ...sources]) => [name as string, sources]),
  );
}

describe('security headers', () => {
  it('apply to every path', () => {
    expect(everyPage).toBeDefined();
  });

  it('stop MIME sniffing and keep paths out of cross-origin referrers', () => {
    expect(header('X-Content-Type-Options')).toBe('nosniff');
    expect(header('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
  });

  it('run only our own scripts: no inline, eval, or third-party script', () => {
    const csp = directives();
    expect(csp.get('default-src')).toEqual(["'self'"]);
    expect(csp.get('script-src')).toEqual(["'self'"]);
    expect(csp.get('object-src')).toEqual(["'none'"]);
    expect(csp.get('base-uri')).toEqual(["'self'"]);
  });

  it('cannot be framed', () => {
    expect(directives().get('frame-ancestors')).toEqual(["'none'"]);
  });

  it('connects only to Convex deployments (HTTPS, their WebSocket, their HTTP routes)', () => {
    expect(directives().get('connect-src')?.sort()).toEqual(
      ["'self'", 'https://*.convex.cloud', 'wss://*.convex.cloud', 'https://*.convex.site'].sort(),
    );
  });

  it('loads images only from us, Discord avatars, the class icons, and armory portraits', () => {
    expect(directives().get('img-src')?.sort()).toEqual(
      [
        "'self'",
        'data:',
        'https://cdn.discordapp.com',
        'https://wow.zamimg.com',
        'https://render.worldofwarcraft.com',
      ].sort(),
    );
  });

  it('index.html has no inline script or event handler, which script-src would block', () => {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const scripts = [...doc.querySelectorAll('script')];
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) {
      expect(script.getAttribute('src'), script.outerHTML).toBeTruthy();
      expect(script.textContent?.trim(), script.outerHTML).toBe('');
    }
    const handlers = [...doc.querySelectorAll('*')].flatMap((el) =>
      el.getAttributeNames().filter((name) => name.startsWith('on')),
    );
    expect(handlers).toEqual([]);
  });
});
