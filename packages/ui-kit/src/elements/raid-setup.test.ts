import { CommandRegistry } from '@lushly-dev/fast-element/command.js';
import type { CommandResult } from '@vintage/guild-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CommandClient, setCommandClient } from '../client';
import { cleanup, mount, settle, shadowText } from '../test-helpers';
import type { RaidSetupCharacter, VintageRaidSetup } from './raid-setup';
import './raid-setup';

let restore: CommandClient | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
  cleanup();
});

function useClient(
  run: (name: string, input: unknown) => CommandResult = () => ({
    success: true,
    data: {},
  }),
) {
  const client: CommandClient = {
    read: vi.fn(async () => ({ success: true, data: null })) as CommandClient['read'],
    run: vi.fn(async (name: string, input?: unknown) => run(name, input)) as CommandClient['run'],
  };
  restore = setCommandClient(client);
  return client;
}

const WARRIOR: RaidSetupCharacter = {
  id: 'c-blood',
  name: 'Bloodfen Il',
  class: 'warrior',
  spec: 'protection',
  role: 'tank',
  rolePicked: false,
  alsoRoles: [],
  isMain: false,
};

async function setup(character: RaidSetupCharacter, activeSpec: string | null = null) {
  const el = await mount<VintageRaidSetup>('<vintage-raid-setup></vintage-raid-setup>');
  el.character = character;
  el.activeSpec = activeSpec;
  await settle();
  return el;
}

describe('vintage-raid-setup', () => {
  it('says when the armory’s spec isn’t the raid spec, and stays quiet when it is', async () => {
    const el = await setup(WARRIOR, 'Fury');
    expect(el.specHint).toBe('In game: Fury. Signups use the raid spec.');
    el.activeSpec = 'Protection';
    expect(el.specHint).toBe('Signups start from this spec.');
    el.activeSpec = null;
    expect(el.specHint).toBe('Signups start from this spec.');
  });

  it('makes the character the main, and emits characters-changed', async () => {
    const client = useClient();
    const el = await setup(WARRIOR);
    const changed = vi.fn();
    el.addEventListener('characters-changed', changed);
    await el.setMain(true);
    expect(client.run).toHaveBeenCalledWith('character-update', {
      characterId: 'c-blood',
      isMain: true,
    });
    expect(changed).toHaveBeenCalledOnce();
    await settle();
    expect(shadowText(el)).toContain('Now your main');
  });

  it('sends nothing for the main it already is, or the spec it already has', async () => {
    const client = useClient();
    const el = await setup({ ...WARRIOR, isMain: true });
    await el.setMain(true);
    await el.setSpec('protection');
    await el.setRole('');
    expect(client.run).not.toHaveBeenCalled();
  });

  it('changes the raid spec', async () => {
    const client = useClient();
    const el = await setup(WARRIOR, 'Fury');
    await el.setSpec('fury');
    expect(client.run).toHaveBeenCalledWith('character-update', {
      characterId: 'c-blood',
      spec: 'fury',
    });
  });

  it('picks a role, and goes back to guessing it from the spec', async () => {
    const client = useClient();
    const el = await setup({ ...WARRIOR, spec: 'fury', role: 'melee' });
    expect(el.guessLabel).toBe('Guess from spec (Melee DPS)');
    await el.setRole('tank');
    expect(client.run).toHaveBeenLastCalledWith('character-update', {
      characterId: 'c-blood',
      role: 'tank',
    });
    el.character = { ...WARRIOR, spec: 'fury', role: 'tank', rolePicked: true };
    await el.setRole('');
    expect(client.run).toHaveBeenLastCalledWith('character-update', {
      characterId: 'c-blood',
      role: null,
    });
  });

  it('offers the other roles the class plays, and saves the list', async () => {
    const client = useClient();
    const el = await setup(WARRIOR);
    expect(el.alsoChoices).toEqual(['melee']);
    expect(shadowText(el)).toContain('Also plays');
    await el.toggleAlso('melee', true);
    expect(client.run).toHaveBeenLastCalledWith('character-update', {
      characterId: 'c-blood',
      alsoRoles: ['melee'],
    });
  });

  it('has no other roles to offer a one-role class', async () => {
    const el = await setup({ ...WARRIOR, class: 'mage', spec: 'frost', role: 'ranged' });
    expect(el.alsoChoices).toEqual([]);
    expect(shadowText(el)).not.toContain('Also plays');
  });

  it('asks the page to open the form on Edit details', async () => {
    const el = await setup(WARRIOR);
    const edits: unknown[] = [];
    el.addEventListener('character-edit', (e) => edits.push((e as CustomEvent).detail));
    el.edit();
    expect(edits).toEqual([WARRIOR]);
  });

  it('removes through the preview → confirm flow, and can keep it instead', async () => {
    const client = useClient((_name, _input) => ({ success: true, data: { confirmToken: 'tok' } }));
    const el = await setup(WARRIOR);
    const removed: unknown[] = [];
    el.addEventListener('character-removed', (e) => removed.push((e as CustomEvent).detail));
    await el.remove();
    await settle();
    expect(shadowText(el)).toContain('Remove Bloodfen Il?');
    expect(el.shadowRoot?.activeElement?.textContent?.trim()).toBe('Keep');
    el.cancelRemove();
    await settle();
    expect(shadowText(el)).toContain('Kept Bloodfen Il');
    expect(el.shadowRoot?.activeElement?.textContent?.trim()).toBe('Remove');
    expect(removed).toEqual([]);

    await el.remove();
    await el.confirmRemove();
    expect(client.run).toHaveBeenLastCalledWith(
      'character-remove',
      { characterId: 'c-blood' },
      { confirmToken: 'tok' },
    );
    expect(removed).toEqual(['Bloodfen Il']);
  });

  it('drops the last character’s status and pending removal when given another', async () => {
    const client = useClient(() => ({ success: true, data: { confirmToken: 'tok' } }));
    const el = await setup(WARRIOR);
    await el.remove();
    el.character = { ...WARRIOR, id: 'c-other', name: 'Ashfen Il' };
    await settle();
    expect(el.pendingRemove).toBeNull();
    expect(await el.confirmRemove()).toMatchObject({ success: false });
    expect(client.run).toHaveBeenCalledTimes(1);

    await el.setSpec('fury');
    expect(el.statusText).toBe('Raid spec: Fury');
    el.character = { ...WARRIOR, id: 'c-third', name: 'Newfen Il' };
    expect(el.statusText).toBe('');
  });

  it('shows a refused removal on the card and keeps it', async () => {
    let calls = 0;
    useClient(() =>
      ++calls === 1
        ? { success: true, data: { confirmToken: 'tok' } }
        : {
            success: false,
            error: { code: 'CONFIRM_EXPIRED', message: 'That confirmation expired' },
          },
    );
    const el = await setup(WARRIOR);
    const removed = vi.fn();
    el.addEventListener('character-removed', removed);
    await el.remove();
    await el.confirmRemove();
    await settle();
    expect(shadowText(el)).toContain('That confirmation expired');
    expect(removed).not.toHaveBeenCalled();
    expect(el.pendingRemove).toBeNull();
  });

  it('shows the server’s refusal and doesn’t emit', async () => {
    useClient(() => ({
      success: false,
      error: { code: 'INVALID_SPEC', message: '"holy" is not a warrior spec' },
    }));
    const el = await setup(WARRIOR);
    const changed = vi.fn();
    el.addEventListener('characters-changed', changed);
    await el.setSpec('holy');
    await settle();
    expect(shadowText(el)).toContain('is not a warrior spec');
    expect(changed).not.toHaveBeenCalled();
  });

  it('does not collide in the global CommandRegistry when two cards are mounted (#458)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const first = await setup(WARRIOR);
      const second = await setup({ ...WARRIOR, id: 'c-ash', name: 'Ashfen Il' });
      expect(warn).not.toHaveBeenCalled();
      expect(CommandRegistry.get('vintage.character-main-set')).toBeUndefined();
      expect(CommandRegistry.get('vintage.character-remove')).toBeUndefined();
      second.remove();
      first.remove();
    } finally {
      warn.mockRestore();
    }
  });
});
