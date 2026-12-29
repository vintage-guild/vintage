import type { Caller } from '@vintage/guild-kit';
import type { Character, Member } from '@vintage/identity/contract';
import {
  fixedClock,
  makeCaller,
  previewAndConfirm,
  TEST_GUILD_ID,
  testRegistry,
} from '@vintage/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { raidsCommands } from '../src/commands';
import { hasRosterDecision, type RaidEvent, type Schedule, type Signup } from '../src/contract';
import { localDateOf } from '../src/domain/absence';
import type { RaidsDeps } from '../src/store';
import { createMemoryRaidsDeps } from '../src/testing';

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const G = TEST_GUILD_ID;

const member = (id: string, rank: Member['rank']): Member => ({
  id,
  guildId: G,
  discordId: `d-${id}`,
  displayName: id,
  roleIds: [],
  inServer: true,
  rank,
  tier: 'raider',
  prefs: { dmOptOut: false },
  syncedAt: 0,
  rankSince: null,
});

const character = (
  id: string,
  memberId: string,
  cls: Character['class'],
  spec: string,
  role: Character['role'],
): Character => ({
  id,
  guildId: G,
  memberId,
  name: id.charAt(0).toUpperCase() + id.slice(1),
  class: cls,
  spec,
  role,
  alsoRoles: [],
  isMain: true,
});

const MEMBERS = [
  member('aeryn', 'raider'),
  member('bram', 'flex-raider'),
  member('cade', 'raider'),
  member('dara', 'recruit'),
];
const CHARACTERS = [
  character('aeryn', 'aeryn', 'warrior', 'protection', 'tank'),
  character('bramble', 'bram', 'paladin', 'holy', 'healer'),
  character('cade', 'cade', 'shaman', 'restoration', 'healer'),
  character('dara', 'dara', 'mage', 'frost', 'ranged'),
  character('daralt', 'dara', 'rogue', 'combat', 'melee'),
];

describe('raids commands', () => {
  let clock: ReturnType<typeof fixedClock>;
  let registry: ReturnType<typeof testRegistry<RaidsDeps>>;
  let deps: ReturnType<typeof createMemoryRaidsDeps>;
  const leader = makeCaller('leader', { memberId: 'leader-1' });
  const as = (memberId: string, tier: Caller['tier'] = 'raider') => makeCaller(tier, { memberId });

  const run = (name: string, input: unknown, caller: Caller) =>
    registry.execute({ name, input, caller }, deps);
  const ok = async <T>(name: string, input: unknown, caller: Caller): Promise<T> => {
    const result = await run(name, input, caller);
    if (!result.success) throw new Error(`${name} failed: ${JSON.stringify(result.error)}`);
    return result.data as T;
  };

  const raidInput = () => ({
    name: 'Molten Core',
    instance: 'Molten Core',
    size: 10,
    startsAt: clock.now() + 2 * DAY,
  });
  const createRaid = (overrides: Record<string, unknown> = {}) =>
    ok<RaidEvent>('raid-create', { ...raidInput(), ...overrides }, leader);

  beforeEach(() => {
    clock = fixedClock(); // Wed 4 Nov 2026 23:00 UTC
    registry = testRegistry<RaidsDeps>([...raidsCommands], clock);
    deps = createMemoryRaidsDeps(MEMBERS, CHARACTERS);
  });

  describe('schedules', () => {
    const tueThu = {
      name: 'MC nights',
      instance: 'Molten Core',
      size: 40,
      weekdays: ['tue', 'thu'],
      time: '20:00',
      timeZone: 'America/New_York',
    };

    it('creates a schedule with default timings', async () => {
      const schedule = await ok<Schedule>('schedule-create', tueThu, leader);
      expect(schedule).not.toHaveProperty('active');
      expect(schedule).toMatchObject({
        access: 'guild',
        configVersion: 1,
        durationMinutes: 180,
        timings: { leadDays: 7, reminderHours: [24], digestHours: 12, lockHours: 2 },
        roleTargets: null,
      });
    });

    it('defaults startDate to today and endDate to indefinite, and both can be set', async () => {
      const schedule = await ok<Schedule>('schedule-create', tueThu, leader);
      // fixedClock starts Wed 4 Nov 2026 23:00 UTC, which is still Nov 4 in America/New_York.
      expect(schedule.recurrence).toMatchObject({ startDate: '2026-11-04', endDate: null });

      const dated = await ok<Schedule>(
        'schedule-create',
        { ...tueThu, startDate: '2026-12-01', endDate: '2026-12-31' },
        leader,
      );
      expect(dated.recurrence).toMatchObject({ startDate: '2026-12-01', endDate: '2026-12-31' });
    });

    it('rejects a malformed date or an end date before the start date', async () => {
      expect(
        await run('schedule-create', { ...tueThu, startDate: 'not-a-date' }, leader),
      ).toMatchObject({ error: { code: 'INVALID_DATE' } });
      expect(
        await run(
          'schedule-create',
          { ...tueThu, startDate: '2026-12-01', endDate: '2026-11-01' },
          leader,
        ),
      ).toMatchObject({ error: { code: 'INVALID_DATE' } });
    });

    it('schedule-update sets an end date, stopping new raids after it, and can clear it back to indefinite', async () => {
      const schedule = await ok<Schedule>('schedule-create', tueThu, leader);
      // From Wed 4 Nov 23:00Z for 7 days: Thu 5, Tue 10 Nov.
      const ended = await ok<Schedule>(
        'schedule-update',
        { scheduleId: schedule.id, endDate: '2026-11-05' },
        leader,
      );
      expect(ended.recurrence.endDate).toBe('2026-11-05');
      const isoOf = async () =>
        (await deps.raids.listEvents(G, { scheduleId: schedule.id })).map((e) =>
          new Date(e.startsAt).toISOString(),
        );
      // schedule-update made the raids again: Thu 5 Nov only; Tue 10 Nov is past the end date.
      expect(await isoOf()).toEqual(['2026-11-06T01:00:00.000Z']);
      expect(
        (await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader)).created,
      ).toEqual([]);

      const reopened = await ok<Schedule>(
        'schedule-update',
        { scheduleId: schedule.id, endDate: null },
        leader,
      );
      expect(reopened.recurrence.endDate).toBeNull();
      expect((await isoOf()).slice(0, 4)).toEqual([
        '2026-11-06T01:00:00.000Z', // Thu 5 Nov
        '2026-11-11T01:00:00.000Z', // Tue 10 Nov
        '2026-11-13T01:00:00.000Z', // Thu 12 Nov
        '2026-11-18T01:00:00.000Z', // Tue 17 Nov
      ]);
    });

    it('rejects digestHours smaller than lockHours', async () => {
      const res = await run('schedule-create', { ...tueThu, digestHours: 1, lockHours: 2 }, leader);
      expect(res.error?.code).toBe('INVALID_TIMINGS');
    });

    it('is leader-only and validates time, zone, and targets', async () => {
      expect(await run('schedule-create', tueThu, as('aeryn'))).toMatchObject({
        error: { code: 'COMMAND_NOT_FOUND' },
      });
      expect(await run('schedule-create', { ...tueThu, time: '8pm' }, leader)).toMatchObject({
        error: { code: 'VALIDATION_ERROR' },
      });
      expect(
        await run('schedule-create', { ...tueThu, timeZone: 'Mars/Base' }, leader),
      ).toMatchObject({
        error: { code: 'VALIDATION_ERROR' },
      });
      expect(
        await run(
          'schedule-create',
          { ...tueThu, size: 10, roleTargets: { tank: 2, healer: 3, dps: 6 } },
          leader,
        ),
      ).toMatchObject({ error: { code: 'ROLE_TARGETS_TOO_BIG' } });
    });

    it('materializes 90 days once, and never recreates a cancelled raid', async () => {
      const schedule = await ok<Schedule>('schedule-create', tueThu, leader);
      const first = await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader);
      // From Wed 4 Nov 23:00Z: Thu 5, Tue 10 Nov, … every Tue and Thu for 90 days.
      expect(first.created.slice(0, 2).map((e) => new Date(e.startsAt).toISOString())).toEqual([
        '2026-11-06T01:00:00.000Z',
        '2026-11-11T01:00:00.000Z',
      ]);
      const last = first.created.at(-1)?.startsAt ?? 0;
      expect(last).toBeLessThan(clock.now() + 90 * DAY);
      // Thu 28 Jan; Tue 2 Feb at 20:00 New York is 3 Feb UTC, just past the 90 days.
      expect(new Date(last).toISOString()).toBe('2027-01-29T01:00:00.000Z');
      expect(first.created[0]).toMatchObject({ scheduleId: schedule.id, size: 40, status: 'open' });

      const again = await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader);
      expect(again.created).toEqual([]);

      const [thursday] = first.created;
      await previewAndConfirm(
        registry,
        { name: 'raid-cancel', input: { eventId: thursday!.id }, caller: leader },
        deps,
      );
      expect(
        (await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader)).created,
      ).toEqual([]);
    });

    it('reads signups only for posted raids when requested, with one schedule lookup', async () => {
      const template = await createRaid();
      deps.raids.events.clear();
      for (let day = 1; day <= 4; day++) {
        const schedule = await ok<Schedule>(
          'schedule-create',
          { ...tueThu, name: `Night ${day}` },
          leader,
        );
        for (let week = 0; week < 7; week++) {
          const id = `raid-${day}-${week}`;
          deps.raids.events.set(id, {
            ...template,
            id,
            scheduleId: schedule.id,
            startsAt: clock.now() + (day + 7 * week) * DAY,
          });
        }
      }
      const reads = [
        'listEvents',
        'listAbsences',
        'listSchedules',
        'getSchedule',
        'listSignups',
      ] as const;
      const spies = reads.map((method) => vi.spyOn(deps.raids, method));
      const window = { to: clock.now() + 91 * DAY };
      const list = (input: typeof window & { postedOnly?: boolean }) =>
        ok<{ event: RaidEvent; posted: boolean }[]>('raid-list', input, as('aeryn', 'member'));
      const all = await list(window);
      const posted = all.filter((row) => row.posted);
      expect(all).toHaveLength(28);
      expect(posted).toHaveLength(4);
      for (const spy of spies) spy.mockClear();
      const result = await list({ ...window, postedOnly: true });
      expect(result).toEqual(posted);
      expect(spies.map((s) => s.mock.calls.length)).toEqual([1, 1, 1, 0, 4]);
    });

    it('says which signups Vintage has posted: a recurring raid from leadDays out, a one-off at once', async () => {
      await ok<Schedule>('schedule-create', { ...tueThu, leadDays: 3 }, leader);
      const { created } = await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader);
      const oneOff = await createRaid({ startsAt: clock.now() + 30 * DAY });
      const list = await ok<{ event: RaidEvent; posted: boolean; postsAt: number | null }[]>(
        'raid-list',
        { to: clock.now() + 31 * DAY },
        as('aeryn', 'member'),
      );
      const row = (id: string | undefined) => list.find((r) => r.event.id === id);
      const soon = created.find((e) => e.startsAt < clock.now() + 3 * DAY);
      const later = created.find((e) => e.startsAt > clock.now() + 3 * DAY);
      expect(row(soon?.id)).toMatchObject({
        posted: true,
        postsAt: (soon?.startsAt ?? 0) - 3 * DAY,
      });
      expect(row(later?.id)).toMatchObject({
        posted: false,
        postsAt: (later?.startsAt ?? 0) - 3 * DAY,
      });
      expect(row(oneOff.id)).toMatchObject({ posted: true, postsAt: null });
    });

    it("says when signups lock: the schedule's lock hours, or two hours before a one-off", async () => {
      await ok<Schedule>('schedule-create', { ...tueThu, lockHours: 6 }, leader);
      const [scheduled] = (await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader))
        .created;
      const oneOff = await createRaid();
      const list = await ok<{ event: RaidEvent; locksAt: number }[]>(
        'raid-list',
        { to: clock.now() + 7 * DAY },
        as('aeryn', 'member'),
      );
      const lockOf = (id: string | undefined) => list.find((r) => r.event.id === id)?.locksAt;
      expect(lockOf(scheduled?.id)).toBe((scheduled?.startsAt ?? 0) - 6 * HOUR);
      expect(lockOf(oneOff.id)).toBe(oneOff.startsAt - 2 * HOUR);
      const got = await ok<{ locksAt: number }>(
        'raid-get',
        { eventId: scheduled?.id },
        as('aeryn', 'member'),
      );
      expect(got.locksAt).toBe((scheduled?.startsAt ?? 0) - 6 * HOUR);
    });

    it("copies the schedule's default notes to each new raid, not to ones already made", async () => {
      const schedule = await ok<Schedule>(
        'schedule-create',
        { ...tueThu, notes: 'Fire resist. On at 7:45.' },
        leader,
      );
      expect(schedule.notes).toBe('Fire resist. On at 7:45.');
      const [thursday] = (await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader))
        .created;
      expect(thursday?.notes).toBe('Fire resist. On at 7:45.');

      const updated = await ok<Schedule>(
        'schedule-update',
        { scheduleId: schedule.id, notes: '' },
        leader,
      );
      expect(updated.notes).toBeNull();
      expect(
        (await ok<{ event: RaidEvent }>('raid-get', { eventId: thursday?.id }, leader)).event.notes,
      ).toBe('Fire resist. On at 7:45.');
      // A week on, the next raid comes from the updated schedule.
      clock.advance(7 * DAY);
      const [next] = (await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader))
        .created;
      expect(next?.notes).toBeNull();
    });

    it('makes no raids once ended, lists it with no next raid, and bumps the config version', async () => {
      const schedule = await ok<Schedule>('schedule-create', tueThu, leader);
      // Ends today, Wed 4 Nov in New York: no Tuesday or Thursday left.
      const updated = await ok<Schedule>(
        'schedule-update',
        { scheduleId: schedule.id, endDate: '2026-11-04', time: '19:30' },
        leader,
      );
      expect(updated).toMatchObject({
        configVersion: 2,
        recurrence: { time: '19:30', weekdays: ['tue', 'thu'], endDate: '2026-11-04' },
      });
      expect(
        (await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader)).created,
      ).toEqual([]);
      const listed = await ok<(Schedule & { nextStartsAt: number | null })[]>(
        'schedule-list',
        {},
        as('aeryn', 'member'),
      );
      expect(listed.map((s) => [s.id, s.nextStartsAt])).toEqual([[schedule.id, null]]);
    });

    it('lists the next raid when the schedule starts three weeks out', async () => {
      await ok('schedule-create', { ...tueThu, startDate: '2026-11-25' }, leader);
      const [row] = await ok<{ nextStartsAt: number | null }[]>('schedule-list', {}, leader);
      expect(row!.nextStartsAt).toBe(Date.UTC(2026, 10, 27, 1));
    });

    it('lists the following week when the next Thursday was moved', async () => {
      await ok('schedule-create', { ...tueThu, weekdays: ['thu'] }, leader);
      const { created } = await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader);
      const next = created[1]!;
      await ok('raid-update', { eventId: next.id, startsAt: next.startsAt + DAY }, leader);
      clock.advance(2 * DAY);
      const [row] = await ok<{ nextStartsAt: number | null }[]>('schedule-list', {}, leader);
      expect(row!.nextStartsAt).toBe(next.startsAt + 7 * DAY);
    });

    it('asks before an end date leaves posted or signed-up raids behind, then cancels them', async () => {
      const schedule = await ok<Schedule>('schedule-create', tueThu, leader);
      await ok('schedule-materialize', {}, leader);
      const raids = await deps.raids.listEvents(G, { scheduleId: schedule.id });
      const night = (e: RaidEvent) => localDateOf(e.startsAt, 'America/New_York');
      // Tue 10 Nov is inside lead days (posted); Tue 24 Nov gets a signup; Thu 26 Nov is unseen.
      const posted = raids.find((e) => night(e) === '2026-11-10')!;
      const signedUp = raids.find((e) => night(e) === '2026-11-24')!;
      const unseen = raids.find((e) => night(e) === '2026-11-26')!;
      await ok(
        'signup-set',
        { eventId: signedUp.id, characterId: 'aeryn', status: 'accepted' },
        as('aeryn'),
      );

      const refused = await run(
        'schedule-update',
        { scheduleId: schedule.id, endDate: '2026-11-05' },
        leader,
      );
      expect(refused.success).toBe(false);
      expect(refused.error?.code).toBe('RAIDS_OUTSIDE_DATES');
      expect(refused.error?.message).toContain('2 raids');
      expect(refused.error?.message).toContain('MC nights on 2026-11-10');
      expect((await deps.raids.getSchedule(G, schedule.id))?.recurrence.endDate).toBeNull();

      const saved = await ok<Schedule & { cancelled: number }>(
        'schedule-update',
        { scheduleId: schedule.id, endDate: '2026-11-05', cancelOutside: true },
        leader,
      );
      expect(saved.cancelled).toBe(2);
      expect((await deps.raids.getEvent(G, posted.id))?.status).toBe('cancelled');
      expect((await deps.raids.getEvent(G, signedUp.id))?.status).toBe('cancelled');
      expect(await deps.raids.listSignups(G, signedUp.id)).toHaveLength(1);
      expect(await deps.raids.getEvent(G, unseen.id)).toBeNull();
    });

    it('lets dates change without asking when no raid people can see falls outside them', async () => {
      const schedule = await ok<Schedule>('schedule-create', tueThu, leader);
      await ok('schedule-materialize', {}, leader);
      // Ends after the posted raids; every raid it leaves out is still unseen.
      const saved = await ok<Schedule & { cancelled: number }>(
        'schedule-update',
        { scheduleId: schedule.id, endDate: '2026-11-12' },
        leader,
      );
      expect(saved.cancelled).toBe(0);
    });

    it('ignores the old active input on schedule-update', async () => {
      const schedule = await ok<Schedule>('schedule-create', tueThu, leader);
      await ok('schedule-update', { scheduleId: schedule.id, active: false, notes: 'x' }, leader);
      expect(await deps.raids.getSchedule(G, schedule.id)).not.toHaveProperty('active');
      // Still making raids: the update made them from the schedule as usual.
      expect((await deps.raids.listEvents(G, { scheduleId: schedule.id })).length).toBeGreaterThan(
        0,
      );
    });

    it('schedule-update makes raids nobody has seen again, and keeps the rest', async () => {
      const schedule = await ok<Schedule>('schedule-create', tueThu, leader);
      const { created } = await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader);
      // Thu 5 and Tue 10 Nov are on Discord; Thu 26 Nov gets a signup; Tue 1 Dec an edit.
      const [posted, tuesday] = created;
      const signedUp = created.find((e) =>
        new Date(e.startsAt).toISOString().startsWith('2026-11-27'),
      );
      const edited = created.find((e) =>
        new Date(e.startsAt).toISOString().startsWith('2026-12-02'),
      );
      await ok(
        'signup-set',
        { eventId: signedUp!.id, characterId: 'aeryn', status: 'accepted' },
        as('aeryn'),
      );
      await ok('raid-update', { eventId: edited!.id, notes: 'Bring fire resist' }, leader);

      await ok('schedule-update', { scheduleId: schedule.id, time: '19:00' }, leader);
      const after = await deps.raids.listEvents(G, { scheduleId: schedule.id });
      const at = (id: string | undefined) => after.find((e) => e.id === id)?.startsAt;
      // Kept as they were: on Discord, signed up for, or edited.
      const kept = [posted, tuesday, signedUp, edited];
      for (const raid of kept) expect(at(raid?.id)).toBe(raid?.startsAt);
      // The rest now start at 19:00 New York (00:00Z), one raid a night as before.
      const others = after.filter((e) => !kept.some((k) => k?.id === e.id));
      expect(others.length).toBe(created.length - kept.length);
      expect(new Set(others.map((e) => new Date(e.startsAt).getUTCHours()))).toEqual(new Set([0]));
      expect(new Set(after.map((e) => localDateOf(e.startsAt, 'America/New_York'))).size).toBe(
        after.length,
      );
    });

    it('a raid moved to another time keeps its night: no second raid that day', async () => {
      await ok<Schedule>('schedule-create', tueThu, leader);
      const { created } = await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader);
      const [thursday] = created;
      await ok(
        'raid-update',
        { eventId: thursday!.id, startsAt: thursday!.startsAt + HOUR },
        leader,
      );
      expect(
        (await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader)).created,
      ).toEqual([]);
    });

    it('a raid rescheduled to another day holds its original night: the schedule never makes it again', async () => {
      const schedule = await ok<Schedule>('schedule-create', tueThu, leader);
      const { created } = await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader);
      const thursday = created[2]!;
      const night = localDateOf(thursday.startsAt, 'America/New_York');
      await ok(
        'raid-update',
        { eventId: thursday.id, startsAt: thursday.startsAt + 2 * DAY },
        leader,
      );

      expect(
        (await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader)).created,
      ).toEqual([]);
      expect((await deps.raids.getSchedule(G, schedule.id))?.recurrence.skipDates).toEqual([night]);
    });

    it('moving a moved raid keeps the other night through a schedule edit', async () => {
      const schedule = await ok<Schedule>('schedule-create', tueThu, leader);
      const { created } = await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader);
      const night = (event: RaidEvent) => localDateOf(event.startsAt, tueThu.timeZone);
      const tue = created.find((event) => night(event) === '2026-11-17')!;
      const thu = created.find((event) => night(event) === '2026-11-19')!;
      await ok('raid-update', { eventId: tue.id, startsAt: thu.startsAt - 3 * HOUR }, leader);
      await ok('raid-update', { eventId: tue.id, startsAt: thu.startsAt + DAY }, leader);
      const edited = await ok<Schedule>(
        'schedule-update',
        { scheduleId: schedule.id, notes: 'Bring flasks' },
        leader,
      );
      await ok('schedule-materialize', {}, leader);
      const events = await deps.raids.listEvents(G, { scheduleId: schedule.id });
      expect(events.map(night)).toContain('2026-11-19');
      expect(edited.recurrence.skipDates).toEqual(['2026-11-17']);
    });

    it('deleting a rescheduled raid keeps its original night from coming back', async () => {
      const schedule = await ok<Schedule>('schedule-create', tueThu, leader);
      const { created } = await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader);
      const thursday = created[2]!;
      const night = localDateOf(thursday.startsAt, 'America/New_York');
      await ok(
        'raid-update',
        { eventId: thursday.id, startsAt: thursday.startsAt + 2 * DAY },
        leader,
      );
      await previewAndConfirm(
        registry,
        { name: 'raid-cancel', input: { eventId: thursday.id }, caller: leader },
        deps,
      );
      clock.advance(11 * 60 * 1000);
      const { result } = await previewAndConfirm(
        registry,
        { name: 'raid-delete', input: { eventId: thursday.id }, caller: leader },
        deps,
      );
      expect(result.success).toBe(true);

      expect(
        (await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader)).created,
      ).toEqual([]);
      expect((await deps.raids.getSchedule(G, schedule.id))?.recurrence.skipDates).toContain(night);
    });

    describe('schedule-delete', () => {
      it('cancels upcoming raids, deletes the schedule, and stops future materializing', async () => {
        const schedule = await ok<Schedule>('schedule-create', tueThu, leader);
        const { created } = await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader);
        // Thu 5 and Tue 10 Nov are on Discord (7 days); the rest only on the calendar.
        const [posted, unseen] = [created.slice(0, 2), created.slice(2)];
        expect(unseen.length).toBeGreaterThan(0);

        const { preview, result } = await previewAndConfirm(
          registry,
          { name: 'schedule-delete', input: { scheduleId: schedule.id }, caller: leader },
          deps,
        );
        expect(preview).toMatchObject({
          data: {
            preview: {
              raids: 2,
              willCancel: posted.map(({ id, name, startsAt }) => ({ id, name, startsAt })),
              willRemove: unseen.map(({ id, name, startsAt }) => ({ id, name, startsAt })),
            },
          },
        });
        expect(result).toMatchObject({ success: true, data: { cancelled: 2 } });

        const list = await ok<Schedule[]>('schedule-list', {}, leader);
        expect(list.find((s) => s.id === schedule.id)).toBeUndefined();
        for (const event of posted) {
          expect(
            (await ok<{ event: RaidEvent }>('raid-get', { eventId: event.id }, leader)).event
              .status,
          ).toBe('cancelled');
        }
        // Raids nobody saw yet go with the schedule.
        for (const event of unseen) {
          expect(await run('raid-get', { eventId: event.id }, leader)).toMatchObject({
            error: { code: 'RAID_NOT_FOUND' },
          });
        }
        expect(
          (await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader)).created,
        ).toEqual([]);
      });

      it('leaves past raids and their signups alone by default, and refuses twice', async () => {
        const schedule = await ok<Schedule>('schedule-create', tueThu, leader);
        const [thursday] = (await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader))
          .created;
        await ok(
          'signup-set',
          { eventId: thursday!.id, characterId: 'aeryn', status: 'accepted' },
          as('aeryn'),
        );
        clock.advance(2 * DAY);
        await ok('raid-complete', { eventId: thursday!.id }, leader);

        const { result } = await previewAndConfirm(
          registry,
          { name: 'schedule-delete', input: { scheduleId: schedule.id }, caller: leader },
          deps,
        );
        expect(result).toMatchObject({ success: true, data: { deletedPastRaids: 0 } });
        expect(
          (await ok<{ event: RaidEvent }>('raid-get', { eventId: thursday!.id }, leader)).event
            .status,
        ).toBe('completed');
        expect(await ok<Signup[]>('signup-list', { eventId: thursday!.id }, leader)).toHaveLength(
          1,
        );
        expect(await run('schedule-delete', { scheduleId: schedule.id }, leader)).toMatchObject({
          error: { code: 'SCHEDULE_NOT_FOUND' },
        });
      });

      it('leaves a started open raid available for completion', async () => {
        const schedule = await ok<Schedule>('schedule-create', tueThu, leader);
        const { created } = await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader);
        const raid = created[0]!;
        clock.advance(raid.startsAt - clock.now());
        const { result } = await previewAndConfirm(
          registry,
          { name: 'schedule-delete', input: { scheduleId: schedule.id }, caller: leader },
          deps,
        );
        expect(result.success).toBe(true);
        expect(await ok('raid-complete', { eventId: raid.id }, leader)).toMatchObject({
          completed: { status: 'completed' },
        });
      });

      it('keeps a raid that ended without being marked done, and never calls it upcoming', async () => {
        const schedule = await ok<Schedule>('schedule-create', tueThu, leader);
        const [thursday, tuesday] = (
          await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader)
        ).created;
        const end = thursday!.startsAt + thursday!.durationMinutes * 60_000;
        const preview = async () =>
          (
            await ok<{ preview: { willCancel: { id: string }[]; pastRaids: number } }>(
              'schedule-delete',
              { scheduleId: schedule.id },
              leader,
            )
          ).preview;

        // Still running a minute before its end.
        clock.advance(end - 60_000 - clock.now());
        const running = await preview();
        expect(running.willCancel[0]!.id).toBe(tuesday!.id);
        expect(running.pastRaids).toBe(0);

        clock.advance(60_000);
        const over = await preview();
        expect(over.willCancel[0]!.id).toBe(tuesday!.id);
        expect(over.pastRaids).toBe(1);

        await previewAndConfirm(
          registry,
          { name: 'schedule-delete', input: { scheduleId: schedule.id }, caller: leader },
          deps,
        );
        expect(
          (await ok<{ event: RaidEvent }>('raid-get', { eventId: thursday!.id }, leader)).event
            .status,
        ).toBe('open');
      });

      it('deletePastRaids also deletes the past raids and their signups', async () => {
        const schedule = await ok<Schedule>('schedule-create', tueThu, leader);
        const [thursday, tuesday] = (
          await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader)
        ).created;
        await ok(
          'signup-set',
          { eventId: thursday!.id, characterId: 'aeryn', status: 'accepted' },
          as('aeryn'),
        );
        clock.advance(2 * DAY);
        await ok('raid-complete', { eventId: thursday!.id }, leader);

        const { preview, result } = await previewAndConfirm(
          registry,
          {
            name: 'schedule-delete',
            input: { scheduleId: schedule.id, deletePastRaids: true },
            caller: leader,
          },
          deps,
        );
        // Tue 10 and Thu 12 Nov are inside the 7 days now, on Discord: cancelled, not removed.
        expect(preview).toMatchObject({
          success: true,
          data: { preview: { raids: 2, pastRaids: 1 } },
        });
        expect(result).toMatchObject({
          success: true,
          data: { cancelled: 2, deletedPastRaids: 1 },
        });

        expect(await run('raid-get', { eventId: thursday!.id }, leader)).toMatchObject({
          error: { code: 'RAID_NOT_FOUND' },
        });
        expect(await deps.raids.listSignups(G, thursday!.id)).toEqual([]);
        // Tuesday's raid was upcoming, not past: it's cancelled, never deleted.
        expect(
          (await ok<{ event: RaidEvent }>('raid-get', { eventId: tuesday!.id }, leader)).event
            .status,
        ).toBe('cancelled');
      });

      it('is leader-only', async () => {
        const schedule = await ok<Schedule>('schedule-create', tueThu, leader);
        expect(
          await run('schedule-delete', { scheduleId: schedule.id }, as('aeryn')),
        ).toMatchObject({ error: { code: 'COMMAND_NOT_FOUND' } });
      });
    });
  });

  describe('raids', () => {
    it('refuses a raid in the past and accepts ISO times', async () => {
      expect(
        await run(
          'raid-create',
          { name: 'Ony', instance: 'Onyxia', size: 40, startsAt: clock.now() - HOUR },
          leader,
        ),
      ).toMatchObject({ error: { code: 'RAID_IN_PAST' } });
      const raid = await createRaid({ startsAt: '2026-11-10T20:00:00-05:00' });
      expect(new Date(raid.startsAt).toISOString()).toBe('2026-11-11T01:00:00.000Z');
    });

    it('lets an officer make an open event after an outside run, to record its export (LC9)', async () => {
      const outside = {
        name: 'Pick-up MC',
        instance: 'Molten Core',
        size: 40,
        access: 'open',
        startsAt: clock.now() - DAY,
      };
      const officer = as('officer-1', 'officer');
      const event = await ok<RaidEvent>('raid-create', outside, officer);
      expect(event).toMatchObject({ access: 'open', status: 'open', startsAt: outside.startsAt });
      // Only an officer, and only an open event: a guild night in the past is still refused.
      expect(await run('raid-create', outside, leader)).toMatchObject({
        error: { code: 'RAID_IN_PAST' },
      });
      expect(await run('raid-create', { ...outside, access: 'guild' }, officer)).toMatchObject({
        error: { code: 'RAID_IN_PAST' },
      });
    });

    it('updates a raid keeping signups, and cancels through the confirm flow', async () => {
      const raid = await createRaid();
      await ok(
        'signup-set',
        { eventId: raid.id, characterId: 'aeryn', status: 'accepted' },
        as('aeryn'),
      );
      const moved = await ok<RaidEvent>(
        'raid-update',
        { eventId: raid.id, startsAt: raid.startsAt + DAY },
        leader,
      );
      expect(moved.startsAt).toBe(raid.startsAt + DAY);
      expect(moved.updatedBy).toBe('leader-1');
      expect(await ok<Signup[]>('signup-list', { eventId: raid.id }, as('aeryn'))).toHaveLength(1);

      const { preview, result } = await previewAndConfirm(
        registry,
        { name: 'raid-cancel', input: { eventId: raid.id }, caller: leader },
        deps,
      );
      expect(preview).toMatchObject({ success: true, data: { preview: { signups: 1 } } });
      expect(result).toMatchObject({ success: true, data: { cancelled: { status: 'cancelled' } } });
      expect(
        await run('raid-update', { eventId: raid.id, startsAt: raid.startsAt + 2 * DAY }, leader),
      ).toMatchObject({
        error: { code: 'RAID_CLOSED' },
      });
    });

    it('approving a roster never locks a raid, and moving it needs approving again', async () => {
      const raid = await createRaid({ startsAt: clock.now() + 3 * HOUR });
      await ok(
        'signup-set',
        { eventId: raid.id, characterId: 'cade', status: 'accepted' },
        as('cade'),
      );
      expect(await ok<RaidEvent>('roster-approve', { eventId: raid.id }, leader)).toMatchObject({
        status: 'open',
      });
      // Raiders still answer after approval (2026-12-06).
      await ok(
        'signup-set',
        { eventId: raid.id, characterId: 'aeryn', status: 'accepted' },
        as('aeryn'),
      );

      // A save that keeps the same time isn't a move: it stays approved and open.
      expect(
        await run('raid-update', { eventId: raid.id, startsAt: raid.startsAt }, leader),
      ).toMatchObject({ success: true, data: { status: 'open' } });

      // Moved, even inside the 2-hour roster due window: it opens and needs approving again.
      const result = await run(
        'raid-update',
        { eventId: raid.id, startsAt: clock.now() + HOUR },
        leader,
      );
      expect(result).toMatchObject({
        success: true,
        data: { status: 'open', rosterApprovedAt: null, rosterApprovedBy: null },
      });
      expect(result.success && result.reasoning).toMatch(/needs approving again/);
      await ok(
        'signup-set',
        { eventId: raid.id, characterId: 'aeryn', status: 'accepted' },
        as('aeryn'),
      );
      // Seats stay as the starting point.
      const signups = await ok<Signup[]>('signup-list', { eventId: raid.id }, leader);
      expect(signups.find((s) => s.memberId === 'cade')?.roster).toBe('rostered');
      expect(await ok<RaidEvent>('roster-approve', { eventId: raid.id }, leader)).toMatchObject({
        status: 'open',
      });
    });

    it('never locks a dungeon when its roster is approved', async () => {
      const run5 = await createRaid({ kind: 'dungeon', size: 5, instance: 'Deadmines' });
      expect(await ok<RaidEvent>('roster-approve', { eventId: run5.id }, leader)).toMatchObject({
        status: 'open',
      });
    });

    it('renames a raid, trimmed, and refuses a blank or too-long name', async () => {
      const raid = await createRaid();
      const renamed = await ok<RaidEvent>(
        'raid-update',
        { eventId: raid.id, name: '  Ony and pizza  ' },
        leader,
      );
      expect(renamed).toMatchObject({
        name: 'Ony and pizza',
        startsAt: raid.startsAt,
        instance: raid.instance,
        updatedBy: 'leader-1',
      });
      expect(await run('raid-update', { eventId: raid.id, name: '  ' }, leader)).toMatchObject({
        error: { code: 'VALIDATION_ERROR' },
      });
      expect(
        await run('raid-update', { eventId: raid.id, name: 'x'.repeat(61) }, leader),
      ).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    });

    it('deletes only a cancelled raid, 10 minutes after the cancel, with its signups', async () => {
      const raid = await createRaid();
      await ok(
        'signup-set',
        { eventId: raid.id, characterId: 'aeryn', status: 'accepted' },
        as('aeryn'),
      );
      const remove = { name: 'raid-delete', input: { eventId: raid.id }, caller: leader };
      expect(await run('raid-delete', { eventId: raid.id }, leader)).toMatchObject({
        error: { code: 'RAID_NOT_CANCELLED' },
      });
      await previewAndConfirm(
        registry,
        { name: 'raid-cancel', input: { eventId: raid.id }, caller: leader },
        deps,
      );
      expect((await deps.raids.getEvent(G, raid.id))?.cancelledAt).toBe(clock.now());
      // Discord's card is still being redrawn as cancelled.
      clock.advance(9 * 60 * 1000);
      expect(await run('raid-delete', { eventId: raid.id }, leader)).toMatchObject({
        error: { code: 'RAID_JUST_CANCELLED', retryable: true },
      });
      expect(await run('raid-delete', { eventId: raid.id }, as('aeryn'))).toMatchObject({
        error: { code: 'COMMAND_NOT_FOUND' },
      });

      clock.advance(60 * 1000);
      const { preview, result } = await previewAndConfirm(registry, remove, deps);
      expect(preview).toMatchObject({ success: true, data: { preview: { signups: 1 } } });
      expect(result).toMatchObject({ success: true, data: { deleted: { id: raid.id } } });
      expect(await deps.raids.getEvent(G, raid.id)).toBeNull();
      expect(await deps.raids.listSignups(G, raid.id)).toEqual([]);
      expect(await run('raid-delete', { eventId: raid.id }, leader)).toMatchObject({
        error: { code: 'RAID_NOT_FOUND' },
      });
    });

    it('deletes a cancelled raid from before cancelledAt existed right away', async () => {
      const raid = await createRaid();
      await deps.raids.updateEvent(G, raid.id, { status: 'cancelled' });
      await previewAndConfirm(
        registry,
        { name: 'raid-delete', input: { eventId: raid.id }, caller: leader },
        deps,
      );
      expect(await deps.raids.getEvent(G, raid.id)).toBeNull();
    });

    it('keeps a deleted recurring night from being made again, through schedule edits', async () => {
      const schedule = await ok<Schedule>(
        'schedule-create',
        {
          name: 'MC nights',
          instance: 'Molten Core',
          size: 40,
          weekdays: ['tue', 'thu'],
          time: '20:00',
          timeZone: 'America/New_York',
        },
        leader,
      );
      await ok('schedule-materialize', {}, leader);
      const nights = await deps.raids.listEvents(G, { scheduleId: schedule.id });
      const thursday = nights[0]!; // Thu 5 Nov
      await previewAndConfirm(
        registry,
        { name: 'raid-cancel', input: { eventId: thursday.id }, caller: leader },
        deps,
      );
      clock.advance(10 * 60 * 1000);
      await previewAndConfirm(
        registry,
        { name: 'raid-delete', input: { eventId: thursday.id }, caller: leader },
        deps,
      );
      expect((await deps.raids.getSchedule(G, schedule.id))?.recurrence.skipDates).toEqual([
        '2026-11-05',
      ]);
      const dates = async () =>
        (await deps.raids.listEvents(G, { scheduleId: schedule.id })).map((e) =>
          localDateOf(e.startsAt, 'America/New_York'),
        );
      expect(
        (await ok<{ created: RaidEvent[] }>('schedule-materialize', {}, leader)).created,
      ).toEqual([]);
      expect(await dates()).not.toContain('2026-11-05');
      // An edit makes the unseen raids again from the schedule; the deleted night stays gone.
      const edited = await ok<Schedule>(
        'schedule-update',
        { scheduleId: schedule.id, time: '19:30' },
        leader,
      );
      expect(edited.recurrence.skipDates).toEqual(['2026-11-05']);
      expect(await dates()).not.toContain('2026-11-05');
      expect(await dates()).toContain('2026-11-10');
    });

    it('keeps notes: set on create, changed or cleared on update, capped at 500', async () => {
      const raid = await createRaid({ notes: '  Fire resist and flasks.\n\nOn at 7:45.  ' });
      expect(raid.notes).toBe('Fire resist and flasks.\n\nOn at 7:45.');
      expect((await createRaid()).notes).toBeNull();
      expect(
        await run('raid-create', { ...raidInput(), notes: 'x'.repeat(501) }, leader),
      ).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });

      // Notes alone: the time stays.
      const noted = await ok<RaidEvent>(
        'raid-update',
        { eventId: raid.id, notes: 'Nature resist instead.' },
        leader,
      );
      expect(noted).toMatchObject({ startsAt: raid.startsAt, notes: 'Nature resist instead.' });
      // Moving it keeps the notes; a blank box clears them.
      const moved = await ok<RaidEvent>(
        'raid-update',
        { eventId: raid.id, startsAt: raid.startsAt + DAY },
        leader,
      );
      expect(moved.notes).toBe('Nature resist instead.');
      expect(
        (await ok<RaidEvent>('raid-update', { eventId: raid.id, notes: '   ' }, leader)).notes,
      ).toBeNull();
      // Nothing to change is a validation error, not a silent no-op.
      expect(await run('raid-update', { eventId: raid.id }, leader)).toMatchObject({
        error: { code: 'VALIDATION_ERROR' },
      });
      // Members read the notes; only leaders change them.
      expect(
        (await ok<{ event: RaidEvent }>('raid-get', { eventId: raid.id }, as('aeryn', 'member')))
          .event.notes,
      ).toBeNull();
      expect(
        await run('raid-update', { eventId: raid.id, notes: 'mine' }, as('aeryn')),
      ).toMatchObject({ error: { code: 'COMMAND_NOT_FOUND' } });
    });

    it('changes instance, refusing empty for a raid and allowing it for kind other', async () => {
      const raid = await createRaid({ instance: 'Molten Core' });
      const moved = await ok<RaidEvent>(
        'raid-update',
        { eventId: raid.id, instance: 'Blackwing Lair' },
        leader,
      );
      expect(moved).toMatchObject({ instance: 'Blackwing Lair', startsAt: raid.startsAt });

      expect(await run('raid-update', { eventId: raid.id, instance: '' }, leader)).toMatchObject({
        error: { code: 'INSTANCE_REQUIRED' },
      });

      const other = await createRaid({ kind: 'other', instance: 'Fishing contest', size: 5 });
      const cleared = await ok<RaidEvent>(
        'raid-update',
        { eventId: other.id, instance: '' },
        leader,
      );
      expect(cleared.instance).toBe('');

      // Omitting it leaves the instance as is.
      const untouched = await ok<RaidEvent>(
        'raid-update',
        { eventId: raid.id, notes: 'bring flasks' },
        leader,
      );
      expect(untouched.instance).toBe('Blackwing Lair');
    });

    it('clears out-of-range groups when moving and shrinking an approved raid together', async () => {
      const raid = await createRaid({ size: 20 });
      const eventId = raid.id;
      const tank = await ok<Signup>(
        'signup-set',
        { eventId, characterId: 'aeryn', status: 'accepted' },
        as('aeryn'),
      );
      await ok('roster-move', { signupId: tank.id, group: 4 }, leader);
      await ok('roster-approve', { eventId }, leader);
      expect(deps.raids.signups.get(tank.id)?.group).toBe(4);

      await ok('raid-update', { eventId, startsAt: raid.startsAt + HOUR, size: 10 }, leader);
      expect.soft(deps.raids.signups.get(tank.id)?.group).toBeNull();
      await ok('roster-approve', { eventId }, leader);
      expect(deps.raids.signups.get(tank.id)?.group).toBeLessThanOrEqual(2);
    });

    it('updates size and roleTargets (including after start), clears out-of-range groups before approval, and preserves seats after approval', async () => {
      const raid = await createRaid({ size: 40 });
      // Invalid size for raid and targets exceeding size are refused.
      expect(await run('raid-update', { eventId: raid.id, size: 15 }, leader)).toMatchObject({
        error: { code: 'SIZE_NOT_ALLOWED' },
      });
      expect(
        await run(
          'raid-update',
          { eventId: raid.id, size: 10, roleTargets: { tank: 4, healer: 4, melee: 3, ranged: 3 } },
          leader,
        ),
      ).toMatchObject({ error: { code: 'ROLE_TARGETS_TOO_BIG' } });

      // Before approval: shrinking 40 -> 20 clears manual group 6 (> 4) to null.
      const aerynSignup = await ok<Signup>(
        'signup-set',
        { eventId: raid.id, characterId: 'aeryn', status: 'accepted' },
        as('aeryn'),
      );
      await ok<Signup>('roster-move', { signupId: aerynSignup.id, group: 6 }, leader);
      const shrunk = await ok<RaidEvent>(
        'raid-update',
        { eventId: raid.id, size: 20, roleTargets: { tank: 2, healer: 5, melee: 7, ranged: 6 } },
        leader,
      );
      expect(shrunk.size).toBe(20);
      expect(shrunk.roleTargets).toEqual({ tank: 2, healer: 5, melee: 7, ranged: 6 });
      const afterShrink = await ok<Signup[]>('signup-list', { eventId: raid.id }, leader);
      expect(afterShrink.find((s) => s.id === aerynSignup.id)?.group).toBeNull();

      // After approval: shrinking 20 -> 10 preserves seated player and out-of-range group 4.
      await ok<Signup>('roster-move', { signupId: aerynSignup.id, group: 4 }, leader);
      await ok<RaidEvent>('roster-approve', { eventId: raid.id }, leader);
      await ok<RaidEvent>('raid-update', { eventId: raid.id, size: 10, roleTargets: null }, leader);
      const afterApprovedShrink = await ok<Signup[]>('signup-list', { eventId: raid.id }, leader);
      expect(afterApprovedShrink.find((s) => s.id === aerynSignup.id)).toMatchObject({
        roster: 'rostered',
        group: 4,
      });

      // After the raid has started: size/comp/notes can still change; a past startsAt still refuses.
      clock.advance(raid.startsAt + HOUR - clock.now());
      const midRaid = await ok<RaidEvent>(
        'raid-update',
        { eventId: raid.id, roleTargets: { tank: 2, healer: 3, melee: 3, ranged: 2 } },
        leader,
      );
      expect(midRaid.roleTargets).toEqual({ tank: 2, healer: 3, melee: 3, ranged: 2 });
      expect(
        await run('raid-update', { eventId: raid.id, startsAt: raid.startsAt }, leader),
      ).toMatchObject({ error: { code: 'RAID_IN_PAST' } });
    });

    it('lists upcoming raids with counts and my status', async () => {
      const raid = await createRaid();
      await createRaid({ startsAt: clock.now() + 30 * DAY });
      await ok(
        'signup-set',
        { eventId: raid.id, characterId: 'aeryn', status: 'tentative' },
        as('aeryn'),
      );
      const list = await ok<
        { event: RaidEvent; counts: Record<string, number>; myStatus: string | null }[]
      >('raid-list', {}, as('aeryn', 'member'));
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        myStatus: 'tentative',
        counts: { tentative: 1, accepted: 0 },
      });
    });

    it('shows members counts only; recruits and up see the signup list', async () => {
      const raid = await createRaid();
      await ok(
        'signup-set',
        { eventId: raid.id, characterId: 'aeryn', status: 'accepted' },
        as('aeryn'),
      );
      const asMember = await ok<Record<string, unknown>>(
        'raid-get',
        { eventId: raid.id },
        as('someone', 'member'),
      );
      expect(asMember).not.toHaveProperty('signups');
      const asRecruit = await ok<Record<string, unknown>>(
        'raid-get',
        { eventId: raid.id },
        as('dara', 'recruit'),
      );
      expect(asRecruit.signups).toHaveLength(1);
    });

    it('completes only after start and emits attendance', async () => {
      const raid = await createRaid();
      await ok(
        'signup-set',
        { eventId: raid.id, characterId: 'aeryn', status: 'accepted' },
        as('aeryn'),
      );
      await ok(
        'signup-set',
        { eventId: raid.id, characterId: 'cade', status: 'declined' },
        as('cade'),
      );
      expect(await run('raid-complete', { eventId: raid.id }, leader)).toMatchObject({
        error: { code: 'RAID_NOT_STARTED' },
      });
      clock.advance(3 * DAY);
      await ok('raid-complete', { eventId: raid.id }, leader);
      expect(deps.events.emitted.at(-1)).toEqual({
        guildId: G,
        type: 'raid-completed',
        payload: {
          eventId: raid.id,
          scheduleId: null,
          startsAt: raid.startsAt,
          attendees: [{ memberId: 'aeryn', characterId: 'aeryn' }],
        },
      });
    });
  });

  describe('raid types on events and schedules (#418)', () => {
    it('raid-create fills instance and size from raidTypeId, overriding either given', async () => {
      const raid = await createRaid({
        raidTypeId: 'hyjal-summit',
        instance: 'typed by hand',
        size: 10,
      });
      expect(raid).toMatchObject({
        instance: 'Hyjal Summit',
        size: 20,
        raidTypeId: 'hyjal-summit',
      });
    });

    it('raid-create refuses an unknown raid type', async () => {
      expect(
        await run('raid-create', { ...raidInput(), raidTypeId: 'nope' }, leader),
      ).toMatchObject({
        error: { code: 'RAID_TYPE_NOT_FOUND' },
      });
    });

    it('raid-update with raidTypeId sets the type and records a change for the coordinator', async () => {
      const raid = await createRaid({ instance: 'Molten Core', size: 10 });
      const updated = await ok<RaidEvent>(
        'raid-update',
        { eventId: raid.id, raidTypeId: 'onyxias-lair' },
        leader,
      );
      expect(updated).toMatchObject({
        instance: "Onyxia's Lair",
        size: 40,
        raidTypeId: 'onyxias-lair',
        updatedBy: 'leader-1',
      });
      expect(updated.raidTypeChange).toMatchObject({
        by: 'leader-1',
        raidTypeId: 'onyxias-lair',
        name: "Onyxia's Lair",
        size: 40,
        raidsCount: 1,
      });
    });

    it('raid-update refuses an unknown raid type', async () => {
      const raid = await createRaid();
      expect(
        await run('raid-update', { eventId: raid.id, raidTypeId: 'nope' }, leader),
      ).toMatchObject({ error: { code: 'RAID_TYPE_NOT_FOUND' } });
    });

    describe('raid-convert', () => {
      const seat = (raid: RaidEvent, id: string, group: number): Signup => ({
        id,
        guildId: G,
        eventId: raid.id,
        memberId: id,
        characterId: id,
        characterName: id,
        class: 'warrior',
        spec: 'protection',
        role: 'tank',
        alsoRoles: [],
        status: 'accepted',
        lateMinutes: null,
        note: null,
        signedUpAt: 0,
        updatedAt: 0,
        updatedBy: null,
        roster: 'rostered',
        group,
        queued: false,
        promotedAt: null,
      });

      it('converts to a smaller type, benching anyone whose group no longer exists', async () => {
        const raid = await createRaid({ instance: 'Hyjal Summit', size: 20 }); // 4 groups
        for (const [id, group] of [
          ['a', 1],
          ['b', 2],
          ['c', 3],
          ['d', 4],
        ] as const) {
          deps.raids.signups.set(id, seat(raid, id, group));
        }
        const converted = await ok<RaidEvent & { benched: Signup[] }>(
          'raid-convert',
          { eventId: raid.id, raidTypeId: 'barrow-deeps' },
          leader,
        );
        expect(converted).toMatchObject({
          instance: 'Barrow Deeps',
          size: 10,
          raidTypeId: 'barrow-deeps',
        });
        expect(converted.raidTypeChange).toMatchObject({
          name: 'Barrow Deeps',
          size: 10,
          raidsCount: 1,
        });
        expect(converted.benched.map((s) => s.id).sort()).toEqual(['c', 'd']);
        expect(deps.raids.signups.get('a')).toMatchObject({ roster: 'rostered', group: 1 });
        expect(deps.raids.signups.get('b')).toMatchObject({ roster: 'rostered', group: 2 });
        expect(deps.raids.signups.get('c')).toMatchObject({ roster: 'benched', group: null });
        expect(deps.raids.signups.get('d')).toMatchObject({ roster: 'benched', group: null });
      });

      it('refuses an unknown raid type', async () => {
        const raid = await createRaid();
        expect(
          await run('raid-convert', { eventId: raid.id, raidTypeId: 'nope' }, leader),
        ).toMatchObject({ error: { code: 'RAID_TYPE_NOT_FOUND' } });
      });

      it('refuses once the roster is approved and posted', async () => {
        const raid = await createRaid({ instance: 'Barrow Deeps', size: 10 });
        await ok('roster-approve', { eventId: raid.id }, leader);
        expect(
          await run('raid-convert', { eventId: raid.id, raidTypeId: 'hyjal-summit' }, leader),
        ).toMatchObject({ error: { code: 'ROSTER_APPROVED' } });
      });

      it('refuses to convert to a smaller type when its own role targets no longer fit', async () => {
        const raid = await createRaid({
          instance: "Onyxia's Lair",
          size: 40,
          roleTargets: { tank: 4, healer: 8, melee: 14, ranged: 14 },
        });
        expect(
          await run('raid-convert', { eventId: raid.id, raidTypeId: 'barrow-deeps' }, leader),
        ).toMatchObject({ error: { code: 'ROLE_TARGETS_TOO_BIG' } });
      });

      it('is leader-only', async () => {
        const raid = await createRaid();
        expect(
          await run('raid-convert', { eventId: raid.id, raidTypeId: 'hyjal-summit' }, as('aeryn')),
        ).toMatchObject({ error: { code: 'COMMAND_NOT_FOUND' } });
      });
    });

    describe('raid-split', () => {
      it('splits a 40 into 2 or 4, and a 20 into 2, recording the count for the coordinator', async () => {
        const forty = await createRaid({ instance: "Onyxia's Lair", size: 40 });
        const split2 = await ok<RaidEvent>(
          'raid-split',
          { eventId: forty.id, subRaidCount: 2 },
          leader,
        );
        expect(split2).toMatchObject({ subRaidCount: 2 });
        expect(split2.raidTypeChange).toMatchObject({
          name: "Onyxia's Lair",
          size: 20,
          raidsCount: 2,
        });

        const split4 = await ok<RaidEvent>(
          'raid-split',
          { eventId: forty.id, subRaidCount: 4 },
          leader,
        );
        expect(split4).toMatchObject({
          size: 40,
          subRaidCount: 4,
          raidTypeChange: { size: 10, raidsCount: 4 },
        });

        const twenty = await createRaid({ instance: 'Hyjal Summit', size: 20 });
        expect(
          await ok<RaidEvent>('raid-split', { eventId: twenty.id, subRaidCount: 2 }, leader),
        ).toMatchObject({ subRaidCount: 2, raidTypeChange: { size: 10, raidsCount: 2 } });
      });

      it('refuses a split that doesn’t land on a raid size', async () => {
        const twenty = await createRaid({ instance: 'Hyjal Summit', size: 20 });
        expect(
          await run('raid-split', { eventId: twenty.id, subRaidCount: 4 }, leader),
        ).toMatchObject({ error: { code: 'SUBRAID_SPLIT_INVALID' } });

        const ten = await createRaid({ instance: 'Barrow Deeps', size: 10 });
        expect(await run('raid-split', { eventId: ten.id, subRaidCount: 2 }, leader)).toMatchObject(
          { error: { code: 'SUBRAID_SPLIT_INVALID' } },
        );
      });

      it('un-splits back to one raid with null, clearing sub-raid leaders', async () => {
        const raid = await createRaid({ instance: "Onyxia's Lair", size: 40 });
        await ok('raid-split', { eventId: raid.id, subRaidCount: 2 }, leader);
        await ok(
          'signup-set',
          { eventId: raid.id, characterId: 'aeryn', status: 'accepted' },
          as('aeryn'),
        );
        await ok(
          'raid-subraid-leader',
          { eventId: raid.id, subRaid: 1, memberId: 'aeryn' },
          leader,
        );
        const unsplit = await ok<RaidEvent>(
          'raid-split',
          { eventId: raid.id, subRaidCount: null },
          leader,
        );
        expect(unsplit).toMatchObject({
          subRaidCount: null,
          subRaidLeaders: null,
          raidTypeChange: { size: 40, raidsCount: 1 },
        });
      });

      it('refuses once the roster is approved and posted', async () => {
        const raid = await createRaid({ instance: "Onyxia's Lair", size: 40 });
        await ok('roster-approve', { eventId: raid.id }, leader);
        expect(
          await run('raid-split', { eventId: raid.id, subRaidCount: 2 }, leader),
        ).toMatchObject({ error: { code: 'ROSTER_APPROVED' } });
      });

      it('is leader-only', async () => {
        const raid = await createRaid({ instance: "Onyxia's Lair", size: 40 });
        expect(
          await run('raid-split', { eventId: raid.id, subRaidCount: 2 }, as('aeryn')),
        ).toMatchObject({ error: { code: 'COMMAND_NOT_FOUND' } });
      });
    });

    describe('a split made with raid-split (#620)', () => {
      /** A 40 split four ways, with Aeryn leading its first sub-raid. */
      const splitForty = async () => {
        const raid = await createRaid({ instance: "Onyxia's Lair", size: 40 });
        await ok('raid-split', { eventId: raid.id, subRaidCount: 4 }, leader);
        await ok(
          'signup-set',
          { eventId: raid.id, characterId: 'aeryn', status: 'accepted' },
          as('aeryn'),
        );
        return ok<RaidEvent>(
          'raid-subraid-leader',
          { eventId: raid.id, subRaid: 1, memberId: 'aeryn' },
          leader,
        );
      };

      it.each([
        ['raid-convert', { raidTypeId: 'barrow-deeps' }],
        ['raid-update', { raidTypeId: 'barrow-deeps' }],
        ['raid-update', { size: 10 }],
        ['raid-update', { instance: 'Molten Core' }],
      ])('%s %o clears it and its leaders', async (name, change) => {
        const raid = await splitForty();
        expect(raid).toMatchObject({ subRaidCount: 4, subRaidLeaders: [{ subRaid: 1 }] });
        expect(await ok<RaidEvent>(name, { eventId: raid.id, ...change }, leader)).toMatchObject({
          subRaidCount: null,
          subRaidLeaders: null,
        });
      });

      it.each(['raid-convert', 'raid-update'])(
        '%s to a new type tells the channel',
        async (name) => {
          const raid = await splitForty();
          expect(
            await ok<RaidEvent>(name, { eventId: raid.id, raidTypeId: 'barrow-deeps' }, leader),
          ).toMatchObject({ raidTypeChange: { name: 'Barrow Deeps', size: 10, raidsCount: 1 } });
        },
      );

      it('stays when raid-update changes neither type, instance, nor size', async () => {
        const raid = await splitForty();
        expect(
          await ok<RaidEvent>('raid-update', { eventId: raid.id, name: 'Late night' }, leader),
        ).toMatchObject({
          name: 'Late night',
          subRaidCount: 4,
          subRaidLeaders: [{ subRaid: 1, memberId: 'aeryn' }],
        });
      });
    });

    describe('raid-subraid-leader', () => {
      it('assigns and clears a sub-raid’s leader', async () => {
        const raid = await createRaid({ instance: "Onyxia's Lair", size: 40 });
        await ok('raid-split', { eventId: raid.id, subRaidCount: 2 }, leader);
        await ok(
          'signup-set',
          { eventId: raid.id, characterId: 'aeryn', status: 'accepted' },
          as('aeryn'),
        );

        const assigned = await ok<RaidEvent>(
          'raid-subraid-leader',
          { eventId: raid.id, subRaid: 1, memberId: 'aeryn' },
          leader,
        );
        expect(assigned.subRaidLeaders).toEqual([{ subRaid: 1, memberId: 'aeryn' }]);

        const cleared = await ok<RaidEvent>(
          'raid-subraid-leader',
          { eventId: raid.id, subRaid: 1, memberId: null },
          leader,
        );
        expect(cleared.subRaidLeaders).toBeNull();
      });

      it('refuses a member who isn’t signed up, or a sub-raid the split doesn’t have', async () => {
        const raid = await createRaid({ instance: "Onyxia's Lair", size: 40 });
        await ok('raid-split', { eventId: raid.id, subRaidCount: 2 }, leader);
        expect(
          await run(
            'raid-subraid-leader',
            { eventId: raid.id, subRaid: 1, memberId: 'ghost' },
            leader,
          ),
        ).toMatchObject({ error: { code: 'MEMBER_NOT_SIGNED_UP' } });
        expect(
          await run(
            'raid-subraid-leader',
            { eventId: raid.id, subRaid: 3, memberId: null },
            leader,
          ),
        ).toMatchObject({ error: { code: 'SUBRAID_NOT_FOUND' } });
      });

      it('refuses a raid that isn’t split', async () => {
        const raid = await createRaid({ instance: "Onyxia's Lair", size: 40 });
        expect(
          await run(
            'raid-subraid-leader',
            { eventId: raid.id, subRaid: 1, memberId: null },
            leader,
          ),
        ).toMatchObject({ error: { code: 'SUBRAID_NOT_FOUND' } });
      });
    });

    it('schedule-create and schedule-update fill instance and size from raidTypeId', async () => {
      const schedule = await ok<Schedule>(
        'schedule-create',
        {
          name: 'MC nights',
          raidTypeId: 'hyjal-summit',
          weekdays: ['tue', 'thu'],
          time: '20:00',
          timeZone: 'America/New_York',
        },
        leader,
      );
      expect(schedule).toMatchObject({
        instance: 'Hyjal Summit',
        size: 20,
        raidTypeId: 'hyjal-summit',
      });

      const updated = await ok<Schedule>(
        'schedule-update',
        { scheduleId: schedule.id, raidTypeId: 'onyxias-lair' },
        leader,
      );
      expect(updated).toMatchObject({
        instance: "Onyxia's Lair",
        size: 40,
        raidTypeId: 'onyxias-lair',
      });
    });

    it('schedule-materialize carries the schedule’s raid type onto the raids it creates', async () => {
      const schedule = await ok<Schedule>(
        'schedule-create',
        {
          name: 'MC nights',
          raidTypeId: 'barrow-deeps',
          weekdays: ['tue', 'thu'],
          time: '20:00',
          timeZone: 'America/New_York',
        },
        leader,
      );
      const { created } = await ok<{ created: RaidEvent[] }>(
        'schedule-materialize',
        { scheduleId: schedule.id },
        leader,
      );
      expect(created.length).toBeGreaterThan(0);
      for (const raid of created) {
        expect(raid).toMatchObject({
          instance: 'Barrow Deeps',
          size: 10,
          raidTypeId: 'barrow-deeps',
        });
      }
    });
  });

  describe('several raids in one night', () => {
    const onyThenBd = [{ raidTypeId: 'onyxias-lair' }, { raidTypeId: 'barrow-deeps', groups: 2 }];

    it('raid-create runs the raids back to back on one signup, split by its split raid', async () => {
      const raid = await createRaid({ parts: onyThenBd, instance: 'ignored', size: 40 });
      expect(raid).toMatchObject({
        instance: "Onyxia's Lair, then Barrow Deeps ×2",
        size: 20,
        subRaidCount: 2,
        raidTypeId: 'onyxias-lair',
        parts: [
          { raidTypeId: 'onyxias-lair', name: "Onyxia's Lair", size: 40, groups: 1 },
          { raidTypeId: 'barrow-deeps', name: 'Barrow Deeps', size: 10, groups: 2 },
        ],
      });
    });

    it('raid-create makes Barrow Deeps ×2 a 20 split in two', async () => {
      const raid = await createRaid({ parts: [{ raidTypeId: 'barrow-deeps', groups: 2 }] });
      expect(raid).toMatchObject({ instance: 'Barrow Deeps ×2', size: 20, subRaidCount: 2 });
    });

    it('treats one raid in one group as a plain raid type', async () => {
      const raid = await createRaid({ parts: [{ raidTypeId: 'hyjal-summit' }] });
      expect(raid).toMatchObject({ instance: 'Hyjal Summit', size: 20, parts: null });
      expect(raid.subRaidCount ?? null).toBeNull();
    });

    it('refuses raids that cannot share a night, an unknown type, other kinds, and both fields', async () => {
      expect(
        await run(
          'raid-create',
          {
            ...raidInput(),
            parts: [
              { raidTypeId: 'barrow-deeps', groups: 2 },
              { raidTypeId: 'hyjal-summit', groups: 2 },
            ],
          },
          leader,
        ),
      ).toMatchObject({ error: { code: 'PARTS_INVALID' } });
      expect(
        await run('raid-create', { ...raidInput(), parts: [{ raidTypeId: 'nope' }] }, leader),
      ).toMatchObject({ error: { code: 'RAID_TYPE_NOT_FOUND' } });
      expect(
        await run(
          'raid-create',
          { ...raidInput(), kind: 'dungeon', size: 5, parts: onyThenBd },
          leader,
        ),
      ).toMatchObject({ error: { code: 'PARTS_RAID_ONLY' } });
      expect(
        await run(
          'raid-create',
          { ...raidInput(), raidTypeId: 'hyjal-summit', parts: onyThenBd },
          leader,
        ),
      ).toMatchObject({ success: false });
    });

    it('raid-update changes the raids and tells the coordinator, then a type by hand drops them', async () => {
      const raid = await createRaid({ instance: "Onyxia's Lair", size: 40 });
      const night = await ok<RaidEvent>(
        'raid-update',
        { eventId: raid.id, parts: onyThenBd },
        leader,
      );
      expect(night).toMatchObject({ size: 20, subRaidCount: 2 });
      expect(night.raidTypeChange).toMatchObject({
        name: "Onyxia's Lair, then Barrow Deeps ×2",
        size: 20,
        raidsCount: 1,
      });
      const one = await ok<RaidEvent>(
        'raid-update',
        { eventId: raid.id, raidTypeId: 'hyjal-summit' },
        leader,
      );
      expect(one).toMatchObject({
        instance: 'Hyjal Summit',
        size: 20,
        parts: null,
        subRaidCount: null,
      });
    });

    it('raid-update refuses new raids once the roster is approved and posted', async () => {
      const raid = await createRaid({ parts: onyThenBd });
      await ok('roster-approve', { eventId: raid.id }, leader);
      expect(
        await run(
          'raid-update',
          { eventId: raid.id, parts: [{ raidTypeId: 'hyjal-summit' }] },
          leader,
        ),
      ).toMatchObject({ error: { code: 'ROSTER_APPROVED' } });
    });

    it('raid-split refuses a night split by its raids; raid-convert makes it one raid', async () => {
      const raid = await createRaid({ parts: onyThenBd });
      expect(
        await run('raid-split', { eventId: raid.id, subRaidCount: null }, leader),
      ).toMatchObject({ error: { code: 'SPLIT_BY_PARTS' } });
      const converted = await ok<RaidEvent>(
        'raid-convert',
        { eventId: raid.id, raidTypeId: 'hyjal-summit' },
        leader,
      );
      expect(converted).toMatchObject({
        instance: 'Hyjal Summit',
        parts: null,
        subRaidCount: null,
      });
    });

    it('a schedule copies its raids and split onto every raid it makes', async () => {
      const schedule = await ok<Schedule>(
        'schedule-create',
        {
          name: 'Wednesday',
          parts: onyThenBd,
          weekdays: ['thu', 'sat'],
          time: '20:00',
          timeZone: 'America/New_York',
        },
        leader,
      );
      expect(schedule).toMatchObject({
        instance: "Onyxia's Lair, then Barrow Deeps ×2",
        size: 20,
        parts: [{ groups: 1 }, { groups: 2 }],
      });
      const { created } = await ok<{ created: RaidEvent[] }>(
        'schedule-materialize',
        { scheduleId: schedule.id },
        leader,
      );
      expect(created.length).toBeGreaterThan(2);
      for (const raid of created) {
        expect(raid).toMatchObject({
          instance: "Onyxia's Lair, then Barrow Deeps ×2",
          size: 20,
          subRaidCount: 2,
          parts: schedule.parts,
        });
      }
    });

    it('schedule-update sets new raids, refuses both fields, and drops them for a hand-typed size', async () => {
      const schedule = await ok<Schedule>(
        'schedule-create',
        {
          name: 'Wednesday',
          raidTypeId: 'hyjal-summit',
          weekdays: ['wed'],
          time: '20:00',
          timeZone: 'America/New_York',
        },
        leader,
      );
      const night = await ok<Schedule>(
        'schedule-update',
        { scheduleId: schedule.id, parts: [{ raidTypeId: 'barrow-deeps', groups: 4 }] },
        leader,
      );
      expect(night).toMatchObject({ instance: 'Barrow Deeps ×4', size: 40 });
      expect(
        await run(
          'schedule-update',
          { scheduleId: schedule.id, raidTypeId: 'hyjal-summit', parts: onyThenBd },
          leader,
        ),
      ).toMatchObject({ success: false });
      const typed = await ok<Schedule>(
        'schedule-update',
        { scheduleId: schedule.id, instance: 'Molten Core', size: 40 },
        leader,
      );
      expect(typed).toMatchObject({ instance: 'Molten Core', parts: null });
    });

    it.each([
      ['other', { kind: 'other' }],
      ['battleground', { kind: 'battleground' }],
    ])('schedule-update drops the raids when the kind becomes %s (#620)', async (kind, change) => {
      const schedule = await ok<Schedule>(
        'schedule-create',
        {
          name: 'Wednesday',
          parts: [{ raidTypeId: 'barrow-deeps', groups: 4 }],
          weekdays: ['wed'],
          time: '20:00',
          timeZone: 'America/New_York',
        },
        leader,
      );
      const renamed = await ok<Schedule>(
        'schedule-update',
        { scheduleId: schedule.id, name: 'Late Wednesday' },
        leader,
      );
      expect(renamed.parts).toMatchObject([{ groups: 4 }]);
      expect(
        await ok<Schedule>('schedule-update', { scheduleId: schedule.id, ...change }, leader),
      ).toMatchObject({ kind, size: 40, parts: null });
    });
  });

  describe('signups', () => {
    it('signs up with your own character and emits signup-changed', async () => {
      const raid = await createRaid();
      const signup = await ok<Signup>(
        'signup-set',
        { eventId: raid.id, characterId: 'aeryn', status: 'accepted', note: 'can tank' },
        as('aeryn'),
      );
      expect(signup).toMatchObject({
        memberId: 'aeryn',
        characterName: 'Aeryn',
        class: 'warrior',
        role: 'tank',
        roster: 'pending',
        group: null,
        note: 'can tank',
      });
      expect(deps.events.emitted).toEqual([
        {
          guildId: G,
          type: 'signup-changed',
          payload: {
            eventId: raid.id,
            memberId: 'aeryn',
            characterId: 'aeryn',
            from: null,
            to: 'accepted',
          },
        },
      ]);
    });

    it("refuses someone else's character unless you are a leader", async () => {
      const raid = await createRaid();
      expect(
        await run(
          'signup-set',
          { eventId: raid.id, characterId: 'aeryn', status: 'accepted' },
          as('bram'),
        ),
      ).toMatchObject({
        error: { code: 'CHARACTER_NOT_FOUND' },
      });
      const forAeryn = await ok<Signup>(
        'signup-set',
        { eventId: raid.id, characterId: 'aeryn', status: 'accepted' },
        leader,
      );
      expect(forAeryn.memberId).toBe('aeryn');
    });

    it('keeps one signup per member and their place in line', async () => {
      const raid = await createRaid();
      const first = await ok<Signup>(
        'signup-set',
        { eventId: raid.id, characterId: 'dara', status: 'tentative' },
        as('dara', 'recruit'),
      );
      clock.advance(HOUR);
      const swapped = await ok<Signup>(
        'signup-set',
        { eventId: raid.id, characterId: 'daralt', status: 'accepted' },
        as('dara', 'recruit'),
      );
      expect(swapped.id).toBe(first.id);
      expect(swapped).toMatchObject({
        characterId: 'daralt',
        class: 'rogue',
        status: 'accepted',
        signedUpAt: first.signedUpAt,
      });
      expect(swapped.updatedAt).toBe(first.signedUpAt + HOUR);
      expect(
        await ok<Signup[]>('signup-list', { eventId: raid.id }, as('dara', 'recruit')),
      ).toHaveLength(1);
    });

    describe('raid-get signup notes follow the signup-list rule', () => {
      const notesFor = async (access: 'guild' | 'open', caller: Caller) => {
        const raid = await createRaid({ access });
        for (const id of ['aeryn', 'cade']) {
          await ok(
            'signup-set',
            { eventId: raid.id, characterId: id, status: 'tentative', note: `note ${id}` },
            as(id),
          );
        }
        const got = await ok<{ signups: Signup[]; mine: Signup | null }>(
          'raid-get',
          { eventId: raid.id },
          caller,
        );
        const listed = await ok<Signup[]>('signup-list', { eventId: raid.id }, caller);
        const notes = (rows: Signup[]) =>
          Object.fromEntries(rows.map((s) => [s.memberId, s.note]).sort());
        expect(notes(got.signups)).toEqual(notes(listed));
        return { notes: notes(got.signups), mine: got.mine?.note ?? null };
      };

      it('for a recruit on a guild raid', async () => {
        expect(await notesFor('guild', as('dara', 'recruit'))).toEqual({
          notes: { aeryn: null, cade: null },
          mine: null,
        });
      });

      it('for a friend on an open raid', async () => {
        expect(await notesFor('open', as('bram', 'friend'))).toEqual({
          notes: { aeryn: null, cade: null },
          mine: null,
        });
      });

      it('for a raider with their own note', async () => {
        expect(await notesFor('guild', as('cade'))).toEqual({
          notes: { aeryn: null, cade: 'note cade' },
          mine: 'note cade',
        });
      });

      it('for a leader', async () => {
        expect(await notesFor('guild', leader)).toEqual({
          notes: { aeryn: 'note aeryn', cade: 'note cade' },
          mine: null,
        });
      });
    });

    it('hides other members’ signup notes from non-leaders in signup-list', async () => {
      const raid = await createRaid();
      await ok(
        'signup-set',
        { eventId: raid.id, characterId: 'aeryn', status: 'tentative', note: 'personal plans' },
        as('aeryn'),
      );
      await ok(
        'signup-set',
        { eventId: raid.id, characterId: 'cade', status: 'tentative', note: 'work call' },
        as('cade'),
      );
      // A raider sees their own note, not someone else's.
      const asCade = await ok<Signup[]>('signup-list', { eventId: raid.id }, as('cade'));
      expect(asCade.find((s) => s.memberId === 'cade')?.note).toBe('work call');
      expect(asCade.find((s) => s.memberId === 'aeryn')?.note).toBeNull();
      // Leaders see every note.
      const asLeader = await ok<Signup[]>('signup-list', { eventId: raid.id }, leader);
      expect(asLeader.find((s) => s.memberId === 'aeryn')?.note).toBe('personal plans');
      expect(asLeader.find((s) => s.memberId === 'cade')?.note).toBe('work call');
    });

    it('does not emit when nothing changed', async () => {
      const raid = await createRaid();
      await ok(
        'signup-set',
        { eventId: raid.id, characterId: 'aeryn', status: 'accepted' },
        as('aeryn'),
      );
      await ok(
        'signup-set',
        { eventId: raid.id, characterId: 'aeryn', status: 'accepted', note: 'late-ish' },
        as('aeryn'),
      );
      expect(deps.events.emitted).toHaveLength(1);
    });

    it('stops raider changes once a raid has started', async () => {
      const raid = await createRaid();
      clock.advance(3 * DAY);
      expect(
        await run(
          'signup-set',
          { eventId: raid.id, characterId: 'cade', status: 'accepted' },
          as('cade'),
        ),
      ).toMatchObject({
        error: { code: 'RAID_STARTED' },
      });
    });

    it("hides other people's signup detail from non-leaders", async () => {
      const raid = await createRaid();
      await ok(
        'signup-set',
        { eventId: raid.id, characterId: 'aeryn', status: 'accepted' },
        as('aeryn'),
      );
      expect(
        await run('signup-get', { eventId: raid.id, memberId: 'aeryn' }, as('cade')),
      ).toMatchObject({
        error: { code: 'FORBIDDEN' },
      });
      expect(await ok<Signup>('signup-get', { eventId: raid.id }, as('aeryn'))).toMatchObject({
        status: 'accepted',
      });
      expect(
        await ok<Signup>('signup-get', { eventId: raid.id, memberId: 'aeryn' }, leader),
      ).toMatchObject({ status: 'accepted' });
    });

    it('lists accepted before tentative, then by signup time', async () => {
      const raid = await createRaid();
      await ok(
        'signup-set',
        { eventId: raid.id, characterId: 'cade', status: 'tentative' },
        as('cade'),
      );
      clock.advance(HOUR);
      await ok(
        'signup-set',
        { eventId: raid.id, characterId: 'aeryn', status: 'accepted' },
        as('aeryn'),
      );
      const list = await ok<Signup[]>('signup-list', { eventId: raid.id }, as('dara', 'recruit'));
      expect(list.map((s) => s.characterId)).toEqual(['aeryn', 'cade']);
      expect(
        await ok<Signup[]>(
          'signup-list',
          { eventId: raid.id, statuses: ['tentative'] },
          as('dara', 'recruit'),
        ),
      ).toHaveLength(1);
    });
  });

  describe('roster', () => {
    let raid: RaidEvent;
    const signupFor = async (characterId: string, memberId: string) =>
      ok<Signup>(
        'signup-set',
        { eventId: raid.id, characterId, status: 'accepted' },
        as(memberId, 'recruit'),
      );

    beforeEach(async () => {
      raid = await createRaid(); // 10-person: 2 groups
    });

    it('takes someone out of a group or Standby with group null', async () => {
      const s = await signupFor('aeryn', 'aeryn');
      await ok('roster-move', { signupId: s.id, group: 2 }, leader);
      expect(await run('roster-move', { signupId: s.id, group: null }, leader)).toMatchObject({
        success: true,
        data: { roster: 'pending', group: null },
        reasoning: 'Aeryn → unassigned',
      });
      await ok('roster-bench', { signupId: s.id }, leader);
      expect(
        await ok<Signup>('roster-move', { signupId: s.id, group: null }, leader),
      ).toMatchObject({
        roster: 'pending',
        group: null,
      });
      expect(await run('roster-move', { signupId: s.id, group: null }, leader)).toMatchObject({
        success: true,
        reasoning: 'Aeryn is already unassigned',
      });
    });

    it('moves into groups of five within range', async () => {
      const s = await signupFor('aeryn', 'aeryn');
      expect(await ok<Signup>('roster-move', { signupId: s.id, group: 2 }, leader)).toMatchObject({
        roster: 'rostered',
        group: 2,
      });
      expect(await run('roster-move', { signupId: s.id, group: 3 }, leader)).toMatchObject({
        error: { code: 'GROUP_OUT_OF_RANGE' },
      });
    });

    it('lets a group go past five mid-swap, and refuses approval until it is back to five', async () => {
      const s = await signupFor('aeryn', 'aeryn');
      for (let i = 0; i < 5; i++) {
        deps.raids.signups.set(`filler-${i}`, {
          ...s,
          id: `filler-${i}`,
          memberId: `m${i}`,
          roster: 'rostered',
          group: 1,
        });
      }
      expect(await ok<Signup>('roster-move', { signupId: s.id, group: 1 }, leader)).toMatchObject({
        roster: 'rostered',
        group: 1,
      });
      expect(await run('roster-approve', { eventId: raid.id }, leader)).toMatchObject({
        error: { code: 'GROUP_OVER_SIZE', message: 'Group 1 has 6 of 5 seats' },
      });
      expect(deps.events.emitted.some((e) => e.type === 'roster-approved')).toBe(false);

      await ok('roster-move', { signupId: 'filler-4', group: 2 }, leader);
      const approved = await ok<RaidEvent>('roster-approve', { eventId: raid.id }, leader);
      expect(approved.rosterApprovedAt).not.toBeNull();
      expect(deps.raids.signups.get(s.id)).toMatchObject({ roster: 'rostered', group: 1 });
    });

    describe('roster-spec (#411)', () => {
      const enhSignup = () =>
        ok<Signup>(
          'signup-set',
          {
            eventId: raid.id,
            characterId: 'cade',
            status: 'accepted',
            spec: 'enhancement',
            alsoRoles: ['healer'],
          },
          as('cade', 'raider'),
        );

      it("changes the roster's spec and role only; the signup keeps what they chose", async () => {
        const s = await enhSignup();
        expect(s).toMatchObject({ spec: 'enhancement', role: 'melee', alsoRoles: ['healer'] });
        const changed = await run('roster-spec', { signupId: s.id, spec: 'restoration' }, leader);
        expect(changed).toMatchObject({
          success: true,
          reasoning: 'Cade plays Restoration (healer) for this raid; signed up Enhancement',
        });
        expect(deps.raids.signups.get(s.id)).toMatchObject({
          spec: 'enhancement',
          role: 'melee',
          alsoRoles: ['healer'],
          rosterSpec: 'restoration',
          rosterRole: 'healer',
        });
        expect(deps.events.emitted.filter((e) => e.type === 'signup-changed')).toHaveLength(1);

        // Their own spec, or null, puts them back as signed up.
        await ok('roster-spec', { signupId: s.id, spec: 'enhancement' }, leader);
        expect(deps.raids.signups.get(s.id)).toMatchObject({ rosterSpec: null, rosterRole: null });
        expect(await run('roster-spec', { signupId: s.id, spec: null }, leader)).toMatchObject({
          success: true,
          reasoning: 'Cade already plays Enhancement, as signed up',
        });
      });

      it("refuses another class's spec, and a role they didn't sign up to play", async () => {
        const s = await enhSignup();
        const wrongClass = await run('roster-spec', { signupId: s.id, spec: 'protection' }, leader);
        expect(wrongClass).toMatchObject({ error: { code: 'INVALID_SPEC' } });
        const notOffered = await run('roster-spec', { signupId: s.id, spec: 'elemental' }, leader);
        expect(notOffered).toMatchObject({
          error: { code: 'ROLE_NOT_OFFERED', message: "Cade didn't sign up to play ranged" },
        });
        expect(deps.raids.signups.get(s.id)?.rosterSpec ?? null).toBeNull();
      });

      it("plays their own spec in its own role when they signed up in one it doesn't play", async () => {
        // A Restoration Shaman signed up as melee DPS: Restoration fixes the role.
        const s = await ok<Signup>(
          'signup-set',
          { eventId: raid.id, characterId: 'cade', status: 'accepted', role: 'melee' },
          as('cade', 'raider'),
        );
        expect(s).toMatchObject({ spec: 'restoration', role: 'melee' });
        expect(
          await run('roster-spec', { signupId: s.id, spec: 'restoration' }, leader),
        ).toMatchObject({
          success: true,
          reasoning:
            'Cade plays Restoration (healer) for this raid; signed up Restoration as melee',
        });
        expect(deps.raids.signups.get(s.id)).toMatchObject({
          spec: 'restoration',
          role: 'melee',
          rosterSpec: 'restoration',
          rosterRole: 'healer',
        });
        // Null puts them back as signed up.
        await ok('roster-spec', { signupId: s.id, spec: null }, leader);
        expect(deps.raids.signups.get(s.id)).toMatchObject({ rosterSpec: null, rosterRole: null });
      });

      it("takes the roles their character's roster entry lists now, not only at signup", async () => {
        const s = await enhSignup();
        const cade = (await deps.members.getCharacter(G, 'cade'))!;
        // Their roster entry gained ranged after they signed up.
        vi.spyOn(deps.members, 'getCharacter').mockResolvedValue({
          ...cade,
          alsoRoles: ['ranged'],
        });
        expect(
          await run('roster-spec', { signupId: s.id, spec: 'elemental' }, leader),
        ).toMatchObject({ success: true });
        expect(deps.raids.signups.get(s.id)).toMatchObject({
          alsoRoles: ['healer'],
          rosterSpec: 'elemental',
          rosterRole: 'ranged',
        });
      });

      it('is for leaders only', async () => {
        const s = await enhSignup();
        const input = { signupId: s.id, spec: 'restoration' };
        expect((await run('roster-spec', input, as('cade'))).success).toBe(false);
      });

      it("seats with the roster's role, and a seated player's own spec change unseats them", async () => {
        const s = await enhSignup();
        await ok('roster-move', { signupId: s.id, group: 1 }, leader);
        await ok('roster-spec', { signupId: s.id, spec: 'restoration' }, leader);

        // A status change keeps the seat and the leader's spec.
        await ok(
          'signup-set',
          { eventId: raid.id, characterId: 'cade', status: 'late', lateMinutes: 15 },
          as('cade', 'raider'),
        );
        expect(deps.raids.signups.get(s.id)).toMatchObject({
          roster: 'rostered',
          group: 1,
          rosterSpec: 'restoration',
        });

        // Their own spec change takes them off the roster and drops the leader's spec.
        await ok(
          'signup-set',
          {
            eventId: raid.id,
            characterId: 'cade',
            status: 'late',
            lateMinutes: 15,
            spec: 'elemental',
          },
          as('cade', 'raider'),
        );
        expect(deps.raids.signups.get(s.id)).toMatchObject({
          spec: 'elemental',
          role: 'ranged',
          roster: 'pending',
          group: null,
          rosterSpec: null,
          rosterRole: null,
          // For the coordinator's ops alert (#412).
          specUnseat: { from: 'enhancement', to: 'elemental', group: 1 },
        });
      });

      it('drops a stale roster spec when an unseated player changes their own spec', async () => {
        const s = await enhSignup();
        await ok('roster-spec', { signupId: s.id, spec: 'restoration' }, leader);
        await ok(
          'signup-set',
          { eventId: raid.id, characterId: 'cade', status: 'accepted', spec: 'restoration' },
          as('cade', 'raider'),
        );
        expect(deps.raids.signups.get(s.id)).toMatchObject({
          spec: 'restoration',
          roster: 'pending',
          rosterSpec: null,
        });
        // Not seated, so nothing to tell the ops channel.
        expect(deps.raids.signups.get(s.id)?.specUnseat ?? null).toBeNull();
      });
    });

    it('benches, and drops the roster spot when they swap characters', async () => {
      const s = await signupFor('dara', 'dara');
      await ok('roster-move', { signupId: s.id, group: 1 }, leader);
      const swapped = await ok<Signup>(
        'signup-set',
        { eventId: raid.id, characterId: 'daralt', status: 'accepted' },
        as('dara', 'recruit'),
      );
      expect(swapped).toMatchObject({ roster: 'pending', group: null });
      expect(await ok<Signup>('roster-bench', { signupId: s.id }, leader)).toMatchObject({
        roster: 'benched',
        group: null,
      });
    });

    it('refuses to roster a declined signup', async () => {
      const s = await ok<Signup>(
        'signup-set',
        { eventId: raid.id, characterId: 'cade', status: 'declined' },
        as('cade'),
      );
      expect(await run('roster-move', { signupId: s.id, group: 1 }, leader)).toMatchObject({
        error: { code: 'SIGNUP_DECLINED' },
      });
    });

    it('removes a signup through the confirm flow and emits it', async () => {
      const s = await signupFor('aeryn', 'aeryn');
      const { preview, result } = await previewAndConfirm(
        registry,
        { name: 'roster-remove', input: { signupId: s.id }, caller: leader },
        deps,
      );
      expect(preview).toMatchObject({
        success: true,
        data: { preview: { willRemove: { id: s.id } } },
      });
      expect(result.success).toBe(true);
      expect(deps.raids.signups.has(s.id)).toBe(false);
      expect(deps.events.emitted.at(-1)).toMatchObject({
        type: 'signup-changed',
        payload: { from: 'accepted', to: null },
      });
    });

    it('is leader-only', async () => {
      const s = await signupFor('aeryn', 'aeryn');
      expect(await run('roster-move', { signupId: s.id, group: 1 }, as('aeryn'))).toMatchObject({
        error: { code: 'COMMAND_NOT_FOUND' },
      });
      expect(await run('roster-draft', { eventId: raid.id }, as('aeryn'))).toMatchObject({
        error: { code: 'COMMAND_NOT_FOUND' },
      });
    });

    it('roster-draft seats the comp in groups, keeping a leader-placed group, without approving', async () => {
      const tank = await signupFor('aeryn', 'aeryn');
      const paladin = await signupFor('bramble', 'bram');
      const shaman = await signupFor('cade', 'cade');
      const mage = await signupFor('dara', 'dara');
      await ok('roster-move', { signupId: mage.id, group: 2 }, leader);

      const result = await run('roster-draft', { eventId: raid.id }, leader);
      expect(result).toMatchObject({
        success: true,
        data: { seated: 4, placed: 3, left: 0 },
        reasoning: 'Seated 4 in 2 groups',
      });
      const seat = (id: string) => deps.raids.signups.get(id);
      // The tank goes to Group 1, the healers together, and the leader's pick for the mage stands.
      expect(seat(tank.id)).toMatchObject({ roster: 'rostered', group: 1 });
      expect(seat(mage.id)).toMatchObject({ roster: 'rostered', group: 2 });
      expect(seat(paladin.id)).toMatchObject({ roster: 'rostered', group: 1 });
      expect(seat(shaman.id)).toMatchObject({ roster: 'rostered', group: 1 });
      expect(deps.raids.events.get(raid.id)?.rosterApprovedAt).toBeNull();
      expect(deps.events.emitted.some((e) => e.type === 'roster-approved')).toBe(false);
    });

    it('roster-approve adopts every seat in an untouched bot draft', async () => {
      const input = { eventId: raid.id };
      const system = makeCaller('officer', { surface: 'system', memberId: undefined });
      await signupFor('aeryn', 'aeryn');
      await signupFor('cade', 'cade');
      await ok('roster-draft', input, system);
      const drafted = await ok<Signup[]>('signup-list', input, leader);
      expect(drafted.map((s) => s.rosterDrafted)).toEqual([true, true]);

      const approved = await ok<RaidEvent>('roster-approve', input, leader);
      const seats = await ok<Signup[]>('signup-list', input, leader);
      expect.soft(seats.map((s) => s.rosterDrafted)).toEqual([false, false]);
      expect.soft(hasRosterDecision(approved, seats)).toBe(true);
      // Older approvals can still carry the original bot marks.
      expect(hasRosterDecision(approved, drafted)).toBe(true);
    });

    it("the bot's draft seats a suggestion, not a decision, until a leader makes it theirs (#416)", async () => {
      const small = await createRaid({
        kind: 'other',
        roleTargets: { tank: 1, healer: 1, dps: 1 },
        size: 3,
      });
      raid = small;
      await signupFor('aeryn', 'aeryn');
      const flex = await signupFor('bramble', 'bram');
      await signupFor('dara', 'dara');
      const raider = await signupFor('cade', 'cade');
      const system = makeCaller('officer', { surface: 'system', memberId: undefined });

      await ok('roster-draft', { eventId: small.id }, system);
      const all = () => [...deps.raids.signups.values()].filter((s) => s.eventId === small.id);
      expect(deps.raids.signups.get(raider.id)).toMatchObject({
        roster: 'rostered',
        group: 1,
        rosterDrafted: true,
      });
      // Full by the bot's draft alone, but nobody decided yet: the card still has no cap.
      expect(hasRosterDecision(small, all())).toBe(false);

      // A leader's move makes that seat theirs.
      await ok('roster-move', { signupId: raider.id, group: 1 }, leader);
      expect(deps.raids.signups.get(raider.id)?.rosterDrafted).toBe(false);
      // Generate groups by a leader adopts the rest of the bot's draft.
      await ok('roster-draft', { eventId: small.id }, leader);
      expect(all().some((s) => s.rosterDrafted)).toBe(false);
      expect(hasRosterDecision(small, all())).toBe(true);
      expect(deps.raids.signups.get(flex.id)).toMatchObject({ roster: 'pending' });
    });

    it('roster-draft leaves going signups the comp has no seat for unassigned, never benched', async () => {
      const small = await createRaid({
        kind: 'other',
        roleTargets: { tank: 1, healer: 1, dps: 1 },
        size: 3,
      });
      raid = small;
      await signupFor('aeryn', 'aeryn');
      // Two healers for one healer seat: Bram is a flex raider, Cade a raider, so Bram sits out.
      const flex = await signupFor('bramble', 'bram');
      await signupFor('dara', 'dara');
      const raider = await signupFor('cade', 'cade');

      expect(await run('roster-draft', { eventId: small.id }, leader)).toMatchObject({
        success: true,
        data: { seated: 3, left: 1 },
        reasoning: 'Seated 3 in 1 group; 1 left unassigned',
      });
      expect(deps.raids.signups.get(raider.id)).toMatchObject({ roster: 'rostered', group: 1 });
      expect(deps.raids.signups.get(flex.id)).toMatchObject({ roster: 'pending', group: null });
    });
  });

  describe('comp-suggest', () => {
    it('seats a flex raider like anyone else, falling to Standby only when the comp has no room', async () => {
      // Tank, healer, and dps slots exactly match the raid size, so there's no spare seat.
      const raid = await createRaid({
        kind: 'other',
        roleTargets: { tank: 1, healer: 1, dps: 1 },
        size: 3,
      });
      await ok(
        'signup-set',
        { eventId: raid.id, characterId: 'bramble', status: 'accepted' },
        as('bram'),
      );
      clock.advance(HOUR);
      await ok(
        'signup-set',
        { eventId: raid.id, characterId: 'cade', status: 'accepted' },
        as('cade'),
      );
      await ok(
        'signup-set',
        { eventId: raid.id, characterId: 'aeryn', status: 'accepted' },
        as('aeryn'),
      );
      const daraSignup = await ok<Signup>(
        'signup-set',
        { eventId: raid.id, characterId: 'dara', status: 'accepted' },
        as('dara'),
      );
      expect(daraSignup.status).toBe('accepted');

      const result = await run('comp-suggest', { eventId: raid.id }, as('aeryn'));
      expect(result.success).toBe(true);
      const data = result.data as {
        selected: { signup: { name: string }; code: string }[];
        bench: { signup: { name: string }; code: string; reason: string }[];
        gaps: { kind: string }[];
      };
      const codes = Object.fromEntries(data.selected.map((d) => [d.signup.name, d.code]));
      // Cade (raider) beats Bramble (flex raider) for the one healer slot; the comp's rank
      // priority decides, not a forced override of Bram's answer.
      expect(codes).toEqual({ Aeryn: 'role', Cade: 'role', Dara: 'role' });
      expect(
        data.bench.map((d) => ({ name: d.signup.name, code: d.code, reason: d.reason })),
      ).toEqual([{ name: 'Bramble', code: 'role-full', reason: 'healer slots full (1/1)' }]);
    });

    it('lets flex raiders sign up in full on open raids, and approves rosters via roster-approve', async () => {
      const openRaid = await createRaid({ access: 'open', size: 10 });
      const bramSignup = await ok<Signup>(
        'signup-set',
        { eventId: openRaid.id, characterId: 'bramble', status: 'accepted' },
        as('bram'),
      );
      expect(bramSignup.status).toBe('accepted');

      const approved = await ok<RaidEvent>('roster-approve', { eventId: openRaid.id }, leader);
      expect(approved.rosterApprovedAt).not.toBeNull();
      expect(approved.rosterApprovedBy).toBe('leader-1');

      // Approval materialized Bram's drafted seat and group onto the signup row.
      const afterApprove = await ok<Signup[]>('signup-list', { eventId: openRaid.id }, leader);
      expect(afterApprove.find((s) => s.id === bramSignup.id)).toMatchObject({
        roster: 'rostered',
        group: 1,
      });

      // Approving doesn't lock the raid: a late answer stays pending until a leader seats it.
      expect(approved.status).toBe('open');
      const lateComer = await ok<Signup>(
        'signup-set',
        { eventId: openRaid.id, characterId: 'aeryn', status: 'accepted' },
        as('aeryn'),
      );
      expect(lateComer.roster).toBe('pending');

      // Moving them bumps updatedAt and records updatedBy.
      clock.advance(HOUR);
      const seated = await ok<Signup>('roster-move', { signupId: lateComer.id, group: 1 }, leader);
      expect(seated.roster).toBe('rostered');
      expect(seated.updatedBy).toBe('leader-1');
      expect(seated.updatedAt).toBeGreaterThan(lateComer.updatedAt);
    });

    it('roster-approve materializes drafted seats, groups, and overflow Standby, preserving leader-assigned groups', async () => {
      const event = await createRaid({
        kind: 'other',
        size: 2,
        roleTargets: { tank: 1, healer: 1, dps: 0 },
      });
      // Aeryn (raider tank), Cade (raider healer), Dara (recruit tank -> overflows size 2).
      const aerynSignup = await ok<Signup>(
        'signup-set',
        { eventId: event.id, characterId: 'aeryn', status: 'accepted' },
        as('aeryn'),
      );
      const cadeSignup = await ok<Signup>(
        'signup-set',
        { eventId: event.id, characterId: 'cade', status: 'accepted' },
        as('cade'),
      );
      const daraSignup = await ok<Signup>(
        'signup-set',
        { eventId: event.id, characterId: 'dara', status: 'accepted' },
        as('dara', 'recruit'),
      );
      // Leader pre-places Cade in group 1 before approving.
      await ok<Signup>('roster-move', { signupId: cadeSignup.id, group: 1 }, leader);

      await ok<RaidEvent>('roster-approve', { eventId: event.id }, leader);
      const rows = await ok<Signup[]>('signup-list', { eventId: event.id }, leader);
      const byId = new Map(rows.map((r) => [r.id, r]));

      expect(byId.get(aerynSignup.id)).toMatchObject({ roster: 'rostered', group: 1 });
      expect(byId.get(cadeSignup.id)).toMatchObject({ roster: 'rostered', group: 1 });
      expect(byId.get(daraSignup.id)).toMatchObject({ roster: 'benched', group: null });
    });

    it('roster-approve rejects overcommitment while roster-move allows temporary overcapacity (#345, #410)', async () => {
      const event = await createRaid({
        kind: 'other',
        size: 4,
        roleTargets: { tank: 1, healer: 1, dps: 2 },
      });
      const sAeryn = await ok<Signup>(
        'signup-set',
        { eventId: event.id, characterId: 'aeryn', status: 'accepted' },
        as('aeryn'),
      );
      const sCade = await ok<Signup>(
        'signup-set',
        { eventId: event.id, characterId: 'cade', status: 'accepted' },
        as('cade'),
      );
      const sDara = await ok<Signup>(
        'signup-set',
        { eventId: event.id, characterId: 'dara', status: 'accepted' },
        as('dara', 'recruit'),
      );
      const sBram = await ok<Signup>(
        'signup-set',
        { eventId: event.id, characterId: 'bramble', status: 'accepted' },
        leader,
      );

      // Roster 3 players while size is 4, then shrink size to 2 (overcommitted: 3 seated for 2 seats).
      await ok<Signup>('roster-move', { signupId: sAeryn.id, group: 1 }, leader);
      await ok<Signup>('roster-move', { signupId: sCade.id, group: 1 }, leader);
      await ok<Signup>('roster-move', { signupId: sDara.id, group: 1 }, leader);
      await ok<RaidEvent>(
        'raid-update',
        { eventId: event.id, size: 2, roleTargets: { tank: 1, healer: 1, dps: 0 } },
        leader,
      );

      // roster-approve refuses while 3 are seated for 2 seats, without mutating signups or approving.
      expect(await run('roster-approve', { eventId: event.id }, leader)).toMatchObject({
        success: false,
        error: { code: 'ROSTER_OVERCOMMITTED' },
      });
      const stillUnapproved = await ok<{ event: RaidEvent; signups: Signup[] }>(
        'raid-get',
        { eventId: event.id },
        leader,
      );
      expect(stillUnapproved.event.rosterApprovedAt).toBeNull();
      expect(stillUnapproved.signups.filter((s) => s.roster === 'rostered')).toHaveLength(3);

      // A standby player can be seated during a swap, even when that puts the roster over size.
      await ok<Signup>('roster-bench', { signupId: sBram.id }, leader);
      expect(
        await ok<Signup>('roster-move', { signupId: sBram.id, group: 1 }, leader),
      ).toMatchObject({ roster: 'rostered', group: 1 });
      expect(await run('roster-approve', { eventId: event.id }, leader)).toMatchObject({
        success: false,
        error: { code: 'ROSTER_OVERCOMMITTED' },
      });

      // Moving an ALREADY-rostered player into a valid group is still allowed.
      expect(
        await ok<Signup>('roster-move', { signupId: sDara.id, group: 1 }, leader),
      ).toMatchObject({ roster: 'rostered', group: 1 });

      // Bench 2 seated players to return to 2/2, then approval succeeds.
      await ok<Signup>('roster-bench', { signupId: sDara.id }, leader);
      await ok<Signup>('roster-bench', { signupId: sBram.id }, leader);
      const approved = await ok<RaidEvent>('roster-approve', { eventId: event.id }, leader);
      expect(approved.rosterApprovedAt).not.toBeNull();
    });

    it('roster-approve preserves leader-filled seats even when they differ from role targets (#345)', async () => {
      const event = await createRaid({
        kind: 'other',
        size: 2,
        roleTargets: { tank: 1, healer: 1, dps: 0 },
      });
      // Two tanks rostered explicitly by the leader + one pending healer (size 2).
      const sAeryn = await ok<Signup>(
        'signup-set',
        { eventId: event.id, characterId: 'aeryn', status: 'accepted' },
        as('aeryn'),
      );
      const sDara = await ok<Signup>(
        'signup-set',
        { eventId: event.id, characterId: 'dara', status: 'accepted', role: 'tank' },
        as('dara', 'recruit'),
      );
      const sCade = await ok<Signup>(
        'signup-set',
        { eventId: event.id, characterId: 'cade', status: 'accepted' },
        as('cade'),
      );
      await ok<Signup>('roster-move', { signupId: sAeryn.id, group: 1 }, leader);
      await ok<Signup>('roster-move', { signupId: sDara.id, group: 1 }, leader);

      await ok<RaidEvent>('roster-approve', { eventId: event.id }, leader);
      const rows = await ok<Signup[]>('signup-list', { eventId: event.id }, leader);
      const byId = new Map(rows.map((r) => [r.id, r]));
      expect(byId.get(sAeryn.id)).toMatchObject({ roster: 'rostered', group: 1 });
      expect(byId.get(sDara.id)).toMatchObject({ roster: 'rostered', group: 1 });
      expect(byId.get(sCade.id)).toMatchObject({ roster: 'benched', group: null });
    });

    it('is hidden below raider tier', async () => {
      const raid = await createRaid();
      expect(await run('comp-suggest', { eventId: raid.id }, as('dara', 'recruit'))).toMatchObject({
        error: { code: 'COMMAND_NOT_FOUND' },
      });
    });
  });

  describe('event kinds', () => {
    it('reads as a raid when the kind is left out', async () => {
      expect(await createRaid()).toMatchObject({ kind: 'raid', size: 10 });
    });

    it('checks the size against the kind', async () => {
      const sizes: [string, number, boolean][] = [
        ['raid', 15, false],
        ['raid', 20, true],
        ['dungeon', 5, true],
        ['dungeon', 10, false],
        ['battleground', 15, true],
        ['battleground', 20, false],
        ['other', 1, true],
        ['other', 7, true],
      ];
      for (const [kind, size, fits] of sizes) {
        const result = await run(
          'raid-create',
          { name: 'Run', instance: 'Somewhere', kind, size, startsAt: clock.now() + DAY },
          leader,
        );
        if (fits) expect(result.success, `${kind} ${size}`).toBe(true);
        else
          expect(result, `${kind} ${size}`).toMatchObject({ error: { code: 'SIZE_NOT_ALLOWED' } });
      }
      // Nothing is bigger than 40, whatever the kind.
      expect(
        await run(
          'raid-create',
          { name: 'Run', instance: 'x', kind: 'other', size: 41, startsAt: clock.now() + DAY },
          leader,
        ),
      ).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    });

    it('refuses role targets bigger than the event', async () => {
      expect(
        await run(
          'raid-create',
          {
            name: 'SM',
            instance: 'Scarlet Monastery',
            kind: 'dungeon',
            size: 5,
            roleTargets: { tank: 1, healer: 2, dps: 3 },
            startsAt: clock.now() + DAY,
          },
          leader,
        ),
      ).toMatchObject({ error: { code: 'ROLE_TARGETS_TOO_BIG' } });
    });

    it('schedules carry the kind to the events they make', async () => {
      const weekly = {
        name: 'SM Sundays',
        instance: 'Scarlet Monastery',
        kind: 'dungeon',
        size: 5,
        weekdays: ['thu'],
        time: '20:00',
        timeZone: 'America/New_York',
      };
      const schedule = await ok<Schedule>('schedule-create', weekly, leader);
      expect(schedule.kind).toBe('dungeon');
      const { created } = await ok<{ created: RaidEvent[] }>(
        'schedule-materialize',
        { scheduleId: schedule.id },
        leader,
      );
      expect(new Set(created.map((e) => e.kind))).toEqual(new Set(['dungeon']));
      // Changing the size checks it against the schedule's kind.
      expect(
        await run('schedule-update', { scheduleId: schedule.id, size: 10 }, leader),
      ).toMatchObject({ error: { code: 'SIZE_NOT_ALLOWED' } });
    });

    it('a dungeon plays 1 tank, 1 healer, 3 dps, with no raid buffs in its gaps', async () => {
      const raid = await createRaid({ kind: 'dungeon', size: 5, instance: 'Scarlet Monastery' });
      await ok(
        'signup-set',
        { eventId: raid.id, characterId: 'aeryn', status: 'accepted' },
        as('aeryn'),
      );
      const result = await run('comp-suggest', { eventId: raid.id }, as('aeryn'));
      const data = result.data as { gaps: { kind: string; reason: string }[] };
      expect(data.gaps.map((g) => g.reason)).toEqual(['need 1 healer', 'need 3 dps']);
      expect(data.gaps.some((g) => g.kind === 'requirement')).toBe(false);
    });

    it('an open "other" event has no size, no instance, no cap, and no queue', async () => {
      const open = await createRaid({
        kind: 'other',
        name: 'Westfall levelling',
        instance: undefined,
        size: undefined,
      });
      expect(open).toMatchObject({ kind: 'other', size: null, instance: '' });
      // A one-size cap would queue the second; an open event takes all four.
      for (const [who, char] of [
        ['aeryn', 'aeryn'],
        ['bram', 'bramble'],
        ['cade', 'cade'],
        ['dara', 'dara'],
      ] as const) {
        await ok(
          'signup-set',
          { eventId: open.id, characterId: char, status: 'accepted' },
          as(who),
        );
        clock.advance(HOUR);
      }
      const signups = await ok<Signup[]>('signup-list', { eventId: open.id }, leader);
      expect(signups.map((s) => s.queued)).toEqual([false, false, false, false]);
      const comp = (await run('comp-suggest', { eventId: open.id }, as('aeryn'))).data as {
        selected: unknown[];
        bench: unknown[];
        gaps: unknown[];
      };
      expect([comp.selected.length, comp.bench.length, comp.gaps]).toEqual([4, 0, []]);
    });

    it('only "other" may leave out the size or the instance', async () => {
      const base = { name: 'Run', startsAt: clock.now() + DAY };
      const issues = async (input: Record<string, unknown>) => {
        const result = await run('raid-create', { ...base, ...input }, leader);
        expect(result).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
        const { issues } = result.error!.details as { issues: { path: string[] }[] };
        return issues.map((i) => i.path.join('.'));
      };
      expect(await issues({ instance: 'Molten Core' })).toEqual(['size']);
      expect(await issues({ kind: 'dungeon', size: 5 })).toEqual(['instance']);
      expect(await issues({ kind: 'battleground' })).toEqual(['size', 'instance']);
      expect((await run('raid-create', { ...base, kind: 'other', size: 8 }, leader)).success).toBe(
        true,
      );
    });

    it('schedule-update can open an "other" schedule but not a raid', async () => {
      const weekly = {
        name: 'Levelling',
        kind: 'other',
        size: 5,
        weekdays: ['sat'],
        time: '14:00',
        timeZone: 'America/New_York',
      };
      const schedule = await ok<Schedule>('schedule-create', weekly, leader);
      expect(schedule).toMatchObject({ kind: 'other', instance: '', size: 5 });
      expect(
        await ok<Schedule>('schedule-update', { scheduleId: schedule.id, size: null }, leader),
      ).toMatchObject({ size: null });
      expect(
        await run('schedule-update', { scheduleId: schedule.id, kind: 'raid' }, leader),
      ).toMatchObject({ error: { code: 'SIZE_NOT_ALLOWED' } });
      expect(
        await run('schedule-update', { scheduleId: schedule.id, kind: 'raid', size: 10 }, leader),
      ).toMatchObject({ error: { code: 'INSTANCE_REQUIRED' } });
      // schedule-update made its raids from the open schedule already.
      const made = await deps.raids.listEvents(G, { scheduleId: schedule.id });
      expect(made.length).toBeGreaterThan(0);
      expect(new Set(made.map((e) => JSON.stringify([e.kind, e.size, e.instance])))).toEqual(
        new Set([JSON.stringify(['other', null, ''])]),
      );
    });

    it('a battleground has no tank target; other has none at all', async () => {
      const bg = await createRaid({ kind: 'battleground', size: 10, instance: 'Warsong Gulch' });
      const bgComp = (await run('comp-suggest', { eventId: bg.id }, as('aeryn'))).data as {
        gaps: { kind: string; role?: string }[];
      };
      expect(bgComp.gaps.filter((g) => g.kind === 'role').map((g) => g.role)).toEqual([
        'healer',
        'dps',
      ]);
      // Ten players like a 10-person raid, but no Mark of the Wild or Fortitude gaps.
      expect(bgComp.gaps.some((g) => g.kind === 'requirement')).toBe(false);
      const other = await createRaid({ kind: 'other', size: 3, instance: 'Fishing contest' });
      const otherComp = (await run('comp-suggest', { eventId: other.id }, as('aeryn'))).data as {
        gaps: { kind: string }[];
      };
      expect(otherComp.gaps.map((g) => g.kind)).toEqual(['size']);
    });
  });

  it('scopes everything by guild', async () => {
    const raid = await createRaid();
    const otherGuild = makeCaller('leader', { guildId: 'other-guild', memberId: 'x' });
    expect(await run('raid-get', { eventId: raid.id }, otherGuild)).toMatchObject({
      error: { code: 'RAID_NOT_FOUND' },
    });
    expect(await run('raid-get', { shortCode: raid.shortCode }, otherGuild)).toMatchObject({
      error: { code: 'RAID_NOT_FOUND' },
    });
  });

  describe('short codes and raid-get by shortCode', () => {
    it('assigns an unambiguous 6-char shortCode on create and materialize, and resolves case-insensitively', async () => {
      const created = await createRaid();
      expect(created.shortCode).toMatch(/^[23456789abcdefghjkmnpqrstuvwxyz]{6}$/);
      expect(created.shortCode).not.toMatch(/[0o1li]/);

      const upper = created.shortCode!.toUpperCase();
      const got = await ok<{ event: RaidEvent }>('raid-get', { shortCode: upper }, as('aeryn'));
      expect(got.event.id).toBe(created.id);

      // Materialized raids also receive unique short codes.
      await ok(
        'schedule-create',
        {
          name: 'MC nights',
          instance: 'Molten Core',
          size: 40,
          weekdays: ['wed', 'thu'],
          time: '20:00',
          timeZone: 'America/New_York',
        },
        leader,
      );
      const { created: materialized } = await ok<{ created: RaidEvent[] }>(
        'schedule-materialize',
        {},
        leader,
      );
      expect(materialized.length).toBeGreaterThanOrEqual(2);
      const codes = new Set(materialized.map((e) => e.shortCode));
      expect(codes.size).toBe(materialized.length);
      for (const code of codes) {
        expect(code).toMatch(/^[23456789abcdefghjkmnpqrstuvwxyz]{6}$/);
      }
    });

    it('enforces access checks on shortCode lookups (Friends see open raids only) and requires eventId or shortCode', async () => {
      const guildRaid = await createRaid({ access: 'guild' });
      const openRaid = await createRaid({ access: 'open', name: 'Pug ZG', size: 20 });
      const friend = makeCaller('friend', { memberId: 'm_friend' });

      expect(await run('raid-get', { shortCode: guildRaid.shortCode }, friend)).toMatchObject({
        success: false,
        error: { code: 'RAID_NOT_FOUND' },
      });
      const openGot = await ok<{ event: RaidEvent }>(
        'raid-get',
        { shortCode: openRaid.shortCode },
        friend,
      );
      expect(openGot.event.id).toBe(openRaid.id);

      // Neither eventId nor shortCode is rejected by input validation.
      expect(await run('raid-get', {}, as('aeryn'))).toMatchObject({ success: false });
    });
  });
});
