// Self-hosted faces (OFL): Bitter for display, IBM Plex Sans and Mono for everything else.
import '@fontsource-variable/bitter';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@vintage/design-tokens/css/themes.css';
import '@vintage/ui-kit/violet-bridge.css';
import './styles.css';
// Before the elements: they read the guild's name as they render.
import './brand-init';
import '@vintage/ui-kit';
import { fastRouterRegistration } from '@microsoft/fast-router';
import { featureOn } from '@vintage/features';
import { type Tier, tierAllows } from '@vintage/guild-kit';
import { setGameFlavor } from '@vintage/ui-kit';
import { GAME_FLAVOR } from './game-flavor';
import { loadGuildTheme } from './guild-theme';
import { isOAuthPage } from './oauth';
import { OFFICER_SECTIONS } from './officer-sections';
import { VintageRoutes } from './routes';
import { canSignIn, currentPreview, currentSession, realSession, signIn, signOut } from './session';
import { installSectionLinks, trackScrollProgress } from './site-context';
import { currentView } from './view';

// The game's classes, specs and roles in every element follow the build's VITE_GAME_FLAVOR.
setGameFlavor(GAME_FLAVOR);

/** Connect for real. If the server can't be reached the site stays up, signed out. */
async function connectLive(): Promise<void> {
  try {
    const { connectSite, convexUrlFrom } = await import('./connect');
    await connectSite(convexUrlFrom(import.meta.env));
  } catch (cause) {
    console.error('Could not reach the guild server; staying signed out.', cause);
  }
}

if (import.meta.env.DEV) {
  // In dev the switch picks an in-memory guild persona
  // (`?as=visitor|member|recruit|raider|leader|officer`, remembered for the tab), or `?as=live`
  // for the real server and Discord sign-in.
  const { choosePersona, installPersonaSwitch, LIVE } = await import('./fixtures/persona');
  const choice = choosePersona();
  if (choice === LIVE) {
    await connectLive();
  } else {
    const { installFixtures } = await import('./fixtures');
    await installFixtures(choice);
  }
  // Changing it adds `?as=`, which would break the OAuth pages' signed query.
  if (!isOAuthPage(location.pathname)) installPersonaSwitch(choice);
} else {
  await connectLive();
}

// The guild's colors (guild-theme-get). The page waits for them, within the reveal cap below, so
// a first visit doesn't show the default colors before the guild's.
const guildTheme = loadGuildTheme();

// Leaders and officers can preview the site as a lower tier (src/preview.ts), except on the OAuth
// pages: an app connects as who is really signed in, and the control would rewrite the signed query.
if (['leader', 'officer'].includes(realSession()?.tier ?? '') && !isOAuthPage(location.pathname)) {
  await (await import('./preview')).installPreview();
}

/** Sign in, or, while previewing as a visitor, go back to being yourself. */
const startSignIn = (): void => {
  if (currentPreview()) void import('./preview').then((m) => m.endPreview());
  else signIn();
};

// The sign-in card and the header button ask; the shell starts Discord sign-in.
document.addEventListener('sign-in-requested', () => startSignIn());

const session = currentSession();
const menu = document.getElementById('member-menu') as
  | (HTMLElement & { name: string; detail: string; avatarSrc: string })
  | null;
if (menu && session) {
  // Signed in with Discord but not in the guild's server: no rank, `public` tier.
  const rank = session.rank ? session.rank.replace('-', ' ') : 'not in the guild';
  menu.name = session.displayName;
  menu.detail = rank.charAt(0).toUpperCase() + rank.slice(1);
  menu.avatarSrc = session.avatarUrl ?? '';
  menu.hidden = false;
  if (currentView() !== 'visitor') {
    const gear = document.createElement('a');
    gear.href = '/gear';
    gear.textContent = 'Gear';
    menu.append(gear);
  }
  if (canSignIn()) {
    const out = document.createElement('button');
    out.type = 'button';
    out.className = 'sign-out';
    out.textContent = 'Sign out';
    out.addEventListener('click', () => signOut());
    menu.append(out);
  }
}

const signInButton = document.getElementById('sign-in') as HTMLButtonElement | null;
if (signInButton && !session && canSignIn()) {
  signInButton.hidden = false;
  signInButton.addEventListener('click', () => startSignIn());
}

// Raiders and up get Loot, which only they can read.
if (tierAllows((currentSession()?.tier ?? 'public') as Tier, 'raider')) {
  const link = document.createElement('a');
  link.href = '/loot';
  link.textContent = 'Loot';
  document.getElementById('member-menu')?.before(link);
}

// Members and up get Polls in the header; visitors would only find a sign-in card there. Polls
// are off for now (@vintage/features).
if (currentView() !== 'visitor' && featureOn('polls')) {
  const link = document.createElement('a');
  link.href = '/polls';
  link.textContent = 'Polls';
  document.getElementById('member-menu')?.before(link);
}

// Leaders and officers get the quarters' three sections in the header, after a thin rule that
// sets them apart from the links everyone sees. The page itself also checks the view.
if (currentView() === 'officer') {
  const menu = document.getElementById('member-menu');
  const divider = document.createElement('span');
  divider.className = 'nav-divider';
  divider.setAttribute('aria-hidden', 'true');
  menu?.before(divider);
  for (const section of OFFICER_SECTIONS) {
    const link = document.createElement('a');
    link.href = section.path;
    link.textContent = section.label;
    menu?.before(link);
  }
}

const updated = document.getElementById('updated') as HTMLTimeElement | null;
if (updated) {
  const at = new Date(__BUILD_TIME__);
  updated.dateTime = at.toISOString();
  updated.textContent = at.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

trackScrollProgress();
installSectionLinks();

await fastRouterRegistration;
const router = document.querySelector('fast-router') as HTMLElement & {
  config: VintageRoutes | null;
};
router.config = new VintageRoutes();

// Reveal the page once the first route has rendered and the fonts are in, so nothing (header,
// footer art) shows ahead of it. index.html keeps everything transparent until data-ready; the
// cap means a slow font or a stuck route can never leave the page blank.
const READY_CAP_MS = 2500;
const firstPage = new Promise<void>((resolve) => {
  const check = () => {
    if ([...router.children].some((c) => c.tagName.startsWith('VINTAGE-'))) resolve();
    else setTimeout(check, 30);
  };
  check();
});
await Promise.race([
  Promise.all([firstPage, document.fonts?.ready, guildTheme]),
  new Promise((resolve) => setTimeout(resolve, READY_CAP_MS)),
]);
document.documentElement.dataset.ready = '';
