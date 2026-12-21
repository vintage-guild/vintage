// The guild's identity from build env, shared by vite.config.ts (index.html) and the app
// (src/brand-init.ts). Pure: no Node or DOM, so both sides and the tests can import it.
// Unset, every value is Vintage's, so Vintage's site is unchanged.

/** The build env this reads (Vite's `import.meta.env` or `loadEnv`). */
export type BrandEnv = Partial<Record<string, string | undefined>>;

export interface SiteBrand {
  guildName: string;
  /** The Discord bot's name. */
  botName: string;
  /** What the site calls the bot: VITE_BOT_NAME, else the guild's name (Vintage's site today). */
  assistantName: string;
  slashCommand: string;
  /** No trailing slash. */
  siteUrl: string;
  /** The page description and link-preview text. */
  description: string;
  /** Alt text for the link-preview image (public/og-image.jpg). */
  ogImageAlt: string;
  /** IANA time zone for the guild's clock when it has no schedule yet. */
  timeZone: string;
  /** The header logo, a repo-relative path (SVG inlined, PNG/WebP/JPEG as an image); null is Vintage's. */
  logo: string | null;
  /**
   * How much bigger (or smaller) the header logo is than Vintage's, as a number string for the
   * header's `--logo-scale` (VITE_BRAND_LOGO_SCALE, 0.5 to 2.5; '1' unset). A wide wordmark
   * needs more width than Vintage's tag to read at the same height.
   */
  logoScale: string;
  /**
   * The home hero's art, a repo-relative raster file (VITE_HERO_ART), served at `/brand/<file>`;
   * null is Vintage's. Same layout as Vintage's: subject right, dark left where the text sits.
   */
  heroArt: string | null;
  /** The hero on phones (VITE_HERO_ART_PHONE), dark at the top; null falls back to `heroArt`. */
  heroArtPhone: string | null;
  /**
   * The bot's portrait beside the coordinator's news (VITE_BOT_ART), a repo-relative raster file,
   * square with a transparent background; null is Vintage's raven.
   */
  botArt: string | null;
}

export const VINTAGE_DESCRIPTION =
  'A WoW: Forever raiding guild. We go back to Vanilla, raid Tuesday and Wednesday nights, and clear everything without making the game another job.';

const set = (value: string | undefined): string | undefined => value?.trim() || undefined;

/** VITE_BRAND_LOGO_SCALE as a plain number string; a bad value fails the build. */
function logoScaleOf(value: string | undefined): string {
  const raw = set(value);
  if (raw === undefined) return '1';
  const scale = Number(raw);
  if (!/^\d+(\.\d+)?$/.test(raw) || scale < 0.5 || scale > 2.5) {
    throw new Error(`VITE_BRAND_LOGO_SCALE "${raw}" must be a number from 0.5 to 2.5, e.g. 1.4`);
  }
  return String(scale);
}

/** The zone, if the runtime knows it (an unknown one would break every date the site shows). */
function timeZoneOf(value: string | undefined): string {
  const zone = set(value) ?? 'America/Chicago';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
  } catch {
    throw new Error(
      `VITE_DEFAULT_TIME_ZONE "${zone}" is not an IANA time zone, e.g. America/Los_Angeles`,
    );
  }
  return zone;
}

export function siteBrand(env: BrandEnv): SiteBrand {
  const guildName = set(env.VITE_GUILD_NAME) ?? 'Vintage';
  const botName = set(env.VITE_BOT_NAME);
  return {
    guildName,
    botName: botName ?? 'Random',
    assistantName: botName ?? guildName,
    slashCommand: (set(env.VITE_SLASH_COMMAND) ?? 'vintage').replace(/^\//, ''),
    siteUrl: (set(env.VITE_SITE_URL) ?? 'https://vintageguild.gg').replace(/\/+$/, ''),
    description: set(env.VITE_SITE_DESCRIPTION) ?? VINTAGE_DESCRIPTION,
    ogImageAlt:
      set(env.VITE_OG_IMAGE_ALT) ?? `The ${guildName} logo beside an orc warrior facing a dragon`,
    timeZone: timeZoneOf(env.VITE_DEFAULT_TIME_ZONE),
    logo: set(env.VITE_BRAND_LOGO) ?? null,
    logoScale: logoScaleOf(env.VITE_BRAND_LOGO_SCALE),
    heroArt: set(env.VITE_HERO_ART) ?? null,
    heroArtPhone: set(env.VITE_HERO_ART_PHONE) ?? null,
    botArt: set(env.VITE_BOT_ART) ?? null,
  };
}

const escapeHtml = (value: string): string =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');

/**
 * Fill index.html's `{{brand.<field>}}` placeholders (escaped) and put `logo` (markup the build
 * made from the logo file) where `<!-- brand:logo -->` is.
 */
export function brandIndexHtml(html: string, brand: SiteBrand, logo: string): string {
  const fields = brand as unknown as Record<string, unknown>;
  return html
    .replace(/\{\{brand\.(\w+)\}\}/g, (match, key: string) => {
      const value = fields[key];
      if (typeof value !== 'string') throw new Error(`index.html: unknown placeholder ${match}`);
      return escapeHtml(value);
    })
    .replace('<!-- brand:logo -->', logo);
}

/** Where the build serves a brand file (vite.config.ts): `/brand/<its file name>`. */
export const brandFileUrl = (path: string): string =>
  `/brand/${encodeURIComponent(path.split(/[\\/]/).pop() ?? path)}`;

/** The header markup for a raster logo, served from `/brand/<file>` (vite.config.ts). */
export function rasterLogo(file: string): string {
  return `<img src="${brandFileUrl(file)}" alt="" width="86" decoding="async" />`;
}
