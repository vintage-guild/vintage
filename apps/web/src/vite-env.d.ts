/// <reference types="vite/client" />

// Build env. Every brand value defaults to Vintage's (src/brand-env.ts).
interface ImportMetaEnv {
  /** The guild server (Convex deployment). Required: a Vercel build fails without it (vite.config.ts). */
  readonly VITE_CONVEX_URL?: string;
  /** The guild's game: `forever` (default) or `retail` (src/game-flavor.ts). */
  readonly VITE_GAME_FLAVOR?: string;
  /** The guild's name (default "Vintage"). */
  readonly VITE_GUILD_NAME?: string;
  /** The Discord bot's name; the site calls the bot by it (default: the guild's name, as Vintage's site does). */
  readonly VITE_BOT_NAME?: string;
  /** The slash command, without the slash (default "vintage"). */
  readonly VITE_SLASH_COMMAND?: string;
  /** The public site address (default "https://vintageguild.gg"). */
  readonly VITE_SITE_URL?: string;
  /** The page description and link-preview text (default Vintage's). */
  readonly VITE_SITE_DESCRIPTION?: string;
  /** Alt text for public/og-image.jpg (default "The <guild> logo beside an orc warrior facing a dragon"). */
  readonly VITE_OG_IMAGE_ALT?: string;
  /** The header logo, repo-relative: .svg is inlined, .png/.webp/.jpg is an image (default assets/brand/vintage-logo.svg). */
  readonly VITE_BRAND_LOGO?: string;
  /** How much bigger the header logo is than Vintage's, 0.5 to 2.5 (default 1), e.g. 1.4 for a wide wordmark. */
  readonly VITE_BRAND_LOGO_SCALE?: string;
  /** The home hero's art, repo-relative .png/.webp/.jpg, subject right (default Vintage's orc and dragon). */
  readonly VITE_HERO_ART?: string;
  /** The hero on phones, repo-relative, dark at the top (default VITE_HERO_ART, else Vintage's). */
  readonly VITE_HERO_ART_PHONE?: string;
  /** The bot's portrait beside the news, repo-relative, square and transparent (default Vintage's raven). */
  readonly VITE_BOT_ART?: string;
  /** IANA time zone for the guild's clock before it has a schedule (src/brand-env.ts). */
  readonly VITE_DEFAULT_TIME_ZONE?: string;
}

/** When this build was made (ISO 8601), from vite.config.ts `define`. */
declare const __BUILD_TIME__: string;
