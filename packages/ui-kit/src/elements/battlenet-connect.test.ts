import type { CommandResult } from '@vintage/guild-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CommandClient, setCommandClient } from '../client';
import { cleanup, mount, settle, shadowText } from '../test-helpers';
import type { BattleNetConnectLink, VintageBattlenetConnect } from './battlenet-connect';
import './battlenet-connect';

let restore: CommandClient | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
  cleanup();
});

function useClient(options: {
  read?: (name: string, input: unknown) => CommandResult;
  run?: (name: string, input: unknown, token?: string) => CommandResult;
}) {
  const client: CommandClient = {
    read: vi.fn(async (name: string, input?: unknown) =>
      options.read ? options.read(name, input) : { success: true, data: null },
    ) as CommandClient['read'],
    run: vi.fn(async (name: string, input?: unknown, runOptions?: { confirmToken?: string }) =>
      options.run
        ? options.run(name, input, runOptions?.confirmToken)
        : { success: true, data: null },
    ) as CommandClient['run'],
  };
  restore = setCommandClient(client);
  return client;
}

const LINK: BattleNetConnectLink = {
  bnetAccountId: 50254467,
  characters: [
    { name: 'Moist', surname: 'Brisket', slug: 'moist-brisket', level: 2 },
    { name: 'Strattaca', surname: 'Windfury', slug: 'strattaca-windfury', level: 60 },
  ],
  linkedAt: 1,
};

async function card(link: BattleNetConnectLink | null, registeredSlugs: string[] = []) {
  const el = await mount<VintageBattlenetConnect>(
    '<vintage-battlenet-connect></vintage-battlenet-connect>',
  );
  el.link = link;
  el.registeredSlugs = registeredSlugs;
  await settle();
  return el;
}

const button = (el: Element, text: string) =>
  [...(el.shadowRoot?.querySelectorAll('button') ?? [])].find(
    (b) => b.textContent?.trim() === text,
  ) as HTMLButtonElement | undefined;

describe('vintage-battlenet-connect', () => {
  it('offers to connect when there is no link, and navigates to the sign-in URL', async () => {
    const client = useClient({
      read: () => ({
        success: true,
        data: { authorizeUrl: 'https://oauth.battle.net/authorize?x=1' },
      }),
    });
    const el = await card(null);
    expect(shadowText(el)).toContain('Sign in with Battle.net');
    const original = window.location;
    // jsdom's location.href setter throws on navigation; stub it to observe the attempt instead.
    Object.defineProperty(window, 'location', { value: { href: '' }, writable: true });
    button(el, 'Connect Battle.net')!.click();
    await settle();
    expect(client.read).toHaveBeenCalledWith('armory-battlenet-connect-start', {});
    expect(window.location.href).toBe('https://oauth.battle.net/authorize?x=1');
    Object.defineProperty(window, 'location', { value: original });
  });

  it('shows what Battle.net confirmed, and which characters aren’t registered yet', async () => {
    const el = await card(LINK, ['moist-brisket']);
    const text = shadowText(el);
    expect(text).toContain('Battle.net confirmed');
    expect(text).toContain('2');
    expect(text).toContain('Not registered yet');
    expect(text).toContain('Strattaca Windfury');
    expect(text).not.toContain('Moist Brisket');
  });

  it('disconnects through the preview → confirm flow', async () => {
    const client = useClient({
      run: (name) =>
        name === 'armory-battlenet-disconnect'
          ? { success: true, data: { confirmToken: 'tok-1' } }
          : { success: true, data: {} },
    });
    const el = await card(LINK);
    const changed = vi.fn();
    el.addEventListener('battlenet-changed', changed);
    button(el, 'Disconnect')!.click();
    await settle();
    expect(shadowText(el)).toContain('Forget this Battle.net sign-in?');
    button(el, 'Forget it')!.click();
    await settle();
    expect(client.run).toHaveBeenCalledWith(
      'armory-battlenet-disconnect',
      {},
      { confirmToken: 'tok-1' },
    );
    expect(el.link).toBeNull();
    expect(changed).toHaveBeenCalledOnce();
  });

  it('lets a pending disconnect be cancelled', async () => {
    useClient({ run: () => ({ success: true, data: { confirmToken: 'tok-1' } }) });
    const el = await card(LINK);
    button(el, 'Disconnect')!.click();
    await settle();
    button(el, 'Keep')!.click();
    await settle();
    expect(shadowText(el)).not.toContain('Forget this Battle.net sign-in?');
    expect(el.link).toEqual(LINK);
  });
});
