import { type FASTElementConstructor, RouterConfiguration } from '@microsoft/fast-router';
import { featureOn } from '@vintage/features';
import { brand } from '@vintage/ui-kit/brand';
import { markCurrentLink } from './nav';

type PageModule = { Page: FASTElementConstructor };

/** Pages load on first visit; each module registers its element before exporting it. */
const page = (load: () => Promise<PageModule>) => async () => (await load()).Page;

/** The site's routes (FAST-AF router). Paths are relative to the site root. */
export class VintageRoutes extends RouterConfiguration {
  configure(): void {
    this.title = brand().guildName;
    this.routes.map(
      { path: '', title: 'Home', element: page(() => import('./pages/home')) },
      { path: 'about', title: 'About', element: page(() => import('./pages/about')) },
      { path: 'privacy', title: 'Privacy', element: page(() => import('./pages/privacy')) },
      { path: 'terms', title: 'Terms', element: page(() => import('./pages/terms')) },
      { path: 'profile', title: 'Profile', element: page(() => import('./pages/profile')) },
      {
        path: 'characters',
        title: 'Characters',
        element: page(() => import('./pages/characters')),
      },
      { path: 'gear/{characterId?}', title: 'Gear', element: page(() => import('./pages/gear')) },
      { path: 'loot', title: 'Loot', element: page(() => import('./pages/loot')) },
      {
        path: 'loot/{character}',
        title: 'Loot',
        element: page(() => import('./pages/character-loot')),
      },
      {
        // The week's raid recap: /recaps/<post day>, or the newest one.
        path: 'recaps/{week?}',
        title: 'Weekly Raid Recap',
        element: page(() => import('./pages/recap')),
      },
      {
        // One week with its log results, for raiders' feedback. Nothing links to it.
        path: 'recap/example',
        title: 'Weekly Raid Recap',
        element: page(() => import('./pages/recap')),
      },
      // Gear replaced the wishlist (#420); older links and bookmarks still work.
      { path: 'wishlist', redirect: 'gear/{characterId?}' },
      { path: 'roster', title: 'Roster', element: page(() => import('./pages/roster')) },
      {
        path: 'professions/character/{slug}',
        title: 'Professions',
        element: page(() => import('./pages/professions')),
      },
      {
        path: 'professions/{profession?}',
        title: 'Professions',
        element: page(() => import('./pages/professions')),
      },
      { path: 'surveys/{id?}', title: 'Surveys', element: page(() => import('./pages/surveys')) },
      { path: 'calendar', title: 'Calendar', element: page(() => import('./pages/calendar')) },
      { path: 'raids/{id}', title: 'Raid', element: page(() => import('./pages/raid')) },
      { path: 'r/{code}', title: 'Raid', element: page(() => import('./pages/raid')) },
      {
        path: 'recruitment',
        title: 'Recruitment',
        element: page(() => import('./pages/recruitment')),
      },
      { path: 'apply', title: 'Apply', element: page(() => import('./pages/apply')) },
      // Connecting an MCP client (#9): Better Auth sends the member here with a signed query.
      {
        path: 'oauth/sign-in',
        title: 'Connect an app',
        element: page(() => import('./pages/oauth-sign-in')),
      },
      {
        path: 'oauth/consent',
        title: 'Connect an app',
        element: page(() => import('./pages/oauth-consent')),
      },
      {
        path: 'officers/events/{eventId}',
        title: 'Manage event',
        element: page(() => import('./pages/officers')),
      },
      {
        // The router sets the parameter on the page; it reads the section from the address instead.
        path: 'officers/{sectionId?}',
        title: 'Officers’ quarters',
        element: page(() => import('./pages/officers')),
      },
    );
    // Polls are off (@vintage/features): /polls is a page not found until they're back.
    if (featureOn('polls')) {
      this.routes.map({
        path: 'polls/{id?}',
        title: 'Polls',
        element: page(() => import('./pages/polls')),
      });
    }
    if (import.meta.env.DEV) {
      // A dev-only gallery of every ui-kit element, for checking both themes.
      this.routes.map({
        path: 'ui',
        title: 'Components',
        element: page(() => import('./pages/gallery')),
      });
    }
    this.routes.fallback({ title: 'Not found', element: page(() => import('./pages/not-found')) });
    this.contributors.push({ commit: () => markCurrentLink(location.pathname) });
  }
}
