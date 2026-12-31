import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CommandClient, setCommandClient } from '../client';
import { cleanup, mount, settle } from '../test-helpers';
import type { VintageRaidGroups } from './raid-groups';
import './raid-groups';

let restore: CommandClient | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
  cleanup();
});

function useClient(answer: unknown = { success: true, data: {} }) {
  const run = vi.fn(async () => answer);
  restore = setCommandClient({ read: vi.fn(), run: run as never });
  return run;
}

async function desk(edit = true) {
  const el = await mount<VintageRaidGroups>(
    `<vintage-raid-groups ${edit ? 'can-edit' : ''}></vintage-raid-groups>`,
  );
  el.schedules = [
    { id: 's1', name: 'Tuesday raid' },
    { id: 's2', name: 'Saturday OnO' },
  ];
  el.members = [
    { id: 'm1', name: 'Garrick' },
    { id: 'm2', name: 'Jorund' },
  ];
  el.groups = [
    { id: 'g1', name: 'Group 1', ono: false, scheduleIds: ['s1'], coreMemberIds: ['m1'] },
    { id: 'g2', name: 'OnO', ono: true, scheduleIds: [], coreMemberIds: [] },
  ];
  await settle();
  return el;
}

const $$ = (el: Element, s: string) => [...(el.shadowRoot?.querySelectorAll(s) ?? [])];
const text = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
const click = async (el: Element, label: string) => {
  const found = $$(el, 'button').find((b) => (b.getAttribute('aria-label') ?? text(b)) === label);
  if (!found) throw new Error(`no button ${label}`);
  (found as HTMLButtonElement).click();
  await settle();
};
const box = (el: Element, label: string) =>
  $$(el, 'label')
    .find((l) => text(l) === label)
    ?.querySelector('input') as HTMLInputElement;
const tick = (input: HTMLInputElement, on: boolean) => {
  input.checked = on;
  input.dispatchEvent(new Event('change'));
};

describe('vintage-raid-groups', () => {
  it('lists each group with its raids and regulars', async () => {
    const rows = $$(await desk(), '.rows li').map(text);
    expect(rows[0]).toContain('Tuesday raid');
    expect(rows[0]).toContain('Garrick');
    expect(rows[1]).toContain('No recurring raid');
  });

  it('changes a group', async () => {
    const run = useClient();
    const el = await desk();
    const changed = vi.fn();
    el.addEventListener('raid-groups-changed', changed);
    await click(el, 'Edit Group 1');
    expect(box(el, 'Garrick').checked).toBe(true);
    tick(box(el, 'Garrick'), false);
    tick(box(el, 'Jorund'), true);
    await click(el, 'Save group');
    expect(run).toHaveBeenCalledWith(
      'raid-group-set',
      { groupId: 'g1', name: 'Group 1', ono: false, scheduleIds: ['s1'], coreMemberIds: ['m2'] },
      undefined,
    );
    expect(changed).toHaveBeenCalledOnce();
    expect(el.editing).toBe(false);
  });

  it('starts a new group empty, and needs a name', async () => {
    const run = useClient();
    const el = await desk();
    await click(el, 'Edit Group 1');
    el.open(null);
    expect([el.name, el.scheduleIds, el.coreMemberIds]).toEqual(['', [], []]);
    expect(await el.save()).toMatchObject({ success: false });
    expect(run).not.toHaveBeenCalled();
  });

  it('asks before deleting, then confirms with the server’s token', async () => {
    const run = useClient({ success: true, data: { confirmToken: 'tok' } });
    const el = await desk();
    await click(el, 'Delete Group 1');
    expect(run).toHaveBeenLastCalledWith('raid-group-delete', { groupId: 'g1' }, undefined);
    await click(el, 'Keep');
    expect(run).toHaveBeenCalledTimes(1);
    await click(el, 'Delete Group 1');
    await click(el, 'Delete Group 1');
    expect(run).toHaveBeenLastCalledWith(
      'raid-group-delete',
      { groupId: 'g1' },
      { confirmToken: 'tok' },
    );
  });

  it('keeps the form open when a save is refused', async () => {
    useClient({ success: false, error: { code: 'X', message: 'Name taken' } });
    const el = await desk();
    await click(el, 'Edit Group 1');
    await click(el, 'Save group');
    expect(el.editing).toBe(true);
    expect(text($$(el, '.status')[0])).toContain('Name taken');
  });

  it('only reads for leaders', async () => {
    expect($$(await desk(false), 'button')).toEqual([]);
  });
});
