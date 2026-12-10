// Opt-out attendance (second-guild plan, D1/D3): signup-implicit-sync counts the expected members
// in for a guild raid, and absences and members' own answers still win.
import { type Caller, createGuildRegistry, systemCaller } from '@vintage/guild-kit';
import type { Character, Member } from '@vintage/identity/contract';
import { describe, expect, it } from 'vitest';
import { raidsCommands } from '../src/commands';
import type { Signup } from '../src/contract';
import { createMemoryRaidsDeps } from '../src/testing';

const NOW = Date.UTC(2026, 11, 1, 17, 0); // Tue 2026-12-01 12:00 EST
const THU_RAID = Date.UTC(2026, 11, 4, 1, 0); // Thu 2026-12-03 20:00 EST

const member = (id: string, displayName: string, rank: Member['rank']): Member => ({
  id,
  guildId: 'vintage',
  discordId: `d-${id}`,
  displayName,
  roleIds: [],
  inServer: true,
  rank,
  tier: rank === 'raid-leader' ? 'leader' : 'raider',
  prefs: { dmOptOut: false },
  syncedAt: NOW,
  rankSince: null,
});

const character = (
  id: string,
  memberId: string,
  name: string,
  isMain: boolean,
  over: Partial<Character> = {},
): Character => ({
  id,
  guildId: 'vintage',
  memberId,
  name,
  class: 'mage',
  spec: 'frost',
  role: 'ranged',
  alsoRoles: [],
  isMain,
  ...over,
});

const caller = (tier: Caller['tier'], memberId: string): Caller => ({
  surface: 'mcp',
  guildId: 'vintage',
  tier,
  memberId,
});
const system = systemCaller('vintage');

function setup() {
  const deps = createMemoryRaidsDeps(
    [
      member('m-cade', 'Cade', 'raider'),
      member('m-dara', 'Dara', 'raider'),
      member('m-alt', 'Alto', 'raider'),
      member('m-none', 'Nobody', 'raider'),
      member('m-rook', 'Rook', 'raid-leader'),
    ],
    [
      character('c-cade', 'm-cade', 'Cade', true),
      character('c-dara', 'm-dara', 'Dara', false, {
        class: 'priest',
        spec: 'holy',
        role: 'healer',
      }),
      // Two characters and no main: the sync can't tell which one raids.
      character('c-alt1', 'm-alt', 'Altone', false),
      character('c-alt2', 'm-alt', 'Alttwo', false),
      character('c-rook', 'm-rook', 'Rook', true, {
        class: 'warrior',
        spec: 'protection',
        role: 'tank',
      }),
    ],
  );
  const registry = createGuildRegistry({
    commands: raidsCommands,
    confirmSecret: 'test-secret',
    now: () => NOW,
  });
  const run = async <T>(name: string, input: unknown, who: Caller = system) => {
    const result = await registry.execute({ name, input, caller: who }, deps);
    if (!result.success) throw new Error(`${name}: ${result.error?.message}`);
    return result.data as T;
  };
  return { deps, registry, run };
}

async function raid(
  run: ReturnType<typeof setup>['run'],
  input: Record<string, unknown> = {},
): Promise<string> {
  const created = await run<{ id: string }>(
    'raid-create',
    { name: 'Raid night', instance: 'Molten Core', size: 40, startsAt: THU_RAID, ...input },
    caller('leader', 'm-rook'),
  );
  return created.id;
}

const EXPECTED = ['m-cade', 'm-dara', 'm-alt', 'm-none'];
type Sync = {
  added: string[];
  updated: string[];
  removed: string[];
  skipped: { memberId: string; reason: string }[];
};
const byName = (signups: Signup[]) => new Map(signups.map((s) => [s.characterName, s]));

describe('signup-implicit-sync', () => {
  it('counts each expected member in on their main or only character, flagged implicit', async () => {
    const { deps, run } = setup();
    const eventId = await raid(run);
    const sync = await run<Sync>('signup-implicit-sync', { eventId, memberIds: EXPECTED });
    expect(sync.added.sort()).toEqual(['Cade', 'Dara']);
    expect(sync.skipped).toEqual([
      { memberId: 'm-alt', reason: 'no-main' },
      { memberId: 'm-none', reason: 'no-character' },
    ]);
    const signups = byName(await deps.raids.listSignups('vintage', eventId));
    expect(signups.get('Cade')).toMatchObject({
      status: 'accepted',
      implicit: true,
      updatedBy: null,
      roster: 'pending',
    });
    // Dara has one character and no main: the only one plays.
    expect(signups.get('Dara')).toMatchObject({ role: 'healer', implicit: true });
    // Running it again changes nothing.
    const again = await run<Sync>('signup-implicit-sync', { eventId, memberIds: EXPECTED });
    expect([...again.added, ...again.updated, ...again.removed]).toEqual([]);
  });

  it('leaves out anyone an absence covers, and takes an implicit signup back when one is added late', async () => {
    const { deps, run } = setup();
    const eventId = await raid(run);
    await run('absence-add', { from: '2026-12-03', reason: 'work' }, caller('raider', 'm-dara'));
    await run('signup-implicit-sync', { eventId, memberIds: EXPECTED });
    expect([...byName(await deps.raids.listSignups('vintage', eventId)).keys()]).toEqual(['Cade']);

    // Cade adds an absence after being counted in: the next sync takes them out again.
    const added = await run<{ stillSignedUp: unknown[] }>(
      'absence-add',
      { from: '2026-12-03' },
      caller('raider', 'm-cade'),
    );
    // Their implicit signup isn't an answer, so the absence reply doesn't list it.
    expect(added.stillSignedUp).toEqual([]);
    const sync = await run<Sync>('signup-implicit-sync', { eventId, memberIds: EXPECTED });
    expect(sync.removed).toEqual(['Cade']);
    expect(await deps.raids.listSignups('vintage', eventId)).toEqual([]);
  });

  it('counts a weekly late night as in, late', async () => {
    const { deps, run } = setup();
    const eventId = await raid(run);
    await run(
      'absence-weekly-set',
      { nights: [{ day: 'thu', type: 'late', lateMinutes: 15 }] },
      caller('raider', 'm-cade'),
    );
    await run('signup-implicit-sync', { eventId, memberIds: ['m-cade'] });
    expect(byName(await deps.raids.listSignups('vintage', eventId)).get('Cade')).toMatchObject({
      status: 'late',
      lateMinutes: 15,
      implicit: true,
    });
  });

  it("never touches a member's own answer, and answering makes an implicit signup theirs", async () => {
    const { deps, run } = setup();
    const eventId = await raid(run);
    await run(
      'signup-set',
      { eventId, characterId: 'c-dara', status: 'declined' },
      caller('raider', 'm-dara'),
    );
    await run('signup-implicit-sync', { eventId, memberIds: EXPECTED });
    let signups = byName(await deps.raids.listSignups('vintage', eventId));
    // Dara said they're out: still out, never counted in.
    expect(signups.get('Dara')).toMatchObject({ status: 'declined' });
    expect(signups.get('Dara')?.implicit).toBeFalsy();

    // Cade answers Late on their implicit signup: it's their own answer now.
    await run(
      'signup-set',
      { eventId, characterId: 'c-cade', status: 'late', lateMinutes: 5 },
      caller('raider', 'm-cade'),
    );
    signups = byName(await deps.raids.listSignups('vintage', eventId));
    expect(signups.get('Cade')).toMatchObject({ status: 'late', implicit: false });

    // An absence no longer takes it back, and leaving the expected ranks doesn't either.
    await run('absence-add', { from: '2026-12-03' }, caller('raider', 'm-cade'));
    const sync = await run<Sync>('signup-implicit-sync', { eventId, memberIds: [] });
    expect(sync.removed).toEqual([]);
    expect(byName(await deps.raids.listSignups('vintage', eventId)).has('Cade')).toBe(true);
  });

  it('removes an implicit signup once its member is no longer expected', async () => {
    const { deps, run } = setup();
    const eventId = await raid(run);
    await run('signup-implicit-sync', { eventId, memberIds: ['m-cade', 'm-dara'] });
    const sync = await run<Sync>('signup-implicit-sync', { eventId, memberIds: ['m-cade'] });
    expect(sync.removed).toEqual(['Dara']);
    expect([...byName(await deps.raids.listSignups('vintage', eventId)).keys()]).toEqual(['Cade']);
  });

  it('counts nobody in for dungeons or open raids, which people answer', async () => {
    const { deps, run } = setup();
    const dungeon = await raid(run, { kind: 'dungeon', size: 5, name: 'Cathedral run' });
    const open = await raid(run, { access: 'open', name: 'Pug night' });
    for (const eventId of [dungeon, open]) {
      const sync = await run<Sync>('signup-implicit-sync', { eventId, memberIds: EXPECTED });
      expect(sync.added).toEqual([]);
      expect(await deps.raids.listSignups('vintage', eventId)).toEqual([]);
    }
  });

  it('is for the system only: an officer could pass any member list', async () => {
    const { registry, deps, run } = setup();
    const eventId = await raid(run);
    for (const who of [caller('leader', 'm-rook'), caller('officer', 'm-rook')]) {
      const refused = await registry.execute(
        { name: 'signup-implicit-sync', input: { eventId, memberIds: EXPECTED }, caller: who },
        deps,
      );
      expect(refused.success).toBe(false);
    }
    expect(await deps.raids.listSignups('vintage', eventId)).toEqual([]);
  });

  it('roster-remove refuses an implicit signup, which the next sync would only re-add', async () => {
    const { registry, deps, run } = setup();
    const eventId = await raid(run);
    await run('signup-implicit-sync', { eventId, memberIds: EXPECTED });
    const implicit = (await deps.raids.listSignups('vintage', eventId))[0];
    if (!implicit) throw new Error('no implicit signup');
    const refused = await registry.execute(
      {
        name: 'roster-remove',
        input: { signupId: implicit.id },
        caller: caller('leader', 'm-rook'),
      },
      deps,
    );
    expect(refused.success).toBe(false);
    expect(refused.error?.code).toBe('SIGNUP_IMPLICIT');
    expect((await deps.raids.listSignups('vintage', eventId)).map((s) => s.id)).toContain(
      implicit.id,
    );
  });
});
