import { coordinatorCommands } from '@vintage/coordinator/commands';
import { createMemoryCoordinatorDeps } from '@vintage/coordinator/testing';
import { raidsCommands } from '@vintage/raids/commands';
import { createMemoryRaidsDeps } from '@vintage/raids/testing';
import { fixedClock, makeCaller, TEST_GUILD_ID, testRegistry } from '@vintage/testing';
import { expect, it } from 'vitest';

const cases = [
  ['forever', { kind: 'mythic-plus', size: 5 }, 'KIND_NOT_IN_GAME'],
  ['forever', { kind: 'raid', difficulty: 'normal', size: 20 }, 'DIFFICULTY_NOT_ALLOWED'],
  ['retail', { kind: 'dungeon', difficulty: 'heroic', size: 5 }, 'DIFFICULTY_NOT_ALLOWED'],
  ['retail', { kind: 'raid', keystoneLevel: 12, size: 20 }, 'KEYSTONE_NOT_ALLOWED'],
  ['forever', { kind: 'dungeon', size: 10 }, 'SIZE_NOT_ALLOWED'],
  ['retail', { kind: 'raid', difficulty: 'mythic', size: 25 }, 'SIZE_NOT_ALLOWED'],
  [
    'forever',
    { kind: 'dungeon', size: 5, roleTargets: { tank: 2, healer: 1, dps: 3 } },
    'ROLE_TARGETS_TOO_BIG',
  ],
  ['retail', { kind: 'mythic-plus', size: 5, keystoneLevel: 12 }, 'OK'],
  ['forever', { kind: 'other' }, 'OK'],
] as const;

it.each(cases)(
  'raid-create and raid-night-poll agree on %s %j (%s)',
  async (gameFlavor, event, expected) => {
    const clock = fixedClock(1000);
    const caller = makeCaller('leader');
    const input = { name: 'Night', instance: 'Keep', ...event };
    const raids = createMemoryRaidsDeps();
    const coordinator = createMemoryCoordinatorDeps(() => ({
      guildId: TEST_GUILD_ID,
      events: [],
      members: [],
    }));
    raids.gameFlavor = coordinator.gameFlavor = gameFlavor;
    await coordinator.coordinator.setConfig(
      TEST_GUILD_ID,
      { signupChannelId: '400000000000000001' },
      0,
    );
    const raid = await testRegistry([...raidsCommands], clock).execute(
      { name: 'raid-create', input: { ...input, startsAt: 86400000 }, caller },
      raids,
    );
    const vote = await testRegistry([...coordinatorCommands], clock).execute(
      {
        name: 'raid-night-poll',
        input: { ...input, startTimes: [86400000, 172800000], closesAt: 3600000 },
        caller,
      },
      coordinator,
    );
    expect(raid.success ? 'OK' : raid.error?.code).toBe(expected);
    expect(vote.success).toBe(raid.success);
    expect(vote.error).toEqual(raid.error);
  },
);
