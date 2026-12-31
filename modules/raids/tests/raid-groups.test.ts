import { type Caller, createGuildRegistry } from '@vintage/guild-kit';
import { describe, expect, it } from 'vitest';
import { raidsCommands } from '../src/commands';
import { RAID_GROUPS_MAX } from '../src/commands/raid-group';
import { type GroupedRun, groupRuns, type RaidGroup } from '../src/contract';
import { createMemoryRaidsDeps } from '../src/testing';

const NOW = Date.UTC(2026, 11, 30, 21, 0);

const group = (id: string, over: Partial<RaidGroup> = {}): RaidGroup => ({
  id,
  guildId: 'vintage',
  name: id,
  ono: false,
  scheduleIds: ['tue'],
  coreMemberIds: [],
  createdBy: 'm-officer',
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});

const main = group('main');
const one = group('one', { coreMemberIds: ['tank1', 'heal1', 'heal2'] });
const two = group('two', { coreMemberIds: ['tank2', 'heal3', 'heal4'] });
const ono = group('ono', { scheduleIds: ['sat'], ono: true });

const half = (subRaid: number, ...memberIds: string[]): GroupedRun => ({ subRaid, memberIds });
const names = (
  runs: GroupedRun[],
  groups: RaidGroup[],
  event: Parameters<typeof groupRuns>[0] = { scheduleId: 'tue' },
) => groupRuns(event, runs, groups).map((r) => r.group?.id ?? null);

describe('groupRuns', () => {
  it('gives each half to the group whose tanks and healers were in it', () => {
    const runs = [
      half(1, 'tank2', 'heal3', 'heal4', 'dps1', 'dps2'),
      half(2, 'tank1', 'heal1', 'heal2', 'dps3', 'dps4'),
    ];
    expect(names(runs, [main, one, two])).toEqual(['two', 'one']);
  });

  it('settles a half with one core person swapped, and gives the other group what is left', () => {
    const runs = [half(1, 'tank1', 'heal1', 'heal3'), half(2, 'tank2', 'heal4', 'heal2')];
    expect(names(runs, [main, one, two])).toEqual(['one', 'two']);
    // Group 2's core is out: only Group 1 can be told apart.
    expect(names([half(1, 'tank1', 'heal1'), half(2, 'dps1')], [main, one, two])).toEqual([
      'one',
      null,
    ]);
  });

  it('leaves a tie for an officer, and takes their pick', () => {
    const runs = [half(1, 'tank1', 'tank2'), half(2, 'heal1', 'heal3')];
    expect(names(runs, [main, one, two])).toEqual([null, null]);
    expect(
      names(runs, [main, one, two], {
        scheduleId: 'tue',
        raidGroupPicks: [{ subRaid: 1, groupId: 'two' }],
      }),
    ).toEqual(['two', 'one']);
  });

  it('gives a whole raid to the group that is everyone, even with a core there', () => {
    const runs = [{ subRaid: null, memberIds: ['tank1', 'heal1', 'heal2'] }];
    expect(names(runs, [main, one, two])).toEqual(['main']);
    // A joint raid before the split, in the same night.
    expect(names([...runs, half(1, 'tank1'), half(2, 'tank2')], [main, one, two])).toEqual([
      'main',
      'one',
      'two',
    ]);
  });

  it('keeps an OnO raid OnO, and never mixes it with the main raid', () => {
    const [run] = groupRuns(
      { scheduleId: 'sat' },
      [{ subRaid: null, memberIds: ['tank1', 'heal1', 'heal2'] }],
      [main, one, two, ono],
    );
    expect(run).toMatchObject({ group: { id: 'ono' }, ono: true });
    const halves = [group('a', { ono: true }), group('b', { ono: true })].map((g, i) => ({
      ...g,
      coreMemberIds: [`t${i}`],
    }));
    const [tied] = groupRuns({ scheduleId: 'tue' }, [half(1, 't0', 't1')], halves);
    expect(tied).toMatchObject({ group: null, ono: true });
  });

  it('claims a one-off raid only with half a core there', () => {
    const run = (...memberIds: string[]) => [{ subRaid: null, memberIds }];
    expect(names(run('tank1', 'heal1'), [main, one, two], { scheduleId: null })).toEqual(['one']);
    expect(names(run('tank1'), [main, one, two], { scheduleId: null })).toEqual([null]);
  });

  it('ignores a pick for a group since deleted', () => {
    expect(
      names([{ subRaid: null, memberIds: [] }], [main], {
        scheduleId: 'tue',
        raidGroupPicks: [{ subRaid: null, groupId: 'gone' }],
      }),
    ).toEqual(['main']);
  });
});

const caller = (tier: Caller['tier'], guildId = 'vintage'): Caller => ({
  surface: 'mcp',
  guildId,
  tier,
  memberId: 'm-officer',
});

function setup() {
  const deps = createMemoryRaidsDeps();
  const registry = createGuildRegistry({
    commands: raidsCommands,
    confirmSecret: 'test-secret',
    now: () => NOW,
  });
  const run = (name: string, input: unknown, who: Caller = caller('officer'), token?: string) =>
    registry.execute({ name, input, caller: who, ...(token ? { confirmToken: token } : {}) }, deps);
  return { deps, run };
}

describe('raid group commands', () => {
  it('adds, changes, and lists groups for one guild', async () => {
    const { run } = setup();
    const added = await run('raid-group-set', { name: '  Main   raid ' });
    expect(added.data).toMatchObject({ name: 'Main raid', ono: false, coreMemberIds: [] });
    const { id } = added.data as RaidGroup;
    const changed = await run('raid-group-set', { groupId: id, ono: true });
    expect(changed.data).toMatchObject({ id, name: 'Main raid', ono: true });
    expect((await run('raid-group-list', {}, caller('leader'))).data).toHaveLength(1);
    expect((await run('raid-group-list', {}, caller('leader', 'other'))).data).toEqual([]);
  });

  it('refuses a name taken, unknown raids and members, and too many groups', async () => {
    const { run } = setup();
    await run('raid-group-set', { name: 'Main raid' });
    const code = async (input: unknown) => (await run('raid-group-set', input)).error?.code;
    expect(await code({ name: 'main raid' })).toBe('RAID_GROUP_EXISTS');
    expect(await code({})).toBe('NAME_REQUIRED');
    expect(await code({ groupId: 'nope', name: 'x' })).toBe('RAID_GROUP_NOT_FOUND');
    expect(await code({ name: 'x', scheduleIds: ['nope'] })).toBe('SCHEDULE_NOT_FOUND');
    expect(await code({ name: 'x', coreMemberIds: ['nope'] })).toBe('MEMBER_NOT_FOUND');
    for (let i = 1; i < RAID_GROUPS_MAX; i++) await run('raid-group-set', { name: `Group ${i}` });
    expect(await code({ name: 'One more' })).toBe('RAID_GROUP_LIMIT');
  });

  it('still saves a group whose core member has left the guild', async () => {
    const { deps, run } = setup();
    const { id: _id, ...fields } = group('x', { scheduleIds: [], coreMemberIds: ['left'] });
    const saved = await deps.raids.insertRaidGroup(fields);
    const renamed = await run('raid-group-set', { groupId: saved.id, name: 'Group 1' });
    expect(renamed.data).toMatchObject({ name: 'Group 1', coreMemberIds: ['left'] });
  });

  it('asks before deleting, and only officers change groups', async () => {
    const { run } = setup();
    const { id } = (await run('raid-group-set', { name: 'Main raid' })).data as RaidGroup;
    const denied = await run('raid-group-set', { name: 'x' }, caller('leader'));
    expect(denied.success).toBe(false);
    const preview = await run('raid-group-delete', { groupId: id });
    expect(preview.data).toMatchObject({ preview: { willDelete: { id } } });
    expect((await run('raid-group-list', {})).data).toHaveLength(1);
    const { confirmToken } = preview.data as { confirmToken: string };
    await run('raid-group-delete', { groupId: id }, caller('officer'), confirmToken);
    expect((await run('raid-group-list', {})).data).toEqual([]);
  });

  it('picks a half’s group, replaces the pick, and clears it', async () => {
    const { deps, run } = setup();
    const { id } = (await run('raid-group-set', { name: 'Group 1' })).data as RaidGroup;
    const event = await deps.raids.insertEvent({
      guildId: 'vintage',
      scheduleId: null,
      name: 'Barrow Deeps',
      instance: 'Barrow Deeps',
      kind: 'raid',
      access: 'guild',
      size: 20,
      startsAt: NOW,
      durationMinutes: 180,
      status: 'completed',
      roleTargets: null,
      lootMethodId: null,
      notes: null,
      rosterApprovedAt: null,
      rosterApprovedBy: null,
      configVersion: 1,
      subRaidCount: 2,
    });
    const pick = (input: object) => run('raid-group-pick', { eventId: event.id, ...input });
    await pick({ subRaid: 2, groupId: id });
    const again = await pick({ subRaid: 2, groupId: id });
    expect(again.data).toMatchObject({ picks: [{ subRaid: 2, groupId: id }] });
    expect((await pick({ subRaid: 3, groupId: id })).error?.code).toBe('SUBRAID_NOT_FOUND');
    expect((await pick({ subRaid: 1, groupId: 'nope' })).error?.code).toBe('RAID_GROUP_NOT_FOUND');
    expect((await pick({ subRaid: 2, groupId: null })).data).toMatchObject({ picks: [] });
  });
});
