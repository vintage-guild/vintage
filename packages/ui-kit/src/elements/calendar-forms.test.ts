import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CommandClient, setCommandClient } from '../client';
import { setGameFlavor } from '../flavor';
import { cleanup, mount, settle, shadowText } from '../test-helpers';
import type { VintageRaidForm, VintageScheduleForm } from './calendar-forms';
import type { CalendarRaid } from './calendar-shared';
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

  it('offers the site’s kinds and sizes: Mythic+ and flex raids on retail only', async () => {
    const options = (form: Element, id: string) =>
      [...(form.shadowRoot?.querySelectorAll(`#${id} option`) ?? [])].map((o) => o.textContent);
    const forever = await scheduleForm();
    expect(options(forever.form, 'kind')).not.toContain('Mythic+');
    setGameFlavor('retail');
    try {
      const { form } = await scheduleForm();
      expect(options(form, 'kind')).toContain('Mythic+');
      form.setKind('raid');
      expect(form.sizeChoices()).toContain(25);
    } finally {
      setGameFlavor('forever');
    }
  });
});
