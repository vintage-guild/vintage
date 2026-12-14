import { coordinatorCommands } from '@vintage/coordinator/commands';
import { createMemoryCoordinatorDeps } from '@vintage/coordinator/testing';
import {
  ApplicationCommandOptionType,
  type Embed,
  type Interaction,
  InteractionResponseType,
  InteractionType,
  MessageFlags,
} from '@vintage/discord-kit';
import type { Tier } from '@vintage/guild-kit';
import type { Member } from '@vintage/identity/contract';
import { raidsCommands } from '@vintage/raids/commands';
import { createMemoryRaidsDeps } from '@vintage/raids/testing';
import { fixedClock, testRegistry } from '@vintage/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CANCELLED,
  checkDraft,
  type Draft,
  dateOptions,
  decodeDraft,
  encodeDraft,
  FORM_IDS,
  handleEventFormInteraction,
  hoursOptions,
  isEventFormInteraction,
  OLD_DRAFT,
  timeOptions,
} from '../src/discord-event-form';
import { type EventPorts, handleEventInteraction } from '../src/discord-events';

const GUILD = 'guild-test';
const DISCORD_GUILD = '600000000000000001';
const NY = 'America/New_York';
/** Mon 26 Oct 2026, 12:00 New York. */
const NOW = Date.UTC(2026, 9, 26, 16);
/** Tue 10 Nov 2026, 20:00 New York (EST). */
const TUE_8PM = Date.UTC(2026, 10, 11, 1);
/** Tue 10 Nov 2026, 20:00 Chicago (CST): the guild's clock when it has no schedule yet. */
const GUILD_8PM = Date.UTC(2026, 10, 11, 2);

const member = (id: string, tier: Tier): Member => ({
  id,
  guildId: GUILD,
  discordId: `d-${id}`,
  displayName: id,
  roleIds: [],
  inServer: true,
  rank: null,
  tier,
  prefs: { dmOptOut: false },
  syncedAt: 0,
  rankSince: null,
});
let members: Member[];

type Deps = ReturnType<typeof createMemoryRaidsDeps> &
  ReturnType<typeof createMemoryCoordinatorDeps>;
let deps: Deps;
let ticks: number;
let ports: EventPorts;

beforeEach(async () => {
  members = [member('rook', 'leader'), member('aeryn', 'raider'), member('vex', 'leader')];
  deps = {
    ...createMemoryRaidsDeps(members),
    ...createMemoryCoordinatorDeps(() => ({ guildId: GUILD, events: [], members: [] })),
  };
  const registry = testRegistry<Deps>([...raidsCommands, ...coordinatorCommands], fixedClock(NOW));
  ticks = 0;
  ports = {
    discordGuildId: DISCORD_GUILD,
    guildId: GUILD,
    memberByDiscordId: async (discordId) => members.find((m) => m.discordId === discordId) ?? null,
    run: (caller, name, input) => registry.execute({ name, input, caller }, deps),
    afterChange: async () => {
      ticks++;
    },
    now: () => NOW,
  };
});

/** The guild's schedules, as schedule-list returns them: only the start and zone matter here. */
const withSchedules = (...schedules: { ended?: boolean; time: string; timeZone: string }[]) => {
  const run = ports.run;
  ports.run = async (caller, name, input) =>
    name === 'schedule-list'
      ? {
          success: true,
          data: schedules.map((s) => ({
            recurrence: {
              weekdays: ['tue'],
              time: s.time,
              timeZone: s.timeZone,
              endDate: s.ended ? '2026-11-01' : null,
            },
          })),
        }
      : run(caller, name, input);
};

// ── Interactions as Discord sends them ────────────────────────────────────────────────────────

const base = (who: string, guildId = DISCORD_GUILD) => ({
  id: 'i',
  application_id: 'app',
  token: 'tok',
  guild_id: guildId,
  channel_id: '400000000000000009',
  member: { user: { id: `d-${who}`, username: who }, roles: [] },
});

const T = ApplicationCommandOptionType;
const slash = (
  who: string,
  options: Record<string, string | number | boolean> = {},
  guildId = DISCORD_GUILD,
): Interaction => ({
  ...base(who, guildId),
  type: InteractionType.APPLICATION_COMMAND,
  data: {
    name: 'vintage',
    options: [
      {
        name: 'event',
        type: T.SUB_COMMAND_GROUP,
        options: [
          {
            name: 'create',
            type: T.SUB_COMMAND,
            options: Object.entries(options).map(([name, value]) => ({
              name,
              value,
              type:
                typeof value === 'boolean'
                  ? T.BOOLEAN
                  : typeof value === 'number'
                    ? T.NUMBER
                    : T.STRING,
            })),
          },
        ],
      },
    ],
  },
});

type Message = { id: string; embeds?: Embed[] };

/** A radio group's answer, as Discord sends it: one value. */
const radio = (value: string) => ({ radio: value });
type Answer = string | string[] | { radio: string };

/** A modal submit: text boxes by id, selects as arrays, and radio groups as `radio(…)`. */
const submit = (
  who: string,
  customId: string,
  fields: Record<string, Answer>,
  message?: Message,
): Interaction => ({
  ...base(who),
  type: InteractionType.MODAL_SUBMIT,
  data: {
    custom_id: customId,
    components: Object.entries(fields).map(([id, v]) => ({
      type: 18,
      component: Array.isArray(v)
        ? { type: 3, custom_id: id, values: v }
        : typeof v === 'object'
          ? { type: 21, custom_id: id, value: v.radio }
          : { type: 4, custom_id: id, value: v },
    })),
  },
  ...(message ? { message } : {}),
});

const click = (who: string, customId: string, message: Message): Interaction => ({
  ...base(who),
  type: InteractionType.MESSAGE_COMPONENT,
  data: { custom_id: customId, component_type: 2 },
  message,
});

const choose = (
  who: string,
  customId: string,
  values: string[],
  message: Message,
): Interaction => ({
  ...base(who),
  type: InteractionType.MESSAGE_COMPONENT,
  data: { custom_id: customId, component_type: 3, values },
  message,
});

// ── Reading what came back ────────────────────────────────────────────────────────────────────

interface Option {
  label: string;
  value: string;
  description?: string;
  default?: boolean;
}
interface Field {
  type: number;
  label: string;
  description?: string;
  component: {
    type: number;
    custom_id: string;
    value?: string;
    placeholder?: string;
    required?: boolean;
    options?: Option[];
  };
}
interface RowItem {
  type?: number;
  custom_id: string;
  label?: string;
  style?: number;
  disabled?: boolean;
  options?: Option[];
}
interface Data {
  content?: string;
  flags?: number;
  custom_id?: string;
  title?: string;
  embeds?: Embed[];
  components?: (Field | { components: RowItem[] })[];
}
const typeOf = (r: unknown) => (r as { type: number }).type;
const dataOf = (r: unknown) => (r as { data: Data }).data;
const fields = (r: unknown) => (dataOf(r).components ?? []) as Field[];
const field = (r: unknown, id: string) => fields(r).find((f) => f.component.custom_id === id);
const options = (r: unknown, id: string) => field(r, id)?.component.options ?? [];
const picked = (r: unknown, id: string) => options(r, id).find((o) => o.default)?.value;
const rowItems = (r: unknown) =>
  ((dataOf(r).components ?? []) as { components: RowItem[] }[]).flatMap((row) => row.components);
const buttons = (r: unknown) => rowItems(r).filter((c) => c.type === 2);
const labels = (r: unknown) => buttons(r).map((b) => b.label);
const selectMenu = (r: unknown, id: string) =>
  rowItems(r).find((c) => c.type === 3 && c.custom_id === id);
const card = (r: unknown) => dataOf(r).embeds?.[0];
const fieldValue = (r: unknown, name: string) =>
  card(r)?.fields?.find((f) => f.name === name)?.value;
const problems = (r: unknown) => fieldValue(r, 'Fix before posting') ?? '';
/** The preview message as Discord sends it back with the next click. */
const messageOf = (r: unknown): Message => ({ id: 'm1', embeds: dataOf(r).embeds ?? [] });
const draftIn = (r: unknown) => decodeDraft(card(r)?.footer?.text);

const STAGE_1: Record<string, Answer> = {
  name: 'Cathedral run',
  kind: radio('dungeon'),
  where: 'Scarlet Monastery',
  date: ['2026-11-10'],
  time: ['20:00'],
};

const run = (i: Interaction) => handleEventFormInteraction(i, ports);

/** Rook fills in stage 1 and gets the first preview. */
const stageOne = (overrides: Record<string, Answer> = {}) =>
  run(submit('rook', FORM_IDS.details, { ...STAGE_1, ...overrides }));

// ── Opening the form ─────────────────────────────────────────────────────────────────────────

describe('a bare /vintage event create', () => {
  it('opens the New event form: name, kind, where, a date and a time in the guild’s clock', async () => {
    const r = await run(slash('rook'));
    expect(typeOf(r)).toBe(InteractionResponseType.MODAL);
    expect(dataOf(r)).toMatchObject({ custom_id: FORM_IDS.details, title: 'New event' });
    expect(fields(r).map((f) => f.label)).toEqual([
      'Name',
      'Kind',
      'Where',
      'Date',
      'Time (Chicago)',
    ]);
    expect(field(r, 'name')?.description).toBe('Submit to set up the event.');
    expect(field(r, 'kind')?.component.type).toBe(21);
    expect(options(r, 'kind').map((o) => o.label)).toEqual([
      'Raid',
      'Dungeon',
      'Battleground',
      'Event',
    ]);
    expect(picked(r, 'kind')).toBe('raid');
    expect(field(r, 'where')?.component.required).toBe(false);
    expect(field(r, 'date')?.component.type).toBe(3);
    expect(field(r, 'date')?.description).toContain('start:');
    expect(picked(r, 'date')).toBeUndefined();
    expect(field(r, 'time')?.description).toContain('America/Chicago');
    expect(field(r, 'hours')).toBeUndefined();
  });

  it('starts the time on 8:00 PM when no schedule says otherwise', async () => {
    const r = await run(slash('rook'));
    const times = options(r, 'time');
    expect(times).toHaveLength(24);
    expect(times[0]).toMatchObject({ label: '12:00 PM', value: '12:00' });
    expect(times.at(-1)).toMatchObject({ label: '11:30 PM', value: '23:30' });
    expect(picked(r, 'time')).toBe('20:00');
  });

  it('starts the time on the first running schedule’s, in its zone, else the first one’s', async () => {
    withSchedules(
      { ended: true, time: '21:00', timeZone: 'America/Chicago' },
      { time: '19:30', timeZone: 'Europe/London' },
    );
    const r = await run(slash('rook'));
    expect(picked(r, 'time')).toBe('19:30');
    expect(field(r, 'time')?.label).toBe('Time (London)');
    withSchedules({ ended: true, time: '21:00', timeZone: 'America/Chicago' });
    const ended = await run(slash('rook'));
    expect(picked(ended, 'time')).toBe('21:00');
    expect(field(ended, 'time')?.label).toBe('Time (Chicago)');
  });

  it('adds a usual time that is off the half-hour grid, in order', async () => {
    withSchedules({ time: '19:45', timeZone: NY });
    const r = await run(slash('rook'));
    const times = options(r, 'time').map((o) => o.value);
    expect(times).toHaveLength(25);
    expect(times.slice(15, 18)).toEqual(['19:30', '19:45', '20:00']);
    expect(picked(r, 'time')).toBe('19:45');
  });

  it('prefills what was typed and carries size, counts, length, and open in its custom id', async () => {
    const r = await run(
      slash('rook', {
        name: 'Cathedral run',
        kind: 'dungeon',
        size: 5,
        tanks: 1,
        melee: 1,
        ranged: 2,
        hours: 2.5,
        open: true,
      }),
    );
    expect(dataOf(r).custom_id).toBe('evform:new:5:1::1:2:2.5:1');
    expect(field(r, 'name')?.component.value).toBe('Cathedral run');
    expect(picked(r, 'kind')).toBe('dungeon');
    const preview = await run(submit('rook', dataOf(r).custom_id!, STAGE_1));
    expect(draftIn(preview)).toMatchObject({
      size: '5',
      tanks: '1',
      healers: '',
      melee: '1',
      ranged: '2',
      hours: '2.5',
      access: 'open',
    });
    expect(fieldValue(preview, 'Length')).toBe('2.5 hours');
    expect(fieldValue(preview, 'Access')).toBe('Open to pugs');
    expect(fieldValue(preview, 'Roles')).toBe('1 tank · 1 healer · 1 melee · 2 ranged');
  });

  it('a typed start more than 25 days ahead leads the dates, picked, so it is kept', async () => {
    const r = await run(slash('rook', { kind: 'raid', start: '2026-12-24 8:15pm' }));
    const dates = options(r, 'date');
    expect(dates).toHaveLength(25);
    expect(dates[0]).toMatchObject({ label: 'Thu, Dec 24', value: '2026-12-24', default: true });
    expect(dates[1]?.label).toBe('Today');
    expect(dates.at(-1)?.value).toBe('2026-11-18');
    expect(picked(r, 'time')).toBe('20:15');
    expect(options(r, 'time')).toHaveLength(25);
  });

  it('keeps the typed path when name and start are given, any distance ahead', async () => {
    const typed = slash('rook', {
      name: 'Onyxia run',
      instance: 'Onyxia’s Lair',
      size: 40,
      start: '2027-02-10 8pm',
    });
    expect(isEventFormInteraction(typed)).toBe(false);
    expect(await run(typed)).toBeNull();
    const made = await handleEventInteraction(typed, ports);
    expect(dataOf(made).content).toContain('Made **Onyxia run**');
  });

  it('tells a raider it needs a raid leader, and opens nothing', async () => {
    const r = await run(slash('aeryn'));
    expect(typeOf(r)).toBe(InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE);
    expect(dataOf(r).content).toContain('needs the Raid Leader rank');
  });

  it('refuses another server', async () => {
    const r = await run(slash('rook', {}, '999'));
    expect(dataOf(r).content).toContain('only runs raids in the Vintage guild server');
  });
});

// ── The pickers ──────────────────────────────────────────────────────────────────────────────

describe('the date picker', () => {
  it('offers the next 25 days in the guild’s clock, Today and Tomorrow first', () => {
    const dates = dateOptions(NY, NOW);
    expect(dates).toHaveLength(25);
    expect(dates.slice(0, 3)).toEqual([
      { label: 'Today', value: '2026-10-26', description: 'Mon, Oct 26' },
      { label: 'Tomorrow', value: '2026-10-27', description: 'Tue, Oct 27' },
      { label: 'Wed, Oct 28', value: '2026-10-28' },
    ]);
    expect(dates.at(-1)).toEqual({ label: 'Thu, Nov 19', value: '2026-11-19' });
  });

  it('crosses the month and the clocks going back without skipping or doubling a day', () => {
    // New York falls back on Sun 1 Nov 2026; Oct 31 → Nov 1 is also the month boundary.
    const values = dateOptions(NY, NOW).map((o) => o.value);
    expect(new Set(values).size).toBe(25);
    expect(values.slice(5, 8)).toEqual(['2026-10-31', '2026-11-01', '2026-11-02']);
    const labels = dateOptions(NY, NOW).map((o) => o.label);
    expect(labels.slice(5, 8)).toEqual(['Sat, Oct 31', 'Sun, Nov 1', 'Mon, Nov 2']);
  });

  it('starts on the guild’s today, not UTC’s', () => {
    // 03:30 UTC on 27 Oct is still 26 Oct, 11:30 PM in New York.
    const lateNight = Date.UTC(2026, 9, 27, 3, 30);
    expect(dateOptions(NY, lateNight)[0]?.value).toBe('2026-10-26');
    expect(dateOptions('Asia/Tokyo', lateNight)[0]?.value).toBe('2026-10-27');
  });

  it('crosses the spring change and the year with every day once', () => {
    const march = Date.UTC(2027, 2, 1, 17);
    const values = dateOptions(NY, march).map((o) => o.value);
    expect(values).toContain('2027-03-14');
    expect(new Set(values).size).toBe(25);
    const december = Date.UTC(2026, 11, 20, 17);
    expect(dateOptions(NY, december).map((o) => o.value)).toContain('2027-01-01');
    // A picked day in another year names the year.
    expect(dateOptions(NY, NOW, '2027-01-05')[0]?.label).toBe('Tue, Jan 5, 2027');
  });
});

describe('the time picker', () => {
  it('is half hours from noon, with the usual time marked and picked', () => {
    const times = timeOptions('20:00');
    expect(times).toHaveLength(24);
    expect(times.find((t) => t.value === '20:00')).toEqual({
      label: '8:00 PM',
      value: '20:00',
      description: 'The guild’s usual start',
      default: true,
    });
  });

  it('keeps two off-grid times (the usual and the picked) within 25 by dropping noon', () => {
    const times = timeOptions('19:45', '08:15');
    expect(times).toHaveLength(25);
    expect(times[0]).toMatchObject({ label: '8:15 AM', value: '08:15', default: true });
    expect(times.map((t) => t.value)).not.toContain('12:00');
    expect(times.map((t) => t.value)).toContain('19:45');
  });
});

describe('the length picker', () => {
  it('offers 0.5h to 8h in half-hour steps, defaulting to 3 hours', () => {
    const lengths = hoursOptions();
    expect(lengths).toHaveLength(16);
    expect(lengths[0]).toEqual({ label: 'Length: 0.5 hours', value: '0.5' });
    expect(lengths.find((o) => o.default)).toEqual({
      label: 'Length: 3 hours',
      value: '3',
      default: true,
    });
    expect(lengths.at(-1)).toEqual({ label: 'Length: 8 hours', value: '8' });
  });

  it('keeps an off-grid valid length typed via slash option in order', () => {
    const lengths = hoursOptions('1.25');
    expect(lengths).toHaveLength(17);
    expect(lengths.find((o) => o.default)).toEqual({
      label: 'Length: 1.25 hours',
      value: '1.25',
      default: true,
    });
  });
});

// ── Stage 1 → the first preview ──────────────────────────────────────────────────────────────

describe('stage 1', () => {
  it('replies privately with the draft so far, Set up event, Open to pugs toggle, and Length select', async () => {
    const r = await stageOne();
    expect(typeOf(r)).toBe(InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE);
    expect(dataOf(r).flags).toBe(MessageFlags.EPHEMERAL);
    expect(card(r)?.title).toBe('Cathedral run');
    expect(fieldValue(r, 'Kind')).toBe('Dungeon');
    expect(fieldValue(r, 'Where')).toBe('Scarlet Monastery');
    expect(fieldValue(r, 'Starts')).toBe(`<t:${GUILD_8PM / 1000}:F> (<t:${GUILD_8PM / 1000}:R>)`);
    expect(fieldValue(r, 'Size')).toBe('5-player dungeon');
    expect(fieldValue(r, 'Roles')).toBe('1 tank · 1 healer · 3 DPS (the usual comp)');
    expect(fieldValue(r, 'Length')).toBe('3 hours');
    expect(fieldValue(r, 'Access')).toBe('Guild only');
    expect(labels(r)).toEqual(['Set up event', 'Edit details', 'Open to pugs: Off', 'Cancel']);
    expect(selectMenu(r, FORM_IDS.hours)?.options).toHaveLength(16);
    expect(selectMenu(r, FORM_IDS.hours)?.options?.find((o) => o.default)?.value).toBe('3');
    expect(problems(r)).toBe('');
    expect(draftIn(r)).toMatchObject({
      user: 'd-rook',
      kind: 'dungeon',
      access: 'guild',
      date: '2026-11-10',
      time: '20:00',
      step: 1,
    });
  });

  it('says what is wrong instead of failing: a time earlier today, no instance', async () => {
    const past = await stageOne({ date: ['2026-10-26'], time: ['10:00'], where: '' });
    expect(problems(past)).toContain('already passed');
    expect(problems(past)).toContain('Say where it runs');
    const later = await stageOne({ date: ['2026-10-26'], time: ['12:30'] });
    expect(problems(later)).toBe('');
    const event = await stageOne({ kind: radio('other'), where: '' });
    expect(problems(event)).toBe('');
    expect(fieldValue(event, 'Where')).toBe('Anywhere');
    expect(fieldValue(event, 'Size')).toBe('Open: no cap, no queue');
  });

  it('refuses a time daylight saving skips', () => {
    const gap = checkDraft({ ...DRAFT, date: '2027-03-14', time: '02:30' }, NY, NOW);
    expect(gap.startsAt).toBeNull();
    expect(gap.problems.join(' ')).toContain('2:30 AM on Sun, Mar 14 doesn’t exist');
    expect(gap.problems.join(' ')).toContain('daylight saving');
  });

  it('a stage 1 from before the pickers asks to start again', async () => {
    const old = await run(
      submit('rook', 'evform:new:5:1::3', {
        name: 'Cathedral run',
        kind: ['dungeon'],
        where: 'SM',
        start: '2026-11-10 8pm',
        hours: '3',
      }),
    );
    expect(dataOf(old)).toMatchObject({ content: OLD_DRAFT(), flags: MessageFlags.EPHEMERAL });
  });
});

// ── Stage 2, built for the kind ──────────────────────────────────────────────────────────────

const stageTwoForm = async (kind: string) => {
  const preview = await stageOne({ kind: radio(kind), where: 'Somewhere' });
  return { preview, form: await run(click('rook', FORM_IDS.next, messageOf(preview))) };
};

describe('stage 2', () => {
  it('a dungeon names its one size and asks for tanks, healers, melee, and ranged (4 fields)', async () => {
    const { form } = await stageTwoForm('dungeon');
    expect(typeOf(form)).toBe(InteractionResponseType.MODAL);
    expect(dataOf(form)).toMatchObject({
      custom_id: 'evform:kind:dungeon',
      title: 'Dungeon details (5 players)',
    });
    expect(fields(form).map((f) => f.label)).toEqual(['Tanks', 'Healers', 'Melee', 'Ranged']);
    expect(field(form, 'ranged')?.description).toContain('Submit to preview, then Post event.');
    expect(field(form, 'hours')).toBeUndefined();
    expect(['tanks', 'healers'].map((c) => field(form, c)?.component.value)).toEqual(['1', '1']);
    expect(['melee', 'ranged'].map((c) => field(form, c)?.component.value)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it('a raid offers 10, 20 and 40 with 5 fields; a battleground 10, 15 and 40 with no tanks (4 fields)', async () => {
    const raid = (await stageTwoForm('raid')).form;
    expect(fields(raid).map((f) => f.label)).toEqual([
      'Size',
      'Tanks',
      'Healers',
      'Melee',
      'Ranged',
    ]);
    expect(field(raid, 'size')?.component.type).toBe(21);
    expect(field(raid, 'size')?.description).toBe('Submit to preview, then Post event.');
    expect(options(raid, 'size').map((o) => o.value)).toEqual(['10', '20', '40']);
    expect(picked(raid, 'size')).toBe('40');
    expect(field(raid, 'tanks')?.component.value).toBe('4');
    expect(field(raid, 'melee')?.component.value).toBeUndefined();
    expect(field(raid, 'hours')).toBeUndefined();
    const bg = (await stageTwoForm('battleground')).form;
    expect(dataOf(bg).title).toBe('Battleground details');
    expect(options(bg, 'size').map((o) => o.value)).toEqual(['10', '15', '40']);
    expect(field(bg, 'tanks')).toBeUndefined();
    expect(fields(bg).map((f) => f.label)).toEqual(['Size', 'Healers', 'Melee', 'Ranged']);
  });

  it('an Event takes a size box, empty for open, and optional counts (5 fields)', async () => {
    const { form } = await stageTwoForm('other');
    expect(dataOf(form).title).toBe('Event details');
    expect(field(form, 'size')?.component.options).toBeUndefined();
    expect(field(form, 'size')?.component.placeholder).toContain('open');
    expect(field(form, 'tanks')?.component.value).toBeUndefined();
    expect(fields(form)).toHaveLength(5);
  });

  it('changes Length from the preview select and rejects out-of-range lengths', async () => {
    const { preview } = await stageTwoForm('dungeon');
    const changed = await run(choose('rook', FORM_IDS.hours, ['2.5'], messageOf(preview)));
    expect(typeOf(changed)).toBe(InteractionResponseType.UPDATE_MESSAGE);
    expect(fieldValue(changed, 'Length')).toBe('2.5 hours');
    expect(selectMenu(changed, FORM_IDS.hours)?.options?.find((o) => o.default)?.value).toBe('2.5');
    const bad = checkDraft({ ...DRAFT, hours: '9' }, NY, NOW);
    expect(bad.problems.join(' ')).toContain('half an hour to 8 hours');
  });

  it('usual counts follow the size picked; changing one takes all of them as typed', async () => {
    const { preview } = await stageTwoForm('raid');
    const twenty = await run(
      submit(
        'rook',
        'evform:kind:raid',
        { size: radio('20'), tanks: '4', healers: '10', melee: '', ranged: '' },
        messageOf(preview),
      ),
    );
    expect(typeOf(twenty)).toBe(InteractionResponseType.UPDATE_MESSAGE);
    expect(fieldValue(twenty, 'Size')).toBe('20-player raid');
    expect(fieldValue(twenty, 'Roles')).toContain('(the usual comp)');
    expect(fieldValue(twenty, 'Roles')).not.toContain('26 DPS');
    expect(labels(twenty)).toEqual([
      'Post event',
      'Edit details',
      'Edit size and comp',
      'Open to pugs: Off',
      'Cancel',
    ]);
    expect(buttons(twenty)[0]?.disabled).toBe(false);

    const typed = await run(
      submit(
        'rook',
        'evform:kind:raid',
        { size: radio('20'), tanks: '2', healers: '6', melee: '5', ranged: '7' },
        messageOf(twenty),
      ),
    );
    expect(fieldValue(typed, 'Roles')).toBe('2 tanks · 6 healers · 5 melee · 7 ranged');
  });

  it('counts set by hand stay when only the size changes, and the form says so', async () => {
    const { preview } = await stageTwoForm('raid');
    const typed = await run(
      submit(
        'rook',
        'evform:kind:raid',
        { size: radio('40'), tanks: '4', healers: '9', melee: '12', ranged: '14' },
        messageOf(preview),
      ),
    );
    const form = await run(click('rook', FORM_IDS.editKind, messageOf(typed)));
    expect(field(form, 'tanks')?.description).toContain('Set by you');
    const smaller = await run(
      submit(
        'rook',
        'evform:kind:raid',
        { size: radio('20'), tanks: '4', healers: '9', melee: '12', ranged: '14' },
        messageOf(typed),
      ),
    );
    expect(problems(smaller)).toContain('add up to more than 20 players');
    const fresh = (await stageTwoForm('raid')).form;
    expect(field(fresh, 'tanks')?.description).toBe(
      'Left as they are, they follow the size you pick.',
    );
  });

  it('counts that do not fit the size are shown, and Post event waits', async () => {
    const { preview } = await stageTwoForm('dungeon');
    const r = await run(
      submit(
        'rook',
        'evform:kind:dungeon',
        { tanks: '2', healers: '2', melee: '2', ranged: '1' },
        messageOf(preview),
      ),
    );
    expect(problems(r)).toContain('add up to more than 5 players');
    expect(buttons(r)[0]).toMatchObject({ label: 'Post event', disabled: true });
    const words = await run(
      submit(
        'rook',
        'evform:kind:dungeon',
        { tanks: 'x', healers: '1', melee: '1', ranged: '2' },
        messageOf(preview),
      ),
    );
    expect(problems(words)).toContain('whole numbers');
  });

  it('an Event over 40, or a size a kind does not take, is shown', async () => {
    const { preview } = await stageTwoForm('other');
    const big = await run(
      submit(
        'rook',
        'evform:kind:other',
        { size: '50', tanks: '', healers: '', melee: '', ranged: '' },
        messageOf(preview),
      ),
    );
    expect(problems(big)).toContain('An event is 1 to 40 players');
    const raid = (await stageTwoForm('raid')).preview;
    const seven = await run(
      submit(
        'rook',
        'evform:kind:raid',
        { size: radio('7'), tanks: '1', healers: '1', melee: '1', ranged: '2' },
        messageOf(raid),
      ),
    );
    expect(problems(seven)).toContain('A raid is 10, 20 or 40 players');
  });
});

// ── The final preview's buttons ──────────────────────────────────────────────────────────────

/** Stage 1 and stage 2 for a dungeon, ready to post. */
async function ready() {
  const { preview } = await stageTwoForm('dungeon');
  return run(
    submit(
      'rook',
      'evform:kind:dungeon',
      { tanks: '1', healers: '1', melee: '', ranged: '' },
      messageOf(preview),
    ),
  );
}

describe('the preview', () => {
  it('Post event runs raid-create, starts a tick, and becomes the Made line', async () => {
    const r = await run(click('rook', FORM_IDS.post, messageOf(await ready())));
    expect(typeOf(r)).toBe(InteractionResponseType.UPDATE_MESSAGE);
    expect(dataOf(r).content).toContain('Made **Cathedral run** (Somewhere, 5-player dungeon)');
    expect(dataOf(r).content).toContain('looking for 1 tank · 1 healer · 3 DPS');
    expect(dataOf(r)).toMatchObject({ embeds: [], components: [] });
    const [raid] = await deps.raids.listEvents(GUILD);
    expect(raid).toMatchObject({
      name: 'Cathedral run',
      instance: 'Somewhere',
      kind: 'dungeon',
      size: 5,
      startsAt: GUILD_8PM,
      durationMinutes: 180,
      roleTargets: null,
    });
    expect(ticks).toBe(1);
  });

  it('the same draft posted twice makes one event', async () => {
    const message = messageOf(await ready());
    await run(click('rook', FORM_IDS.post, message));
    const again = await run(click('rook', FORM_IDS.post, message));
    expect(dataOf(again).content).toContain('is already made');
    expect(await deps.raids.listEvents(GUILD)).toHaveLength(1);
    expect(ticks).toBe(1);
  });

  it('Post event re-checks the tier: a leader demoted since gets nothing made', async () => {
    const message = messageOf(await ready());
    members[0] = { ...members[0]!, tier: 'raider' };
    const r = await run(click('rook', FORM_IDS.post, message));
    expect(dataOf(r).content).toContain('needs the Raid Leader rank');
    expect(await deps.raids.listEvents(GUILD)).toEqual([]);
  });

  it('Post event before stage 2, or with problems, makes nothing and shows the preview', async () => {
    const early = await run(click('rook', FORM_IDS.post, messageOf(await stageOne())));
    expect(labels(early)).toContain('Set up event');
    const past = await run(
      click(
        'rook',
        FORM_IDS.post,
        messageOf(await stageOne({ date: ['2026-10-26'], time: ['10:00'] })),
      ),
    );
    expect(problems(past)).toContain('already passed');
    expect(await deps.raids.listEvents(GUILD)).toEqual([]);
  });

  it('Edit details reopens stage 1 with the date and time picked; a new kind starts over', async () => {
    const preview = await ready();
    const form = await run(click('rook', FORM_IDS.edit, messageOf(preview)));
    expect(field(form, 'name')?.component.value).toBe('Cathedral run');
    expect(picked(form, 'kind')).toBe('dungeon');
    expect(picked(form, 'date')).toBe('2026-11-10');
    expect(picked(form, 'time')).toBe('20:00');
    const same = await run(
      submit(
        'rook',
        FORM_IDS.details,
        { ...STAGE_1, name: 'Cath', where: 'SM' },
        messageOf(preview),
      ),
    );
    expect(typeOf(same)).toBe(InteractionResponseType.UPDATE_MESSAGE);
    expect(labels(same)[0]).toBe('Post event');
    const raid = await run(
      submit('rook', FORM_IDS.details, { ...STAGE_1, kind: radio('raid') }, messageOf(preview)),
    );
    expect(labels(raid)[0]).toBe('Set up event');
    expect(fieldValue(raid, 'Size')).toBe('40-player raid');
  });

  it('Edit details keeps a date outside the next 25 days as the first, picked option', async () => {
    const far = { ...DRAFT, user: 'd-rook', date: '2026-12-24', time: '20:00' };
    const form = await run(click('rook', FORM_IDS.edit, withFooter(encodeDraft(far))));
    expect(options(form, 'date')[0]).toMatchObject({ value: '2026-12-24', default: true });
    expect(options(form, 'date')).toHaveLength(25);
  });

  it('Edit size and comp reopens stage 2 with the split counts set', async () => {
    const { preview } = await stageTwoForm('dungeon');
    const typed = await run(
      submit(
        'rook',
        'evform:kind:dungeon',
        { tanks: '1', healers: '1', melee: '1', ranged: '2' },
        messageOf(preview),
      ),
    );
    const form = await run(click('rook', FORM_IDS.editKind, messageOf(typed)));
    expect(field(form, 'tanks')?.component.value).toBe('1');
    expect(field(form, 'melee')?.component.value).toBe('1');
    expect(field(form, 'ranged')?.component.value).toBe('2');
  });

  it('toggling Open to pugs and choosing Length on the preview carries into raid-create', async () => {
    const basePreview = await ready();
    const opened = await run(click('rook', FORM_IDS.access, messageOf(basePreview)));
    expect(fieldValue(opened, 'Access')).toBe('Open to pugs');
    expect(labels(opened)).toContain('Open to pugs: On');
    const shorter = await run(choose('rook', FORM_IDS.hours, ['2'], messageOf(opened)));
    expect(fieldValue(shorter, 'Length')).toBe('2 hours');
    expect(fieldValue(shorter, 'Access')).toBe('Open to pugs');
    await run(click('rook', FORM_IDS.post, messageOf(shorter)));
    const [raid] = await deps.raids.listEvents(GUILD);
    expect(raid).toMatchObject({ access: 'open', durationMinutes: 120 });
  });

  it('Cancel says nothing was made', async () => {
    const r = await run(click('rook', FORM_IDS.cancel, messageOf(await ready())));
    expect(dataOf(r)).toMatchObject({ content: CANCELLED, embeds: [], components: [] });
    expect(await deps.raids.listEvents(GUILD)).toEqual([]);
  });
});

// ── The draft in the message ─────────────────────────────────────────────────────────────────

const DRAFT: Draft = {
  user: 'd-rook',
  name: 'Zul’Gurub · ✨',
  kind: 'raid',
  access: 'guild',
  where: 'Zul’Gurub',
  date: '2026-11-10',
  time: '20:00',
  hours: '3',
  size: '20',
  tanks: '',
  healers: '',
  melee: '',
  ranged: '',
  difficulty: '',
  keystone: '',
  step: 2,
};
const withFooter = (text: string): Message => ({ id: 'm1', embeds: [{ footer: { text } }] });
const encode = (value: unknown) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const raw = (value: unknown) => `v4.${encode(value)}`;

describe('the draft', () => {
  it('round-trips through the footer, any characters included', () => {
    expect(decodeDraft(`Only you can see this draft. ${encodeDraft(DRAFT)}`)).toEqual(DRAFT);
  });

  it('refuses anything a member could not have picked or typed', () => {
    expect(decodeDraft(raw({ ...DRAFT, name: 'x'.repeat(61) }))).toBeNull();
    expect(decodeDraft(raw({ ...DRAFT, kind: 'arena' }))).toBeNull();
    expect(decodeDraft(raw({ ...DRAFT, access: 'public' }))).toBeNull();
    expect(decodeDraft(raw({ ...DRAFT, size: '400' }))).toBeNull();
    expect(decodeDraft(raw({ ...DRAFT, roleTargets: { tank: 1 } }))).toBeNull();
    expect(decodeDraft(raw({ ...DRAFT, step: 3 }))).toBeNull();
    expect(decodeDraft(raw({ ...DRAFT, date: '2026-02-30' }))).toBeNull();
    expect(decodeDraft(raw({ ...DRAFT, date: 'next tuesday' }))).toBeNull();
    expect(decodeDraft(raw({ ...DRAFT, time: '24:00' }))).toBeNull();
    expect(decodeDraft(raw({ ...DRAFT, start: '2026-11-10 8pm' }))).toBeNull();
    expect(decodeDraft('v4.not-base64!')).toBeNull();
    expect(decodeDraft('v4.e30')).toBeNull();
    expect(decodeDraft(undefined)).toBeNull();
  });

  it('v1, v2, and v3 drafts from earlier versions ask to start again, politely, and make nothing', async () => {
    const { date: _d, time: _t, difficulty: _df, keystone: _k, ...rest } = DRAFT;
    const v1 = withFooter(
      `Only you can see this draft. v1.${encode({ ...rest, start: '2026-11-10 8pm' })}`,
    );
    const v2 = withFooter(`Only you can see this draft. v2.${encode({ ...DRAFT, dps: '' })}`);
    const { difficulty: _d3, keystone: _k3, ...v3Body } = DRAFT;
    const v3 = withFooter(`Only you can see this draft. v3.${encode(v3Body)}`);
    for (const oldMsg of [v1, v2, v3]) {
      for (const id of [FORM_IDS.post, FORM_IDS.next, FORM_IDS.edit, FORM_IDS.editKind]) {
        const r = await run(click('rook', id, oldMsg));
        expect(dataOf(r)).toMatchObject({ content: OLD_DRAFT(), embeds: [], components: [] });
      }
    }
    // A stage 2 opened from that preview before the deploy and submitted after it.
    const late = await run(
      submit('rook', 'evform:kind:raid', { size: ['20'], tanks: '4', healers: '5', dps: '11' }, v1),
    );
    expect(dataOf(late).content).toBe(OLD_DRAFT());
    expect(dataOf(await run(click('rook', FORM_IDS.cancel, v1))).content).toBe(CANCELLED);
    expect(await deps.raids.listEvents(GUILD)).toEqual([]);
  });

  it('a click on someone else’s draft is refused, and an unreadable one makes nothing', async () => {
    const theirs = await run(click('vex', FORM_IDS.post, withFooter(encodeDraft(DRAFT))));
    expect(dataOf(theirs).content).toContain('belongs to someone else');
    const broken = await run(click('rook', FORM_IDS.post, withFooter('v4.garbage')));
    expect(dataOf(broken).content).toContain('Start again');
    expect(await deps.raids.listEvents(GUILD)).toEqual([]);
  });

  it('a decoded draft is checked again with raid-create’s rules before it is posted', () => {
    const fine = checkDraft(DRAFT, NY, NOW);
    expect(fine.problems).toEqual([]);
    expect(fine.input).toMatchObject({ kind: 'raid', size: 20, startsAt: TUE_8PM });
    const odd = checkDraft({ ...DRAFT, size: '7', tanks: 'zz' }, NY, NOW);
    expect(odd.input).toBeNull();
    expect(odd.problems.join(' ')).toContain('A raid is 10, 20 or 40 players');
    expect(odd.problems.join(' ')).toContain('whole numbers');
    // A name past raid-create's 60 characters passes the form's own checks; the schema catches it.
    const long = checkDraft({ ...DRAFT, name: 'x'.repeat(70) }, NY, NOW);
    expect(long.input).toBeNull();
    expect(long.problems.join(' ')).toContain('name');
  });

  it('keeps every custom id under 100 characters', async () => {
    const opened = await run(
      slash('rook', {
        name: 'x'.repeat(60),
        kind: 'other',
        size: 40,
        tanks: 40,
        healers: 40,
        melee: 40,
        ranged: 40,
        hours: 7.75,
        open: true,
      }),
    );
    expect(dataOf(opened).custom_id).toBe('evform:new:40:40:40:40:40:7.75:1');
    expect(dataOf(opened).custom_id!.length).toBeLessThanOrEqual(100);
    for (const id of Object.values(FORM_IDS)) expect(id.length).toBeLessThan(100);
  });
});

describe('retail difficulty and keystone pickers', () => {
  const withRetail = async (fn: () => Promise<void>) => {
    const prev = process.env.VINTAGE_GAME_FLAVOR;
    process.env.VINTAGE_GAME_FLAVOR = 'retail';
    deps.gameFlavor = 'retail';
    try {
      await fn();
    } finally {
      if (prev === undefined) delete process.env.VINTAGE_GAME_FLAVOR;
      else process.env.VINTAGE_GAME_FLAVOR = prev;
      delete deps.gameFlavor;
    }
  };

  it('offers no difficulty select on Forever', async () => {
    const preview = await stageOne({ kind: radio('raid'), where: 'Molten Core' });
    expect(selectMenu(preview, FORM_IDS.difficulty)).toBeUndefined();
    expect(fieldValue(preview, 'Difficulty')).toBeUndefined();
  });

  it('picks retail raid difficulty on the preview, enforces Mythic 20, and passes it to raid-create', async () => {
    await withRetail(async () => {
      const p1 = await stageOne({
        name: 'Friday Prog',
        kind: radio('raid'),
        where: 'The Voidspire',
      });
      const diffSelect = selectMenu(p1, FORM_IDS.difficulty);
      expect(diffSelect?.options?.map((o) => o.value)).toEqual([
        'none',
        'lfr',
        'normal',
        'heroic',
        'mythic',
      ]);
      expect(fieldValue(p1, 'Difficulty')).toBe('None');

      // Pick Heroic, then choose 25 players in stage 2 leaving the shown counts untouched.
      const pHeroic = await run(choose('rook', FORM_IDS.difficulty, ['heroic'], messageOf(p1)));
      expect(fieldValue(pHeroic, 'Difficulty')).toBe('Heroic');
      const s2Heroic = await run(click('rook', FORM_IDS.next, messageOf(pHeroic)));
      expect(field(s2Heroic, 'size')?.component.type).toBe(3); // 21 flex sizes → string select
      const p25 = await run(
        submit(
          'rook',
          'evform:kind:raid',
          { size: ['25'], tanks: '2', healers: '4', melee: '', ranged: '' },
          messageOf(pHeroic),
        ),
      );
      expect(problems(p25)).toBe('');
      expect(fieldValue(p25, 'Roles')).toContain('2 tanks · 5 healers · 18 DPS');

      // Switching to Mythic with size 25 flags the size problem and disables Post event.
      const pMythicBad = await run(choose('rook', FORM_IDS.difficulty, ['mythic'], messageOf(p25)));
      expect(problems(pMythicBad)).toContain('A Mythic raid is 20 players.');
      expect(buttons(pMythicBad).find((b) => b.custom_id === FORM_IDS.post)?.disabled).toBe(true);

      // Edit size and comp on Mythic: single size (20 players), no size picker, 4 count fields
      // prefilled with Mythic's 20-player defaults (not 0/0 from the stale 25-player size).
      const s2Mythic = await run(click('rook', FORM_IDS.editKind, messageOf(pMythicBad)));
      expect(dataOf(s2Mythic).title).toBe('Raid details (20 players)');
      expect(field(s2Mythic, 'size')).toBeUndefined();
      expect(field(s2Mythic, 'tanks')?.component.value).toBe('2');
      expect(field(s2Mythic, 'healers')?.component.value).toBe('4');
      const pMythic = await run(
        submit(
          'rook',
          'evform:kind:raid',
          { tanks: '2', healers: '4', melee: '', ranged: '' },
          messageOf(pMythicBad),
        ),
      );
      expect(problems(pMythic)).toBe('');
      expect(fieldValue(pMythic, 'Size')).toBe('20-player raid');

      const posted = await run(click('rook', FORM_IDS.post, messageOf(pMythic)));
      expect(dataOf(posted).content).toContain('The Voidspire (Mythic)');
      const [created] = await deps.raids.listEvents(GUILD);
      expect(created).toMatchObject({ kind: 'raid', size: 20, difficulty: 'mythic' });
    });
  });

  it('asks for keystone level in Mythic+ stage 2, validates 2–40, and passes it to raid-create', async () => {
    await withRetail(async () => {
      const opened = await run(slash('rook', { kind: 'mythic-plus', keystone: 12 }));
      expect(dataOf(opened).custom_id).toBe('evform:new:::::::::12');

      const p1 = await run(
        submit('rook', dataOf(opened).custom_id!, {
          name: 'Key night',
          kind: radio('mythic-plus'),
          where: 'Sample Halls',
          date: ['2026-11-10'],
          time: ['20:00'],
        }),
      );
      expect(selectMenu(p1, FORM_IDS.difficulty)).toBeUndefined();
      expect(fieldValue(p1, 'Keystone')).toBe('+12');

      const s2 = await run(click('rook', FORM_IDS.next, messageOf(p1)));
      expect(fields(s2)).toHaveLength(5);
      expect(field(s2, 'keystone')?.component.value).toBe('12');

      // Out-of-bounds keystone is caught on the preview before posting.
      const pBad = await run(
        submit(
          'rook',
          'evform:kind:mythic-plus',
          { keystone: '1', tanks: '1', healers: '1', melee: '', ranged: '' },
          messageOf(p1),
        ),
      );
      expect(problems(pBad)).toContain('Keystone level is a whole number from 2 to 40.');
      expect(buttons(pBad).find((b) => b.custom_id === FORM_IDS.post)?.disabled).toBe(true);

      const pOk = await run(
        submit(
          'rook',
          'evform:kind:mythic-plus',
          { keystone: '14', tanks: '1', healers: '1', melee: '', ranged: '' },
          messageOf(pBad),
        ),
      );
      expect(problems(pOk)).toBe('');
      expect(fieldValue(pOk, 'Keystone')).toBe('+14');

      const posted = await run(click('rook', FORM_IDS.post, messageOf(pOk)));
      expect(dataOf(posted).content).toContain('Sample Halls +14');
      const [created] = await deps.raids.listEvents(GUILD);
      expect(created).toMatchObject({ kind: 'mythic-plus', size: 5, keystoneLevel: 14 });
    });
  });
});
