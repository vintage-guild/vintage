import { type CoordinatorDeps, coordinatorCommands, runTick } from '@vintage/coordinator/commands';
import {
  createFakeDiscord,
  createFakePolls,
  createFakeRaids,
  createMemoryCoordinatorDeps,
  createMemoryCoordinatorStore,
  tickStore,
} from '@vintage/coordinator/testing';
import { createMemoryIdentityStore } from '@vintage/identity/testing';
import { createMemoryLootStore } from '@vintage/loot/testing';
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
  expect(calls.filter((name) => name === 'getRecord')).toHaveLength(2);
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
