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
import { pollsCommands } from '@vintage/polls/commands';
import { createMemoryPollsDeps } from '@vintage/polls/testing';
import { raidsCommands } from '@vintage/raids/commands';
import { createMemoryRaidsDeps } from '@vintage/raids/testing';
import { testRegistry } from '@vintage/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type EventPorts, handleEventInteraction } from '../src/discord-events';
import {
  checkPickNightDraft,
  decodePickNightDraft,
  encodePickNightDraft,
  handlePickNightFormInteraction,
  isPickNightFormInteraction,
  MAX_TIMES,
  type PickNightDraft,
  PN_ADD_TIMES_LABEL,
  PN_CANCELLED,
  PN_FORM_IDS,
  PN_POST_LABEL,
  PN_SET_UP_LABEL,
  voteHoursOptions,
} from '../src/discord-pick-night-form';

// Pick-night is a poll surface, so these tests run with Polls on; help-polls-off.test.ts covers
// the flag being off.
vi.mock('@vintage/features', () => ({ FEATURES: { polls: true }, featureOn: () => true }));

const GUILD = 'guild-test';
const DISCORD_GUILD = '600000000000000001';
const NY = 'America/New_York';
const HOUR = 60 * 60 * 1000;
/** Mon 26 Oct 2026, 12:00 New York (11:00 Chicago). */
const NOW = Date.UTC(2026, 9, 26, 16);
/** Tue 3 Nov 2026, 20:00 Chicago (CST). */
const TUE_8PM = Date.UTC(2026, 10, 4, 2);
/** Thu 5 Nov 2026, 20:00 Chicago (CST). */
const THU_8PM = Date.UTC(2026, 10, 6, 2);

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
  ReturnType<typeof createMemoryPollsDeps> &
  ReturnType<typeof createMemoryCoordinatorDeps>;
let deps: Deps;
let nowMs: number;
let ports: EventPorts;

beforeEach(() => {
  nowMs = NOW;
  members = [member('rook', 'leader'), member('aeryn', 'raider'), member('vex', 'leader')];
  const pollsDeps = createMemoryPollsDeps();
  const coordinatorDeps = createMemoryCoordinatorDeps(() => ({
    guildId: GUILD,
    events: [],
    members: [],
  }));
  // Wire coordinatorPolls.create through the real poll-create command so poll-list sees created polls.
  const registry = testRegistry<Deps>(
    [...raidsCommands, ...pollsCommands, ...coordinatorCommands],
    {
      now: () => nowMs,
      advance: (ms: number) => {
        nowMs += ms;
      },
    },
  );
  coordinatorDeps.coordinatorPolls.create = async (caller, input, channelId) => {
    const res = await registry.execute(
      { name: 'poll-create', input: { ...input, ...(channelId ? { channelId } : {}) }, caller },
      deps,
    );
    return res as Awaited<ReturnType<typeof coordinatorDeps.coordinatorPolls.create>>;
  };
  deps = {
    ...createMemoryRaidsDeps(members),
    ...pollsDeps,
    ...coordinatorDeps,
  };
  ports = {
    discordGuildId: DISCORD_GUILD,
    guildId: GUILD,
    memberByDiscordId: async (discordId) => members.find((m) => m.discordId === discordId) ?? null,
    run: (caller, name, input) => registry.execute({ name, input, caller }, deps),
    afterChange: async () => {},
    now: () => nowMs,
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
});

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

// ── Offline interaction fixtures ─────────────────────────────────────────────────────────────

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
            name: 'pick-night',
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
const radio = (value: string) => ({ radio: value });
type Answer = string | string[] | { radio: string };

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

// ── Response readers ─────────────────────────────────────────────────────────────────────────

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
    min_values?: number;
    max_values?: number;
    options?: Option[];
  };
}
interface RowItem {
  type?: number;
  custom_id: string;
  label?: string;
  style?: number;
  disabled?: boolean;
  min_values?: number;
  max_values?: number;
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
const buttonById = (r: unknown, id: string) => buttons(r).find((b) => b.custom_id === id);
const selectMenu = (r: unknown, id: string) =>
  rowItems(r).find((c) => c.type === 3 && c.custom_id === id);
const card = (r: unknown) => dataOf(r).embeds?.[0];
const fieldValue = (r: unknown, name: string) =>
  card(r)?.fields?.find((f) => f.name === name || f.name.startsWith(`${name} (`))?.value;
const problems = (r: unknown) => fieldValue(r, 'Fix before posting') ?? '';
const asMessage = (r: unknown): Message => ({ id: 'msg', embeds: dataOf(r).embeds });
const draftIn = (r: unknown) => decodePickNightDraft(card(r)?.footer?.text);

const baseDraft = (over: Partial<PickNightDraft> = {}): PickNightDraft => ({
  user: 'd-rook',
  name: 'Onyxia run',
  kind: 'raid',
  difficulty: '',
  keystone: '',
  access: 'guild',
  where: 'Onyxia’s Lair',
  voteHours: '24',
  quorum: '',
  times: ['2026-11-03 20:00', '2026-11-05 20:00'],
  hours: '',
  size: '',
  tanks: '',
  healers: '',
  melee: '',
  ranged: '',
  step: 2,
  ...over,
});

// ── Opening & Stage 1 ────────────────────────────────────────────────────────────────────────

describe('opening /vintage event pick-night form', () => {
  it('opens Stage 1 modal on bare command with 5 fields and preserved poll kinds', async () => {
    const r = await handlePickNightFormInteraction(slash('rook'), ports);
    expect(typeOf(r)).toBe(InteractionResponseType.MODAL);
    expect(dataOf(r).custom_id).toBe(PN_FORM_IDS.details);
    expect(dataOf(r).title).toBe('Pick a night');
    expect(fields(r)).toHaveLength(5);
    expect(fields(r).map((f) => f.label)).toEqual([
      'Name',
      'Kind',
      'Where',
      'Voting stays open',
      'Quorum',
    ]);
    // Kind is a radio group with the four current poll kinds (no mythic-plus).
    expect(field(r, 'kind')?.component.type).toBe(21);
    expect(options(r, 'kind').map((o) => o.value)).toEqual([
      'raid',
      'dungeon',
      'battleground',
      'other',
    ]);
    expect(picked(r, 'kind')).toBe('raid');
    expect(picked(r, 'vote_hours')).toBe('24');
  });

  it.each<{ kind: 'raid'; difficulty: string } | { kind: 'mythic-plus'; keystone: number }>([
    { kind: 'mythic-plus', keystone: 12 },
    { kind: 'raid', difficulty: 'mythic' },
  ])('keeps retail $kind options through posting within five preview rows', async (opts) => {
    vi.stubEnv('VINTAGE_GAME_FLAVOR', 'retail');
    deps.gameFlavor = 'retail';
    const opened = await handlePickNightFormInteraction(slash('rook', opts), ports);
    expect(picked(opened, 'kind')).toBe(opts.kind);
    const stage = await handlePickNightFormInteraction(
      submit('rook', dataOf(opened).custom_id!, {
        name: 'Run',
        where: 'Instance',
        kind: radio(opts.kind),
        vote_hours: ['24'],
        quorum: '',
      }),
      ports,
    );
    const preview = await handlePickNightFormInteraction(
      submit(
        'rook',
        PN_FORM_IDS.times,
        { dates: ['2026-11-03', '2026-11-05'], time: ['20:00'] },
        asMessage(stage),
      ),
      ports,
    );
    expect(dataOf(preview).components!.length).toBeLessThanOrEqual(5);
    const modal = await handlePickNightFormInteraction(
      click('rook', PN_FORM_IDS.next, asMessage(preview)),
      ports,
    );
    if (opts.kind === 'raid') {
      expect(fieldValue(preview, 'Difficulty')).toBe('Mythic');
      expect(fieldValue(preview, 'Size')).toBe('20-player raid');
      expect(field(modal, 'size')).toBeUndefined();
      const changed = await handlePickNightFormInteraction(
        choose('rook', PN_FORM_IDS.difficulty, ['heroic'], asMessage(preview)),
        ports,
      );
      expect(fieldValue(changed, 'Difficulty')).toBe('Heroic');
    } else {
      expect(field(modal, 'keystone')?.component.value).toBe('12');
      expect(fieldValue(preview, 'Keystone')).toBe('+12');
    }
    const ready = await handlePickNightFormInteraction(
      submit(
        'rook',
        dataOf(modal).custom_id!,
        opts.kind === 'raid' ? {} : { keystone: '12' },
        asMessage(preview),
      ),
      ports,
    );
    expect(problems(ready)).toBe('');
    await handlePickNightFormInteraction(click('rook', PN_FORM_IDS.post, asMessage(ready)), ports);
    expect([...deps.coordinator.raidNights.values()][0]).toMatchObject(
      opts.kind === 'raid'
        ? { kind: 'raid', difficulty: 'mythic', size: 20 }
        : { kind: 'mythic-plus', keystoneLevel: 12, size: 5 },
    );
  });

  it('fits ten packed times and retail options in the first modal id', async () => {
    vi.stubEnv('VINTAGE_GAME_FLAVOR', 'retail');
    const times = Array.from({ length: 10 }, (_, i) => `2026-11-${10 + i} 20:00`);
    const opened = await handlePickNightFormInteraction(
      slash('rook', {
        kind: 'raid',
        difficulty: 'mythic',
        size: 20,
        tanks: 10,
        healers: 10,
        melee: 10,
        ranged: 10,
        hours: 2.25,
        open: true,
        times: times.join('; '),
      }),
      ports,
    );
    const id = dataOf(opened).custom_id!;
    expect(id.length).toBeLessThanOrEqual(100);
    const preview = await handlePickNightFormInteraction(
      submit('rook', id, {
        name: 'Run',
        kind: radio('raid'),
        where: 'Instance',
        vote_hours: ['24'],
      }),
      ports,
    );
    expect(draftIn(preview)).toMatchObject({ times, difficulty: 'mythic' });
    expect(dataOf(preview).components!.length).toBeLessThanOrEqual(5);
  });

  it('expires old p1 drafts on interaction', async () => {
    const footer = { text: `p1.${Buffer.from(JSON.stringify(baseDraft())).toString('base64url')}` };
    const result = await handlePickNightFormInteraction(
      click('rook', PN_FORM_IDS.next, { id: 'msg', embeds: [{ footer }] }),
      ports,
    );
    expect(dataOf(result).content).toMatch(/expired/i);
    const edit = await handlePickNightFormInteraction(
      submit(
        'rook',
        PN_FORM_IDS.details,
        { kind: radio('raid'), name: 'Run', vote_hours: ['24'] },
        { id: 'msg', embeds: [{ footer }] },
      ),
      ports,
    );
    expect(dataOf(edit).content).toMatch(/expired/i);
  });

  it('prefills Stage 1 fields and carries size, comp, length, open, and readable times in custom_id', async () => {
    const opened = await handlePickNightFormInteraction(
      slash('rook', {
        kind: 'dungeon',
        instance: 'Scarlet Monastery',
        vote_hours: 18,
        quorum: 4,
        size: 5,
        tanks: 1,
        healers: 2,
        melee: 1,
        ranged: 1,
        hours: 2.5,
        open: true,
        times: '2026-11-05 20:00; 2026-11-03 8pm; friday',
      }),
      ports,
    );
    expect(typeOf(opened)).toBe(InteractionResponseType.MODAL);
    expect(picked(opened, 'kind')).toBe('dungeon');
    expect(field(opened, 'where')?.component.value).toBe('Scarlet Monastery');
    expect(picked(opened, 'vote_hours')).toBe('18');
    expect(field(opened, 'quorum')?.component.value).toBe('4');
    const cid = dataOf(opened).custom_id!;
    expect(cid.length).toBeLessThanOrEqual(100);

    // Submitting Stage 1 recovers the prefilled extras and valid times.
    const preview = await handlePickNightFormInteraction(
      submit('rook', cid, {
        name: 'Cathedral run',
        kind: radio('dungeon'),
        where: 'Scarlet Monastery',
        vote_hours: ['18'],
        quorum: '4',
      }),
      ports,
    );
    expect(typeOf(preview)).toBe(InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE);
    expect(dataOf(preview).flags).toBe(MessageFlags.EPHEMERAL);
    const d = draftIn(preview);
    expect(d).toMatchObject({
      name: 'Cathedral run',
      kind: 'dungeon',
      where: 'Scarlet Monastery',
      voteHours: '18',
      quorum: '4',
      size: '5',
      tanks: '1',
      healers: '2',
      melee: '1',
      ranged: '1',
      hours: '2.5',
      access: 'open',
      times: ['2026-11-03 20:00', '2026-11-05 20:00'],
      step: 1,
    });
  });

  it('stays out of the way when both name and times are given (typed command runs directly)', async () => {
    const typed = slash('rook', {
      name: 'Onyxia run',
      instance: 'Onyxia’s Lair',
      size: 40,
      times: '2026-11-03 20:00; 2026-11-05 20:00',
    });
    expect(isPickNightFormInteraction(typed)).toBe(false);
    expect(await handlePickNightFormInteraction(typed, ports)).toBeNull();
    const reply = await handleEventInteraction(typed, ports);
    expect(dataOf(reply).content).toContain('vote on **Onyxia run**’s night is up');
  });

  it('voteHoursOptions includes custom valid hours in sorted order', () => {
    const opts = voteHoursOptions('18');
    expect(opts.find((o) => o.default)).toMatchObject({ value: '18', label: '18 hours' });
    const values = opts.map((o) => Number(o.value));
    expect(values).toEqual([...values].sort((a, b) => a - b));
  });
});

// ── Time choices: 2 to 10, multi-select, repeat, dedupe, remove ──────────────────────────────

describe('picking 2 to 10 start times', () => {
  async function startDraft() {
    const r = await handlePickNightFormInteraction(
      submit('rook', PN_FORM_IDS.details, {
        name: 'Onyxia run',
        kind: radio('raid'),
        where: 'Onyxia’s Lair',
        vote_hours: ['24'],
        quorum: '',
      }),
      ports,
    );
    return r;
  }

  it('shows 0/10 times after Stage 1, adds multiple dates at one time, repeats for another hour, and removes', async () => {
    withSchedules({ time: '19:30', timeZone: NY });
    const first = await startDraft();
    expect(fieldValue(first, 'Times to vote on')).toContain('None yet');
    expect(problems(first)).toContain('Add 2 to 10 start times');
    expect(selectMenu(first, PN_FORM_IDS.removeTime)).toBeUndefined();
    expect(labels(first)).toEqual([
      PN_SET_UP_LABEL,
      PN_ADD_TIMES_LABEL,
      'Edit details',
      'Cancel',
      'Open to pugs: Off',
    ]);

    // Click Add times → opens modal with multi-select Dates (1..10) and guild-clock Time.
    const modal1 = await handlePickNightFormInteraction(
      click('rook', PN_FORM_IDS.addTimes, asMessage(first)),
      ports,
    );
    expect(typeOf(modal1)).toBe(InteractionResponseType.MODAL);
    expect(dataOf(modal1).custom_id).toBe(PN_FORM_IDS.times);
    expect(field(modal1, 'dates')?.component).toMatchObject({ min_values: 1, max_values: 10 });
    expect(field(modal1, 'time')?.label).toBe('Time (New York)');
    expect(picked(modal1, 'time')).toBe('19:30');

    // Pick 2 dates at 8:00 PM in one submit.
    const withTwo = await handlePickNightFormInteraction(
      submit(
        'rook',
        PN_FORM_IDS.times,
        { dates: ['2026-11-05', '2026-11-03'], time: ['20:00'] },
        asMessage(first),
      ),
      ports,
    );
    expect(typeOf(withTwo)).toBe(InteractionResponseType.UPDATE_MESSAGE);
    expect(draftIn(withTwo)?.times).toEqual(['2026-11-03 20:00', '2026-11-05 20:00']);
    expect(problems(withTwo)).toBe('');

    // Add a 3rd slot at a different hour (same day works too!) + a duplicate that deduplicates.
    const modal2 = await handlePickNightFormInteraction(
      click('rook', PN_FORM_IDS.addTimes, asMessage(withTwo)),
      ports,
    );
    expect(field(modal2, 'dates')?.component.max_values).toBe(8);
    expect(picked(modal2, 'time')).toBe('20:00');

    const withThree = await handlePickNightFormInteraction(
      submit(
        'rook',
        PN_FORM_IDS.times,
        { dates: ['2026-11-03', '2026-11-07'], time: ['14:00'] },
        asMessage(withTwo),
      ),
      ports,
    );
    expect(draftIn(withThree)?.times).toEqual([
      '2026-11-03 14:00',
      '2026-11-03 20:00',
      '2026-11-05 20:00',
      '2026-11-07 14:00',
    ]);

    // Remove two slots at once via the Remove a time select menu.
    const rmMenu = selectMenu(withThree, PN_FORM_IDS.removeTime);
    expect(rmMenu?.options).toHaveLength(4);
    expect(rmMenu?.max_values).toBe(4);
    const trimmed = await handlePickNightFormInteraction(
      choose(
        'rook',
        PN_FORM_IDS.removeTime,
        ['2026-11-03 14:00', '2026-11-07 14:00'],
        asMessage(withThree),
      ),
      ports,
    );
    expect(draftIn(trimmed)?.times).toEqual(['2026-11-03 20:00', '2026-11-05 20:00']);
  });

  it('caps at 10 times, disables Add times at 10, and refuses adding an 11th', async () => {
    const first = await startDraft();
    const tenDates = Array.from(
      { length: MAX_TIMES },
      (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`,
    );
    const full = await handlePickNightFormInteraction(
      submit('rook', PN_FORM_IDS.times, { dates: tenDates, time: ['20:00'] }, asMessage(first)),
      ports,
    );
    expect(draftIn(full)?.times).toHaveLength(10);
    expect(buttonById(full, PN_FORM_IDS.addTimes)?.disabled).toBe(true);

    // Even a forged click on Add times does not open another modal; it explains the 10-time cap.
    const extraClick = await handlePickNightFormInteraction(
      click('rook', PN_FORM_IDS.addTimes, asMessage(full)),
      ports,
    );
    expect(typeOf(extraClick)).toBe(InteractionResponseType.UPDATE_MESSAGE);
    expect(problems(extraClick)).toContain('already have 10 start times');
  });

  it('requires at least 2 times (1 time is flagged and disables Post vote)', async () => {
    const oneTime = baseDraft({ times: ['2026-11-03 20:00'], step: 2 });
    const msg: Message = {
      id: 'm',
      embeds: [
        { footer: { text: `Only you can see this draft. ${encodePickNightDraft(oneTime)}` } },
      ],
    };
    const r = await handlePickNightFormInteraction(click('rook', PN_FORM_IDS.post, msg), ports);
    expect(typeOf(r)).toBe(InteractionResponseType.UPDATE_MESSAGE);
    expect(problems(r)).toContain('Add at least one more start time');
    expect(buttonById(r, PN_FORM_IDS.post)?.disabled).toBe(true);
    expect(deps.coordinator.raidNights.size).toBe(0);
  });
});

// ── Invalid times coverage ───────────────────────────────────────────────────────────────────

describe('invalid times and validation', () => {
  it('flags a daylight saving skipped time in the guild clock', () => {
    // 2026-03-08 02:30 doesn't exist in America/New_York (spring forward at 02:00 → 03:00).
    const beforeDst = Date.UTC(2026, 2, 1, 16);
    const check = checkPickNightDraft(
      baseDraft({ times: ['2026-03-08 02:30', '2026-03-10 20:00'] }),
      NY,
      beforeDst,
    );
    expect(check.input).toBeNull();
    expect(check.problems.some((p) => p.includes('daylight saving skips it'))).toBe(true);
  });

  it('flags a start time that has already passed', () => {
    // NOW is Mon 26 Oct 2026 11:00 Chicago; 10:00 today already passed.
    const check = checkPickNightDraft(
      baseDraft({ times: ['2026-10-26 10:00', '2026-11-03 20:00'] }),
      'America/Chicago',
      NOW,
    );
    expect(check.input).toBeNull();
    expect(check.problems.some((p) => p.includes('already passed'))).toBe(true);
  });

  it('flags a future start time that falls before voting closes, and clears when voting is shortened', () => {
    // NOW is Mon 26 Oct 11:00 Chicago; voteHours = 48 → closes Wed 28 Oct 11:00 Chicago.
    // Tue 27 Oct 20:00 is in the future, but BEFORE voting closes!
    const draft = baseDraft({
      voteHours: '48',
      times: ['2026-10-27 20:00', '2026-11-03 20:00'],
    });
    const bad = checkPickNightDraft(draft, 'America/Chicago', NOW);
    expect(bad.input).toBeNull();
    expect(bad.problems.some((p) => p.includes('before voting closes'))).toBe(true);

    // Shortening voting to 24h (closes Tue 11:00) makes Tue 20:00 valid!
    const good = checkPickNightDraft({ ...draft, voteHours: '24' }, 'America/Chicago', NOW);
    expect(good.problems).toEqual([]);
    expect(good.input).not.toBeNull();

    // Multiple too-soon times summarize into one concise bullet well under Discord's 1024-char limit.
    const manyTooSoon = checkPickNightDraft(
      baseDraft({
        voteHours: '168',
        times: [
          '2026-10-27 20:00',
          '2026-10-28 20:00',
          '2026-10-29 20:00',
          '2026-10-30 20:00',
          '2026-10-31 20:00',
        ],
      }),
      'America/Chicago',
      NOW,
    );
    expect(manyTooSoon.problems).toHaveLength(1);
    expect(manyTooSoon.problems[0]).toContain('5 times are before voting closes');
  });

  it('re-checks the clock on Post vote if a time became too soon while the preview sat open', async () => {
    const draft = baseDraft({
      voteHours: '24',
      times: ['2026-10-28 20:00', '2026-11-03 20:00'],
      step: 2,
    });
    const msg: Message = {
      id: 'm',
      embeds: [{ footer: { text: `Only you can see this draft. ${encodePickNightDraft(draft)}` } }],
    };
    // Advance clock to Wed 28 Oct 12:00 Chicago: voting for 24h would now close AFTER Wed 20:00!
    nowMs = Date.UTC(2026, 9, 28, 17);
    const r = await handlePickNightFormInteraction(click('rook', PN_FORM_IDS.post, msg), ports);
    expect(typeOf(r)).toBe(InteractionResponseType.UPDATE_MESSAGE);
    expect(problems(r)).toContain('before voting closes');
    expect(buttonById(r, PN_FORM_IDS.post)?.disabled).toBe(true);
    expect(deps.coordinator.raidNights.size).toBe(0);
  });

  it('validates quorum, name, where, size, and role counts', () => {
    const badQuorum = checkPickNightDraft(baseDraft({ quorum: '0' }), 'America/Chicago', NOW);
    expect(badQuorum.problems.some((p) => p.includes('Quorum is a whole number'))).toBe(true);

    const badQuorumText = checkPickNightDraft(baseDraft({ quorum: 'ab' }), 'America/Chicago', NOW);
    expect(badQuorumText.problems.some((p) => p.includes('Quorum is a whole number'))).toBe(true);

    const noWhereRaid = checkPickNightDraft(baseDraft({ where: '' }), 'America/Chicago', NOW);
    expect(noWhereRaid.problems.some((p) => p.includes('Say where it runs'))).toBe(true);

    const noWhereOther = checkPickNightDraft(
      baseDraft({ kind: 'other', where: '', size: '' }),
      'America/Chicago',
      NOW,
    );
    expect(noWhereOther.problems).toEqual([]);
    expect(noWhereOther.input).toMatchObject({ kind: 'other', size: null, instance: '' });

    const tooManyRoles = checkPickNightDraft(
      baseDraft({ size: '10', tanks: '5', healers: '6' }),
      'America/Chicago',
      NOW,
    );
    expect(tooManyRoles.problems.some((p) => p.includes('more than 10 players'))).toBe(true);
  });
});

// ── Stage 2, editing, preview, posting, cancel, idempotency ──────────────────────────────────

describe('Stage 2, preview controls, and Post vote', () => {
  it('runs Stage 1 → Add times → Stage 2 → Length + Open to pugs → Post vote end to end', async () => {
    const stage1 = await handlePickNightFormInteraction(
      submit('rook', PN_FORM_IDS.details, {
        name: 'Onyxia run',
        kind: radio('raid'),
        where: 'Onyxia’s Lair',
        vote_hours: ['48'],
        quorum: '10',
      }),
      ports,
    );
    const withTimes = await handlePickNightFormInteraction(
      submit(
        'rook',
        PN_FORM_IDS.times,
        { dates: ['2026-11-03', '2026-11-05'], time: ['20:00'] },
        asMessage(stage1),
      ),
      ports,
    );

    // Stage 2 opens for raid with 10/20/40 radio + 4 role count boxes.
    const kindModal = await handlePickNightFormInteraction(
      click('rook', PN_FORM_IDS.next, asMessage(withTimes)),
      ports,
    );
    expect(typeOf(kindModal)).toBe(InteractionResponseType.MODAL);
    expect(dataOf(kindModal).custom_id).toBe(`${PN_FORM_IDS.kind}:raid`);
    expect(fields(kindModal).map((f) => f.label)).toEqual([
      'Size',
      'Tanks',
      'Healers',
      'Melee',
      'Ranged',
    ]);

    // Pick 20-player raid, leave counts as shown (so usual 20-player comp follows the size!).
    const step2 = await handlePickNightFormInteraction(
      submit(
        'rook',
        `${PN_FORM_IDS.kind}:raid`,
        { size: radio('20'), tanks: '4', healers: '10', melee: '', ranged: '' },
        asMessage(withTimes),
      ),
      ports,
    );
    expect(fieldValue(step2, 'Size')).toBe('20-player raid');
    expect(fieldValue(step2, 'Roles')).toBe('3 tanks · 5 healers · 12 DPS (the usual comp)');
    expect(buttonById(step2, PN_FORM_IDS.post)).toMatchObject({
      label: PN_POST_LABEL,
      disabled: false,
    });

    // Change length to 2 hours and toggle Open to pugs.
    const sized = await handlePickNightFormInteraction(
      choose('rook', PN_FORM_IDS.hours, ['2'], asMessage(step2)),
      ports,
    );
    const opened = await handlePickNightFormInteraction(
      click('rook', PN_FORM_IDS.access, asMessage(sized)),
      ports,
    );
    expect(fieldValue(opened, 'Length')).toBe('2 hours');
    expect(fieldValue(opened, 'Access')).toBe('Open to pugs');

    // Post vote creates the raid-night poll with every setting intact.
    const posted = await handlePickNightFormInteraction(
      click('rook', PN_FORM_IDS.post, asMessage(opened)),
      ports,
    );
    expect(typeOf(posted)).toBe(InteractionResponseType.UPDATE_MESSAGE);
    expect(dataOf(posted).embeds).toEqual([]);
    expect(dataOf(posted).components).toEqual([]);
    expect(dataOf(posted).content).toContain('vote on **Onyxia run**’s night is up');
    expect(dataOf(posted).content).toContain('20-player raid');

    const [raidNight] = [...deps.coordinator.raidNights.values()];
    expect(raidNight).toMatchObject({
      name: 'Onyxia run',
      instance: 'Onyxia’s Lair',
      kind: 'raid',
      access: 'open',
      size: 20,
      durationMinutes: 120,
      outcome: 'pending',
    });
    const [poll] = await deps.polls.listPolls(GUILD, { statuses: ['open'], tag: 'raid-night' });
    expect(poll).toMatchObject({
      quorum: 10,
      closesAt: NOW + 48 * HOUR,
    });
    expect(poll?.options.map((o) => Number(o.value))).toEqual([TUE_8PM, THU_8PM]);

    // Clicking Post vote a second time on the same preview does not make a duplicate poll.
    const duplicate = await handlePickNightFormInteraction(
      click('rook', PN_FORM_IDS.post, asMessage(opened)),
      ports,
    );
    expect(dataOf(duplicate).content).toContain('already up in the signup channel');
    expect(deps.coordinator.raidNights.size).toBe(1);
  });

  it('keeps candidate times on Edit details, resets size/comp when switching kind, and cancels cleanly', async () => {
    const draft = baseDraft({ size: '20', tanks: '2', healers: '5', step: 2 });
    const msg: Message = {
      id: 'm',
      embeds: [{ footer: { text: `Only you can see this draft. ${encodePickNightDraft(draft)}` } }],
    };

    const editModal = await handlePickNightFormInteraction(
      click('rook', PN_FORM_IDS.edit, msg),
      ports,
    );
    expect(field(editModal, 'name')?.component.value).toBe('Onyxia run');

    // Switch kind from raid → battleground: keeps times, resets size/comp and step to 1.
    const switched = await handlePickNightFormInteraction(
      submit(
        'rook',
        PN_FORM_IDS.details,
        {
          name: 'WSG night',
          kind: radio('battleground'),
          where: 'Warsong Gulch',
          vote_hours: ['24'],
          quorum: '',
        },
        msg,
      ),
      ports,
    );
    expect(draftIn(switched)).toMatchObject({
      kind: 'battleground',
      times: ['2026-11-03 20:00', '2026-11-05 20:00'],
      size: '',
      tanks: '',
      healers: '',
      step: 1,
    });

    // Stage 2 for battleground omits Tanks.
    const bgModal = await handlePickNightFormInteraction(
      click('rook', PN_FORM_IDS.next, asMessage(switched)),
      ports,
    );
    expect(fields(bgModal).map((f) => f.label)).toEqual(['Size', 'Healers', 'Melee', 'Ranged']);

    // Cancel clears the preview and makes nothing.
    const cancelled = await handlePickNightFormInteraction(
      click('rook', PN_FORM_IDS.cancel, asMessage(switched)),
      ports,
    );
    expect(dataOf(cancelled).content).toBe(PN_CANCELLED);
    expect(dataOf(cancelled).components).toEqual([]);
    expect(deps.coordinator.raidNights.size).toBe(0);
  });

  it('refuses Post vote before Stage 2 is completed (step 1)', async () => {
    const step1 = baseDraft({ step: 1 });
    const msg: Message = {
      id: 'm',
      embeds: [{ footer: { text: `Only you can see this draft. ${encodePickNightDraft(step1)}` } }],
    };
    const r = await handlePickNightFormInteraction(click('rook', PN_FORM_IDS.post, msg), ports);
    expect(typeOf(r)).toBe(InteractionResponseType.UPDATE_MESSAGE);
    expect(deps.coordinator.raidNights.size).toBe(0);
  });
});

// ── Strict owner-bound state, schema hygiene, and tier/server guards ─────────────────────────

describe('strict owner-bound state and security boundaries', () => {
  it('rejects forged, unknown-key, non-existent-date, >10-time, or Classic mythic-plus footers', () => {
    const raw = (obj: unknown) => {
      const b64 = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
      return `Only you can see this draft. p2.${b64}`;
    };
    expect(decodePickNightDraft(raw(baseDraft()))).not.toBeNull();
    // Unknown extra field rejected by .strict()
    expect(decodePickNightDraft(raw({ ...baseDraft(), extra: true }))).toBeNull();
    // Retail mythic-plus kind rejected on Classic
    expect(decodePickNightDraft(raw({ ...baseDraft(), kind: 'mythic-plus' }))).toBeNull();
    // Non-existent calendar day rejected
    expect(
      decodePickNightDraft(
        raw({ ...baseDraft(), times: ['2026-02-30 20:00', '2026-11-03 20:00'] }),
      ),
    ).toBeNull();
    // More than 10 times rejected
    const eleven = Array.from(
      { length: 11 },
      (_, i) => `2026-11-${String(i + 1).padStart(2, '0')} 20:00`,
    );
    expect(decodePickNightDraft(raw({ ...baseDraft(), times: eleven }))).toBeNull();
    // Cross-form tag (evform v3.) rejected
    const v3 = `Only you can see this draft. v3.${Buffer.from(JSON.stringify(baseDraft())).toString('base64url')}`;
    expect(decodePickNightDraft(v3)).toBeNull();
    // Corrupted base64url rejected
    expect(decodePickNightDraft('Only you can see this draft. p2.%%%bad%%%')).toBeNull();
  });

  it('forbids another raid leader from clicking or submitting on someone else’s draft', async () => {
    const draft = baseDraft({ user: 'd-rook', step: 2 });
    const msg: Message = {
      id: 'm',
      embeds: [{ footer: { text: `Only you can see this draft. ${encodePickNightDraft(draft)}` } }],
    };
    const interactions: Interaction[] = [
      click('vex', PN_FORM_IDS.post, msg),
      click('vex', PN_FORM_IDS.next, msg),
      click('vex', PN_FORM_IDS.addTimes, msg),
      click('vex', PN_FORM_IDS.edit, msg),
      click('vex', PN_FORM_IDS.editKind, msg),
      click('vex', PN_FORM_IDS.access, msg),
      click('vex', PN_FORM_IDS.cancel, msg),
      choose('vex', PN_FORM_IDS.hours, ['2'], msg),
      choose('vex', PN_FORM_IDS.removeTime, ['2026-11-03 20:00'], msg),
      submit('vex', PN_FORM_IDS.times, { dates: ['2026-11-06'], time: ['20:00'] }, msg),
      submit('vex', `${PN_FORM_IDS.kind}:raid`, { size: radio('20') }, msg),
    ];
    for (const interaction of interactions) {
      const r = await handlePickNightFormInteraction(interaction, ports);
      expect(typeOf(r)).toBe(InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE);
      expect(dataOf(r).flags).toBe(MessageFlags.EPHEMERAL);
      expect(dataOf(r).content).toContain('belongs to someone else');
    }
    expect(deps.coordinator.raidNights.size).toBe(0);
  });

  it('refuses raiders, unknown members, and other servers at every step', async () => {
    const raiderSlash = await handlePickNightFormInteraction(slash('aeryn'), ports);
    expect(dataOf(raiderSlash).content).toContain('Raid Leader rank');

    const msg: Message = {
      id: 'm',
      embeds: [
        {
          footer: {
            text: `Only you can see this draft. ${encodePickNightDraft(baseDraft({ user: 'd-aeryn' }))}`,
          },
        },
      ],
    };
    const raiderPost = await handlePickNightFormInteraction(
      click('aeryn', PN_FORM_IDS.post, msg),
      ports,
    );
    expect(dataOf(raiderPost).content).toContain('Raid Leader rank');

    const otherServer = await handlePickNightFormInteraction(slash('rook', {}, '999'), ports);
    expect(dataOf(otherServer).content).toContain('only runs raids in the Vintage guild server');

    const stranger = await handlePickNightFormInteraction(slash('nobody'), ports);
    expect(dataOf(stranger).content).toContain("I don't know you yet");

    expect(deps.coordinator.raidNights.size).toBe(0);
  });
});
