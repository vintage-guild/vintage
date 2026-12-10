// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  brandFileUrl,
  brandIndexHtml,
  rasterLogo,
  siteBrand,
  VINTAGE_DESCRIPTION,
} from './brand-env';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const LOGO = '<svg data-logo></svg>';

/** A meta tag's content in the built page. */
const meta = (page: string, attr: string, key: string): string | undefined =>
  new RegExp(`<meta ${attr}="${key}" content="([^"]*)"`).exec(page)?.[1];

describe('siteBrand', () => {
  it("is Vintage's identity with nothing set", () => {
    expect(siteBrand({})).toEqual({
      guildName: 'Vintage',
      botName: 'Random',
      // Vintage's site calls the bot by the guild's name.
      assistantName: 'Vintage',
      slashCommand: 'vintage',
      siteUrl: 'https://vintageguild.gg',
      description: VINTAGE_DESCRIPTION,
      ogImageAlt: 'The Vintage logo beside an orc warrior facing a dragon',
      timeZone: 'America/Chicago',
      logo: null,
      logoScale: '1',
      heroArt: null,
      heroArtPhone: null,
      botArt: null,
    });
  });

  it('takes a second guild from env, and blank values keep the defaults', () => {
    const mwm = siteBrand({
      VITE_GUILD_NAME: 'Mistakes Were Made',
      VITE_BOT_NAME: 'Patch',
      VITE_SLASH_COMMAND: '/mwm',
      VITE_SITE_URL: 'https://mwm.vercel.app/',
      VITE_BRAND_LOGO: 'assets/brand/mwm-logo.png',
      VITE_SITE_DESCRIPTION: ' ',
      VITE_DEFAULT_TIME_ZONE: 'America/Los_Angeles',
      VITE_BRAND_LOGO_SCALE: ' 1.40 ',
    });
    expect(mwm).toMatchObject({
      guildName: 'Mistakes Were Made',
      botName: 'Patch',
      assistantName: 'Patch',
      slashCommand: 'mwm',
      siteUrl: 'https://mwm.vercel.app',
      description: VINTAGE_DESCRIPTION,
      logo: 'assets/brand/mwm-logo.png',
      logoScale: '1.4',
      timeZone: 'America/Los_Angeles',
    });
  });

  it('takes a guild hero, served from /brand/ by its file name', () => {
    const brand = siteBrand({
      VITE_HERO_ART: ' assets/brand/mwm-hero.webp ',
      VITE_HERO_ART_PHONE: 'assets/brand/mwm-hero phone.webp',
    });
    expect(brand.heroArt).toBe('assets/brand/mwm-hero.webp');
    expect(siteBrand({ VITE_BOT_ART: 'assets/brand/mwm-patch-portrait.webp' }).botArt).toBe(
      'assets/brand/mwm-patch-portrait.webp',
    );
    expect(brandFileUrl(brand.heroArt ?? '')).toBe('/brand/mwm-hero.webp');
    expect(brandFileUrl(brand.heroArtPhone ?? '')).toBe('/brand/mwm-hero%20phone.webp');
    expect(brandFileUrl('C:\\art\\hero.webp')).toBe('/brand/hero.webp');
  });

  it('fails the build on a logo scale that is not a number from 0.5 to 2.5', () => {
    for (const bad of ['big', '3', '0.2', '1.4rem', '-1', '1e1']) {
      expect(() => siteBrand({ VITE_BRAND_LOGO_SCALE: bad })).toThrow(/VITE_BRAND_LOGO_SCALE/);
    }
    expect(siteBrand({ VITE_BRAND_LOGO_SCALE: '2.5' }).logoScale).toBe('2.5');
  });

  it('fails the build on a time zone the runtime does not know', () => {
    expect(() => siteBrand({ VITE_DEFAULT_TIME_ZONE: 'America/Los_Angles' })).toThrow(
      /VITE_DEFAULT_TIME_ZONE "America\/Los_Angles" is not an IANA time zone/,
    );
  });
});

describe('brandIndexHtml', () => {
  it("builds today's Vintage page with nothing set", () => {
    const page = brandIndexHtml(html, siteBrand({}), LOGO);
    expect(page).toContain('<title>Vintage</title>');
    expect(meta(page, 'property', 'og:site_name')).toBe('Vintage');
    expect(meta(page, 'property', 'og:title')).toBe('Vintage');
    expect(meta(page, 'property', 'og:url')).toBe('https://vintageguild.gg/');
    expect(meta(page, 'property', 'og:image')).toBe('https://vintageguild.gg/og-image.jpg');
    expect(meta(page, 'name', 'description')).toBe(VINTAGE_DESCRIPTION);
    expect(meta(page, 'property', 'og:image:alt')).toBe(
      'The Vintage logo beside an orc warrior facing a dragon',
    );
    expect(page).toContain(
      '<span class="visually-hidden">Vintage home</span><svg data-logo></svg>',
    );
    expect(page).toContain('<span>Vintage · a guild on WoW: Forever · updated');
    expect(page).toContain('Vintage is a player guild, not affiliated with Blizzard.');
    expect(page).not.toMatch(/\{\{brand\./);
    expect(page).toContain('<a slot="logo" href="/" style="--logo-scale: 1">');
  });

  it('names another guild everywhere, escaped, with a raster logo', () => {
    const brand = siteBrand({
      VITE_GUILD_NAME: 'Mistakes "Were" <Made>',
      VITE_SITE_URL: 'https://mwm.vercel.app',
    });
    const page = brandIndexHtml(html, brand, rasterLogo('mwm logo.png'));
    expect(page).toContain('<title>Mistakes &quot;Were&quot; &lt;Made&gt;</title>');
    expect(meta(page, 'property', 'og:title')).toBe('Mistakes &quot;Were&quot; &lt;Made&gt;');
    expect(meta(page, 'property', 'og:url')).toBe('https://mwm.vercel.app/');
    expect(page).toContain('<img src="/brand/mwm%20logo.png" alt=""');
    expect(page).not.toMatch(/Vintage(?! addon)[^-]/);
  });

  it('refuses a placeholder it does not know', () => {
    expect(() => brandIndexHtml('<p>{{brand.nope}}</p>', siteBrand({}), '')).toThrow(
      /unknown placeholder/,
    );
  });
});
