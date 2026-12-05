import { type Caller, createGuildRegistry } from '@vintage/guild-kit';
import { describe, expect, it } from 'vitest';
import { raidsCommands } from '../src/commands';
import { RAID_TYPES_MAX } from '../src/commands/raid-type';
import {
  BUILT_IN_RAID_TYPES,
  findRaidType,
  mergeRaidTypes,
  type RaidType,
  type RaidTypeRecord,
  raidTypeKey,
} from '../src/contract';
import { createMemoryRaidsDeps } from '../src/testing';

const NOW = Date.UTC(2026, 11, 3, 21, 0);

const caller = (tier: Caller['tier'], memberId = 'm-leader', guildId = 'vintage'): Caller => ({
  surface: 'mcp',
  guildId,
  tier,
  memberId,
});

function setup() {
  const deps = createMemoryRaidsDeps();
  const registry = createGuildRegistry({
    commands: raidsCommands,
    confirmSecret: 'test-secret',
    now: () => NOW,
  });
  const run = (name: string, input: unknown, who: Caller = caller('leader')) =>
    registry.execute({ name, input, caller: who }, deps);
  return { deps, run };
}

const record = (over: Partial<RaidTypeRecord>): RaidTypeRecord => ({
  id: 'rt_1',
  guildId: 'vintage',
  name: 'Zul’Gurub',
  size: 20,
  bosses: 10,
  createdBy: 'm-leader',
  createdAt: NOW,
  ...over,
});

describe('raid types (pure)', () => {
  it('builds the launch raids in, with their seats and boss counts', () => {
    expect(BUILT_IN_RAID_TYPES.map((t) => [t.id, t.size, t.builtIn])).toEqual([
      ['barrow-deeps', 10, true],
      ['hyjal-summit', 20, true],
      ['onyxias-lair', 40, true],
    ]);
    const ony = BUILT_IN_RAID_TYPES.find((t) => t.id === 'onyxias-lair');
    expect(ony?.bosses).toBe(1);
    for (const t of BUILT_IN_RAID_TYPES) expect(t.bosses).toBeGreaterThan(0);
  });

  it('lists built-ins first, then the guild’s by seats and name, hiding name clashes', () => {
    const merged = mergeRaidTypes([
      record({ id: 'a', name: 'Molten Core', size: 40 }),
      record({ id: 'b', name: 'Zul’Gurub', size: 20 }),
      record({ id: 'c', name: '  onyxia’s   LAIR ', size: 10 }),
      record({ id: 'd', name: 'Blackwing Lair', size: 40 }),
    ]);
    expect(merged.map((t: RaidType) => t.name)).toEqual([
      'Barrow Deeps',
      'Hyjal Summit',
      "Onyxia's Lair",
      'Zul’Gurub',
      'Blackwing Lair',
      'Molten Core',
    ]);
    expect(merged.filter((t) => !t.builtIn).map((t) => t.id)).toEqual(['b', 'd', 'a']);
  });

  it('matches names ignoring case, spacing, and curly apostrophes', () => {
    expect(raidTypeKey('  Hyjal   summit ')).toBe('hyjal summit');
    expect(findRaidType(BUILT_IN_RAID_TYPES, 'ONYXIA’S LAIR')?.id).toBe('onyxias-lair');
    expect(findRaidType(BUILT_IN_RAID_TYPES, 'HYJAL SUMMIT')?.id).toBe('hyjal-summit');
    expect(findRaidType(BUILT_IN_RAID_TYPES, 'Naxxramas')).toBeNull();
  });
});

describe('raid-type-list', () => {
  it('shows members the built-ins and the sizes a raid type may have', async () => {
    const { run } = setup();
    const res = await run('raid-type-list', {}, caller('member', 'm-member'));
    expect(res.success).toBe(true);
    const data = res.data as { types: RaidType[]; sizes: number[] };
    expect(data.types).toEqual(BUILT_IN_RAID_TYPES);
    expect(data.sizes).toEqual([10, 20, 40]);
  });

  it('is hidden from the public', async () => {
    const { run } = setup();
    const res = await run('raid-type-list', {}, caller('public', 'm-friend'));
    expect(res.error?.code).toBe('COMMAND_NOT_FOUND');
  });

  it('only shows the caller’s guild’s raid types', async () => {
    const { deps, run } = setup();
    await deps.raids.insertRaidType({ ...record({}), guildId: 'other' });
    const res = await run('raid-type-list', {});
    expect((res.data as { types: RaidType[] }).types).toEqual(BUILT_IN_RAID_TYPES);
  });
});

describe('raid-type-add', () => {
  it('adds a raid type with tidied spacing, and lists it after the built-ins', async () => {
    const { deps, run } = setup();
    const res = await run('raid-type-add', { name: '  Molten   Core ', size: 40, bosses: 10 });
    expect(res.success).toBe(true);
    expect(res.data).toMatchObject({ name: 'Molten Core', size: 40, bosses: 10, builtIn: false });
    const [stored] = await deps.raids.listRaidTypes('vintage');
    expect(stored).toMatchObject({
      guildId: 'vintage',
      name: 'Molten Core',
      createdBy: 'm-leader',
      createdAt: NOW,
    });

    const list = await run('raid-type-list', {});
    const names = (list.data as { types: RaidType[] }).types.map((t) => t.name);
    expect(names.at(-1)).toBe('Molten Core');
  });

  it('lets officers add too, but not raiders', async () => {
    const { run } = setup();
    const officer = await run(
      'raid-type-add',
      { name: 'Molten Core', size: 40, bosses: 10 },
      caller('officer', 'm-officer'),
    );
    expect(officer.success).toBe(true);
    const raider = await run(
      'raid-type-add',
      { name: 'Blackwing Lair', size: 40, bosses: 8 },
      caller('raider', 'm-raider'),
    );
    expect(raider.error?.code).toBe('COMMAND_NOT_FOUND');
  });

  it('refuses sizes other than 10, 20, and 40', async () => {
    const { deps, run } = setup();
    const res = await run('raid-type-add', { name: 'Twenty-five', size: 25, bosses: 4 });
    expect(res.error?.code).toBe('SIZE_NOT_ALLOWED');
    expect(await deps.raids.listRaidTypes('vintage')).toEqual([]);
  });

  it('refuses a name that is already a raid type, built in or added', async () => {
    const { run } = setup();
    const builtIn = await run('raid-type-add', { name: 'onyxia’s lair', size: 40, bosses: 1 });
    expect(builtIn.error?.code).toBe('RAID_TYPE_EXISTS');
    await run('raid-type-add', { name: 'Molten Core', size: 40, bosses: 10 });
    const again = await run('raid-type-add', { name: 'MOLTEN CORE', size: 20, bosses: 10 });
    expect(again.error?.code).toBe('RAID_TYPE_EXISTS');
  });

  it('refuses blank names, zero bosses, and too many bosses', async () => {
    const { run } = setup();
    for (const input of [
      { name: '   ', size: 10, bosses: 3 },
      { name: 'Karazhan', size: 10, bosses: 0 },
      { name: 'Karazhan', size: 10, bosses: 31 },
      { name: 'Karazhan', size: 10, bosses: 2.5 },
    ]) {
      expect((await run('raid-type-add', input)).error?.code).toBe('VALIDATION_ERROR');
    }
  });

  it('stops at the guild limit', async () => {
    const { deps, run } = setup();
    for (let i = 0; i < RAID_TYPES_MAX; i++) {
      await deps.raids.insertRaidType({ ...record({}), name: `Raid ${i}` });
    }
    const res = await run('raid-type-add', { name: 'One more', size: 10, bosses: 1 });
    expect(res.error?.code).toBe('RAID_TYPE_LIMIT');
  });
});
