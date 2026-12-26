import { describe, expect, it } from 'vitest';
import { daysUntil, LAUNCH_AT } from './dates';
import { addNavAreas, markCurrentLink, navAreas } from './nav';
import { VintageRoutes } from './routes';
import { currentSession, type Session, setSession } from './session';
import {
  consumePendingSection,
  installSectionLinks,
  sectionContext,
  setSiteContext,
  watchSections,
} from './site-context';

describe('VintageRoutes', () => {
  const routes = new VintageRoutes();

  /** The page title the router's render command will set. */
  const titleOf = async (path: string) =>
    ((await routes.recognizeRoute(path))?.command as { title?: string } | undefined)?.title;

  it.each([
    ['', 'Home'],
    ['about', 'About'],
    ['privacy', 'Privacy'],
    ['terms', 'Terms'],
    ['profile', 'Profile'],
    ['characters', 'Characters'],
    ['gear', 'Gear'],
    ['gear/char_1', 'Gear'],
    ['loot', 'Loot'],
    ['loot/bloodfen-il', 'Loot'],
    ['surveys', 'Surveys'],
    ['surveys/j971cqgtxed9zmwk9nfvwafby18h1hwn', 'Surveys'],
    ['raids/k572bq8d3w0g0x9m2fz1y7j4hd7tn1pa', 'Raid'],
    ['r/k3m9qz', 'Raid'],
    ['officers', 'Officers’ quarters'],
    ['officers/events', 'Officers’ quarters'],
    ['officers/guild', 'Officers’ quarters'],
    ['officers/bot', 'Officers’ quarters'],
    ['apply', 'Apply'],
    ['oauth/sign-in', 'Connect an app'],
    ['oauth/consent', 'Connect an app'],
    ['ui', 'Components'],
  ])('maps /%s', async (path, title) => {
    expect(await titleOf(path)).toBe(title);
  });

  it('sends old /wishlist links to Gear', async () => {
    const found = await routes.recognizeRoute('wishlist');
    const redirect = (found?.command as { redirect?: string } | undefined)?.redirect ?? '';
    // The router looks a redirect up by its exact route, and shows nothing when there isn't one.
    expect(await routes.generateRouteFromPath(redirect, {})).toMatch(/^\/?gear\/?$/);
  });

  it('falls back to the not-found page', async () => {
    expect(await titleOf('no/such/page')).toBe('Not found');
    // A raid page needs its raid; the calendar is the home page's Raids section.
    expect(await titleOf('raids')).toBe('Not found');
    expect(await titleOf('r')).toBe('Not found');
  });

  it('has no Polls page while Polls are off', async () => {
    expect(await titleOf('polls')).toBe('Not found');
    expect(await titleOf('polls/j971cqgtxed9zmwk9nfvwafby18h1hwn')).toBe('Not found');
  });
});

describe('markCurrentLink', () => {
  it('marks only the header link for the current path', () => {
    document.body.innerHTML = `
      <vintage-logo-header>
        <a slot="logo" href="/">logo</a>
        <a href="/">Home</a>
        <a href="/characters">Characters</a>
      </vintage-logo-header>`;
    markCurrentLink('/characters/');
    const current = [...document.querySelectorAll('[aria-current="page"]')].map(
      (a) => a.textContent,
    );
    expect(current).toEqual(['Characters']);

    markCurrentLink('/');
    expect([...document.querySelectorAll('[aria-current]')].map((a) => a.textContent)).toEqual([
      'Home',
    ]);
  });
});

describe('header areas', () => {
  const areasOf = (tier: string) =>
    navAreas({ memberId: 'm1', displayName: 'Bloodfen', tier, rank: null } as Session).map(
      (area) => [area.label, ...area.links.map((link) => link.label)],
    );
  const raiders = ['Raiders', 'Loot', 'Gear'];
  const officers = ['Officers', 'Events', 'Guild', 'Bot'];

  it.each([
    ['member', []],
    ['recruit', []],
    ['raider', [raiders]],
    ['leader', [raiders, officers]],
    ['officer', [raiders, officers]],
  ])('gives a %s their areas', (tier, areas) => {
    expect(areasOf(tier)).toEqual(areas);
  });

  it('gives a visitor none', () => expect(navAreas(null)).toEqual([]));

  it('labels each area and marks the link of a page under it', () => {
    document.body.innerHTML =
      '<vintage-logo-header><a href="/">Home</a><i slot="member"></i></vintage-logo-header>';
    addNavAreas(
      document.querySelector('i')!,
      navAreas({ memberId: 'm1', displayName: 'Bloodfen', tier: 'officer', rank: null } as Session),
    );
    const labels = [...document.querySelectorAll<HTMLElement>('.nav-divider')];
    expect(labels.map((d) => d.dataset.label)).toEqual(['Raiders', 'Officers']);
    const current = (path: string) => {
      markCurrentLink(path);
      return [...document.querySelectorAll('[aria-current]')].map((a) => a.textContent);
    };
    expect(current('/gear/char_1')).toEqual(['Gear']);
    expect(current('/loot/bloodfen-il')).toEqual(['Loot']);
    expect(current('/lootbox')).toEqual([]);
  });
});

describe('session', () => {
  it('is signed out until sign-in or the dev fixtures set a member', () => {
    expect(currentSession()).toBeNull();
    setSession({ memberId: 'm1', displayName: 'Bloodfen', tier: 'raider', rank: 'flex-raider' });
    expect(currentSession()?.displayName).toBe('Bloodfen');
    setSession(null);
  });
});

describe('dates', () => {
  it('counts whole days and never goes negative', () => {
    const nov1 = Date.parse('2026-11-01T12:00:00-05:00');
    expect(daysUntil(LAUNCH_AT, nov1)).toBe(3);
    expect(daysUntil(LAUNCH_AT, Date.parse('2026-12-01T00:00:00Z'))).toBe(0);
  });
});

describe('site context', () => {
  it('puts a section context on the header and reads it from data attributes', () => {
    document.body.innerHTML = `
      <vintage-logo-header><a href="/" data-section-link="top">Home</a><a href="/#raids" data-section-link="raids">Raids</a></vintage-logo-header>
      <section id="raids" data-section data-section-eyebrow="Raids" data-section-title="Next on the calendar" data-section-action="Sign up"></section>`;
    const section = document.querySelector('section')!;
    expect(sectionContext(section)).toEqual({
      eyebrow: 'Raids',
      title: 'Next on the calendar',
      actionLabel: 'Sign up',
      actionHref: '#raids',
      actionSection: 'raids',
      sectionId: 'raids',
    });
    const seen: Element[] = [];
    watchSections([section], (s) => seen.push(s));
    expect(seen).toEqual([section]);
    setSiteContext(sectionContext(section));
    const header = document.querySelector('vintage-logo-header') as HTMLElement & {
      contextTitle: string;
    };
    expect(header.contextTitle).toBe('Next on the calendar');
    const current = [...document.querySelectorAll('[data-section-link][aria-current]')].map(
      (a) => a.textContent,
    );
    expect(current).toEqual(['Raids']);
  });

  // FAST flushes bindings on its own queue; a macrotask runs after it.
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("makes the header's action a section link, so Sign up reaches the shadowed raids section", async () => {
    await import('@vintage/ui-kit/elements/logo-header');
    document.body.innerHTML = `
      <vintage-logo-header></vintage-logo-header>
      <section id="top" data-section data-section-action="Sign up" data-section-href="/#raids"></section>
      <section id="apply" data-section data-section-action="Apply" data-section-href="/recruitment"></section>`;
    const [hero, apply] = document.querySelectorAll('section');
    expect(sectionContext(hero!).actionSection).toBe('raids');
    expect(sectionContext(apply!).actionSection).toBeUndefined();

    const header = document.querySelector('vintage-logo-header')!;
    setSiteContext(sectionContext(hero!));
    await settle();
    const action = () => header.shadowRoot!.querySelector<HTMLAnchorElement>('a.action')!;
    expect(action().dataset.sectionLink).toBe('raids');

    const stop = installSectionLinks();
    const event = new MouseEvent('click', {
      bubbles: true,
      composed: true,
      cancelable: true,
      button: 0,
    });
    action().dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(consumePendingSection()).toBe('raids');
    stop();

    setSiteContext(sectionContext(apply!));
    await settle();
    expect(action().hasAttribute('data-section-link')).toBe(false);
  });

  it('takes section-link clicks before the router and remembers the target', () => {
    document.body.innerHTML = `<a href="/#roster" data-section-link="roster">Roster</a>`;
    const stop = installSectionLinks();
    const link = document.querySelector('a')!;
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    link.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    // No home page is mounted, so the target waits for it.
    expect(consumePendingSection()).toBe('roster');
    expect(consumePendingSection()).toBeNull();
    stop();
  });
});
