// Runs in <head> before first paint, as a classic (blocking) script. It lives in its own file,
// not inline in index.html, because the Content-Security-Policy (vercel.json) runs only scripts
// from our own origin.

// Apply the saved theme before first paint (@vintage/ui-kit's src/theme.ts owns the key and values).
try {
  const saved = localStorage.getItem('vintage-theme');
  if (saved === 'vintage-dark' || saved === 'vintage-parchment') {
    document.documentElement.dataset.theme = saved;
  }
} catch {}
// Apply the guild's last colors before first paint, so a later visit never flashes the default
// ones. src/guild-theme.ts owns the key, the element id, and these rules (guildThemeCss), and
// src/guild-theme.test.ts runs this file to keep the two equal.
try {
  const css = JSON.parse(localStorage.getItem('vintage-guild-theme') ?? 'null');
  const selectors = {
    'vintage-dark': ':root:not([data-theme="vintage-parchment"])',
    'vintage-parchment': ':root[data-theme="vintage-parchment"]',
  };
  const rules = [];
  for (const [theme, selector] of Object.entries(selectors)) {
    const props = css?.[theme];
    if (!props || typeof props !== 'object') continue;
    const lines = Object.entries(props)
      .filter(
        ([name, value]) =>
          /^--[a-z0-9-]+$/.test(name) && typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value),
      )
      .map(([name, value]) => `${name}: ${value};`);
    if (lines.length > 0) rules.push(`${selector} { ${lines.join(' ')} }`);
  }
  if (rules.length > 0) {
    const style = document.createElement('style');
    style.id = 'guild-theme';
    style.textContent = rules.join('\n');
    document.head.append(style);
  }
} catch {}
// Whatever happens to the app script, never leave the page hidden for long.
setTimeout(() => {
  document.documentElement.dataset.ready = '';
}, 4000);
