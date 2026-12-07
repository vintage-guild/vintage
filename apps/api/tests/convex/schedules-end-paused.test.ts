// Pausing a schedule was removed (2026-12-05): raids' `schedules.endPaused` turns a schedule
// still paused into one that ended yesterday, so it makes no new raids.
import type { Schedule } from '@vintage/raids/contract';
import { describe, expect, it } from 'vitest';
import { components } from '../../convex/_generated/api';
import { createConvexBackend, GUILD_A, GUILD_B } from './harness';

// Sat 5 Dec 2026, noon in New York.
const NOW = Date.UTC(2026, 11, 5, 17);

const row = (name: string, over: Record<string, unknown> = {}, recurrence = {}) => ({
  guildId: GUILD_A,
  name,
  instance: 'Molten Core',
  kind: 'raid' as const,
  access: 'guild' as const,
  size: 40,
  roleTargets: null,
  recurrence: {
    weekdays: ['wed'],
    time: '20:00',
    timeZone: 'America/New_York',
    startDate: '2026-10-01',
    endDate: null,
    ...recurrence,
  },
  durationMinutes: 180,
  timings: { leadDays: 7, reminderHours: [24], digestHours: 12, lockHours: 2 },
  lootMethodId: null,
  notes: null,
  configVersion: 1,
  ...over,
});

describe('raids schedules.endPaused', () => {
  it('ends paused schedules yesterday and leaves running ones and other guilds alone', async () => {
    const t = await createConvexBackend();
    const result = await t.run(async (ctx) => {
      const insert = (args: ReturnType<typeof row>) =>
        ctx.runMutation(components.raids.schedules.insert, args as never) as Promise<Schedule>;
      const paused = await insert(row('Paused', { active: false }));
      const notStarted = await insert(
        row('Not started', { active: false }, { startDate: '2027-01-06' }),
      );
      const endedEarlier = await insert(
        row('Ended earlier', { active: false }, { endDate: '2026-11-20' }),
      );
      const running = await insert(row('Running', { active: true }));
      const legacyFree = await insert(row('No flag'));
      const otherGuild = await insert(row('Other guild', { guildId: GUILD_B, active: false }));

      const ended = await ctx.runMutation(components.raids.schedules.endPaused, {
        guildId: GUILD_A,
        now: NOW,
      });
      const again = await ctx.runMutation(components.raids.schedules.endPaused, {
        guildId: GUILD_A,
        now: NOW,
      });
      const get = (s: Schedule, guildId = GUILD_A) =>
        ctx.runQuery(components.raids.schedules.get, {
          guildId,
          scheduleId: s.id,
        }) as Promise<Schedule>;
      return {
        ended,
        again,
        paused: await get(paused),
        notStarted: await get(notStarted),
        endedEarlier: await get(endedEarlier),
        running: await get(running),
        legacyFree: await get(legacyFree),
        otherGuild: await get(otherGuild, GUILD_B),
      };
    });

    expect(result.ended).toBe(3);
    expect(result.again).toBe(0);
    expect(result.paused.recurrence).toMatchObject({
      startDate: '2026-10-01',
      endDate: '2026-12-04',
    });
    expect(result.paused.configVersion).toBe(2);
    expect(result.paused).not.toHaveProperty('active');
    // A series that hadn't started yet can't end before it starts: it ends where it starts.
    expect(result.notStarted.recurrence).toMatchObject({
      startDate: '2026-12-04',
      endDate: '2026-12-04',
    });
    expect(result.endedEarlier.recurrence.endDate).toBe('2026-11-20');
    expect(result.running.recurrence.endDate).toBeNull();
    expect(result.running.configVersion).toBe(1);
    expect(result.legacyFree.configVersion).toBe(1);
    expect(result.otherGuild.recurrence.endDate).toBeNull();
  });
});
