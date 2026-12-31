import { type CoordinatorDeps, coordinatorCommands, runTick } from '@vintage/coordinator/commands';
import {
  createFakeDiscord,
  createFakePolls,
  createFakeRaids,
  createMemoryCoordinatorDeps,
  createMemoryCoordinatorStore,
  messageText,
  tickStore,
} from '@vintage/coordinator/testing';
import { createMemoryIdentityStore } from '@vintage/identity/testing';
import { createMemoryLootStore } from '@vintage/loot/testing';
import { LAUNCH_RAIDS } from '@vintage/progress/contract';
import { createMemoryProgressStore } from '@vintage/progress/testing';
import { DEFAULT_TIMINGS } from '@vintage/raids/contract';
import { createMemoryRaidsStore } from '@vintage/raids/testing';
import { fixedClock, makeCaller, testRegistry } from '@vintage/testing';
import { describe, expect, it } from 'vitest';
import { cameAndStoodBy, createTickSource } from '../src/tick-source';

describe('the summary post’s attendance', () => {
  it('lists who stood by apart from who came, both credited', () => {
    expect(
      cameAndStoodBy([
        { name: 'Aeryn' },
        { name: 'Cade', stoodBy: true },
        { name: 'Doran-Stonemaul', stoodBy: false },
      ]),
    ).toEqual({ attended: ['Aeryn', 'Doran-Stonemaul'], stoodBy: ['Cade'] });
  });

  it('deduplicates players who appear across multiple sub-raid records', () => {
    expect(
      cameAndStoodBy([
        { name: 'Aeryn' },
        { name: 'Aeryn', stoodBy: true },
        { name: 'Cade', stoodBy: true },
        { name: 'Cade', stoodBy: true },
      ]),
    ).toEqual({ attended: ['Aeryn'], stoodBy: ['Cade'] });
  });
});

async function warmCoordinator() {
  const calls: string[] = [];
  function counted<T extends object>(store: T): T {
    return new Proxy(store, {
      get(target, key) {
        const value = Reflect.get(target, key);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          calls.push(String(key));
          return value.apply(target, args);
        };
      },
    });
  }
  const guildId = 'test';
  const now = Date.UTC(2026, 10, 2);
  const minute = 60_000;
  const raids = counted(createMemoryRaidsStore());
  const coordinator = counted(createMemoryCoordinatorStore());
  await coordinator.setConfig(guildId, { signupChannelId: 'signup', dmReminders: false }, now);
  const base = {
    guildId,
    name: 'Raid',
    instance: 'Core',
    kind: 'raid',
    access: 'guild',
    size: 20,
    durationMinutes: 120,
    roleTargets: null,
    lootMethodId: null,
    notes: null,
    configVersion: 1,
  } as const;
  const event = { ...base, rosterApprovedAt: null, rosterApprovedBy: null };
  const record = {
    guildId,
    exporter: 'Ana',
    exportKey: 'first',
    exportedAt: now - minute,
    addonVersion: '1',
    snapshots: 1,
    attended: 0,
    drops: 0,
    recordedAt: now - minute,
    recordedBy: 'ana',
    bosses: null,
  };
  let eventId = '';
  for (let i = 0; i < 2; i++) {
    const schedule = await raids.insertSchedule({
      ...base,
      timings: DEFAULT_TIMINGS,
      recurrence: { weekdays: ['wed'], time: '18:00', timeZone: 'UTC' },
    });
    for (let day = 2; day <= 5; day++) {
      await raids.insertEvent({
        ...event,
        scheduleId: schedule.id,
        startsAt: now + day * 86_400_000,
        status: 'open',
      });
    }
    const done = await raids.insertEvent({
      ...event,
      scheduleId: schedule.id,
      startsAt: now - (i + 1) * 86_400_000,
      status: 'completed',
    });
    eventId = done.id;
    await raids.putRecord({ ...record, eventId }, []);
  }
  const source = createTickSource({
    raids,
    coordinator,
    identity: counted(createMemoryIdentityStore()),
    loot: counted(createMemoryLootStore()),
  });
  const ports = {
    source,
    store: tickStore(coordinator),
    raids: createFakeRaids(),
    polls: createFakePolls(),
    discord: createFakeDiscord(),
  };
  const warm = await runTick(ports, guildId, now);
  expect(
    warm.outcomes.filter((o) => o.rule === 'raid-summary' && o.status === 'sent'),
  ).toHaveLength(2);
  calls.length = 0;
  return { calls, source, ports, guildId, now, minute, raids, record, eventId };
}

it('reads just one raid for scoped status and keeps all eight without an event id', async () => {
  const { calls, source, guildId, now, minute } = await warmCoordinator();
  const registry = testRegistry<CoordinatorDeps>(
    [...coordinatorCommands],
    fixedClock(now + 5 * minute),
  );
  const deps = {
    ...createMemoryCoordinatorDeps(() => ({ guildId, events: [], members: [] })),
    tickSource: source,
  };
  const status = (input: unknown) =>
    registry.execute(
      { name: 'coordinator-status', input, caller: makeCaller('leader', { guildId }) },
      deps,
    );
  // Compare the optimized path with the same command over a full tick.
  const full = await registry.execute(
    { name: 'coordinator-status', input: {}, caller: makeCaller('leader', { guildId }) },
    { ...deps, tickSource: { load: (g, at) => source.load(g, at) } },
  );
  expect(calls).toHaveLength(19);
  calls.length = 0;
  const all = await status({});
  expect(all.data).toEqual(full.data);
  expect(calls).toHaveLength(15);
  const { upcoming, config } = all.data as { upcoming: { eventId: string }[]; config: unknown };
  expect(upcoming).toHaveLength(8);
  calls.length = 0;
  const selected = await status({ eventId: upcoming[3]!.eventId });
  expect(selected.data).toEqual({ config, upcoming: [upcoming[3]] });
  expect(calls).toHaveLength(8);
  expect(calls.filter((name) => name === 'listSignups')).toHaveLength(1);
  expect((await status({ eventId: 'missing' })).data).toEqual({ config, upcoming: [] });
});

it('uses 20 store calls on an idle tick and edits a corrected summary', async () => {
  const { calls, source, ports, guildId, now, minute, raids, record, eventId } =
    await warmCoordinator();
  const idle = await runTick(ports, guildId, now + 5 * minute);
  expect(idle.outcomes).toEqual([]);
  expect(calls).toHaveLength(20);
  expect(calls.filter((name) => name === 'getConfig')).toHaveLength(1);
  expect(calls.filter((name) => name === 'listEvents')).toHaveLength(2);
  expect(calls.filter((name) => name === 'listSchedules')).toHaveLength(1);
  expect(calls.filter((name) => name === 'listRecords')).toHaveLength(2);
  expect(calls).not.toContain('getSchedule');
  expect(calls).not.toContain('listAttendance');
  expect(calls).not.toContain('listDrops');
  const state = await source.load(guildId, now + 5 * minute);
  expect(state.completed).toHaveLength(2);
  expect(state.recorded).toHaveLength(0);

  // The export began before the posting tick but committed after its state read.
  await raids.putRecord(
    { ...record, eventId, exportKey: 'overlap', exporter: 'Cy', recordedAt: now - 1 },
    [],
  );
  expect((await runTick(ports, guildId, now + 6 * minute)).outcomes).toMatchObject([
    { eventId, rule: 'summary-update', status: 'edited' },
  ]);

  await raids.putRecord(
    { ...record, eventId, exportKey: 'replacement', exporter: 'Bo', recordedAt: now + 6 * minute },
    [],
  );
  expect((await runTick(ports, guildId, now + 10 * minute)).outcomes).toMatchObject([
    { eventId, rule: 'summary-update', status: 'edited' },
  ]);
});

it('loads completed split raids whose exports are recorded per subRaid and edits when later sub-raids arrive (#633)', async () => {
  const guildId = 'test';
  const now = Date.UTC(2026, 10, 2);
  const minute = 60_000;
  const raids = createMemoryRaidsStore();
  const coordinator = createMemoryCoordinatorStore();
  await coordinator.setConfig(guildId, { signupChannelId: 'signup', dmReminders: false }, now);

  const split = await raids.insertEvent({
    guildId,
    scheduleId: null,
    name: 'Barrow nights',
    instance: 'Barrow Deeps',
    kind: 'raid',
    access: 'guild',
    size: 20,
    subRaidCount: 2,
    startsAt: now - 4 * 60 * minute,
    durationMinutes: 180,
    status: 'completed',
    roleTargets: null,
    lootMethodId: null,
    notes: null,
    rosterApprovedAt: null,
    rosterApprovedBy: null,
    configVersion: 1,
  });

  await raids.putRecord(
    {
      guildId,
      eventId: split.id,
      subRaid: 1,
      exporter: 'Aeryn',
      exportKey: 'Aeryn@1',
      exportedAt: now - 60 * minute,
      addonVersion: '0.2.0',
      snapshots: 2,
      attended: 1,
      drops: 0,
      recordedAt: now - 30 * minute,
      recordedBy: 'officer-1',
      bosses: {
        killed: 6,
        total: 8,
        wipes: 4,
        firstPullAt: now - 3 * 60 * minute,
        lastEndAt: now - 60 * minute,
      },
    },
    [
      {
        name: 'Aeryn',
        class: 'paladin',
        characterId: null,
        memberId: null,
        snapshots: 2,
        labels: ['start', 'end'],
        firstSeenAt: now - 3 * 60 * minute,
        lastSeenAt: now - 60 * minute,
        subRaid: 1,
      },
    ],
  );

  const discord = createFakeDiscord();
  const source = createTickSource({
    raids,
    coordinator,
    identity: createMemoryIdentityStore(),
    loot: createMemoryLootStore(),
  });
  const ports = {
    source,
    store: tickStore(coordinator),
    raids: createFakeRaids(),
    polls: createFakePolls(),
    discord,
  };

  const state1 = await source.load(guildId, now);
  expect(state1.recorded).toHaveLength(1);
  expect(state1.recorded![0]!.records).toHaveLength(1);

  const posted = await runTick(ports, guildId, now);
  expect(posted.outcomes).toMatchObject([
    { eventId: split.id, rule: 'raid-summary', status: 'sent' },
  ]);
  expect(messageText(discord.sent[0]!.message)).toContain('Raid 1 of 2');
  expect(messageText(discord.sent[0]!.message)).toContain('from Aeryn’s export');

  // Recording sub-raid 2 later must not be skipped by sub-raid 1's earlier recordedAt; it edits in place.
  await raids.putRecord(
    {
      guildId,
      eventId: split.id,
      subRaid: 2,
      exporter: 'Bramble',
      exportKey: 'Bramble@1',
      exportedAt: now + 5 * minute,
      addonVersion: '0.2.0',
      snapshots: 2,
      attended: 1,
      drops: 0,
      recordedAt: now + 5 * minute,
      recordedBy: 'officer-2',
      bosses: {
        killed: 8,
        total: 8,
        wipes: 1,
        firstPullAt: now - 3 * 60 * minute,
        lastEndAt: now - 90 * minute,
      },
    },
    [
      {
        name: 'Bramble',
        class: 'warrior',
        characterId: null,
        memberId: null,
        snapshots: 2,
        labels: ['start', 'end'],
        firstSeenAt: now - 3 * 60 * minute,
        lastSeenAt: now - 90 * minute,
        subRaid: 2,
      },
    ],
  );

  const state2 = await source.load(guildId, now + 10 * minute);
  expect(state2.recorded).toHaveLength(1);
  expect(state2.recorded![0]!.records).toHaveLength(2);

  const edited = await runTick(ports, guildId, now + 10 * minute);
  expect(edited.outcomes).toMatchObject([
    { eventId: split.id, rule: 'summary-update', status: 'edited' },
  ]);
  const edits = discord.sent.filter((m) => m.kind === 'edit');
  expect(edits).toHaveLength(1);
  expect(messageText(edits[0]!.message)).toContain('Raid 1 of 2');
  expect(messageText(edits[0]!.message)).toContain('from Aeryn’s export');
  expect(messageText(edits[0]!.message)).toContain('Raid 2 of 2');
  expect(messageText(edits[0]!.message)).toContain('from Bramble’s export');
});

it('reads a week’s recap from raids, loot, and progress', async () => {
  const guildId = 'vintage';
  const start = Date.UTC(2026, 11, 30, 1);
  const loot = createMemoryLootStore();
  const progress = createMemoryProgressStore();
  const kill = (bossId: string, killedAt: number) =>
    progress.insertKill({
      guildId,
      raidId: 'hyjal-summit',
      bossId,
      killedAt,
      loot: [],
      note: null,
      recordedBy: 'm',
      recordedAt: killedAt,
    });
  const [first, second] = LAUNCH_RAIDS.find((r) => r.id === 'hyjal-summit')!.bosses;
  await kill(first!.id, start - 14 * 86_400_000);
  await kill(first!.id, start + 60_000);
  await kill(second!.id, start + 120_000);
  await loot.saveGargulAwards(guildId, [
    {
      guildId,
      ref: 'a',
      awardedAt: start + 180_000,
      awardedBy: null,
      itemId: 1,
      itemName: 'Band of Dusk',
      winner: 'Oswyn Vale',
      rollType: 'bis',
      exported: null,
      rolls: [],
      removed: false,
      changes: [],
      recordedAt: start,
    },
  ]);
  const source = createTickSource({
    raids: createMemoryRaidsStore(),
    coordinator: createMemoryCoordinatorStore(),
    identity: createMemoryIdentityStore(),
    loot,
    recap: { people: { listCharacters: async () => [] }, progress },
  });
  const data = await source.recap?.(
    guildId,
    { from: start - 86_400_000, to: start + 86_400_000 },
    start + 86_400_000,
  );
  expect(data).toMatchObject({
    raids: [],
    bis: [{ winner: 'Oswyn Vale', ono: false, itemName: 'Band of Dusk', iconUrl: null }],
    firstKills: [
      { raid: 'Hyjal Summit', bossId: second!.id, boss: second!.name, killedAt: start + 120_000 },
    ],
    hasGroups: false,
  });
});
