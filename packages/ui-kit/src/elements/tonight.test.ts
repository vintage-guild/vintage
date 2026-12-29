import type { CommandResult } from '@vintage/guild-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CommandClient, setCommandClient } from '../client';
import { cleanup, expectSingleConfirm, mount, settle } from '../test-helpers';
import { describeSignupChange, type TonightSignup, type VintageTonight } from './tonight';
import './tonight';

let restore: CommandClient | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
  cleanup();
});

function useClient(answer: (name: string, input: unknown, token?: string) => CommandResult) {
  const client: CommandClient = {
    read: vi.fn(async (name: string, input?: unknown) =>
      answer(name, input),
    ) as CommandClient['read'],
    run: vi.fn(async (name: string, input?: unknown, options?: { confirmToken?: string }) =>
      answer(name, input, options?.confirmToken),
    ) as CommandClient['run'],
  };
  restore = setCommandClient(client);
  return client;
}

const signup = (id: string, over: Partial<TonightSignup> = {}): TonightSignup => ({
  id,
  characterName: id,
  class: 'warrior',
  spec: 'protection',
  role: 'tank',
  status: 'accepted',
  queued: false,
  note: null,
  roster: 'pending',
  group: null,
  ...over,
});

async function tonight(): Promise<VintageTonight> {
  const el = await mount<VintageTonight>('<vintage-tonight time-zone="UTC"></vintage-tonight>');
  el.raid = {
    id: 'e1',
    name: 'Launch night',
    startsAt: Date.UTC(2026, 10, 5, 1),
    size: 20,
    status: 'open',
  };
  el.signups = [
    signup('Bloodfen Il', { group: 1, roster: 'rostered' }),
    signup('Aeryn', {
      role: 'healer',
      class: 'priest',
      spec: 'holy',
      status: 'late',
      note: 'by 8:30',
    }),
    signup('Garrick', { role: 'healer', class: 'paladin', spec: 'holy', queued: true }),
    signup('Nimue', { role: 'ranged', class: 'mage', spec: 'frost', status: 'declined' }),
  ];
  el.targets = { tank: 3, healer: 5, melee: 6, ranged: 6 };
  el.waiting = [
    {
      memberId: 'm-brannoch',
      displayName: 'Brannoch',
      characterId: 'c-brannoch',
      class: 'warrior',
      role: 'tank',
    },
    { memberId: 'm-elowen', displayName: 'Elowen', characterId: null, class: null, role: null },
  ];
  await settle();
  return el;
}

const text = (el: Element, part: string) =>
  el.shadowRoot!.querySelector(`[part="${part}"]`)!.textContent!.replace(/\s+/g, ' ').trim();

describe('vintage-tonight', () => {
  it.each(['America/New_York', 'Asia/Tokyo', 'Not/A_Zone'])(
    'shows the time for %s with browser fallback',
    async (zone) => {
      const el = await tonight();
      el.timeZone = zone;
      const ms = Date.UTC(2026, 10, 5, 1);
      const label = new Date(ms).toLocaleString(undefined, {
        timeZone: zone === 'Not/A_Zone' ? undefined : zone,
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        weekday: 'short',
        timeZoneName: 'short',
      });
      expect(el.startsLabel).toBe(label);
    },
  );

  it('shows the raid, counts, comp, who is waiting, and signups by role', async () => {
    const el = await tonight();
    expect(text(el, 'header')).toContain('Launch night');
    expect(el.countsLine).toBe('2 / 20 going · 1 late · 1 queued');
    expect(text(el, 'comp')).toMatch(
      /^Comp · 1 \/ 20 seated Tanks 1\/3 none waiting Healers 0\/5 \+2 waiting/,
    );
    expect(text(el, 'waiting')).toBe('Waiting on 2 Brannoch Elowen');
    const waitingChips = [...el.shadowRoot!.querySelectorAll('.waiting-chip')];
    expect(waitingChips.map((c) => c.querySelector('.who b')?.textContent)).toEqual([
      'Brannoch',
      'Elowen',
    ]);
    // The Remind button is an icon with no visible label, so its tooltip carries the meaning.
    expect(waitingChips[0]!.querySelector('.icon-btn.remind')?.getAttribute('aria-label')).toBe(
      'DM a reminder to answer this raid',
    );
    // Brannoch has a character on file and a role, so a tank role icon and class color apply.
    expect(waitingChips[0]!.classList.contains('tank')).toBe(true);
    expect(waitingChips[0]!.getAttribute('style')).toContain('--color-class-warrior');
    // Elowen has no character on file: no role icon, unknown styling, can't be dragged to seat.
    expect(waitingChips[1]!.classList.contains('unknown')).toBe(true);
    expect(waitingChips[1]!.querySelector('.role-icon')).toBeNull();
    expect(
      [...el.shadowRoot!.querySelectorAll('h3')].map((h) =>
        h.textContent?.replace(/\s+/g, ' ').trim(),
      ),
    ).toEqual([
      'Unassigned 2',
      'Group 1 1/5',
      'Group 2 0/5',
      'Group 3 0/5',
      'Group 4 0/5',
      'Standby 0',
    ]);
    // Place labels only say something the lane doesn't: queued or over size, in Unassigned.
    const chips = [...el.shadowRoot!.querySelectorAll('.chip:not(.waiting-chip)')].map((r) =>
      r.querySelector('.place')?.textContent?.trim(),
    );
    expect(chips).toEqual([undefined, 'queued', undefined]);
    // A plain "going" isn't repeated on every chip; late and queued are.
    expect(
      [...el.shadowRoot!.querySelectorAll('.chip:not(.waiting-chip)')].map((r) =>
        r.querySelector('.answer')?.textContent?.trim(),
      ),
    ).toEqual(['late', 'going · queued', undefined]);
    // Group 1 has one player and four open slots; the other groups have five.
    expect(el.shadowRoot!.querySelectorAll('.slot').length).toBe(4 + 5 * 3);
    expect(text(el, 'declined')).toBe('Declined: Nimue');
    // Twenty players: four groups to choose from.
    expect(el.groupNumbers).toEqual([1, 2, 3, 4]);
  });

  it('approves through roster-approve and asks the page to re-read', async () => {
    const client = useClient(() => ({
      success: true,
      data: {},
      reasoning: 'Launch night approved',
    }));
    const el = await tonight();
    const changed = vi.fn();
    el.addEventListener('tonight-changed', changed);
    const result = await el.approveRoster();
    expect(result.success).toBe(true);
    expect(client.run).toHaveBeenCalledWith('roster-approve', { eventId: 'e1' });
    expect(el.statusText).toBe('Launch night approved');
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('drags a chip with the pointer and drops it on the lane under it', async () => {
    const client = useClient(() => ({ success: true, data: {} }));
    const el = await tonight();
    // happy-dom does no layout, so stand in for the hit test: the pointer is over Group 3.
    const laneAt = vi.spyOn(el as unknown as { laneAt: () => string | null }, 'laneAt');
    laneAt.mockReturnValue('group3');
    const chipOf = (name: string) =>
      [...el.shadowRoot!.querySelectorAll<HTMLElement>('.chip:not(.waiting-chip)')].find(
        (c) => c.querySelector('.who b')?.textContent === name,
      )!;
    const press = (target: Element, type: string, x: number) =>
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          composed: true,
          button: 0,
          pointerId: 1,
          clientX: x,
          clientY: 0,
        }),
      );

    const aeryn = chipOf('Aeryn');
    press(aeryn.querySelector('.who')!, 'pointerdown', 0);
    press(aeryn, 'pointermove', 2);
    expect(el.draggingId).toBeNull(); // under the threshold: still a click
    press(aeryn, 'pointermove', 40);
    await settle();
    expect(el.draggingId).toBe('Aeryn');
    expect(el.dragOverKey).toBe('group3');
    expect(aeryn.classList.contains('dragging')).toBe(true);
    press(aeryn, 'pointerup', 40);
    await settle();
    expect(client.run).toHaveBeenCalledWith('roster-move', { signupId: 'Aeryn', group: 3 });
    expect(el.draggingId).toBeNull();
    expect(el.dragOverKey).toBeNull();

    // A press on the chip's own menu button never starts a drag.
    vi.mocked(client.run).mockClear();
    const garrick = chipOf('Garrick');
    press(garrick.querySelector('.chip-menu')!, 'pointerdown', 0);
    press(garrick, 'pointermove', 40);
    press(garrick, 'pointerup', 40);
    await settle();
    expect(el.draggingId).toBeNull();
    expect(client.run).not.toHaveBeenCalled();
  });

  it('drops onto a group, Standby, or back in Unassigned, and not where they already are', async () => {
    const client = useClient(() => ({ success: true, data: {} }));
    const el = await tonight();
    const lane = (label: string) => el.boardLanes.find((l) => l.label === label)!;

    await el.dropOn(lane('Group 3'), 'Aeryn');
    expect(client.run).toHaveBeenCalledWith('roster-move', { signupId: 'Aeryn', group: 3 });
    await el.dropOn(lane('Standby'), 'Garrick');
    expect(client.run).toHaveBeenCalledWith('roster-bench', { signupId: 'Garrick' });
    // Bloodfen Il is seated in Group 1: back to Unassigned takes them out of it.
    await el.dropOn(lane('Unassigned'), 'Bloodfen Il');
    expect(client.run).toHaveBeenCalledWith('roster-move', {
      signupId: 'Bloodfen Il',
      group: null,
    });

    vi.mocked(client.run).mockClear();
    await el.dropOn(lane('Unassigned'), 'Garrick'); // already unassigned
    await el.dropOn(lane('Group 1'), 'Bloodfen Il'); // already there
    expect(client.run).not.toHaveBeenCalled();
  });

  it('seats a waiting chip dropped on a group by signing them up then moving them', async () => {
    const client = useClient((name) =>
      name === 'signup-set'
        ? { success: true, data: { id: 'Brannoch' } }
        : { success: true, data: {} },
    );
    const el = await tonight();
    const lane = (label: string) => el.boardLanes.find((l) => l.label === label)!;

    await el.dropOn(lane('Group 2'), 'waiting:m-brannoch');
    expect(client.run).toHaveBeenNthCalledWith(1, 'signup-set', {
      eventId: 'e1',
      characterId: 'c-brannoch',
      status: 'accepted',
    });
    expect(client.run).toHaveBeenNthCalledWith(2, 'roster-move', {
      signupId: 'Brannoch',
      group: 2,
    });
    expect(el.statusText).toBe('Brannoch signed up and placed in group 2');

    // Elowen has no character on file: nothing to sign up with, so no command runs.
    vi.mocked(client.run).mockClear();
    const result = await el.dropOn(lane('Group 2'), 'waiting:m-elowen');
    expect(result?.success).toBe(false);
    expect(client.run).not.toHaveBeenCalled();

    // Dropping a waiting chip outside a group (Standby, Unassigned) does nothing.
    vi.mocked(client.run).mockClear();
    await el.dropOn(lane('Standby'), 'waiting:m-brannoch');
    expect(client.run).not.toHaveBeenCalled();
  });

  it('sends a manual reminder and holds it in a 10-minute cooldown', async () => {
    const client = useClient(() => ({ success: true, data: {} }));
    const el = await tonight();

    expect(el.reminderCooling('m-brannoch')).toBe(false);
    await el.remindNow('m-brannoch', 'Brannoch');
    expect(client.run).toHaveBeenCalledWith('coordinator-remind-now', {
      eventId: 'e1',
      memberId: 'm-brannoch',
    });
    expect(el.statusText).toBe('Reminder sent to Brannoch');
    expect(el.reminderCooling('m-brannoch')).toBe(true);

    // A second attempt within the cooldown doesn't call the command again.
    vi.mocked(client.run).mockClear();
    await el.remindNow('m-brannoch', 'Brannoch');
    expect(client.run).not.toHaveBeenCalled();

    // The cooldown is per person.
    expect(el.reminderCooling('m-elowen')).toBe(false);
  });

  it('generates groups with roster-draft and says what it did', async () => {
    const client = useClient(() => ({ success: true, data: {}, reasoning: 'Seated 3 in 1 group' }));
    const el = await tonight();
    const button = [...el.shadowRoot!.querySelectorAll<HTMLButtonElement>('.actions button')].find(
      (b) => b.textContent?.trim() === 'Generate groups',
    )!;
    button.click();
    await settle();
    expect(client.run).toHaveBeenCalledWith('roster-draft', { eventId: 'e1' });
    expect(el.statusText).toBe('Seated 3 in 1 group');
  });

  it('opens the convert panel, picks a raid type, and runs raid-convert (#418)', async () => {
    const client = useClient((name) => {
      if (name === 'raid-type-list') {
        return {
          success: true,
          data: { types: [{ id: 'zg', name: "Zul'Gurub", size: 20, bosses: 10, builtIn: true }] },
        };
      }
      return { success: true, data: {}, reasoning: "Launch night converted to Zul'Gurub (20)" };
    });
    const el = await tonight();
    const changed = vi.fn();
    el.addEventListener('tonight-changed', changed);
    const button = [...el.shadowRoot!.querySelectorAll<HTMLButtonElement>('.actions button')].find(
      (b) => b.textContent?.trim() === 'Convert raid type',
    )!;
    button.click();
    await settle();
    const dropdown = el
      .shadowRoot!.querySelector('vintage-raid-type-select')!
      .shadowRoot!.querySelector<HTMLSelectElement>('#raid-type')!;
    dropdown.value = 'zg';
    dropdown.dispatchEvent(new Event('change'));
    await settle();
    expect(client.run).toHaveBeenCalledWith('raid-convert', { eventId: 'e1', raidTypeId: 'zg' });
    expect(el.statusText).toBe("Launch night converted to Zul'Gurub (20)");
    expect(changed).toHaveBeenCalledTimes(1);
    expect(el.convertOpen).toBe(false);
  });

  it('hides Convert raid type once the roster is approved and posted', async () => {
    useClient(() => ({ success: true, data: {} }));
    const el = await tonight();
    el.raid = { ...el.raid!, rosterApprovedAt: Date.UTC(2026, 10, 5) };
    await settle();
    const button = [...el.shadowRoot!.querySelectorAll<HTMLButtonElement>('.actions button')].find(
      (b) => b.textContent?.trim() === 'Convert raid type',
    );
    expect(button).toBeUndefined();
  });

  it('refuses to convert without a raid type id', async () => {
    const client = useClient(() => ({ success: true, data: {} }));
    const el = await tonight();
    const result = await el.convertRaid(42);
    expect(result.success).toBe(false);
    expect(client.run).not.toHaveBeenCalled();
  });

  it('opens the split panel and runs raid-split for 2 raids, then un-splits (#418)', async () => {
    const client = useClient((name) => ({
      success: true,
      data: {},
      reasoning: name === 'raid-split' ? 'Split' : undefined,
    }));
    const el = await tonight();
    const changed = vi.fn();
    el.addEventListener('tonight-changed', changed);
    const button = [...el.shadowRoot!.querySelectorAll<HTMLButtonElement>('.actions button')].find(
      (b) => b.textContent?.trim() === 'Split into sub-raids',
    )!;
    button.click();
    await settle();
    const two = [
      ...el.shadowRoot!.querySelectorAll<HTMLButtonElement>('[part="split"] button'),
    ].find((b) => b.textContent?.trim() === '2 raids')!;
    two.click();
    await settle();
    expect(client.run).toHaveBeenCalledWith('raid-split', { eventId: 'e1', subRaidCount: 2 });
    expect(changed).toHaveBeenCalledTimes(1);

    el.raid = { ...el.raid!, subRaidCount: 2 };
    await settle();
    const unsplit = [
      ...el.shadowRoot!.querySelectorAll<HTMLButtonElement>('[part="split"] button'),
    ].find((b) => b.textContent?.trim() === 'Un-split')!;
    unsplit.click();
    await settle();
    expect(client.run).toHaveBeenCalledWith('raid-split', { eventId: 'e1', subRaidCount: null });
  });

  it('hides Split into sub-raids once the roster is approved and posted', async () => {
    useClient(() => ({ success: true, data: {} }));
    const el = await tonight();
    el.raid = { ...el.raid!, rosterApprovedAt: Date.UTC(2026, 10, 5) };
    await settle();
    const button = [...el.shadowRoot!.querySelectorAll<HTMLButtonElement>('.actions button')].find(
      (b) => b.textContent?.trim().startsWith('Split'),
    );
    expect(button).toBeUndefined();
  });

  it('assigns a sub-raid leader from the picker, and shows one Copy import button per sub-raid (#418)', async () => {
    const client = useClient(() => ({ success: true, data: {} }));
    const el = await tonight();
    el.raid = { ...el.raid!, subRaidCount: 2 };
    el.signups = [
      ...el.signups,
      signup('leader-char', { memberId: 'member-rook', group: 1, roster: 'rostered' }),
    ];
    await settle();
    el.splitOpen = true;
    await settle();

    const select = el.shadowRoot!.querySelector<HTMLSelectElement>('[part="split"] select')!;
    select.value = 'member-rook';
    select.dispatchEvent(new Event('change'));
    await settle();
    expect(client.run).toHaveBeenCalledWith('raid-subraid-leader', {
      eventId: 'e1',
      subRaid: 1,
      memberId: 'member-rook',
    });

    const importButtons = [
      ...el.shadowRoot!.querySelectorAll<HTMLButtonElement>('.actions button'),
    ].filter((b) => b.textContent?.trim().startsWith('Copy import · Raid'));
    expect(importButtons.map((b) => b.textContent?.trim())).toEqual([
      'Copy import · Raid 1',
      'Copy import · Raid 2',
    ]);
  });

  it("copies one sub-raid's import string with addon-import-get's subRaid (#418)", async () => {
    const client = useClient(() => ({
      success: true,
      data: { importString: 'STRING2', characters: 10 },
    }));
    const el = await tonight();
    el.raid = { ...el.raid!, subRaidCount: 2 };
    await settle();
    const result = await el.copyImport(2);
    expect(result.success).toBe(true);
    expect(client.read).toHaveBeenCalledWith('addon-import-get', { eventId: 'e1', subRaid: 2 });
    expect(el.importNote).toContain('Raid 2 · ');
  });

  it('shows all four groups of a split 20 as Raid 1 and Raid 2, each numbered 1–2 (#418)', async () => {
    useClient(() => ({ success: true, data: {} }));
    const el = await tonight();
    el.raid = { ...el.raid!, subRaidCount: 2 };
    el.signups = [
      signup('first', { group: 1, roster: 'rostered' }),
      signup('second', { group: 3, roster: 'rostered' }),
    ];
    await settle();
    const lanes = () =>
      [...el.shadowRoot!.querySelectorAll<HTMLElement>('.board .lane')].map((lane) => ({
        name: lane
          .querySelector('h3')!
          .textContent!.replace(/\s+/g, ' ')
          .trim()
          .replace(/ \S+$/, ''),
        text: lane.textContent!,
      }));
    const names = () => lanes().map((l) => l.name);

    expect(el.shadowRoot!.querySelector('.subraid-tabs')).toBeNull();
    expect(names()).toEqual([
      'Unassigned',
      'Raid 1 · Group 1',
      'Raid 1 · Group 2',
      'Raid 2 · Group 1',
      'Raid 2 · Group 2',
      'Standby',
    ]);
    expect(lanes().find((l) => l.name === 'Raid 1 · Group 1')!.text).toContain('first');
    expect(lanes().find((l) => l.name === 'Raid 2 · Group 1')!.text).toContain('second');
    expect(lanes().find((l) => l.name === 'Raid 2 · Group 1')!.text).not.toContain('first');
    expect(el.seated).toHaveLength(2);
  });

  it('shows a tank, healer, or DPS icon per chip, one icon for melee and ranged', async () => {
    useClient(() => ({ success: true, data: {} }));
    const el = await tonight();
    el.signups = [
      signup('Tanky', { role: 'tank' }),
      signup('Heals', { role: 'healer', class: 'priest', spec: 'holy' }),
      signup('Stabby', { role: 'melee', class: 'rogue', spec: 'combat' }),
      signup('Zappy', { role: 'ranged', class: 'mage', spec: 'fire' }),
    ];
    await settle();
    const icons = [...el.shadowRoot!.querySelectorAll('.chip:not(.waiting-chip) .role-icon')];
    expect(icons.map((i) => (i.classList.contains('dps') ? 'dps' : i.classList[1]))).toEqual([
      'tank',
      'healer',
      'dps',
      'dps',
    ]);
    expect(icons.map((i) => i.getAttribute('aria-label'))).toEqual([
      'Tank',
      'Healer',
      'Melee DPS',
      'Ranged DPS',
    ]);
    // No other roles to switch to: a plain icon, not a button.
    expect(el.shadowRoot!.querySelector('.chip button.role-icon')).toBeNull();
  });

  it("switches a chip's spec for the raid with roster-spec, from roles they said they play (#411)", async () => {
    const client = useClient(() => ({ success: true, data: {} }));
    const el = await tonight();
    el.signups = [
      signup('Isk', {
        class: 'shaman',
        spec: 'enhancement',
        role: 'melee',
        characterId: 'c-isk',
        alsoRoles: ['healer'],
        group: 1,
        roster: 'rostered',
      }),
    ];
    await settle();
    const chip = el.shadowRoot!.querySelector('.chip:not(.waiting-chip)')!;
    const toggle = chip.querySelector<HTMLButtonElement>('button.role-icon')!;
    expect(toggle.classList.contains('dps')).toBe(true);
    toggle.click();
    await settle();
    const options = [...chip.querySelectorAll<HTMLButtonElement>('.role-option')];
    // Elemental is ranged, which Isk didn't say they play.
    expect(options.map((o) => o.textContent?.trim())).toEqual([
      'Enhancement · Melee DPS',
      'Restoration · Healer',
    ]);
    expect(options[0]!.getAttribute('aria-pressed')).toBe('true');

    options[1]!.click();
    await settle();
    // Only the roster changes: no signup-set, so their signup keeps Enhancement.
    expect(client.run).toHaveBeenCalledWith('roster-spec', {
      signupId: 'Isk',
      spec: 'restoration',
    });
    expect(client.run).not.toHaveBeenCalledWith('signup-set', expect.anything());
    expect(el.statusText).toBe('Isk → Restoration Healer');
    expect(el.roleMenuFor).toBeNull();

    vi.mocked(client.run).mockClear();
    expect(await el.setSpec('Isk', 'elemental')).toMatchObject({
      success: false,
      error: { code: 'INVALID_PARAMETERS' },
    });
    expect(client.run).not.toHaveBeenCalled();
  });

  it("offers their own spec's role when they signed up in a role it doesn't play", async () => {
    const client = useClient(() => ({ success: true, data: {} }));
    const el = await tonight();
    // A Restoration Shaman down as melee DPS, with nothing else on their signup or roster entry.
    el.signups = [
      signup('Slim', {
        class: 'shaman',
        spec: 'restoration',
        role: 'melee',
        group: 1,
        roster: 'rostered',
      }),
    ];
    await settle();
    const chip = el.shadowRoot!.querySelector('.chip:not(.waiting-chip)')!;
    const toggle = chip.querySelector<HTMLButtonElement>('button.role-icon')!;
    expect(toggle.classList.contains('dps')).toBe(true);
    toggle.click();
    await settle();
    const options = [...chip.querySelectorAll<HTMLButtonElement>('.role-option')];
    expect(options.map((o) => o.textContent?.trim())).toEqual([
      'Enhancement · Melee DPS',
      'Restoration · Healer',
    ]);
    // Neither is what they play now: Restoration as melee.
    expect(options.map((o) => o.getAttribute('aria-pressed'))).toEqual(['false', 'false']);

    options[1]!.click();
    await settle();
    expect(client.run).toHaveBeenCalledWith('roster-spec', {
      signupId: 'Slim',
      spec: 'restoration',
    });
    expect(el.statusText).toBe('Slim → Restoration Healer');
  });

  it("offers the roles on the character's roster entry now, past what the signup copied", async () => {
    useClient(() => ({ success: true, data: {} }));
    const el = await tonight();
    el.signups = [
      signup('Isk', {
        class: 'shaman',
        spec: 'enhancement',
        role: 'melee',
        alsoRoles: [],
        rosterRoles: ['melee', 'ranged'],
        group: 1,
        roster: 'rostered',
      }),
    ];
    await settle();
    const chip = el.shadowRoot!.querySelector('.chip:not(.waiting-chip)')!;
    chip.querySelector<HTMLButtonElement>('button.role-icon')!.click();
    await settle();
    const options = [...chip.querySelectorAll<HTMLButtonElement>('.role-option')];
    expect(options.map((o) => o.textContent?.trim())).toEqual([
      'Elemental · Ranged DPS',
      'Enhancement · Melee DPS',
    ]);
  });

  it('names the role they signed up as when the roster plays the same spec', async () => {
    const client = useClient(() => ({ success: true, data: {} }));
    const el = await tonight();
    el.signups = [
      signup('Slim', {
        class: 'shaman',
        spec: 'restoration',
        role: 'healer',
        signedUpSpec: 'restoration',
        signedUpRole: 'melee',
        group: 1,
        roster: 'rostered',
      }),
    ];
    await settle();
    const chip = el.shadowRoot!.querySelector('.chip:not(.waiting-chip)')!;
    expect(chip.querySelector('.changed')!.textContent).toContain(
      '🔄 signed up Restoration Melee DPS',
    );
    expect(await el.setSpec('Slim', 'restoration')).toMatchObject({ success: true });
    expect(client.run).not.toHaveBeenCalled();
  });

  it('shows the roster spec with what they signed up as, and switches back with null', async () => {
    const client = useClient(() => ({ success: true, data: {} }));
    const el = await tonight();
    el.signups = [
      signup('Isk', {
        class: 'shaman',
        spec: 'restoration',
        role: 'healer',
        signedUpSpec: 'enhancement',
        signedUpRole: 'melee',
        alsoRoles: ['healer'],
        group: 1,
        roster: 'rostered',
      }),
    ];
    await settle();
    const chip = el.shadowRoot!.querySelector('.chip:not(.waiting-chip)')!;
    expect(chip.querySelector('button.role-icon')!.classList.contains('healer')).toBe(true);
    expect(chip.querySelector('.who')!.textContent).toContain('Restoration');
    expect(chip.querySelector('.changed')!.textContent).toContain('🔄 signed up Enhancement');

    await el.setSpec('Isk', 'enhancement');
    expect(client.run).toHaveBeenCalledWith('roster-spec', { signupId: 'Isk', spec: null });
    expect(el.statusText).toBe('Isk → Enhancement, as signed up');
  });

  it('takes a player off the roster from the chip menu without deleting their signup', async () => {
    const client = useClient(() => ({ success: true, data: {} }));
    const el = await tonight();
    const chip = [...el.shadowRoot!.querySelectorAll('.chip:not(.waiting-chip)')].find((c) =>
      c.textContent?.includes('Bloodfen Il'),
    )!;
    chip.querySelector<HTMLButtonElement>('.chip-menu')!.click();
    await settle();
    const remove = [...chip.querySelectorAll<HTMLButtonElement>('.controls button')].find(
      (b) => b.textContent?.trim() === 'Remove from roster',
    )!;
    remove.click();
    await settle();
    expect(client.run).toHaveBeenCalledWith('roster-move', {
      signupId: 'Bloodfen Il',
      group: null,
    });
    expect(client.run).not.toHaveBeenCalledWith('roster-remove', expect.anything());
  });

  it('shows raid buffs as icons, covered only when a provider is seated, with the tooltip', async () => {
    useClient(() => ({ success: true, data: {} }));
    const el = await tonight();
    el.signups = [
      signup('Prayers', {
        class: 'priest',
        spec: 'holy',
        role: 'healer',
        roster: 'rostered',
        group: 1,
      }),
      // Signed up but not placed: Arcane Brilliance isn't in the raid yet.
      signup('Frosty', { class: 'mage', spec: 'frost', role: 'ranged' }),
    ];
    el.buffs = [
      {
        id: 'power-word-fortitude',
        label: 'Power Word: Fortitude',
        providers: [{ class: 'priest' }],
        spellId: 21564,
      },
      {
        id: 'arcane-intellect',
        label: 'Arcane Intellect',
        providers: [{ class: 'mage' }],
        spellId: 23028,
      },
      {
        id: 'sunder-armor',
        label: 'Sunder Armor',
        category: 'debuff',
        providers: [{ class: 'warrior' }],
        spellId: 11597,
      },
      {
        id: 'mana-spring-totem',
        label: 'Mana Spring Totem',
        scope: 'party',
        providers: [{ class: 'shaman' }],
        spellId: 10497,
      },
    ];
    await settle();
    const card = el.shadowRoot!.querySelector('[part="buffs"]')!;
    expect([...card.querySelectorAll('.buff-group-label')].map((l) => l.textContent)).toEqual([
      'Raid buffs',
      'Debuffs',
    ]);
    const icons = [...card.querySelectorAll('.buff')];
    // Icons only: the name and state are the icon's accessible name, not text beside it.
    expect(
      icons.map((i) => [i.getAttribute('aria-label'), i.querySelector('.buff-mark')?.textContent]),
    ).toEqual([
      ['Prayer of Fortitude: Covered', '✓'],
      ['Arcane Brilliance: Missing', '✗'],
      ['Sunder Armor: Missing', '✗'],
    ]);
    expect(card.querySelector('.buff-label')).toBeNull();

    // The in-game icon, and the max rank's tooltip from Wowhead's Forever data.
    const fort = icons[0]!;
    expect(fort.querySelector('img')?.getAttribute('src')).toBe(
      'https://wow.zamimg.com/images/wow/icons/medium/spell_holy_prayeroffortitude.jpg',
    );
    const tip = card.querySelector(`#${fort.getAttribute('aria-describedby')}`);
    expect(tip?.getAttribute('role')).toBe('tooltip');
    // Rows of one or two cells, left and right, as the game lays them out.
    expect(
      [...(tip?.querySelectorAll('.tip-row') ?? [])].map((r) =>
        [...r.children].map((c) => c.textContent?.trim()),
      ),
    ).toEqual([
      ['Prayer of Fortitude', 'Rank 2'],
      ['3400 Mana', '40 yd range'],
      ['Instant'],
      ['Requires Priest'],
      ['Requires level 60'],
    ]);
    expect(tip?.querySelector('.tip-desc')?.textContent).toContain('Stamina by 70 for 1 hour');
    expect(tip?.querySelector('.tip-from')?.textContent).toBe('From Prayers');

    // Seating the mage covers Arcane Brilliance.
    el.signups = el.signups.map((s) =>
      s.characterName === 'Frosty' ? { ...s, roster: 'rostered', group: 1 } : s,
    );
    await settle();
    expect(card.querySelectorAll('.buff')[1]!.getAttribute('aria-label')).toBe(
      'Arcane Brilliance: Covered',
    );
  });

  it("shows each group's party buffs in its header, from who's seated in that group", async () => {
    useClient(() => ({ success: true, data: {} }));
    const el = await tonight();
    el.signups = [
      signup('Totems', {
        class: 'shaman',
        spec: 'restoration',
        role: 'healer',
        roster: 'rostered',
        group: 2,
      }),
      signup('Auras', {
        class: 'paladin',
        spec: 'holy',
        role: 'healer',
        roster: 'rostered',
        group: 2,
      }),
      signup('Holy', {
        class: 'priest',
        spec: 'holy',
        role: 'healer',
        roster: 'rostered',
        group: 1,
      }),
    ];
    el.buffs = [
      {
        id: 'mana-spring-totem',
        label: 'Mana Spring Totem',
        scope: 'party',
        providers: [{ class: 'shaman' }],
        spellId: 10497,
      },
      {
        id: 'tremor-totem',
        label: 'Tremor Totem',
        scope: 'party',
        category: 'utility',
        providers: [{ class: 'shaman' }],
        spellId: 8143,
      },
      {
        id: 'devotion-aura',
        label: 'Devotion Aura',
        scope: 'party',
        providers: [{ class: 'paladin' }],
        spellId: 10293,
      },
      // Shadow only: a Holy priest in Group 1 doesn't give it.
      {
        id: 'vampiric-embrace',
        label: 'Vampiric Embrace',
        scope: 'party',
        providers: [{ class: 'priest', spec: 'shadow' }],
        spellId: 15286,
      },
    ];
    await settle();
    const headerIcons = (group: number) =>
      [...el.shadowRoot!.querySelectorAll(`[data-lane="group${group}"] .lane-head .buff`)].map(
        (i) => i.getAttribute('aria-label'),
      );
    expect(headerIcons(2)).toEqual([
      'Mana Spring Totem: Covered',
      'Tremor Totem: Covered',
      'Devotion Aura: Covered',
    ]);
    expect(headerIcons(1)).toEqual([]);
    // Party buffs stay off the raid Buffs card, so Tremor never reads as raid coverage.
    expect(el.shadowRoot!.querySelectorAll('[part="buffs"] .buff')).toHaveLength(0);
    const tip = el.shadowRoot!.querySelector('#tip-g2-mana-spring-totem');
    expect(tip?.textContent).toContain('From Totems');
  });

  it('boxes a group\'s Paladin auras as "N of 3" until there are as many Paladins as auras', async () => {
    useClient(() => ({ success: true, data: {} }));
    const el = await tonight();
    const aura = (id: string, label: string, spellId: number) => ({
      id,
      label,
      scope: 'party',
      slot: 'aura',
      providers: [{ class: 'paladin' }],
      spellId,
    });
    el.buffs = [
      aura('devotion-aura', 'Devotion Aura', 10293),
      aura('retribution-aura', 'Retribution Aura', 10301),
      aura('concentration-aura', 'Concentration Aura', 19746),
    ];
    const paladins = (count: number) =>
      Array.from({ length: count }, (_, i) =>
        signup(`Pally${i + 1}`, {
          class: 'paladin',
          spec: 'holy',
          role: 'healer',
          roster: 'rostered',
          group: 1,
        }),
      );
    const cluster = () => el.shadowRoot!.querySelector('[data-lane="group1"] .cluster')!;

    el.signups = paladins(1);
    await settle();
    expect(cluster().classList.contains('limited')).toBe(true);
    expect(cluster().querySelectorAll('.buff')).toHaveLength(3);
    expect(cluster().querySelector('.runs')?.textContent).toBe('1 of 3');
    expect(cluster().getAttribute('aria-label')).toBe('Paladin auras: 1 of 3 can run');
    expect(el.shadowRoot!.querySelector('#tip-g1-retribution-aura')?.textContent).toContain(
      'One aura per Paladin, so 1 of these 3 can run.',
    );

    el.signups = paladins(2);
    await settle();
    expect(cluster().querySelector('.runs')?.textContent).toBe('2 of 3');

    // Three Paladins can run all three: plain icons, no box.
    el.signups = paladins(3);
    await settle();
    expect(cluster().classList.contains('limited')).toBe(false);
    expect(cluster().querySelector('.runs')).toBeNull();
    expect(cluster().querySelectorAll('.buff')).toHaveLength(3);
  });

  it('shows the comp: seated against targets, who can fill, classes, and professions', async () => {
    useClient(() => ({ success: true, data: {} }));
    const el = await tonight();
    el.signups = [
      signup('Shieldy', { characterId: 'c-war', roster: 'rostered', group: 1 }),
      signup('Prayers', {
        class: 'priest',
        spec: 'holy',
        role: 'healer',
        roster: 'rostered',
        group: 1,
      }),
      signup('Frosty', {
        characterId: 'c-mage',
        class: 'mage',
        spec: 'frost',
        role: 'ranged',
        roster: 'rostered',
        group: 2,
      }),
      // Going but not placed: can fill a healer seat.
      signup('Auras', { class: 'paladin', spec: 'holy', role: 'healer' }),
      // Tentative isn't counted as able to fill the melee seat.
      signup('Stabby', { class: 'rogue', spec: 'combat', role: 'melee', status: 'tentative' }),
    ];
    el.targets = { tank: 1, healer: 2, melee: 1, ranged: 1 };
    el.professions = { 'c-war': ['Mining'], 'c-mage': ['Enchanting', 'Tailoring'] };
    await settle();
    const comp = el.shadowRoot!.querySelector('[part="comp"]')!;
    expect(comp.querySelector('.eyebrow')?.textContent).toBe('Comp · 3 / 20 seated');
    expect(
      [...comp.querySelectorAll('.comp-row')].map((r) => [
        r.classList[1],
        [...r.children]
          .map((c) => c.textContent?.trim())
          .filter(Boolean)
          .join(' '),
      ]),
    ).toEqual([
      ['ok', 'Tanks 1/1'],
      ['short', 'Healers 1/2 +1 waiting'],
      ['gap', 'Melee 0/1 none waiting'],
      ['ok', 'Ranged 1/1'],
    ]);

    const icon = (list: string, label: string) =>
      [...comp.querySelectorAll(`[aria-label="${list}"] .comp-icon`)].find((i) =>
        i.getAttribute('aria-label')?.startsWith(label),
      )!;
    expect(icon('Classes seated', 'Mage').getAttribute('aria-label')).toBe('Mage: Frosty');
    expect(icon('Classes seated', 'No Druid').classList.contains('none')).toBe(true);
    expect(icon('Professions seated', 'Enchanting').getAttribute('aria-label')).toBe(
      'Enchanting: Frosty',
    );
    expect(icon('Professions seated', 'Mining').querySelector('b')?.textContent).toBe('1');
    // The priest has no character on the guild roster, so the strip can't count them.
    expect(comp.querySelector('.comp-note')?.textContent).toBe('No profession data for 1 seated.');

    // No Enchanter seated is a warning, not just a dim icon.
    el.professions = { 'c-war': ['Mining'], 'c-mage': ['Tailoring'] };
    await settle();
    const enchanting = icon('Professions seated', 'No one seated has Enchanting');
    expect(enchanting.classList.contains('needed')).toBe(true);
    expect(enchanting.querySelector('b')?.textContent).toBe('✗');

    // Older combined targets: one DPS row.
    el.targets = { tank: 1, healer: 2, dps: 2 };
    await settle();
    expect(
      [...comp.querySelectorAll('.comp-row')].map((r) => r.firstElementChild?.textContent),
    ).toEqual(['Tanks', 'Healers', 'DPS']);
  });

  it('keeps group, bench, and remove behind a chip menu', async () => {
    useClient(() => ({ success: true, data: {} }));
    const el = await tonight();
    const chip = el.shadowRoot!.querySelector('.chip:not(.waiting-chip)')!;
    expect(chip.querySelector('.controls')).toBeNull();
    chip.querySelector<HTMLButtonElement>('.chip-menu')!.click();
    await settle();
    expect(chip.querySelector('.controls select')).not.toBeNull();
    expect(chip.querySelector('.chip-menu')!.getAttribute('aria-expanded')).toBe('true');
  });

  it('moves a signup to a group with roster-move', async () => {
    const client = useClient(() => ({ success: true, data: {} }));
    const el = await tonight();
    await el.move('Aeryn', 2);
    expect(client.run).toHaveBeenCalledWith('roster-move', { signupId: 'Aeryn', group: 2 });
    expect(await el.move('Aeryn', 'two')).toMatchObject({
      success: false,
      error: { code: 'INVALID_PARAMETERS' },
    });
  });

  it('sends only one confirmation while the first is in flight', async () => {
    const client = useClient(() => ({ success: true, data: { confirmToken: 'tok', preview: {} } }));
    const el = await tonight();
    await el.removeSignup('Garrick');
    await expectSingleConfirm(client, () => el.confirmRemove());
  });

  it('removes only after the officer confirms the preview, with its token', async () => {
    const calls: [string, string | undefined][] = [];
    useClient((name, _input, token) => {
      calls.push([name, token]);
      return token
        ? { success: true, data: { removed: true } }
        : {
            success: true,
            data: {
              preview: {
                willRemove: { characterName: 'Garrick', status: 'accepted', queued: true },
              },
              confirmToken: 'tok-1',
            },
            reasoning:
              'roster-remove changes data. Review the preview, then call again with confirmToken.',
          };
    });
    const el = await tonight();
    const changed = vi.fn();
    el.addEventListener('tonight-changed', changed);

    await el.removeSignup('Garrick');
    await settle();
    expect(calls).toEqual([['roster-remove', undefined]]);
    expect(changed).not.toHaveBeenCalled();
    expect(text(el, 'confirm')).toContain('Remove Garrick from Launch night?');
    expect(text(el, 'confirm')).toContain('Their going, queued signup is deleted, not benched');
    // The registry's agent-facing hint never reaches the officer.
    expect(text(el, 'confirm')).not.toContain('confirmToken');

    await el.confirmRemove();
    await settle();
    expect(calls).toEqual([
      ['roster-remove', undefined],
      ['roster-remove', 'tok-1'],
    ]);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(el.shadowRoot!.querySelector('[part="confirm"]')).toBeNull();
    expect(el.statusText).toBe('Removed Garrick');
  });

  it('keeps the signup when the officer backs out', async () => {
    const client = useClient(() => ({
      success: true,
      data: { preview: {}, confirmToken: 'tok-2' },
    }));
    const el = await tonight();
    await el.removeSignup('Aeryn');
    el.cancelRemove();
    await settle();
    expect(client.run).toHaveBeenCalledTimes(1);
    expect(el.pending).toBeNull();
    expect(el.statusText).toBe('Kept Aeryn');
  });

  it('shows the addon import string, copied when the clipboard allows', async () => {
    const client = useClient(() => ({
      success: true,
      data: { importString: '!VTG1!abc', characters: 18 },
    }));
    const el = await tonight();
    await el.copyImport();
    await settle();
    expect(client.read).toHaveBeenCalledWith('addon-import-get', { eventId: 'e1' });
    expect(el.shadowRoot!.querySelector('textarea')?.value).toBe('!VTG1!abc');
    expect(text(el, 'import')).toMatch(/^Addon import · 18 characters/);
  });

  it('reports a refusal from the server', async () => {
    useClient(() => ({
      success: false,
      error: {
        code: 'COMMAND_NOT_FOUND',
        message: 'No command named roster-approve is available to you',
      },
    }));
    const el = await tonight();
    const result = await el.approveRoster();
    expect(result.success).toBe(false);
    expect(el.statusKind).toBe('error');
    expect(el.statusText).toContain('No command named roster-approve');
  });
});

describe('vintage-tonight, checking a raid export', () => {
  const check = (over: Record<string, unknown> = {}) => ({
    event: { id: 'e0', name: 'Molten Core', startsAt: Date.UTC(2026, 9, 29), status: 'completed' },
    otherGuild: false,
    exporter: 'Aeryn',
    addonVersion: '0.1.0',
    snapshots: [
      { at: 1, label: 'start', present: 3, online: 3 },
      { at: 2, label: 'Lucifron', present: 3, online: 2 },
    ],
    attendees: [
      { name: 'Aeryn', snapshots: 2, characterId: 'c1' },
      { name: 'Doran-Stonemaul', snapshots: 2, characterId: null },
    ],
    loot: [{ itemId: 17_011, itemName: null, looter: 'Doran-Stonemaul', count: 2, source: null }],
    unknownNames: ['Doran-Stonemaul'],
    absent: [{ characterId: 'c3', characterName: 'Cade', status: 'accepted' }],
    ...over,
  });

  async function pasted(el: VintageTonight, value: string) {
    el.toggleExport();
    await settle();
    const box = el.shadowRoot!.querySelector<HTMLTextAreaElement>('[part="export"] textarea')!;
    box.value = value;
    box.dispatchEvent(new Event('input'));
    await settle();
  }

  it('checks the pasted export against the raid it names, and shows what it found', async () => {
    const client = useClient(() => ({
      success: true,
      data: check(),
      reasoning: 'Molten Core: 2 people over 2 snapshots, 1 drop',
    }));
    const el = await tonight();
    await pasted(el, '  !VIN:1!abc  ');
    await el.checkExport();
    await settle();
    expect(client.read).toHaveBeenCalledWith('raid-export-check', { exportString: '!VIN:1!abc' });
    const found = text(el, 'export-result');
    expect(found).toContain('Export · Molten Core');
    expect(found).toContain('Molten Core: 2 people over 2 snapshots, 1 drop');
    expect(found).toContain('Snapshots start 3 · Lucifron 3 (1 offline)');
    expect(found).toContain('Seen Aeryn (2/2), Doran-Stonemaul (2/2)');
    expect(found).toContain('Not signed up Doran-Stonemaul');
    expect(found).toContain('Signed up but not seen Cade');
    expect(found).toContain('Loot item 17011 ×2 → Doran-Stonemaul');
    expect(el.statusText).toBe('Export checked. Nothing was saved.');
  });

  it('checks against the raid that just ended, not the next one, unless the leader picks', async () => {
    const client = useClient(() => ({ success: true, data: check() }));
    const el = await tonight();
    const hour = 3_600_000;
    el.recentRaids = [
      { id: 'e1', name: 'Launch night', startsAt: Date.now() + 20 * hour },
      { id: 'e0', name: 'Molten Core', startsAt: Date.now() - 4 * hour },
      { id: 'e-1', name: 'Onyxia', startsAt: Date.now() - 52 * hour },
    ];
    await pasted(el, '!VIN:1!abc');
    const picker = el.shadowRoot!.querySelector<HTMLSelectElement>('[part="export"] select')!;
    expect([...picker.options].map((o) => [o.value, o.textContent?.split(' · ')[0]])).toEqual([
      ['e0', 'Molten Core'],
      ['e-1', 'Onyxia'],
      ['e1', 'Launch night'],
      ['', 'The raid the export names'],
    ]);
    expect(picker.value).toBe('e0');
    el.shadowRoot!.querySelector<HTMLButtonElement>('[part="export"] .btn.primary')!.click();
    await settle();
    expect(client.read).toHaveBeenLastCalledWith('raid-export-check', {
      exportString: '!VIN:1!abc',
      eventId: 'e0',
    });

    picker.value = '';
    picker.dispatchEvent(new Event('change'));
    // A re-read of the page keeps the leader's choice.
    el.recentRaids = [...el.recentRaids];
    await settle();
    await el.checkExport();
    expect(client.read).toHaveBeenLastCalledWith('raid-export-check', {
      exportString: '!VIN:1!abc',
    });
    // An agent can name the raid itself, and only with an id.
    await el.checkExport('e-1');
    expect(client.read).toHaveBeenLastCalledWith('raid-export-check', {
      exportString: '!VIN:1!abc',
      eventId: 'e-1',
    });
    expect(await el.checkExport(42)).toMatchObject({
      success: false,
      error: { code: 'INVALID_PARAMETERS' },
    });
  });

  it('shows a sub-raid picker for a split raid and passes the pick to raid-export-check (#418)', async () => {
    const client = useClient(() => ({ success: true, data: check() }));
    const el = await tonight();
    el.raid = { ...el.raid!, subRaidCount: 2 };
    await pasted(el, '!VIN:1!abc');
    const selects = el.shadowRoot!.querySelectorAll<HTMLSelectElement>('[part="export"] select');
    expect(selects).toHaveLength(2);
    const subRaidPicker = selects[1]!;
    expect([...subRaidPicker.options].map((o) => o.textContent)).toEqual([
      'Which sub-raid?',
      'Raid 1',
      'Raid 2',
    ]);
    subRaidPicker.value = '2';
    subRaidPicker.dispatchEvent(new Event('change'));
    await settle();
    await el.checkExport();
    expect(client.read).toHaveBeenLastCalledWith('raid-export-check', {
      exportString: '!VIN:1!abc',
      subRaid: 2,
    });

    // Picking a different raid in the Raid select clears the sub-raid choice.
    el.pickExportRaid('e0');
    expect(el.exportSubRaid).toBeNull();
  });

  it('shows no sub-raid picker when the raid is not split', async () => {
    useClient(() => ({ success: true, data: check() }));
    const el = await tonight();
    await pasted(el, '!VIN:1!abc');
    expect(
      el.shadowRoot!.querySelectorAll<HTMLSelectElement>('[part="export"] select'),
    ).toHaveLength(1);
  });

  it('shows the check’s warnings, who declined but came, and who matched without a realm', async () => {
    useClient(() => ({
      success: true,
      data: check({
        attendees: [
          { name: 'Aeryn-Stonemaul', snapshots: 2, characterId: 'c1', matchedWithoutRealm: true },
          { name: 'Nimue', snapshots: 1, characterId: 'c4' },
        ],
        unknownNames: [],
        declinedButSeen: ['Nimue'],
        warnings: [
          {
            code: 'TIMES_APART',
            message: 'The export’s first snapshot is 2 days before Molten Core started.',
          },
        ],
      }),
    }));
    const el = await tonight();
    await pasted(el, '!VIN:1!abc');
    await el.checkExport();
    await settle();
    const found = text(el, 'export-result');
    expect(found).toContain('The export’s first snapshot is 2 days before Molten Core started.');
    expect(found).toContain('Declined but came Nimue');
    expect(found).toContain('Matched by name only Aeryn-Stonemaul');
    expect(found).not.toContain('Not signed up');
  });

  it('says why an export was refused', async () => {
    useClient(() => ({
      success: false,
      error: {
        code: 'WRONG_KIND',
        message: 'Expected a raid-export string, got raid-import',
        suggestion: 'Paste an import string into the addon and an export string into the website',
      },
    }));
    const el = await tonight();
    await pasted(el, '!VIN:1!abc');
    const result = await el.checkExport();
    expect(result.success).toBe(false);
    expect(el.statusKind).toBe('error');
    expect(el.statusText).toContain('Expected a raid-export string');
    expect(el.exportCheck).toBeNull();
  });

  it('needs something pasted first', async () => {
    const client = useClient(() => ({ success: true, data: check() }));
    const el = await tonight();
    expect((await el.checkExport()).success).toBe(false);
    expect(client.read).not.toHaveBeenCalled();
  });

  it('shows standby and bosses on the export check when present', async () => {
    useClient(() => ({
      success: true,
      data: check({
        standby: [{ characterId: 'c5', name: 'Bram', reason: 'standby' }],
        bosses: [
          { name: 'Chillhowl', attempts: 2, kills: 1, wipes: 1 },
          { name: 'Khalith', attempts: 2, kills: 0, wipes: 2 },
        ],
      }),
    }));
    const el = await tonight();
    await pasted(el, '!VIN:1!abc');
    await el.checkExport();
    await settle();
    const found = text(el, 'export-result');
    expect(found).toContain('Bosses Chillhowl killed (1w) · Khalith 2w');
    expect(found).toContain('Stood by Bram');
  });
});

describe('vintage-tonight, recording a raid export (#29)', () => {
  const preview = (over: Record<string, unknown> = {}) => ({
    event: { id: 'e0', name: 'Barrow Deeps', startsAt: Date.UTC(2026, 9, 29), status: 'locked' },
    unchanged: false,
    replaces: null,
    completes: true,
    attendance: [
      { name: 'Aeryn', snapshots: 2 },
      { name: 'Bram', snapshots: 0, stoodBy: true },
    ],
    drops: [{ itemId: 17_011, itemName: 'Arcanist Boots', count: 1, looter: 'Aeryn' }],
    kills: [
      { name: 'Chillhowl', raidId: 'barrow-deeps', bossId: 'chillhowl' },
      { name: 'Gloomfang', raidId: null, bossId: null },
    ],
    check: {
      event: { id: 'e0', name: 'Barrow Deeps', startsAt: Date.UTC(2026, 9, 29), status: 'locked' },
      otherGuild: false,
      exporter: 'Aeryn',
      addonVersion: '0.1.0',
      snapshots: [{ at: 1, label: 'start', present: 1, online: 1 }],
      attendees: [{ name: 'Aeryn', snapshots: 1, characterId: 'c1' }],
      loot: [
        {
          itemId: 17_011,
          itemName: 'Arcanist Boots',
          looter: 'Aeryn',
          count: 1,
          source: 'Chillhowl',
        },
      ],
      unknownNames: [],
      absent: [],
      standby: [{ characterId: 'c2', name: 'Bram', reason: 'standby' }],
      warnings: [{ code: 'TIMES_APART', message: 'Snapshot was 3 hours after start.' }],
    },
    ...over,
  });

  async function openWithExport(canRecord: boolean, value: string) {
    const el = await mount<VintageTonight>(
      `<vintage-tonight time-zone="UTC"${canRecord ? ' can-record' : ''}></vintage-tonight>`,
    );
    el.recentRaids = [{ id: 'e0', name: 'Barrow Deeps', startsAt: Date.now() - 3_600_000 }];
    el.toggleExport();
    await settle();
    const box = el.shadowRoot!.querySelector<HTMLTextAreaElement>('[part="export"] textarea')!;
    box.value = value;
    box.dispatchEvent(new Event('input'));
    await settle();
    return el;
  }

  it('hides the Record export button unless can-record is set', async () => {
    const leader = await openWithExport(false, '!VIN:1!abc');
    const leaderButtons = [...leader.shadowRoot!.querySelectorAll('[part="export"] button')].map(
      (b) => b.textContent?.trim(),
    );
    expect(leaderButtons).toEqual(['Check export']);

    const officer = await openWithExport(true, '!VIN:1!abc');
    const officerButtons = [...officer.shadowRoot!.querySelectorAll('[part="export"] button')].map(
      (b) => b.textContent?.trim(),
    );
    expect(officerButtons).toEqual(['Check export', 'Record export']);
  });

  it('previews recording with warnings and ledger kills, then saves only after confirmToken', async () => {
    const calls: [string, unknown, string | undefined][] = [];
    useClient((name, input, token) => {
      calls.push([name, input, token]);
      if (!token) {
        return {
          success: true,
          data: { preview: preview(), confirmToken: 'rec-tok-1' },
          reasoning: 'raid-export-record changes data.',
        };
      }
      return {
        success: true,
        data: {
          event: {
            id: 'e0',
            name: 'Barrow Deeps',
            startsAt: Date.UTC(2026, 9, 29),
            status: 'completed',
          },
          unchanged: false,
          record: { attended: 2, drops: 1, snapshots: 1, exporter: 'Aeryn' },
          ledger: [
            {
              name: 'Chillhowl',
              raidId: 'barrow-deeps',
              bossId: 'chillhowl',
              outcome: 'first',
              detail: null,
            },
            { name: 'Gloomfang', raidId: null, bossId: null, outcome: 'unmatched', detail: null },
          ],
        },
        reasoning: 'Recorded Barrow Deeps: 2 attended, 1 drop; 1 first kill on the ledger',
      };
    });

    const el = await openWithExport(true, '  !VIN:1!abc  ');
    const changed = vi.fn();
    el.addEventListener('tonight-changed', changed);

    await el.recordExport();
    await settle();
    expect(calls).toEqual([
      ['raid-export-record', { exportString: '!VIN:1!abc', eventId: 'e0' }, undefined],
    ]);
    expect(changed).not.toHaveBeenCalled();

    const confirm = text(el, 'export-confirm');
    expect(confirm).toContain('Record export for Barrow Deeps?');
    expect(confirm).toContain('2 attended (1 stood by), 1 drop');
    expect(confirm).toContain('completes Barrow Deeps');
    expect(confirm).toContain('1 kill for the progress ledger');
    expect(confirm).toContain('1 kill matched no boss (Gloomfang)');
    expect(confirm).not.toContain('rec-tok-1');
    // Check warnings are shown below the confirmation dialog before the officer confirms.
    expect(text(el, 'export-result')).toContain('Snapshot was 3 hours after start.');

    await el.confirmRecord();
    await settle();
    expect(calls).toEqual([
      ['raid-export-record', { exportString: '!VIN:1!abc', eventId: 'e0' }, undefined],
      ['raid-export-record', { exportString: '!VIN:1!abc', eventId: 'e0' }, 'rec-tok-1'],
    ]);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(el.shadowRoot!.querySelector('[part="export-confirm"]')).toBeNull();
    const recorded = text(el, 'export-recorded');
    expect(recorded).toContain('Recorded · Barrow Deeps');
    expect(recorded).toContain('First kills: Chillhowl');
    expect(recorded).toContain('Matched no boss: Gloomfang');
    expect(recorded).toContain('raid summary in Discord');
    expect(el.statusKind).toBe('success');
  });

  it('handles an unchanged export without prompting to confirm', async () => {
    const client = useClient(() => ({
      success: true,
      data: {
        preview: {
          event: { id: 'e0', name: 'Barrow Deeps', startsAt: 1, status: 'completed' },
          unchanged: true,
          record: { attended: 2, drops: 1, snapshots: 1, exporter: 'Aeryn' },
        },
        confirmToken: 'unused',
      },
    }));
    const el = await openWithExport(true, '!VIN:1!abc');
    await el.recordExport();
    await settle();
    expect(client.run).toHaveBeenCalledTimes(1);
    expect(el.pendingRecord).toBeNull();
    expect(text(el, 'export-recorded')).toContain('already has this export recorded');
    expect(text(el, 'export-recorded')).not.toContain('raid summary in Discord');
  });

  it('clears the pending record preview on cancel, text edit, or raid change', async () => {
    useClient(() => ({
      success: true,
      data: { preview: preview(), confirmToken: 'tok-c' },
    }));
    const el = await openWithExport(true, '!VIN:1!abc');
    await el.recordExport();
    expect(el.pendingRecord).not.toBeNull();

    el.cancelRecord();
    expect(el.pendingRecord).toBeNull();
    expect(el.statusText).toBe('Export not recorded.');

    await el.recordExport();
    expect(el.pendingRecord).not.toBeNull();
    el.setExportText('!VIN:1!different');
    expect(el.pendingRecord).toBeNull();

    await el.recordExport();
    expect(el.pendingRecord).not.toBeNull();
    el.pickExportRaid('');
    expect(el.pendingRecord).toBeNull();
  });

  it('reports a server refusal on recordExport cleanly', async () => {
    useClient(() => ({
      success: false,
      error: {
        code: 'RAID_NOT_STARTED',
        message: "Barrow Deeps hasn't started yet",
      },
    }));
    const el = await openWithExport(true, '!VIN:1!abc');
    const result = await el.recordExport();
    expect(result.success).toBe(false);
    expect(el.pendingRecord).toBeNull();
    expect(el.statusKind).toBe('error');
    expect(el.statusText).toContain("hasn't started yet");
  });
});

describe('vintage-tonight, data arriving late', () => {
  it('counts signups that arrive after the raid, as on a slow connection', async () => {
    const el = await mount<VintageTonight>('<vintage-tonight time-zone="UTC"></vintage-tonight>');
    await settle();
    el.raid = {
      id: 'e1',
      name: 'Raid night',
      startsAt: Date.UTC(2026, 9, 29),
      size: 40,
      status: 'open',
    };
    await settle();
    el.signups = [
      {
        id: 's1',
        characterName: 'Bloodfen',
        class: 'warrior',
        spec: 'protection',
        role: 'tank',
        status: 'accepted',
        queued: false,
        note: null,
        roster: 'pending',
        group: null,
      },
    ];
    await settle();
    expect(el.shadowRoot!.querySelector('.counts')?.textContent).toBe('1 / 40 going');
  });
});

describe('vintage-tonight, an open event', () => {
  it('says a raid not yet posted on Discord is not posted, instead of who it is waiting on', async () => {
    const el = await tonight();
    el.waiting = [];
    el.postsLabel = 'Tue, Dec 1, 8:00 PM EST';
    await settle();
    expect(text(el, 'waiting')).toBe(
      'Not posted yet Vintage posts this signup on Discord Tue, Dec 1, 8:00 PM EST. Raiders can still answer early on the website.',
    );
    el.postsLabel = '';
    await settle();
    expect(text(el, 'waiting')).toBe('Waiting on 0 Everyone expected has answered.');
  });

  it('counts without a cap and offers all eight groups', async () => {
    const el = await tonight();
    el.raid = { ...el.raid!, size: null };
    await settle();
    expect(el.countsLine).toMatch(/^\d+ going/);
    expect(el.countsLine).not.toMatch(/null|\//);
    expect(el.groupNumbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});

describe('vintage-tonight while loading', () => {
  it('says it is loading instead of "no raid" and an empty comp', async () => {
    const el = await mount<VintageTonight>('<vintage-tonight loading></vintage-tonight>');
    const comp = () => el.shadowRoot!.querySelector('[part="comp"]')!;
    expect(el.shadowRoot!.querySelector('h2')?.textContent).toBe('Loading tonight…');
    expect(comp().querySelector('.muted')?.textContent).toBe('Checking…');
    expect(text(el, 'waiting')).toBe('Waiting on … Checking…');
    el.loading = false;
    await settle();
    expect(el.shadowRoot!.querySelector('h2')?.textContent).toBe('No raid on the calendar');
    expect(comp().querySelector('.muted')).toBeNull();
    expect(comp().querySelectorAll('.comp-row')).toHaveLength(0);
  });
});

describe('vintage-tonight over-size and out-of-range groups', () => {
  it('flags seated overflow and out-of-range groups after shrinking an approved raid', async () => {
    const el = await tonight();
    el.raid = { ...el.raid!, size: 10, rosterApprovedAt: Date.UTC(2026, 9, 28) };
    el.signups = Array.from({ length: 12 }, (_, i) => ({
      id: `s${i}`,
      characterName: `Raider${i}`,
      class: 'warrior',
      spec: 'fury',
      role: 'melee',
      status: 'accepted',
      queued: false,
      note: null,
      roster: 'rostered',
      group: i < 10 ? Math.floor(i / 5) + 1 : 4,
    }));
    await settle();
    const banner = text(el, 'over-size');
    expect(banner).toContain('Over size: 12 seated for 10 seats — move 2 to Standby.');
    expect(banner).toContain('Out of range: Raider10 (group 4), Raider11 (group 4)');
    expect(text(el, 'roster')).toContain('group 4 (over size)');
    // Destination group picker stays bounded to valid groups 1..2.
    expect(el.groupNumbers).toEqual([1, 2]);
  });

  it('warns and blocks approval when the total roster exceeds its seat limit', async () => {
    const el = await tonight();
    el.raid = { ...el.raid!, size: 10, rosterApprovedAt: null };
    el.signups = Array.from({ length: 11 }, (_, i) =>
      signup(`R${i}`, {
        role: 'melee',
        spec: 'fury',
        roster: 'rostered',
        group: i < 6 ? 1 : 2,
      }),
    );
    await settle();

    expect(text(el, 'over-size')).toContain(
      'Over size: 11 seated for 10 seats — move 1 to Standby.',
    );
    const approve = [...el.shadowRoot!.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Approve and post',
    )!;
    expect(approve.disabled).toBe(true);

    el.signups = el.signups.slice(1);
    await settle();
    expect(approve.disabled).toBe(false);
  });

  it('lets a group hold a sixth mid-swap, drawn red, with Approve off until it is back to five (#410)', async () => {
    const el = await tonight();
    el.signups = Array.from({ length: 7 }, (_, i) =>
      signup(`R${i}`, { role: 'melee', spec: 'fury', roster: 'rostered', group: i < 6 ? 1 : 2 }),
    );
    await settle();
    const lane = el.boardLanes.find((l) => l.label === 'Group 1')!;
    expect(lane.over).toBe(true);
    expect(lane.open).toEqual([]);
    expect(el.boardLanes.find((l) => l.label === 'Group 2')!.over).toBe(false);
    const laneEl = el.shadowRoot!.querySelector('[data-lane="group1"]')!;
    expect(laneEl.classList.contains('over')).toBe(true);
    expect(laneEl.querySelector('h3')!.textContent).toContain('6/5');
    expect(text(el, 'over-size')).toContain(
      'Group 1 has 6 of 5 — move someone out before approving.',
    );
    const approve = [...el.shadowRoot!.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Approve and post',
    )!;
    expect(approve.disabled).toBe(true);

    el.signups = el.signups.map((s) => (s.id === 'R5' ? { ...s, group: 2 } : s));
    await settle();
    expect(el.overSizeGroups).toEqual([]);
    expect(approve.disabled).toBe(false);
  });
});

describe('vintage-tonight change notice (#412)', () => {
  it('lists what others changed until dismissed, but not the first load or your own changes', async () => {
    const el = await tonight();
    el.viewerId = 'me';
    const isk = signup('Isk', {
      class: 'shaman',
      spec: 'enhancement',
      role: 'melee',
      characterId: 'c-isk',
      memberId: 'isk',
      roster: 'rostered',
      group: 2,
      updatedAt: 1,
      updatedBy: 'isk',
    });
    // A fresh raid: its first list is only the starting point.
    el.raid = { ...el.raid!, id: 'e9' };
    el.signups = [isk, signup('Mine', { updatedAt: 1, updatedBy: 'me' })];
    await settle();
    expect(el.changeNotices).toEqual([]);
    expect(el.shadowRoot!.querySelector('[part="changes"]')).toBeNull();

    // Isk changes their own spec and drops off the roster; you move your own signup.
    el.signups = [
      { ...isk, spec: 'elemental', role: 'ranged', roster: 'pending', group: null, updatedAt: 2 },
      signup('Mine', { status: 'tentative', updatedAt: 2, updatedBy: 'me' }),
    ];
    await settle();
    expect(el.changeNotices).toEqual(['Isk: Enhancement → Elemental, off the roster']);

    // A late answer, a new signup, and a removal stack into the same notice.
    el.signups = [
      {
        ...el.signups[0]!,
        status: 'late',
        lateMinutes: 15,
        note: 'stuck at work',
        updatedAt: 3,
      },
      signup('Newbie', { status: 'tentative', updatedAt: 3, updatedBy: 'newbie' }),
    ];
    await settle();
    expect(el.changeNotices).toEqual([
      'Isk: Enhancement → Elemental, off the roster',
      'Isk: Going → Late 15m, note: “stuck at work”',
      'Newbie signed up: Tentative',
      "Mine's signup was removed",
    ]);
    expect(text(el, 'changes')).toContain('Signups changed while you had this open');

    const dismiss = [...el.shadowRoot!.querySelectorAll('[part="changes"] button')][0]!;
    (dismiss as HTMLButtonElement).click();
    await settle();
    expect(el.changeNotices).toEqual([]);
    expect(el.shadowRoot!.querySelector('[part="changes"]')).toBeNull();
  });

  it('starts over on another raid, and ignores group moves and roster spec changes', async () => {
    const el = await tonight();
    const isk = signup('Isk', {
      class: 'shaman',
      spec: 'enhancement',
      role: 'melee',
      updatedAt: 1,
    });
    el.signups = [isk];
    await settle();
    el.dismissChanges();
    el.signups = [
      {
        ...isk,
        roster: 'rostered',
        group: 1,
        spec: 'restoration',
        role: 'healer',
        signedUpSpec: 'enhancement',
        signedUpRole: 'melee',
        updatedAt: 2,
      },
    ];
    await settle();
    expect(el.changeNotices).toEqual([]);

    el.raid = { ...el.raid!, id: 'e2' };
    el.signups = [signup('Other', { updatedAt: 5 })];
    await settle();
    expect(el.changeNotices).toEqual([]);
  });

  it('formats tank specs as Feral (tank) in the change banner', () => {
    const prev = signup('Oak', {
      class: 'druid',
      spec: 'feral-tank',
      role: 'tank',
      roster: 'rostered',
    });
    const next = signup('Oak', { class: 'druid', spec: 'feral', role: 'melee', roster: 'pending' });
    expect(describeSignupChange(prev, next)).toBe('Oak: Feral (tank) → Feral, off the roster');
  });

  it('describes a character swap', () => {
    const prev = signup('Isk', { characterId: 'c1', status: 'accepted' });
    const next = signup('Iskalt', { characterId: 'c2', status: 'accepted' });
    expect(describeSignupChange(prev, next)).toBe('Isk: now on Iskalt');
  });
});
