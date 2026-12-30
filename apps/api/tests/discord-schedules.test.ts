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
import { onDiscord, type RaidEvent, type Schedule } from '@vintage/raids/contract';
import { createMemoryRaidsDeps } from '@vintage/raids/testing';
import { fixedClock, makeCaller, testRegistry } from '@vintage/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { when } from '../src/discord-events';
import {
  draftFromSchedule,
  handleScheduleAutocomplete,
  handleScheduleInteraction,
  NEEDS_LEADER_SCHEDULE,
  NO_SCHEDULES,
  NOT_FOUND,
  OLD_SCHEDULE_DRAFT,
  SCHED_FORM_IDS,
  SCHEDULE_CANCELLED,
  type SchedulePorts,
  schedulePreviewMessage,
} from '../src/discord-schedules';

const GUILD = 'guild-test';
const DISCORD_GUILD = '600000000000000001';
/** Mon 26 Oct 2026, 12:00 New York (16:00 UTC). */
const NOW = Date.UTC(2026, 9, 26, 16);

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
let deps: ReturnType<typeof createMemoryRaidsDeps>;
let ticks: number;
let ports: SchedulePorts;

beforeEach(() => {
  members = [
    member('rook', 'leader'),
    member('aeryn', 'raider'),
    member('pip', 'member'),
    member('vex', 'leader'),
  ];
  deps = createMemoryRaidsDeps(members);
  const registry = testRegistry(raidsCommands, fixedClock(NOW));
  ticks = 0;
  ports = {
    discordGuildId: DISCORD_GUILD,
    guildId: GUILD,
    memberByDiscordId: async (discordId) => members.find((m) => m.discordId === discordId) ?? null,
    run: (caller, name, input, confirmToken) =>
      registry.execute({ name, input, caller, confirmToken }, deps),
    afterChange: async () => {
      ticks++;
    },
    now: () => NOW,
  };
});

const base = (who: string) => ({
  id: 'i',
  application_id: 'app',
  token: 'token',
  guild_id: DISCORD_GUILD,
  member: { user: { id: `d-${who}`, username: who }, roles: [] },
});

const slash = (
  who: string,
  sub: string,
  options: Record<string, string | boolean> = {},
): Interaction => ({
  ...base(who),
  type: InteractionType.APPLICATION_COMMAND,
  data: {
    name: 'vintage',
    options: [
      {
        name: 'schedule',
        type: ApplicationCommandOptionType.SUB_COMMAND_GROUP,
        options: [
          {
            name: sub,
            type: ApplicationCommandOptionType.SUB_COMMAND,
            options: Object.entries(options).map(([name, value]) => ({
              name,
              type:
                typeof value === 'boolean'
                  ? ApplicationCommandOptionType.BOOLEAN
                  : ApplicationCommandOptionType.STRING,
              value,
            })),
          },
        ],
      },
    ],
  },
});

const modalSubmit = (
  who: string,
  customId: string,
  fields: { text?: Record<string, string>; select?: Record<string, string[]> },
  preview?: { embeds?: Embed[] },
): Interaction => ({
  ...base(who),
  type: InteractionType.MODAL_SUBMIT,
  ...(preview ? { message: { id: 'm1', ...preview } } : {}),
  data: {
    custom_id: customId,
    components: [
      ...Object.entries(fields.text ?? {}).map(([custom_id, value]) => ({
        type: 18,
        component: { type: 4, custom_id, value },
      })),
      ...Object.entries(fields.select ?? {}).map(([custom_id, values]) => ({
        type: 18,
        component: { type: 3, custom_id, values },
      })),
    ],
  },
});

const click = (who: string, customId: string, preview: { embeds?: Embed[] }): Interaction => ({
  ...base(who),
  type: InteractionType.MESSAGE_COMPONENT,
  message: { id: 'm1', ...preview },
  data: { custom_id: customId, component_type: 2 },
});

const selectHours = (who: string, value: string, preview: { embeds?: Embed[] }): Interaction => ({
  ...base(who),
  type: InteractionType.MESSAGE_COMPONENT,
  message: { id: 'm1', ...preview },
  data: { custom_id: SCHED_FORM_IDS.hours, component_type: 3, values: [value] },
});

const autocomplete = (who: string, sub: string, query: string): Interaction => ({
  ...base(who),
  type: InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE,
  data: {
    name: 'vintage',
    options: [
      {
        name: 'schedule',
        type: ApplicationCommandOptionType.SUB_COMMAND_GROUP,
        options: [
          {
            name: sub,
            type: ApplicationCommandOptionType.SUB_COMMAND,
            options: [
              {
                name: 'schedule',
                type: ApplicationCommandOptionType.STRING,
                value: query,
                focused: true,
              },
            ],
          },
        ],
      },
    ],
  },
});

type ReplyData = { content?: string; embeds?: Embed[]; components?: unknown[]; flags?: number };

const dataOf = (res: unknown) => (res as { data: ReplyData }).data;

describe('discord schedules (/vintage schedule)', () => {
  it('runs the 2-stage create form, creates the schedule, materializes this week, and triggers a tick', async () => {
    const opened = await handleScheduleInteraction(slash('rook', 'create'), ports);
    expect(opened?.type).toBe(InteractionResponseType.MODAL);
    expect((opened as { data: { custom_id: string; components: unknown[] } }).data.custom_id).toBe(
      SCHED_FORM_IDS.details,
    );
    expect((opened as { data: { components: unknown[] } }).data.components).toHaveLength(5);

    // Stage 1 submit -> preview with 2 action rows (buttons + Length select).
    const step1 = await handleScheduleInteraction(
      modalSubmit('rook', SCHED_FORM_IDS.details, {
        text: { name: 'Raid night', where: 'Molten Core' },
        select: { kind: ['raid'], weekdays: ['mon', 'wed'], time: ['20:00'] },
      }),
      ports,
    );
    expect(step1?.type).toBe(InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE);
    const preview1 = dataOf(step1);
    expect(preview1.flags).toBe(MessageFlags.EPHEMERAL);
    expect(preview1.components).toHaveLength(2);
    expect(JSON.stringify(preview1.embeds)).toContain('Mondays and Wednesdays at 8:00 PM');

    // Toggle Open to pugs and pick 4 hours length on preview.
    const toggled = await handleScheduleInteraction(
      click('rook', SCHED_FORM_IDS.access, preview1),
      ports,
    );
    const previewAccess = dataOf(toggled);
    expect(JSON.stringify(previewAccess.embeds)).toContain('Open to pugs');

    const resizedHours = await handleScheduleInteraction(
      selectHours('rook', '4', previewAccess),
      ports,
    );
    const previewHours = dataOf(resizedHours);
    expect(JSON.stringify(previewHours.embeds)).toContain('4 hours');

    // Open stage 2 modal -> 5 fields for raid (Size + Tanks/Healers/Melee/Ranged).
    const stage2Modal = await handleScheduleInteraction(
      click('rook', SCHED_FORM_IDS.next, previewHours),
      ports,
    );
    expect(stage2Modal?.type).toBe(InteractionResponseType.MODAL);
    expect((stage2Modal as { data: { components: unknown[] } }).data.components).toHaveLength(5);

    // Submit stage 2 -> preview at step 2 with Create schedule button.
    const step2 = await handleScheduleInteraction(
      modalSubmit(
        'rook',
        `${SCHED_FORM_IDS.kind}:raid`,
        {
          select: { size: ['40'] },
          text: { tanks: '4', healers: '10', melee: '13', ranged: '13' },
        },
        previewHours,
      ),
      ports,
    );
    const preview2 = dataOf(step2);
    expect(JSON.stringify(preview2.components)).toContain('Create schedule');

    // Click Create schedule -> creates schedule, materializes raids, ticks coordinator.
    const created = await handleScheduleInteraction(
      click('rook', SCHED_FORM_IDS.save, preview2),
      ports,
    );
    expect(dataOf(created).content).toBe(
      "Made **Raid night** (Molten Core, 40-player raid) on Mondays and Wednesdays at 8:00 PM. This week's raids are posting now.",
    );
    expect(ticks).toBe(1);
    const schedules = [...deps.raids.schedules.values()];
    expect(schedules).toHaveLength(1);
    expect(schedules[0]).toMatchObject({
      name: 'Raid night',
      instance: 'Molten Core',
      kind: 'raid',
      access: 'open',
      size: 40,
      durationMinutes: 240,
      roleTargets: { tank: 4, healer: 10, melee: 13, ranged: 13 },
      recurrence: { weekdays: ['mon', 'wed'], time: '20:00' },
    });
    const events = [...deps.raids.events.values()] as RaidEvent[];
    expect(events.length).toBeGreaterThanOrEqual(2);
  });

  it('lists empty and populated schedules for members, and enforces leader tier for mutating subcommands', async () => {
    const empty = await handleScheduleInteraction(slash('pip', 'list'), ports);
    expect(dataOf(empty).content).toBe(NO_SCHEDULES());

    // Raider cannot create, edit, pause, resume, or delete.
    for (const sub of ['create', 'edit', 'delete']) {
      const denied = await handleScheduleInteraction(
        slash('aeryn', sub, sub === 'create' ? {} : { schedule: 's1' }),
        ports,
      );
      expect(dataOf(denied).content).toBe(NEEDS_LEADER_SCHEDULE);
    }

    const s1 = await deps.raids.insertSchedule({
      guildId: GUILD,
      name: 'MC Night',
      instance: 'Molten Core',
      kind: 'raid',
      access: 'guild',
      size: 40,
      recurrence: { weekdays: ['mon'], time: '20:00', timeZone: 'America/New_York' },
      durationMinutes: 180,
      timings: { leadDays: 7, reminderHours: [72, 30], digestHours: 24, lockHours: 2 },
      roleTargets: null,
      lootMethodId: null,
      notes: 'Bring fire resist.',
      configVersion: 1,
    });
    const s2 = await deps.raids.insertSchedule({
      guildId: GUILD,
      name: 'BWL Night',
      instance: 'Blackwing Lair',
      kind: 'raid',
      access: 'guild',
      size: 40,
      recurrence: { weekdays: ['wed'], time: '20:00', timeZone: 'America/New_York' },
      durationMinutes: 180,
      timings: { leadDays: 7, reminderHours: [72, 30], digestHours: 24, lockHours: 2 },
      roleTargets: null,
      lootMethodId: null,
      notes: null,
      configVersion: 1,
    });

    const listed = await handleScheduleInteraction(slash('pip', 'list'), ports);
    const content = dataOf(listed).content ?? '';
    expect(content).toContain('**MC Night**');
    expect(content).toContain('Mondays at 8:00 PM (New York) · next <t:');
    expect(content).toContain('**BWL Night** (Blackwing Lair');

    // Autocomplete lists schedules by name, and returns [] for raiders.
    const autoPorts = {
      discordGuildId: DISCORD_GUILD,
      guildId: GUILD,
      memberByDiscordId: ports.memberByDiscordId,
      schedules: () => deps.raids.listSchedules(GUILD),
    };
    const editAuto = await handleScheduleAutocomplete(autocomplete('rook', 'edit', ''), autoPorts);
    expect(
      (editAuto as { data: { choices: { value: string }[] } }).data.choices.map((c) => c.value),
    ).toEqual([s2.id, s1.id]);
    const raiderAuto = await handleScheduleAutocomplete(
      autocomplete('aeryn', 'edit', ''),
      autoPorts,
    );
    expect((raiderAuto as { data: { choices: unknown[] } }).data.choices).toEqual([]);
  });

  const insertMcNight = (roleTargets: Schedule['roleTargets']) =>
    deps.raids.insertSchedule({
      guildId: GUILD,
      name: 'MC Night',
      instance: 'Molten Core',
      kind: 'raid',
      access: 'guild',
      size: 40,
      recurrence: { weekdays: ['mon'], time: '20:00', timeZone: 'Europe/London' },
      durationMinutes: 180,
      timings: { leadDays: 10, reminderHours: [48], digestHours: 12, lockHours: 3 },
      roleTargets,
      lootMethodId: 'loot-1',
      notes: 'Bring fire resist.',
      configVersion: 1,
    });

  const combined = { dps: 25, healer: 11, tank: 4 };
  const split = { ranged: 12, melee: 13, healer: 11, tank: 4 };

  it.each([
    ['combined DPS in another key order', combined],
    ['split DPS in another key order', split],
    ['no targets on either side', null],
  ] as const)('skips a schedule update for unchanged roles: %s', async (_, targets) => {
    const existing = await insertMcNight(targets);
    const run = vi.spyOn(ports, 'run');
    const opened = await handleScheduleInteraction(
      slash('rook', 'edit', { schedule: existing.id }),
      ports,
    );
    const saved = await handleScheduleInteraction(
      click('rook', SCHED_FORM_IDS.save, dataOf(opened)),
      ports,
    );
    expect(dataOf(saved).content).toBe('No changes to save for **MC Night**.');
    expect(run.mock.calls.map(([, name]) => name)).not.toContain('schedule-update');
  });

  it.each([
    ['one DPS count differs', { ...combined, dps: 24 }, combined],
    ['one ranged count differs', { ...split, ranged: 11 }, split],
    ['targets are added', null, combined],
    ['targets are cleared', combined, null],
  ] as const)('updates schedule roles when %s', async (_, stored, desired) => {
    const existing = await insertMcNight(stored);
    const run = vi.spyOn(ports, 'run');
    const draft = draftFromSchedule('d-rook', { ...existing, roleTargets: desired });
    await handleScheduleInteraction(
      click('rook', SCHED_FORM_IDS.save, schedulePreviewMessage(draft)),
      ports,
    );
    expect(run).toHaveBeenCalledWith(expect.anything(), 'schedule-update', {
      scheduleId: existing.id,
      roleTargets: desired,
    });
  });

  const openEdit = async (id: string) =>
    dataOf(await handleScheduleInteraction(slash('rook', 'edit', { schedule: id }), ports));
  const save = (preview: ReplyData) =>
    handleScheduleInteraction(click('rook', SCHED_FORM_IDS.save, preview), ports);
  const rolesOf = (id: string) => deps.raids.schedules.get(id)?.roleTargets;
  const insertFarm = async () => {
    const res = await ports.run(makeCaller('leader', { guildId: GUILD }), 'schedule-create', {
      name: 'Farm',
      instance: '',
      kind: 'other',
      size: null,
      weekdays: ['mon'],
      time: '20:00',
      timeZone: 'America/New_York',
      roleTargets: { tank: 1, healer: 1, dps: 3 },
    });
    return res.data as Schedule;
  };

  it('refuses a length edit after another save changed the name and DPS', async () => {
    const raid = await insertMcNight({ tank: 4, healer: 10, dps: 20 });
    const opened = await openEdit(raid.id);
    const updated = await ports.run(makeCaller('leader', { guildId: GUILD }), 'schedule-update', {
      scheduleId: raid.id,
      name: 'New name',
      roleTargets: { tank: 4, healer: 10, dps: 26 },
    });
    expect(updated.success).toBe(true);

    const longer = await handleScheduleInteraction(selectHours('rook', '4', opened), ports);
    const run = vi.spyOn(ports, 'run');
    const reply = await save(dataOf(longer));
    expect(dataOf(reply).content).toBe(
      'This schedule changed while the form was open. Nothing was saved. Run `/vintage schedule edit` to open it again.',
    );
    expect(run.mock.calls.map(([, name]) => name)).not.toContain('schedule-update');
    expect(deps.raids.schedules.get(raid.id)).toMatchObject({
      name: 'New name',
      roleTargets: { tank: 4, healer: 10, dps: 26 },
      durationMinutes: 180,
      configVersion: 2,
    });
  });

  it('editing length preserves a saved combined DPS count on a raid and on an open event', async () => {
    const raid = await insertMcNight({ tank: 4, healer: 10, dps: 20 });
    for (const existing of [raid, await insertFarm()]) {
      const longer = await handleScheduleInteraction(
        selectHours('rook', '4', await openEdit(existing.id)),
        ports,
      );
      await save(dataOf(longer));
      expect(deps.raids.schedules.get(existing.id)?.durationMinutes).toBe(240);
      expect(rolesOf(existing.id)).toEqual(existing.roleTargets);
    }
  });

  it.each([
    ['unchanged', '40', '10', { tank: 4, healer: 10, dps: 20 }],
    ['with another healer count', '40', '8', { tank: 4, healer: 8, dps: 28 }],
    ['with another size', '20', '10', { tank: 4, healer: 10, dps: 6 }],
  ])(
    'submitting the comp form %s keeps or refills the saved DPS count',
    async (_, size, healers, want) => {
      const existing = await insertMcNight({ tank: 4, healer: 10, dps: 20 });
      const comp = await handleScheduleInteraction(
        modalSubmit(
          'rook',
          `${SCHED_FORM_IDS.kind}:raid`,
          { select: { size: [size] }, text: { tanks: '4', healers, melee: '', ranged: '' } },
          await openEdit(existing.id),
        ),
        ports,
      );
      await save(dataOf(comp));
      expect(rolesOf(existing.id)).toEqual(want);
    },
  );

  it('keeps the saved DPS count when only the name changes, and drops it with the kind', async () => {
    const existing = await insertMcNight({ tank: 4, healer: 10, dps: 20 });
    const details = async (kind: string) =>
      dataOf(
        await handleScheduleInteraction(
          modalSubmit(
            'rook',
            SCHED_FORM_IDS.details,
            {
              text: { name: 'Renamed', where: 'Molten Core' },
              select: { kind: [kind], weekdays: ['mon'], time: ['20:00'] },
            },
            await openEdit(existing.id),
          ),
          ports,
        ),
      );
    const roles = (preview: ReplyData) =>
      preview.embeds?.[0]?.fields?.find((f) => f.name === 'Roles')?.value;
    expect(roles(await details('dungeon'))).toContain('the usual comp');
    await save(await details('raid'));
    expect(deps.raids.schedules.get(existing.id)?.name).toBe('Renamed');
    expect(rolesOf(existing.id)).toEqual({ tank: 4, healer: 10, dps: 20 });
  });

  it('keeps a DPS count longer than the form fields allow', async () => {
    const farm = await insertFarm();
    const roleTargets = { tank: 1, healer: 1, dps: 100 };
    deps.raids.schedules.set(farm.id, { ...farm, roleTargets });
    const longer = await handleScheduleInteraction(
      selectHours('rook', '4', await openEdit(farm.id)),
      ports,
    );
    await save(dataOf(longer));
    expect(deps.raids.schedules.get(farm.id)?.durationMinutes).toBe(240);
    expect(rolesOf(farm.id)).toEqual(roleTargets);
  });

  it.each([0, 1])(
    'keeps battleground counts (%i tanks) when its comp form is submitted unchanged',
    async (tank) => {
      const existing = await deps.raids.insertSchedule({
        ...(await insertMcNight({ tank, healer: 3, dps: 5 })),
        kind: 'battleground',
        size: 10,
      });
      const comp = await handleScheduleInteraction(
        modalSubmit(
          'rook',
          `${SCHED_FORM_IDS.kind}:battleground`,
          { select: { size: ['10'] }, text: { healers: '3', melee: '', ranged: '' } },
          await openEdit(existing.id),
        ),
        ports,
      );
      expect(dataOf(await save(dataOf(comp))).content).toBe('No changes to save for **MC Night**.');
    },
  );

  it.each(['s1.', 's2.', 's3.'])(
    'says an older %s draft expired and how to open the form again',
    async (tag) => {
      const res = await save({
        embeds: [{ footer: { text: `Only you can see this draft. ${tag}e30` } }],
      });
      expect(dataOf(res).content).toBe(OLD_SCHEDULE_DRAFT());
      expect(OLD_SCHEDULE_DRAFT()).toBe(
        'That draft expired. Run `/vintage schedule create` or `/vintage schedule edit` to open the form again. Nothing was saved.',
      );
    },
  );

  it('opens schedule edit directly at preview step 2, preserves unshown fields, and supports cancel', async () => {
    const existing = await insertMcNight(null);

    // Edit opens straight to step 2 preview with Save schedule.
    const opened = await handleScheduleInteraction(
      slash('rook', 'edit', { schedule: existing.id }),
      ports,
    );
    const preview = dataOf(opened);
    expect(JSON.stringify(preview.components)).toContain('Save schedule');

    // Change only length to 3.5h on preview and save -> unshown fields stay untouched!
    const changedLen = await handleScheduleInteraction(selectHours('rook', '3.5', preview), ports);
    const saved = await handleScheduleInteraction(
      click('rook', SCHED_FORM_IDS.save, dataOf(changedLen)),
      ports,
    );
    expect(dataOf(saved).content).toBe(
      'Saved **MC Night**. Raids already posted keep their old details; change those one at a time on the site.',
    );
    const stored = deps.raids.schedules.get(existing.id) as Schedule;
    expect(stored.durationMinutes).toBe(210);
    expect(stored.recurrence.timeZone).toBe('Europe/London');
    expect(stored.timings).toEqual({
      leadDays: 10,
      reminderHours: [48],
      digestHours: 12,
      lockHours: 3,
    });
    expect(stored.notes).toBe('Bring fire resist.');
    expect(stored.lootMethodId).toBe('loot-1');

    // Cancel clears the preview.
    const cancelled = await handleScheduleInteraction(
      click('rook', SCHED_FORM_IDS.cancel, preview),
      ports,
    );
    expect(dataOf(cancelled).content).toBe(SCHEDULE_CANCELLED);
  });

  it('deletes a schedule by Discord ask/confirm, cancelling its upcoming raids', async () => {
    const existing = await deps.raids.insertSchedule({
      guildId: GUILD,
      name: 'MC Night',
      instance: 'Molten Core',
      kind: 'raid',
      access: 'guild',
      size: 40,
      recurrence: { weekdays: ['mon'], time: '20:00', timeZone: 'America/New_York' },
      durationMinutes: 180,
      timings: { leadDays: 7, reminderHours: [72, 30], digestHours: 24, lockHours: 2 },
      roleTargets: null,
      lootMethodId: null,
      notes: null,
      configVersion: 1,
    });
    const { created } = (
      await ports.run(makeCaller('leader'), 'schedule-materialize', { scheduleId: existing.id })
    ).data as { created: RaidEvent[] };
    // Raids are made 90 days out; Discord sees only the one inside its 7 days, as before.
    const seen = created.filter((e) => onDiscord(e, existing.timings, NOW));
    expect(seen).toHaveLength(1);
    expect(created.length).toBeGreaterThan(seen.length);
    const unseen = created.slice(1);
    const day = (e: RaidEvent) => `<t:${e.startsAt / 1000}:D>`;
    const later = `${unseen.length} later nights not on Discord yet will be removed, from ${day(unseen[0]!)} to ${day(unseen.at(-1)!)}.`;

    const asked = await handleScheduleInteraction(
      slash('rook', 'delete', { schedule: existing.id }),
      ports,
    );
    expect(dataOf(asked).content).toContain(
      `This cancels **MC Night** on ${when(seen[0]!.startsAt)}. ${later} You can’t undo this.`,
    );

    const confirmed = await handleScheduleInteraction(
      click('rook', `${SCHED_FORM_IDS.deleteConfirm}:${existing.id}`, dataOf(asked)),
      ports,
    );
    expect(dataOf(confirmed).content).toBe('Deleted **MC Night**.');
    expect(deps.raids.schedules.has(existing.id)).toBe(false);
    for (const event of created) {
      expect(deps.raids.events.get(event.id)?.status).toBe(
        seen.includes(event) ? 'cancelled' : undefined,
      );
    }
    expect(ticks).toBe(1);
  });

  it('names the first five raids a delete cancels, and counts the rest', async () => {
    const existing = await deps.raids.insertSchedule({
      guildId: GUILD,
      name: 'MC Night',
      instance: 'Molten Core',
      kind: 'raid',
      access: 'guild',
      size: 40,
      recurrence: { weekdays: ['mon', 'wed', 'fri'], time: '20:00', timeZone: 'America/New_York' },
      durationMinutes: 180,
      timings: { leadDays: 14, reminderHours: [72, 30], digestHours: 24, lockHours: 2 },
      roleTargets: null,
      lootMethodId: null,
      notes: null,
      configVersion: 1,
    });
    const { created } = (
      await ports.run(makeCaller('leader'), 'schedule-materialize', { scheduleId: existing.id })
    ).data as { created: RaidEvent[] };
    const seen = created.filter((e) => onDiscord(e, existing.timings, NOW));
    expect(seen).toHaveLength(6);

    const asked = await handleScheduleInteraction(
      slash('rook', 'delete', { schedule: existing.id }),
      ports,
    );
    const lines = dataOf(asked).content?.split('\n') ?? [];
    expect(lines[0]).toContain('This cancels 6 upcoming raids.');
    expect(lines.slice(1, 7)).toEqual([
      ...seen.slice(0, 5).map((e) => `• **MC Night** on ${when(e.startsAt)}`),
      '• and 1 more',
    ]);
    expect(lines[7]).toMatch(/^ ?\d+ later nights not on Discord yet will be removed, from /);
  });

  it('also deletes past raids and their signups when delete_past_raids is set', async () => {
    const existing = await deps.raids.insertSchedule({
      guildId: GUILD,
      name: 'MC Night',
      instance: 'Molten Core',
      kind: 'raid',
      access: 'guild',
      size: 40,
      recurrence: { weekdays: ['mon'], time: '20:00', timeZone: 'America/New_York' },
      durationMinutes: 180,
      timings: { leadDays: 7, reminderHours: [72, 30], digestHours: 24, lockHours: 2 },
      roleTargets: null,
      lootMethodId: null,
      notes: null,
      configVersion: 1,
    });
    const past = await deps.raids.insertEvent({
      guildId: GUILD,
      scheduleId: existing.id,
      name: 'MC Night',
      instance: 'Molten Core',
      kind: 'raid',
      access: 'guild',
      size: 40,
      startsAt: NOW - 7 * 24 * 3_600_000,
      durationMinutes: 180,
      status: 'completed',
      roleTargets: null,
      lootMethodId: null,
      notes: null,
      rosterApprovedAt: null,
      rosterApprovedBy: null,
      configVersion: 1,
    });
    await deps.raids.insertSignup({
      guildId: GUILD,
      eventId: past.id,
      memberId: 'aeryn',
      characterId: 'c1',
      characterName: 'Aeryn',
      class: 'warrior',
      spec: 'protection',
      role: 'tank',
      alsoRoles: [],
      status: 'accepted',
      lateMinutes: null,
      note: null,
      signedUpAt: NOW - 7 * 24 * 3_600_000,
      updatedAt: NOW - 7 * 24 * 3_600_000,
      updatedBy: null,
      roster: 'pending',
      group: null,
      queued: false,
      promotedAt: null,
    });
    const { created } = (
      await ports.run(makeCaller('leader'), 'schedule-materialize', { scheduleId: existing.id })
    ).data as { created: RaidEvent[] };
    expect(created.length).toBeGreaterThanOrEqual(1);

    const asked = await handleScheduleInteraction(
      slash('rook', 'delete', { schedule: existing.id, delete_past_raids: true }),
      ports,
    );
    expect(dataOf(asked).content).toContain('1 past raid will be deleted too, signups and all');

    const confirmed = await handleScheduleInteraction(
      click('rook', `${SCHED_FORM_IDS.deleteConfirm}:${existing.id}:1`, dataOf(asked)),
      ports,
    );
    expect(dataOf(confirmed).content).toBe('Deleted **MC Night** and 1 past raid.');
    expect(deps.raids.schedules.has(existing.id)).toBe(false);
    expect(deps.raids.events.has(past.id)).toBe(false);
    expect([...deps.raids.signups.values()].some((s) => s.eventId === past.id)).toBe(false);
  });

  it("says a deleted schedule's gone, and keeping it on a not-found target", async () => {
    const stranger = await handleScheduleInteraction(
      slash('rook', 'delete', { schedule: 'missing' }),
      ports,
    );
    expect(dataOf(stranger).content).toBe(NOT_FOUND());
  });

  it('picks and updates difficulty and keystone level on retail schedule forms', async () => {
    const prev = process.env.VINTAGE_GAME_FLAVOR;
    process.env.VINTAGE_GAME_FLAVOR = 'retail';
    deps.gameFlavor = 'retail';
    try {
      const p1 = await handleScheduleInteraction(
        modalSubmit('rook', SCHED_FORM_IDS.details, {
          text: { name: 'Mythic Fri', where: 'The Voidspire' },
          select: { kind: ['raid'], weekdays: ['fri'], time: ['19:00'] },
        }),
        ports,
      );
      const pDiff = await handleScheduleInteraction(
        {
          ...base('rook'),
          type: InteractionType.MESSAGE_COMPONENT,
          data: { custom_id: SCHED_FORM_IDS.difficulty, component_type: 3, values: ['mythic'] },
          message: { id: 'm1', embeds: dataOf(p1).embeds },
        },
        ports,
      );
      expect(dataOf(pDiff).embeds?.[0]?.fields?.find((f) => f.name === 'Difficulty')?.value).toBe(
        'Mythic',
      );
      const p2 = await handleScheduleInteraction(
        modalSubmit(
          'rook',
          `${SCHED_FORM_IDS.kind}:raid`,
          { text: { tanks: '2', healers: '4', melee: '', ranged: '' } },
          dataOf(pDiff),
        ),
        ports,
      );
      const created = await handleScheduleInteraction(
        click('rook', SCHED_FORM_IDS.save, dataOf(p2)),
        ports,
      );
      expect(dataOf(created).content).toContain('The Voidspire (Mythic)');
      const [sched] = [...deps.raids.schedules.values()];
      expect(sched).toMatchObject({ kind: 'raid', size: 20, difficulty: 'mythic' });

      // Edit schedule: clear difficulty to none and save.
      const edit = await handleScheduleInteraction(
        slash('rook', 'edit', { schedule: sched!.id }),
        ports,
      );
      const cleared = await handleScheduleInteraction(
        {
          ...base('rook'),
          type: InteractionType.MESSAGE_COMPONENT,
          data: { custom_id: SCHED_FORM_IDS.difficulty, component_type: 3, values: ['none'] },
          message: { id: 'm2', embeds: dataOf(edit).embeds },
        },
        ports,
      );
      const saved = await handleScheduleInteraction(
        click('rook', SCHED_FORM_IDS.save, dataOf(cleared)),
        ports,
      );
      expect(dataOf(saved).content).toContain('Saved **Mythic Fri**');
      expect((await deps.raids.getSchedule(GUILD, sched!.id))?.difficulty).toBeNull();

      // Create a Mythic+ schedule with keystone level +12.
      const kp1 = await handleScheduleInteraction(
        modalSubmit('rook', SCHED_FORM_IDS.details, {
          text: { name: 'Weekly Keys', where: 'Sample Halls' },
          select: { kind: ['mythic-plus'], weekdays: ['thu'], time: ['20:00'] },
        }),
        ports,
      );
      const kp2 = await handleScheduleInteraction(
        modalSubmit(
          'rook',
          `${SCHED_FORM_IDS.kind}:mythic-plus`,
          { text: { keystone: '12', tanks: '1', healers: '1', melee: '', ranged: '' } },
          dataOf(kp1),
        ),
        ports,
      );
      const kCreated = await handleScheduleInteraction(
        click('rook', SCHED_FORM_IDS.save, dataOf(kp2)),
        ports,
      );
      expect(dataOf(kCreated).content).toContain('Sample Halls +12');
      const kSched = [...deps.raids.schedules.values()].find((s) => s.kind === 'mythic-plus');
      expect(kSched).toMatchObject({ kind: 'mythic-plus', size: 5, keystoneLevel: 12 });

      // Switching a 25-player Heroic draft (untouched counts) to Mythic and editing comp prefills Mythic's 2/4 defaults.
      const p25 = await handleScheduleInteraction(
        modalSubmit(
          'rook',
          `${SCHED_FORM_IDS.kind}:raid`,
          { select: { size: ['25'] }, text: { tanks: '2', healers: '4', melee: '', ranged: '' } },
          dataOf(p1),
        ),
        ports,
      );
      const p25Mythic = await handleScheduleInteraction(
        {
          ...base('rook'),
          type: InteractionType.MESSAGE_COMPONENT,
          data: { custom_id: SCHED_FORM_IDS.difficulty, component_type: 3, values: ['mythic'] },
          message: { id: 'm3', embeds: dataOf(p25).embeds },
        },
        ports,
      );
      const s2Mythic = await handleScheduleInteraction(
        click('rook', SCHED_FORM_IDS.editKind, dataOf(p25Mythic)),
        ports,
      );
      const s2Fields = (dataOf(s2Mythic).components ?? []) as {
        component: { custom_id: string; value?: string };
      }[];
      expect(s2Fields.find((f) => f.component.custom_id === 'tanks')?.component.value).toBe('2');
      expect(s2Fields.find((f) => f.component.custom_id === 'healers')?.component.value).toBe('4');

      // Older s1. drafts ask to start again cleanly without saving.
      const oldDraft = await handleScheduleInteraction(
        click('rook', SCHED_FORM_IDS.save, {
          embeds: [{ footer: { text: 'Only you can see this draft. s1.e30' } }],
        }),
        ports,
      );
      expect(dataOf(oldDraft).content).toBe(OLD_SCHEDULE_DRAFT());
    } finally {
      if (prev === undefined) delete process.env.VINTAGE_GAME_FLAVOR;
      else process.env.VINTAGE_GAME_FLAVOR = prev;
      delete deps.gameFlavor;
    }
  });
});
