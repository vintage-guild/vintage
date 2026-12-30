import { decodeRaidImport } from '@vintage/bridge-format';
import { DEFAULT_TIMINGS, type RaidEvent, type Signup } from '@vintage/raids/contract';
import { fixedClock, makeCaller, testRegistry } from '@vintage/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { coordinatorCommands } from '../src/commands';
import type { CoordinatorDeps } from '../src/store';
import { createMemoryCoordinatorDeps } from '../src/testing';

const CHANNEL = '100000000000000001';

describe('coordinator commands', () => {
  const clock = fixedClock();
  const registry = testRegistry<CoordinatorDeps>([...coordinatorCommands], clock);
  const leader = makeCaller('leader');
  const officer = makeCaller('officer');
  let deps: ReturnType<typeof createMemoryCoordinatorDeps>;
  const event: RaidEvent = {
    id: 'raid-1',
    guildId: 'guild-test',
    scheduleId: null,
    name: 'MC',
    instance: 'Molten Core',
    kind: 'raid',
    access: 'guild',
    size: 40,
    startsAt: clock.now() + 50 * 3600 * 1000,
    durationMinutes: 180,
    status: 'open',
    roleTargets: null,
    lootMethodId: null,
    notes: null,
    rosterApprovedAt: null,
    rosterApprovedBy: null,
    configVersion: 1,
  };

  const run = (name: string, input: unknown, caller = leader) =>
    registry.execute({ name, input, caller }, deps);

  beforeEach(() => {
    deps = createMemoryCoordinatorDeps(() => ({
      guildId: 'guild-test',
      events: [{ event, timings: DEFAULT_TIMINGS, signups: [] }],
      members: [],
    }));
  });

  it('reports unconfigured until an officer sets the signup channel', async () => {
    expect(await run('coordinator-status', {})).toMatchObject({
      success: true,
      reasoning: expect.stringMatching(/Not configured/),
      data: {
        config: { dmReminders: true, paused: false },
        upcoming: [{ eventId: 'raid-1', dueNow: [] }],
      },
    });
    expect(await run('coordinator-config-set', { signupChannelId: CHANNEL }, leader)).toMatchObject(
      {
        error: { code: 'COMMAND_NOT_FOUND' },
      },
    );
    await run('coordinator-config-set', { signupChannelId: CHANNEL, dmReminders: false }, officer);
    expect(await run('coordinator-status', {})).toMatchObject({
      reasoning: expect.stringMatching(/Running; 1 upcoming raid/),
      data: {
        config: { signupChannelId: CHANNEL, dmReminders: false },
        upcoming: [{ dueNow: ['post'] }],
      },
    });
  });

  it('names the expected ranks who have not answered each raid, as the digest does', async () => {
    const member = (memberId: string, rank: 'raider' | 'flex-raider' | 'member') => ({
      memberId,
      discordId: `2000000000000000${memberId.length}`,
      displayName: memberId,
      rank,
      dmOptOut: false,
    });
    deps = createMemoryCoordinatorDeps(() => ({
      guildId: 'guild-test',
      events: [
        {
          event,
          timings: DEFAULT_TIMINGS,
          signups: [{ memberId: 'Aeryn' } as Signup],
        },
      ],
      members: [
        member('Aeryn', 'raider'),
        member('Garrick', 'flex-raider'),
        member('Brannoch', 'raider'),
        member('Hadrian', 'member'),
      ],
    }));
    expect(await run('coordinator-status', {})).toMatchObject({
      data: {
        upcoming: [
          {
            eventId: 'raid-1',
            // Sorted by name; Aeryn answered and Hadrian's rank isn't expected.
            waiting: [
              { memberId: 'Brannoch', displayName: 'Brannoch' },
              { memberId: 'Garrick', displayName: 'Garrick' },
            ],
          },
        ],
      },
    });
  });

  it('gives leaders the addon import string for an upcoming raid, and nobody below', async () => {
    const tank: Signup = {
      id: 'signup-1',
      guildId: 'guild-test',
      eventId: 'raid-1',
      memberId: 'member-1',
      characterId: 'char-1',
      characterName: 'Bloodfen Il',
      class: 'warrior',
      spec: 'protection',
      role: 'tank',
      alsoRoles: [],
      status: 'accepted',
      lateMinutes: null,
      note: null,
      signedUpAt: clock.now() - 3600 * 1000,
      updatedAt: clock.now() - 3600 * 1000,
      updatedBy: null,
      roster: 'rostered',
      group: 1,
      queued: false,
      promotedAt: null,
    };
    deps = createMemoryCoordinatorDeps(() => ({
      guildId: 'guild-test',
      events: [{ event, timings: DEFAULT_TIMINGS, signups: [tank] }],
      members: [
        {
          memberId: 'member-1',
          discordId: '200000000000000001',
          displayName: 'Bloodfen',
          rank: 'flex-raider',
          dmOptOut: false,
        },
      ],
    }));

    const got = await run('addon-import-get', { eventId: 'raid-1' });
    expect(got).toMatchObject({
      success: true,
      data: { eventId: 'raid-1', name: 'MC', characters: 1 },
    });
    const decoded = decodeRaidImport((got as { data: { importString: string } }).data.importString);
    expect(decoded).toMatchObject({
      ok: true,
      value: {
        raid: { eventId: 'raid-1', title: 'MC' },
        roster: [{ characterId: 'char-1', name: 'Bloodfen Il', role: 'tank' }],
        groups: [{ group: 1, characterIds: ['char-1'] }],
      },
    });

    expect(
      await run('addon-import-get', { eventId: 'raid-1' }, makeCaller('raider')),
    ).toMatchObject({ error: { code: 'COMMAND_NOT_FOUND' } });
    expect(await run('addon-import-get', { eventId: 'raid-99' })).toMatchObject({
      error: { code: 'RAID_NOT_UPCOMING' },
    });
  });

  it('scopes addon-import-get to one sub-raid of a split raid, and refuses a missing or bad one (#418)', async () => {
    const splitEvent: RaidEvent = { ...event, size: 20, subRaidCount: 2 };
    const signup = (n: number, group: number): Signup => ({
      id: `signup-${n}`,
      guildId: 'guild-test',
      eventId: 'raid-1',
      memberId: `member-${n}`,
      characterId: `char-${n}`,
      characterName: `Raider${n}`,
      class: 'warrior',
      spec: 'protection',
      role: 'tank',
      alsoRoles: [],
      status: 'accepted',
      lateMinutes: null,
      note: null,
      signedUpAt: clock.now() - 3600 * 1000,
      updatedAt: clock.now() - 3600 * 1000,
      updatedBy: null,
      roster: 'rostered',
      group,
      queued: false,
      promotedAt: null,
    });
    const signups = Array.from({ length: 20 }, (_, i) => signup(i, Math.floor(i / 5) + 1));
    deps = createMemoryCoordinatorDeps(() => ({
      guildId: 'guild-test',
      events: [{ event: splitEvent, timings: DEFAULT_TIMINGS, signups }],
      members: [],
    }));

    expect(await run('addon-import-get', { eventId: 'raid-1' })).toMatchObject({
      error: { code: 'SUBRAID_REQUIRED' },
    });
    expect(await run('addon-import-get', { eventId: 'raid-1', subRaid: 3 })).toMatchObject({
      error: { code: 'SUBRAID_NOT_FOUND' },
    });

    const got = await run('addon-import-get', { eventId: 'raid-1', subRaid: 2 });
    expect(got).toMatchObject({ success: true, data: { characters: 10 } });
    const decoded = decodeRaidImport((got as { data: { importString: string } }).data.importString);
    expect(decoded).toMatchObject({
      ok: true,
      value: { raid: { title: expect.stringContaining('Raid 2 of 2') } },
    });
    expect(decoded.ok && decoded.value.groups.map((g) => g.group).sort()).toEqual([1, 2]);
  });

  it("puts the leader's bench in the import, with why each one sits out", async () => {
    const signup = (n: number, patch: Partial<Signup>): Signup => ({
      id: `signup-${n}`,
      guildId: 'guild-test',
      eventId: 'raid-1',
      memberId: `member-${n}`,
      characterId: `char-${n}`,
      characterName: `Raider${'abcd'[n]}`,
      class: 'priest',
      spec: 'holy',
      role: 'healer',
      alsoRoles: [],
      status: 'accepted',
      lateMinutes: null,
      note: null,
      signedUpAt: clock.now() - (10 - n) * 3600 * 1000,
      updatedAt: clock.now(),
      updatedBy: null,
      roster: 'benched',
      group: null,
      queued: false,
      promotedAt: null,
      ...patch,
    });
    const signups = [
      signup(0, { roster: 'rostered', group: 1 }),
      signup(1, { status: 'bench' }),
      signup(2, { queued: true }),
      signup(3, { class: 'mage', spec: 'frost', role: 'ranged' }),
    ];
    deps = createMemoryCoordinatorDeps(() => ({
      guildId: 'guild-test',
      events: [{ event, timings: DEFAULT_TIMINGS, signups }],
      members: [],
    }));

    const got = await run('addon-import-get', { eventId: 'raid-1' });
    expect(got).toMatchObject({ data: { characters: 1 } });
    const decoded = decodeRaidImport((got as { data: { importString: string } }).data.importString);
    expect(decoded).toMatchObject({
      ok: true,
      value: {
        roster: [{ characterId: 'char-0' }],
        bench: [
          {
            characterId: 'char-1',
            name: 'Raiderb',
            class: 'priest',
            role: 'healer',
            reason: 'standby',
          },
          // Queued, but the leader benched them: the leader's call is the reason.
          { characterId: 'char-2', reason: 'benched' },
          {
            characterId: 'char-3',
            class: 'mage',
            spec: 'frost',
            role: 'ranged',
            reason: 'benched',
          },
        ],
      },
    });
  });

  it('rejects channel ids that are not Discord snowflakes', async () => {
    expect(
      await run('coordinator-config-set', { signupChannelId: '#raid-signups' }, officer),
    ).toMatchObject({
      error: { code: 'VALIDATION_ERROR' },
    });
  });

  it('pauses, refuses to run while paused, and resumes', async () => {
    await run('coordinator-pause', {});
    expect(await run('coordinator-run', {})).toMatchObject({
      error: { code: 'COORDINATOR_PAUSED' },
    });
    expect(deps.ticks).toEqual([]);
    await run('coordinator-resume', {});
    expect(await run('coordinator-run', {})).toMatchObject({ success: true });
    expect(deps.ticks).toEqual(['guild-test']);
  });

  it('reads distinct raids together and limits each before filtering test DMs', async () => {
    for (const [guildId, eventId, rule, at] of [
      ['guild-test', 'quiet', 'post', 1],
      ['guild-test', 'busy', 'post', 2],
      ['guild-test', 'busy', 'digest', 3],
      ['guild-test', 'busy', 'test-dm', 4],
      ['other', 'quiet', 'post', 5],
      ['guild-test', 'outside', 'post', 6],
    ] as const) {
      await deps.coordinator.claimAction({ guildId, eventId, rule, target: CHANNEL }, at, 1000);
    }
    const list = vi.spyOn(deps.coordinator, 'listActions');
    const input = { eventIds: ['busy', 'quiet', 'busy'], limit: 2 };
    expect(await run('coordinator-log', input)).toMatchObject({
      success: true,
      data: [{ rule: 'test-dm' }, { rule: 'digest' }, { eventId: 'quiet', claimedAt: 1 }],
    });
    expect(list).toHaveBeenCalledExactlyOnceWith('guild-test', { eventIds: ['busy', 'quiet'] });
    expect(await run('coordinator-log', input, makeCaller('member'))).toMatchObject({
      success: true,
      data: [{ rule: 'digest' }, { eventId: 'quiet', claimedAt: 1 }],
    });
  });

  it('requires exactly one nonempty raid selector', async () => {
    for (const input of [
      {},
      { eventIds: [] },
      { eventIds: [''] },
      { eventIds: Array(51).fill('r') },
      { eventId: 'r', eventIds: ['s'] },
    ]) {
      expect(await run('coordinator-log', input)).toMatchObject({
        error: { code: 'VALIDATION_ERROR' },
      });
    }
  });

  it('shows the action log to members', async () => {
    const claimed = await deps.coordinator.claimAction(
      { guildId: 'guild-test', eventId: 'raid-1', rule: 'post', target: CHANNEL },
      1,
      1000,
    );
    await deps.coordinator.completeAction('guild-test', claimed!.action.id, { status: 'sent' }, 2);
    expect(await run('coordinator-log', { eventId: 'raid-1' }, makeCaller('member'))).toMatchObject(
      {
        success: true,
        data: [{ rule: 'post', status: 'sent', target: CHANNEL }],
      },
    );
  });

  it('keeps test DMs out of members’ log and the raid’s progress', async () => {
    for (const rule of ['post', 'test-dm']) {
      const claimed = await deps.coordinator.claimAction(
        { guildId: 'guild-test', eventId: 'raid-1', rule, target: CHANNEL },
        1,
        1000,
      );
      await deps.coordinator.completeAction(
        'guild-test',
        claimed!.action.id,
        { status: 'sent' },
        2,
      );
    }
    const rules = async (caller = leader) => {
      const log = await run('coordinator-log', { eventId: 'raid-1' }, caller);
      return (log.data as { rule: string }[]).map((a) => a.rule).sort();
    };
    expect(await rules(makeCaller('member'))).toEqual(['post']);
    expect(await rules(leader)).toEqual(['post', 'test-dm']);
    const status = await run('coordinator-status', {});
    expect(
      (status.data as { upcoming: { done: { rule: string }[] }[] }).upcoming[0]?.done.map(
        (d) => d.rule,
      ),
    ).toEqual(['post']);
  });

  describe('coordinator-test-dm', () => {
    const me = {
      memberId: 'member-leader',
      discordId: '200000000000000001',
      displayName: 'Tj',
      rank: 'officer' as const,
      dmOptOut: true,
    };

    it('sends the caller the test DMs, even while paused', async () => {
      deps = createMemoryCoordinatorDeps(() => ({
        guildId: 'guild-test',
        events: [{ event, timings: DEFAULT_TIMINGS, signups: [] }],
        members: [me],
      }));
      await run('coordinator-pause', {});
      expect(await run('coordinator-test-dm', {})).toMatchObject({
        success: true,
        data: { eventId: 'raid-1', raidName: 'MC', to: 'Tj' },
      });
      expect(deps.testDms).toEqual([{ guildId: 'guild-test', memberId: 'member-leader' }]);
    });

    it('needs the caller on Discord and an upcoming raid', async () => {
      expect(await run('coordinator-test-dm', {})).toMatchObject({
        error: { code: 'NOT_ON_DISCORD' },
      });
      deps = createMemoryCoordinatorDeps(() => ({
        guildId: 'guild-test',
        events: [],
        members: [me],
      }));
      expect(await run('coordinator-test-dm', {})).toMatchObject({
        error: { code: 'NO_UPCOMING_RAID' },
      });
      expect(deps.testDms).toEqual([]);
    });
  });

  describe('coordinator-remind-now', () => {
    const waiting = {
      memberId: 'member-waiting',
      discordId: '200000000000000002',
      displayName: 'Brannoch',
      rank: 'raider' as const,
      dmOptOut: false,
    };

    beforeEach(() => {
      deps = createMemoryCoordinatorDeps(() => ({
        guildId: 'guild-test',
        events: [{ event, timings: DEFAULT_TIMINGS, signups: [] }],
        members: [waiting],
      }));
    });

    it('reminds a non-responder', async () => {
      expect(
        await run('coordinator-remind-now', { eventId: 'raid-1', memberId: 'member-waiting' }),
      ).toMatchObject({
        success: true,
        data: { eventId: 'raid-1', memberId: 'member-waiting', to: 'Brannoch' },
      });
      expect(deps.reminders).toEqual([
        { guildId: 'guild-test', eventId: 'raid-1', memberId: 'member-waiting' },
      ]);
    });

    it('refuses someone who has already answered', async () => {
      deps = createMemoryCoordinatorDeps(() => ({
        guildId: 'guild-test',
        events: [
          {
            event,
            timings: DEFAULT_TIMINGS,
            signups: [{ memberId: 'member-waiting' } as Signup],
          },
        ],
        members: [waiting],
      }));
      expect(
        await run('coordinator-remind-now', { eventId: 'raid-1', memberId: 'member-waiting' }),
      ).toMatchObject({ error: { code: 'ALREADY_ANSWERED' } });
      expect(deps.reminders).toEqual([]);
    });

    it('refuses an unknown member or raid', async () => {
      expect(
        await run('coordinator-remind-now', { eventId: 'raid-1', memberId: 'nobody' }),
      ).toMatchObject({ error: { code: 'MEMBER_NOT_FOUND' } });
      expect(
        await run('coordinator-remind-now', { eventId: 'raid-404', memberId: 'member-waiting' }),
      ).toMatchObject({ error: { code: 'RAID_NOT_UPCOMING' } });
      expect(deps.reminders).toEqual([]);
    });

    it('holds off a repeat within 10 minutes, but allows one once it has passed', async () => {
      const key = {
        guildId: 'guild-test',
        eventId: 'raid-1',
        rule: 'remind-now',
        target: `member-waiting:${clock.now()}`,
      };
      const claimed = await deps.coordinator.claimAction(key, clock.now(), 1000);
      await deps.coordinator.completeAction(
        'guild-test',
        claimed!.action.id,
        { status: 'sent' },
        clock.now(),
      );
      expect(
        await run('coordinator-remind-now', { eventId: 'raid-1', memberId: 'member-waiting' }),
      ).toMatchObject({ error: { code: 'REMINDER_COOLING' } });
      expect(deps.reminders).toEqual([]);

      clock.advance(11 * 60 * 1000);
      expect(
        await run('coordinator-remind-now', { eventId: 'raid-1', memberId: 'member-waiting' }),
      ).toMatchObject({ success: true });
      expect(deps.reminders).toEqual([
        { guildId: 'guild-test', eventId: 'raid-1', memberId: 'member-waiting' },
      ]);
    });
  });

  it('keeps control commands from raiders', async () => {
    for (const name of [
      'coordinator-status',
      'coordinator-pause',
      'coordinator-run',
      'coordinator-test-dm',
      'coordinator-remind-now',
    ]) {
      expect(await run(name, {}, makeCaller('raider'))).toMatchObject({
        error: { code: 'COMMAND_NOT_FOUND' },
      });
    }
  });
});
