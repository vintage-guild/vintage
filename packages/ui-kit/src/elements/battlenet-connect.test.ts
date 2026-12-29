import type { CommandResult } from '@vintage/guild-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CommandClient, setCommandClient } from '../client';
import { cleanup, expectSingleConfirm, mount, settle, shadowText } from '../test-helpers';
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
    {
      name: 'Moist',
      surname: 'Brisket',
      slug: 'moist-brisket',
      level: 2,
      characterId: 'c-moist',
      linkTo: null,
    },
    {
      name: 'Strattaca',
      surname: 'Windfury',
      slug: 'strattaca-windfury',
      level: 60,
      characterId: null,
      linkTo: null,
      suggestedClass: 'shaman',
      suggestedSpec: 'enhancement',
    },
    {
      name: 'Bloodfen',
      surname: 'Il',
      slug: 'bloodfen-il',
      level: 31,
      characterId: null,
      linkTo: { characterId: 'c-blood', name: 'Bloodfen' },
    },
    {
      name: 'Newfen',
      surname: 'Il',
      slug: 'newfen-il',
      level: 1,
      characterId: null,
      linkTo: null,
      className: null,
      suggestedClass: null,
      suggestedSpec: null,
    },
  ],
  linkedAt: 1,
};

async function card(link: BattleNetConnectLink | null) {
  const el = await mount<VintageBattlenetConnect>(
    '<vintage-battlenet-connect></vintage-battlenet-connect>',
  );
  el.link = link;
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
    const el = await card(LINK);
    const text = shadowText(el);
    expect(text).toContain('Battle.net confirmed');
    expect(text).toContain('4');
    expect(text).toContain('Not registered yet');
    expect(text).toContain('Strattaca Windfury');
    expect(text).not.toContain('Moist Brisket');
  });

  it('links a first-name-only character in one click, then asks the page to re-read', async () => {
    const client = useClient({ run: () => ({ success: true, data: { action: 'linked' } }) });
    const el = await card(LINK);
    const changed = vi.fn();
    el.addEventListener('characters-changed', changed);
    button(el, 'Link to Bloodfen')!.click();
    await settle();
    expect(client.run).toHaveBeenCalledWith('armory-battlenet-add', { slug: 'bloodfen-il' });
    expect(changed).toHaveBeenCalledOnce();
  });

  it('opens Add with Blizzard’s class shown and the talents’ spec picked as the raid spec', async () => {
    const client = useClient({ run: () => ({ success: true, data: { action: 'added' } }) });
    const el = await card(LINK);
    const changed = vi.fn();
    el.addEventListener('characters-changed', changed);
    const [addStrattaca] = [...el.shadowRoot!.querySelectorAll('li')]
      .filter((li) => li.textContent?.includes('Strattaca'))
      .map((li) => li.querySelector('button')!);
    addStrattaca!.click();
    await settle();
    expect(shadowText(el)).toContain('Add Strattaca Windfury');
    expect(shadowText(el)).toContain('Shaman, from Battle.net');
    expect(el.addClass).toBe('shaman');
    expect(el.addSpec).toBe('enhancement');
    expect(el.specHint).toContain('From your talents');

    el.setAddSpec('restoration');
    await settle();
    expect(el.specHint).not.toContain('From your talents');
    button(el, 'Add character')!.click();
    await settle();
    expect(client.run).toHaveBeenCalledWith('armory-battlenet-add', {
      slug: 'strattaca-windfury',
      spec: 'restoration',
    });
    expect(changed).toHaveBeenCalledOnce();
    expect(el.adding).toBeNull();
  });

  it('never asks for a class: says why one can’t be added from Battle.net yet', async () => {
    const client = useClient({ run: () => ({ success: true, data: { action: 'added' } }) });
    const el = await card({
      ...LINK,
      characters: [
        ...LINK.characters,
        // A sign-in from before class was read: no className at all.
        { name: 'Oldfen', surname: 'Il', slug: 'oldfen-il', level: 30, characterId: null },
      ],
    });
    const row = (name: string) =>
      [...el.shadowRoot!.querySelectorAll('li')].find((li) => li.textContent?.includes(name))!;
    expect(row('Newfen').querySelector('button')).toBeNull();
    expect(row('Newfen').textContent).toContain('Add at level 10');
    expect(row('Oldfen').querySelector('button')).toBeNull();
    expect(row('Oldfen').textContent).toContain('Sign in again to add');
    await el.choose(LINK.characters[3]!);
    expect(el.adding).toBeNull();
    expect(client.run).not.toHaveBeenCalled();
    expect(el.shadowRoot!.querySelector('violet-select[name="class"]')).toBeNull();
    expect(button(el, 'Sign in again')).toBeDefined();
  });

  it('keeps the form open and says why when the server refuses', async () => {
    useClient({
      run: () => ({
        success: false,
        error: {
          code: 'CHARACTER_NAME_TAKEN',
          message: 'Strattaca Windfury is already registered',
        },
      }),
    });
    const el = await card(LINK);
    await el.choose(LINK.characters[1]!);
    await settle();
    button(el, 'Add character')!.click();
    await settle();
    expect(shadowText(el)).toContain('already registered');
    expect(el.adding).not.toBeNull();
  });

  it('sends only one confirmation while the first is in flight', async () => {
    const client = useClient({
      run: () => ({ success: true, data: { confirmToken: 'tok', preview: {} } }),
    });
    const el = await card(LINK);
    await el.disconnect();
    await expectSingleConfirm(client, () => el.confirmDisconnect());
  });

  it('announces and refreshes when disconnect succeeds without a token', async () => {
    useClient({ run: () => ({ success: true, data: {} }) });
    const el = await card(LINK);
    const changed = vi.fn();
    el.addEventListener('battlenet-changed', changed);
    await el.disconnect();
    await settle();
    expect(changed).toHaveBeenCalledOnce();
    expect(el.link).toBeNull();
    expect(shadowText(el)).toContain('Disconnected from Battle.net');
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

describe('vintage-battlenet-connect on retail', () => {
  it('names a realm character Name-Realm', async () => {
    const el = await card({
      bnetAccountId: 1,
      characters: [
        {
          name: 'Thrall',
          surname: '',
          realm: 'area-52',
          slug: 'thrall-area-52',
          level: 90,
          characterId: null,
          linkTo: null,
          suggestedClass: 'shaman',
          suggestedSpec: 'enhancement',
        },
      ],
      linkedAt: 1,
    });
    expect(shadowText(el)).toContain('Thrall-Area 52');
  });
});
