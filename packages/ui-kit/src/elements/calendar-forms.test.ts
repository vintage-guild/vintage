import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CommandClient, setCommandClient } from '../client';
import { setGameFlavor } from '../flavor';
import { cleanup, mount, settle, shadowText } from '../test-helpers';
import type { VintageRaidForm, VintageScheduleForm } from './calendar-forms';
import type { CalendarRaid, CalendarSchedule } from './calendar-shared';
import './calendar-forms';

let restore: CommandClient | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
  cleanup();
});

const TYPES = [
  { id: 'barrow-deeps', name: 'Barrow Deeps', size: 10, bosses: 8, builtIn: true },
  { id: 'hyjal-summit', name: 'Hyjal Summit', size: 20, bosses: 13, builtIn: true },
  { id: 'onyxias-lair', name: "Onyxia's Lair", size: 40, bosses: 1, builtIn: true },
];
const ony = { raidTypeId: 'onyxias-lair', name: "Onyxia's Lair", size: 40 };
const bd = { raidTypeId: 'barrow-deeps', name: 'Barrow Deeps', size: 10 };

function useTypes() {
  restore = setCommandClient({
    read: vi.fn(async () => ({ success: true, data: { types: TYPES } })),
    run: vi.fn(async () => ({ success: true, data: {} })),
  } as unknown as CommandClient);
}

const NOW = Date.UTC(2026, 9, 26, 12);

async function scheduleForm() {
  useTypes();
  const form = await mount<VintageScheduleForm>(
    '<vintage-schedule-form default-zone="America/New_York"></vintage-schedule-form>',
  );
  form.now = NOW;
  await settle();
  const submitted = vi.fn();
  form.addEventListener('form-submit', (e) => submitted((e as CustomEvent).detail));
  return { form, submitted };
}

const submit = async (form: HTMLElement) => {
  form.shadowRoot?.querySelector('form')?.requestSubmit();
  await settle();
};

const buttonNamed = (form: HTMLElement, label: string) =>
  [...(form.shadowRoot?.querySelectorAll('button') ?? [])].find(
    (b) => b.textContent?.trim() === label,
  );

describe('several raids in one night on the calendar forms', () => {
  it('adds Onyxia, then Barrow Deeps ×2, as one recurring event seating 20', async () => {
    const { form, submitted } = await scheduleForm();
    form.name = 'Wednesday';
    form.pickRaidType(ony);
    buttonNamed(form, 'Add a raid')?.click();
    await settle();
    expect(form.shadowRoot?.querySelectorAll('vintage-raid-type-select')).toHaveLength(2);
    form.pickMoreRaid(0, bd);
    form.setMoreGroups(0, 2);
    await settle();
    expect(form.size).toBe(20);
    expect(form.instance).toBe("Onyxia's Lair, then Barrow Deeps ×2");
    const groups = [
      ...(form.shadowRoot?.querySelectorAll<HTMLSelectElement>('.groups select') ?? []),
    ];
    expect(groups.map((s) => s.value)).toEqual(['1', '2']);
    await submit(form);
    expect(submitted).toHaveBeenCalledWith({
      command: 'schedule-create',
      input: expect.objectContaining({
        parts: [
          { raidTypeId: 'onyxias-lair', groups: 1 },
          { raidTypeId: 'barrow-deeps', groups: 2 },
        ],
        size: 20,
      }),
    });
    expect(submitted.mock.calls[0]![0].input).not.toHaveProperty('raidTypeId');
  });

  it('sends a plain raid type when the raid runs whole with nothing after it', async () => {
    const { form, submitted } = await scheduleForm();
    form.name = 'Wednesday';
    form.pickRaidType(bd);
    await submit(form);
    const input = submitted.mock.calls[0]![0].input;
    expect(input).toMatchObject({ raidTypeId: 'barrow-deeps', size: 10 });
    expect(input).not.toHaveProperty('parts');
  });

  it('splits one raid with Groups alone: Barrow Deeps ×2', async () => {
    const { form, submitted } = await scheduleForm();
    form.name = 'Wednesday';
    form.pickRaidType(bd);
    form.setFirstGroups(2);
    await submit(form);
    expect(submitted.mock.calls[0]![0].input).toMatchObject({
      instance: 'Barrow Deeps ×2',
      size: 20,
      parts: [{ raidTypeId: 'barrow-deeps', groups: 2 }],
    });
  });

  it('says what to fix for an empty raid or raids that cannot seat together', async () => {
    const { form, submitted } = await scheduleForm();
    form.name = 'Wednesday';
    form.pickRaidType(bd);
    form.addRaid();
    await submit(form);
    expect(form.problem).toBe('Pick a raid type for each raid, or remove the empty one.');
    expect(shadowText(form)).toContain(form.problem);
    form.pickMoreRaid(0, { raidTypeId: 'hyjal-summit', name: 'Hyjal Summit', size: 20 });
    form.setFirstGroups(2);
    form.setMoreGroups(0, 2);
    await submit(form);
    expect(form.problem).toMatch(/same seats/);
    form.removeRaid(0);
    await submit(form);
    expect(submitted).toHaveBeenCalledTimes(1);
  });

  it('edits a night of several raids back to one raid type through raid-update', async () => {
    useTypes();
    const form = await mount<VintageRaidForm>(
      '<vintage-raid-form default-zone="America/New_York"></vintage-raid-form>',
    );
    form.now = NOW;
    const raid: CalendarRaid = {
      id: 'r1',
      scheduleId: null,
      name: 'Wednesday',
      instance: "Onyxia's Lair, then Barrow Deeps ×2",
      kind: 'raid',
      size: 20,
      raidTypeId: 'onyxias-lair',
      parts: [
        { ...ony, groups: 1 },
        { ...bd, groups: 2 },
      ],
      startsAt: Date.UTC(2026, 10, 5, 1),
      durationMinutes: 180,
      status: 'open',
      notes: null,
      counts: { accepted: 0, late: 0, tentative: 0, bench: 0 },
    };
    form.raid = raid;
    await settle();
    expect(form.firstGroups).toBe(1);
    expect(form.more).toHaveLength(1);
    const submitted = vi.fn();
    form.addEventListener('form-submit', (e) => submitted((e as CustomEvent).detail));

    // Nothing changed: nothing to send.
    await submit(form);
    expect(submitted).not.toHaveBeenCalled();

    buttonNamed(form, 'Remove')?.click();
    await settle();
    expect(form.size).toBe(40);
    await submit(form);
    expect(submitted).toHaveBeenCalledWith({
      command: 'raid-update',
      input: { eventId: 'r1', raidTypeId: 'onyxias-lair' },
    });
  });

  it('leaves the start alone when a raid saved at a repeated time is edited', async () => {
    const form = await mount<VintageRaidForm>(
      '<vintage-raid-form default-zone="Europe/Berlin"></vintage-raid-form>',
    );
    form.now = Date.UTC(2026, 9, 20, 12);
    // 02:30 happens at 00:30Z and again at 01:30Z; this raid was saved at the second.
    form.raid = {
      id: 'r1',
      scheduleId: null,
      name: 'Late night',
      instance: "Onyxia's Lair",
      kind: 'raid',
      size: 40,
      startsAt: Date.UTC(2026, 9, 25, 1, 30),
      durationMinutes: 180,
      status: 'open',
      notes: null,
      counts: null,
    };
    await settle();
    expect([form.date, form.time]).toEqual(['2026-10-25', '02:30']);
    const submitted = vi.fn();
    form.addEventListener('form-submit', (e) => submitted((e as CustomEvent).detail));
    form.notes = 'Bring flasks';
    await submit(form);
    expect(submitted).toHaveBeenLastCalledWith({
      command: 'raid-update',
      input: { eventId: 'r1', notes: 'Bring flasks' },
    });
    // Picking another time still moves it.
    form.time = '03:30';
    await submit(form);
    expect(submitted.mock.calls.at(-1)![0].input).toMatchObject({
      startsAt: Date.UTC(2026, 9, 25, 2, 30),
    });
  });

  it('offers the site’s kinds and sizes: Mythic+ and flex raids on retail only', async () => {
    const options = (form: Element, id: string) =>
      [...(form.shadowRoot?.querySelectorAll(`#${id} option`) ?? [])].map((o) => o.textContent);
    const forever = await scheduleForm();
    expect(options(forever.form, 'kind')).not.toContain('Mythic+');
    expect(forever.form.shadowRoot?.querySelector('#difficulty')).toBeNull();
    expect(forever.form.shadowRoot?.querySelector('#keystoneLevel')).toBeNull();
    setGameFlavor('retail');
    try {
      const { form } = await scheduleForm();
      expect(options(form, 'kind')).toContain('Mythic+');
      expect(options(form, 'difficulty')).toEqual([
        'None',
        'Raid Finder',
        'Normal',
        'Heroic',
        'Mythic',
      ]);
      expect(form.shadowRoot?.querySelector('#keystoneLevel')).toBeNull();
      form.setKind('raid');
      expect(form.sizeChoices()).toContain(25);
    } finally {
      setGameFlavor('forever');
    }
  });

  it('picks, edits, and clears difficulty and keystone level on retail one-off events', async () => {
    setGameFlavor('retail');
    try {
      useTypes();
      const form = await mount<VintageRaidForm>(
        '<vintage-raid-form default-zone="America/New_York"></vintage-raid-form>',
      );
      form.now = NOW;
      form.day = '2026-11-05';
      await settle();
      const submitted = vi.fn();
      form.addEventListener('form-submit', (e) => submitted((e as CustomEvent).detail));

      // Create a Mythic retail raid.
      form.name = 'Progression';
      form.pickRaidType({ raidTypeId: 'the-voidspire', name: 'The Voidspire', size: 20 });
      form.setDifficulty('mythic');
      await settle();
      expect(form.shadowRoot?.querySelector<HTMLSelectElement>('#difficulty')?.value).toBe(
        'mythic',
      );
      await submit(form);
      expect(submitted).toHaveBeenLastCalledWith({
        command: 'raid-create',
        input: expect.objectContaining({
          kind: 'raid',
          raidTypeId: 'the-voidspire',
          size: 20,
          difficulty: 'mythic',
        }),
      });
      expect(submitted.mock.calls.at(-1)![0].input).not.toHaveProperty('keystoneLevel');

      // Switch to Mythic+: difficulty hides and clears, keystone picker shows and validates bounds.
      form.setKind('mythic-plus');
      await settle();
      expect(form.shadowRoot?.querySelector('#difficulty')).toBeNull();
      expect(form.shadowRoot?.querySelector('#keystoneLevel')).not.toBeNull();
      form.instance = 'Sample Halls';
      form.setKeystoneLevel(1);
      await submit(form);
      expect(form.problem).toBe('Keystone level is a whole number from 2 to 40.');

      form.setKeystoneLevel(12);
      await submit(form);
      expect(submitted).toHaveBeenLastCalledWith({
        command: 'raid-create',
        input: expect.objectContaining({
          kind: 'mythic-plus',
          instance: 'Sample Halls',
          size: 5,
          keystoneLevel: 12,
        }),
      });
      expect(submitted.mock.calls.at(-1)![0].input).not.toHaveProperty('difficulty');

      // Edit a 25-player Heroic raid: Mythic is refused for size 25, clearing sends null.
      const heroicRaid: CalendarRaid = {
        id: 'r2',
        scheduleId: null,
        name: 'Alt Heroic',
        instance: 'The Voidspire',
        kind: 'raid',
        size: 25,
        difficulty: 'heroic',
        startsAt: Date.UTC(2026, 10, 5, 1),
        durationMinutes: 180,
        status: 'open',
        notes: null,
        counts: null,
      };
      form.raid = heroicRaid;
      await settle();
      expect(form.difficulty).toBe('heroic');
      form.setDifficulty('mythic');
      await submit(form);
      expect(form.problem).toBe('A Mythic raid is 20 players.');
      form.setDifficulty('');
      await submit(form);
      expect(submitted).toHaveBeenLastCalledWith({
        command: 'raid-update',
        input: { eventId: 'r2', difficulty: null },
      });

      // Changing only difficulty preserves custom legacy combined-DPS roleTargets.
      form.raid = {
        ...heroicRaid,
        id: 'r2-legacy',
        size: 20,
        roleTargets: { tank: 2, healer: 4, dps: 10 },
      };
      await settle();
      form.setDifficulty('mythic');
      await submit(form);
      expect(submitted).toHaveBeenLastCalledWith({
        command: 'raid-update',
        input: { eventId: 'r2-legacy', difficulty: 'mythic' },
      });

      // Edit a Mythic+ event: update and clear keystone level.
      form.raid = {
        id: 'r3',
        scheduleId: null,
        name: 'Keys',
        instance: 'Sample Halls',
        kind: 'mythic-plus',
        size: 5,
        keystoneLevel: 12,
        startsAt: Date.UTC(2026, 10, 5, 1),
        durationMinutes: 120,
        status: 'open',
        notes: null,
        counts: null,
      };
      await settle();
      expect(form.keystoneLevel).toBe(12);
      form.setKeystoneLevel(15);
      await submit(form);
      expect(submitted).toHaveBeenLastCalledWith({
        command: 'raid-update',
        input: { eventId: 'r3', keystoneLevel: 15 },
      });
      form.setKeystoneLevel(null);
      await submit(form);
      expect(submitted).toHaveBeenLastCalledWith({
        command: 'raid-update',
        input: { eventId: 'r3', keystoneLevel: null },
      });
    } finally {
      setGameFlavor('forever');
    }
  });

  it('picks and updates difficulty and keystone level on retail schedules', async () => {
    setGameFlavor('retail');
    try {
      const { form, submitted } = await scheduleForm();
      form.name = 'Friday Mythic';
      form.pickRaidType({ raidTypeId: 'the-voidspire', name: 'The Voidspire', size: 20 });
      form.setDifficulty('mythic');
      await submit(form);
      expect(submitted).toHaveBeenLastCalledWith({
        command: 'schedule-create',
        input: expect.objectContaining({
          kind: 'raid',
          size: 20,
          difficulty: 'mythic',
        }),
      });

      const existing: CalendarSchedule = {
        id: 's1',
        name: 'Friday Heroic',
        instance: 'The Voidspire',
        kind: 'raid',
        size: 20,
        difficulty: 'heroic',
        roleTargets: null,
        recurrence: { weekdays: ['fri'], time: '19:00', timeZone: 'America/Los_Angeles' },
        durationMinutes: 180,
        timings: { leadDays: 7, reminderHours: [24], digestHours: 12, lockHours: 2 },
        notes: null,
      };
      form.schedule = existing;
      await settle();
      expect(form.difficulty).toBe('heroic');
      // Switching from Heroic raid to Mythic+ +12 clears difficulty and sets keystoneLevel.
      form.setKind('mythic-plus');
      form.instance = 'Sample Halls';
      form.setKeystoneLevel(12);
      await submit(form);
      expect(submitted).toHaveBeenLastCalledWith({
        command: 'schedule-update',
        input: expect.objectContaining({
          scheduleId: 's1',
          kind: 'mythic-plus',
          instance: 'Sample Halls',
          size: 5,
          difficulty: null,
          keystoneLevel: 12,
        }),
      });
    } finally {
      setGameFlavor('forever');
    }
  });
});
