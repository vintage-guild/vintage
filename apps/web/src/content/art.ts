import type { LedgerArt } from '@vintage/ui-kit/elements/boss-ledger';
import { brandFileUrl } from '../brand-env';
import { SITE_BRAND } from '../brand-init';

/** A guild's own hero (VITE_HERO_ART, VITE_HERO_ART_PHONE), served by the build at /brand/. */
const ownHero = SITE_BRAND.heroArt ? brandFileUrl(SITE_BRAND.heroArt) : null;
const ownHeroPhone = SITE_BRAND.heroArtPhone ? brandFileUrl(SITE_BRAND.heroArtPhone) : ownHero;

/**
 * The site's art: Bloodfen's generated pieces, used with permission and not covered by the code
 * license. Files live in `public/art`; the brief for each is in the home page plan's image
 * guidance (docs/features/completed/home-page).
 */
export const ART = {
  /**
   * The home hero: the orc and the dragon, subject right, dark left where the text sits. A guild
   * with its own (VITE_HERO_ART) uses that instead.
   */
  hero: ownHero ?? '/art/forever-dragon.webp',
  /** The hero on phones: the same pair stacked, dark at the top where the headline goes. */
  heroPhone: ownHeroPhone ?? '/art/hero-phone.webp',
  /**
   * One scene per launch raid, keyed by the progress module's raid id, behind its ledger row.
   * The position is where the subject is, since the strip shows a slice of the 3:1 scene:
   * the barrow door, Hyjal's trunk and the sun, Onyxia on her ledge at the top right.
   */
  raids: {
    'barrow-deeps': { src: '/art/barrow-deeps.webp', position: '78% 38%' },
    'hyjal-summit': { src: '/art/hyjal-summit.webp', position: '74% 36%' },
    'onyxias-lair': { src: '/art/onyxias-lair.webp', position: '84% 16%' },
  } as Record<string, LedgerArt>,
  /** A tank's shield leaned on a healer's staff, ink and wash, for the cream recruiting band. */
  recruiting: '/art/recruiting-arms.webp',
  /**
   * The coordinator's face: a messenger raven with a scroll, beside the news heading. A guild with
   * its own bot portrait (VITE_BOT_ART) uses that instead.
   */
  coordinator: SITE_BRAND.botArt ? brandFileUrl(SITE_BRAND.botArt) : '/art/coordinator-raven.webp',
  /** A dusk sky over black ridges, behind the footer. */
  dusk: '/art/dusk-ridge.webp',
};

/**
 * Boss portraits for the ledger's slots, 128 px squares in `public/art/bosses`, named for the
 * progress module's boss id. They're head crops of Wowhead's model thumbnails, except Nythus,
 * cut from Mobalytics' guide banner with its background removed. Not Bloodfen's art, and not
 * covered by the code license either. Time-Lost Battalion shows Vaelorian and Council of Thorns
 * shows Elder Sendariel, one of each group.
 */
const BOSS_PORTRAITS: Record<string, readonly string[]> = {
  'barrow-deeps': [
    'chillhowl',
    'elder-tangleclaw',
    'khalith',
    'well-of-sorrow',
    'amethrax',
    'dellynar',
    'ravus-and-darlissa',
    'sonya-darkhallow',
    'umbrinoth',
  ],
  'hyjal-summit': [
    'bandalar',
    'ancient-of-decay',
    'time-lost-battalion',
    'sylvestris-dusksong',
    'old-gloomlurker',
    'gharalis',
    'kathris',
    'anara-chillwind',
    'elder-minderel',
    'tracker-stillwind',
    'council-of-thorns',
    'nythus',
    'the-wild-king',
  ],
  'onyxias-lair': ['onyxia'],
};

/**
 * Raise this when portrait files change: browsers keep `/art` files for a week (vercel.json),
 * and the new query string makes them fetch the new crops.
 */
const PORTRAITS_VERSION = 2;

/** A boss's portrait, or undefined when there isn't one (the slot shows initials). */
export const bossPortrait = (raidId: string, bossId: string): string | undefined =>
  BOSS_PORTRAITS[raidId]?.includes(bossId)
    ? `/art/bosses/${bossId}.webp?v=${PORTRAITS_VERSION}`
    : undefined;
