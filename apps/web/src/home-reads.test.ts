import type { MemberMe } from '@vintage/web-session';
import { afterEach, expect, it, vi } from 'vitest';
import { connectSite } from './connect';
import { setSession, setSignInHandlers } from './session';

let refresh = vi.fn();
const reads: string[] = [];
const member = { id: 'm1', displayName: 'Aeryn', tier: 'member', rank: 'member' };
const main = { id: 'c1', name: 'Aeryn', class: 'warrior', role: 'tank', isMain: true };
let signedIn = false;
let characters = [main];

vi.mock('@vintage/web-session', async (importOriginal) => {
  const { convexCommandClient, toWebSession } =
    await importOriginal<typeof import('@vintage/web-session')>();
  return {
    connectVintage() {
      const commands = convexCommandClient({
        async query(_ref, { name }) {
          reads.push(name);
          if (name === 'member-me') return { success: true, data: { member, characters } };
          if (signedIn && name === 'character-list') return { success: true, data: characters };
          if (signedIn && name === 'raid-list') return { success: true, data: [] };
          return { success: false, error: { code: 'COMMAND_NOT_FOUND', message: 'Unknown' } };
        },
        async mutation() {
          throw new Error('Unexpected mutation');
        },
        onUpdate(ref, args, update) {
          void this.query(ref, args).then(update);
          return () => {};
        },
      });
      const ready = signedIn
        ? commands
            .read<MemberMe>('member-me')
            .then((result) => toWebSession({ name: 'Aeryn' }, result))
        : Promise.resolve(null);
      return {
        commands,
        ready,
        refresh,
        onSession(listener: (session: unknown) => void) {
          void ready.then(listener);
        },
      };
    },
  };
});

afterEach(() => {
  document.body.replaceChildren();
  setSession(null);
  setSignInHandlers(null);
  signedIn = false;
  characters = [main];
  reads.length = 0;
  history.replaceState(null, '', '/');
  refresh = vi.fn();
});

async function mount() {
  const { Page } = await import('./pages/home');
  const page = new Page();
  document.body.append(page);
  await vi.waitFor(() => expect(page.feedLoaded).toBe(true));
  return page;
}

it('uses only public home reads for a visitor', async () => {
  await connectSite('http://localhost:3210');
  await mount();
  expect(reads.sort()).toEqual(['guild-profile-get', 'progress-get', 'recruiting-get']);
});

it('uses member-me characters on first mount and fresh characters on return', async () => {
  signedIn = true;
  await connectSite('http://localhost:3210');
  const page = await mount();
  expect(page.main).toEqual(main);
  expect(reads.sort()).toEqual([
    'coordinator-attendance-get',
    'guild-profile-get',
    'member-me',
    'progress-get',
    'raid-list',
    'recruiting-get',
    'schedule-list',
  ]);
  window.dispatchEvent(new Event('focus'));
  expect(refresh).toHaveBeenCalledOnce();
  page.remove();
  characters = [{ ...main, name: 'Newmain' }];
  expect((await mount()).main?.name).toBe('Newmain');
});

it('reads a newly added character when arriving from a deep link', async () => {
  signedIn = true;
  characters = [];
  history.replaceState(null, '', '/characters');
  await connectSite('http://localhost:3210');
  characters = [main];
  history.replaceState(null, '', '/');
  expect((await mount()).main).toEqual(main);
  expect(reads).toContain('character-list');
});
