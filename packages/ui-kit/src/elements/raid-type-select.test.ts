import type { CommandResult } from '@vintage/guild-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CommandClient, setCommandClient } from '../client';
import { cleanup, mount, settle } from '../test-helpers';
import type { RaidTypeOption, VintageRaidTypeSelect } from './raid-type-select';
import './raid-type-select';

let restore: CommandClient | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
  cleanup();
});

const TYPES: RaidTypeOption[] = [
  { id: 'onyxia', name: "Onyxia's Lair", size: 40, bosses: 1, builtIn: true },
  { id: 'zg', name: "Zul'Gurub", size: 20, bosses: 10, builtIn: true },
  { id: 'custom-1', name: 'Alt Night MC', size: 40, bosses: 10, builtIn: false },
];

function useClient(opts: { types?: RaidTypeOption[]; add?: (input: unknown) => CommandResult }) {
  const client: CommandClient = {
    read: vi.fn(async () => ({
      success: true,
      data: { types: opts.types ?? TYPES },
    })) as unknown as CommandClient['read'],
    run: vi.fn(async (name: string, input?: unknown) => {
      if (name === 'raid-type-add' && opts.add) return opts.add(input);
      return { success: false, error: { code: 'UNKNOWN', message: name, retryable: false } };
    }) as CommandClient['run'],
  };
  restore = setCommandClient(client);
  return client;
}

async function select() {
  return mount<VintageRaidTypeSelect>('<vintage-raid-type-select></vintage-raid-type-select>');
}

describe('vintage-raid-type-select', () => {
  it('lists built-in types before the guild’s own, largest size first within each group', async () => {
    useClient({});
    const el = await select();
    await settle();
    const names = (group: string) =>
      [...el.shadowRoot!.querySelectorAll(`optgroup[label="${group}"] option`)].map(
        (o) => o.textContent,
      );
    expect(names('Built-in raids')).toEqual(["Zul'Gurub (20)", "Onyxia's Lair (40)"]);
    expect(names('Guild raids')).toEqual(['Alt Night MC (40)']);
  });

  it('picking a type raises raid-type-picked with its id, name, and size', async () => {
    useClient({});
    const el = await select();
    await settle();
    const picked = vi.fn();
    el.addEventListener('raid-type-picked', (e) => picked((e as CustomEvent).detail));
    const dropdown = el.shadowRoot!.querySelector<HTMLSelectElement>('#raid-type')!;
    dropdown.value = 'zg';
    dropdown.dispatchEvent(new Event('change'));
    expect(picked).toHaveBeenCalledWith({ raidTypeId: 'zg', name: "Zul'Gurub", size: 20 });
    expect(el.value).toBe('zg');
  });

  it('adds a new raid type inline and picks it once the server confirms', async () => {
    const add = vi.fn((input: unknown) => ({
      success: true as const,
      data: {
        id: 'new-1',
        name: (input as { name: string }).name,
        size: 20,
        bosses: 5,
        builtIn: false,
      },
    }));
    useClient({ add });
    const el = await select();
    await settle();
    const dropdown = el.shadowRoot!.querySelector<HTMLSelectElement>('#raid-type')!;
    dropdown.value = '__add_new__';
    dropdown.dispatchEvent(new Event('change'));
    await settle();
    expect(el.shadowRoot!.querySelector('.add-form')).not.toBeNull();

    const picked = vi.fn();
    el.addEventListener('raid-type-picked', (e) => picked((e as CustomEvent).detail));
    el.setNewName("Zul'Farrak");
    el.setNewSize(20);
    el.setNewBosses(5);
    await el.submitAdd();
    await settle();

    expect(add).toHaveBeenCalledWith({ name: "Zul'Farrak", size: 20, bosses: 5 });
    expect(picked).toHaveBeenCalledWith({ raidTypeId: 'new-1', name: "Zul'Farrak", size: 20 });
    expect(el.value).toBe('new-1');
    expect(el.adding).toBe(false);
  });

  it('refuses a blank name without calling the server', async () => {
    const add = vi.fn();
    useClient({ add });
    const el = await select();
    await settle();
    el.pick('__add_new__');
    await el.submitAdd();
    expect(add).not.toHaveBeenCalled();
    expect(el.error).toBe('Give the raid type a name.');
  });

  it('shows the server’s error and leaves the dropdown on raid-type-list failure', async () => {
    const client: CommandClient = {
      read: vi.fn(async () => ({
        success: false,
        error: { code: 'NOT_SIGNED_IN', message: 'Sign in first', retryable: false },
      })) as unknown as CommandClient['read'],
      run: vi.fn() as unknown as CommandClient['run'],
    };
    restore = setCommandClient(client);
    const el = await select();
    await settle();
    expect(el.error).toContain('Sign in first');
    expect(el.types).toEqual([]);
  });
});
