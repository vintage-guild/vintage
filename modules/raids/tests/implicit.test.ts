// Opt-out attendance (second-guild plan, D1/D3): signup-implicit-sync counts the expected members
// in for a guild raid, and absences and members' own answers still win.
import { type Caller, createGuildRegistry, systemCaller } from '@vintage/guild-kit';
import type { Character, Member } from '@vintage/identity/contract';
import { previewAndConfirm } from '@vintage/testing';
import { describe, expect, it } from 'vitest';
import { raidsCommands } from '../src/commands';
import type { RaidEvent, Signup } from '../src/contract';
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
  held?: string[];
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

  it('stops crediting a leader once the member marks a late night', async () => {
    const { deps, run } = setup();
    const eventId = await raid(run);
    const cade = async () => byName(await deps.raids.listSignups('vintage', eventId)).get('Cade');
    await run('signup-implicit-sync', { eventId, memberIds: ['m-cade'] });
    const signupId = (await cade())?.id;
    await run('roster-move', { signupId, group: 1 }, caller('leader', 'm-rook'));
    expect(await cade()).toMatchObject({ updatedBy: 'm-rook', implicit: true });
    await run(
      'absence-weekly-set',
      { nights: [{ day: 'thu', type: 'late', lateMinutes: 15 }] },
      caller('raider', 'm-cade'),
    );
    await run('signup-implicit-sync', { eventId, memberIds: ['m-cade'] });
    expect(await cade()).toMatchObject({ status: 'late', updatedBy: null, group: 1 });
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
});

// #508: a leader's roster-remove in an opt-out guild used to be undone by the next tick, which
// counted the member back in. Removing now leaves a mark on the raid that the sync honours.
describe('roster-remove in an opt-out raid', () => {
  const leader = caller('leader', 'm-rook');
  const remove = (registry: ReturnType<typeof setup>['registry'], deps: Deps, signupId: string) =>
    previewAndConfirm(
      registry,
      { name: 'roster-remove', input: { signupId }, caller: leader },
      deps,
    );
  type Deps = ReturnType<typeof setup>['deps'];
  const staysOff = (preview: { data?: unknown }) =>
    (preview.data as { preview: { staysOff: boolean } }).preview.staysOff;

  it("sticks for a member's own answer: the next sync doesn't count them back in", async () => {
    const { registry, deps, run } = setup();
    const eventId = await raid(run);
    const own = await run<Signup>(
      'signup-set',
      { eventId, characterId: 'c-cade', status: 'accepted' },
      caller('raider', 'm-cade'),
    );
    await run('signup-implicit-sync', { eventId, memberIds: EXPECTED });
    const { result } = await remove(registry, deps, own.id);
    expect(result.success).toBe(true);

    const sync = await run<Sync>('signup-implicit-sync', { eventId, memberIds: EXPECTED });
    expect(sync.added).toEqual([]);
    expect(byName(await deps.raids.listSignups('vintage', eventId)).has('Cade')).toBe(false);
  });

  it('sticks for an implicit signup, and the raid shows who removed them and when', async () => {
    const { registry, deps, run } = setup();
    const eventId = await raid(run);
    await run('signup-implicit-sync', { eventId, memberIds: EXPECTED });
    const dara = byName(await deps.raids.listSignups('vintage', eventId)).get('Dara');
    if (!dara) throw new Error('Dara was not counted in');

    const { preview, result } = await remove(registry, deps, dara.id);
    expect(preview.success).toBe(true);
    expect(staysOff(preview)).toBe(true);
    expect(result.success).toBe(true);
    const sync = await run<Sync>('signup-implicit-sync', { eventId, memberIds: EXPECTED });
    expect(sync.added).toEqual([]);
    expect(sync.held).toEqual(['m-dara']);
    expect([...byName(await deps.raids.listSignups('vintage', eventId)).keys()]).toEqual(['Cade']);
    const { event } = await run<{ event: RaidEvent }>('raid-get', { eventId }, leader);
    expect(event.removedMembers).toEqual([{ memberId: 'm-dara', by: 'm-rook', at: NOW }]);
  });

  it("the preview changes nothing, and an absence can't bring a removed member back", async () => {
    const { registry, deps, run } = setup();
    const eventId = await raid(run);
    await run('signup-implicit-sync', { eventId, memberIds: EXPECTED });
    const cade = byName(await deps.raids.listSignups('vintage', eventId)).get('Cade')!;
    const preview = await registry.execute(
      { name: 'roster-remove', input: { signupId: cade.id }, caller: leader },
      deps,
    );
    expect(preview.success).toBe(true);
    expect((await deps.raids.getEvent('vintage', eventId))?.removedMembers ?? null).toBeNull();
    await remove(registry, deps, cade.id);
    await run('absence-add', { from: '2026-12-03' }, caller('raider', 'm-cade'));
    const absence = (await deps.raids.listAbsences('vintage', { activeOnly: true }))[0]!;
    await run('absence-remove', { absenceId: absence.id }, caller('raider', 'm-cade'));
    await run('signup-implicit-sync', { eventId, memberIds: EXPECTED });
    expect(byName(await deps.raids.listSignups('vintage', eventId)).has('Cade')).toBe(false);
  });

  it("is undone by the member's own answer, which wins as always", async () => {
    const { registry, deps, run } = setup();
    const eventId = await raid(run);
    await run('signup-implicit-sync', { eventId, memberIds: EXPECTED });
    const cade = byName(await deps.raids.listSignups('vintage', eventId)).get('Cade')!;
    await remove(registry, deps, cade.id);
    await run(
      'signup-set',
      { eventId, characterId: 'c-cade', status: 'late', lateMinutes: 15 },
      caller('raider', 'm-cade'),
    );
    expect((await deps.raids.getEvent('vintage', eventId))?.removedMembers).toBeNull();
    // Their own answer: saying they're in after a removal counts, as in a signup guild.
    const cadeNow = byName(await deps.raids.listSignups('vintage', eventId)).get('Cade');
    expect(cadeNow).toMatchObject({ status: 'late', updatedBy: 'm-cade' });
    expect(cadeNow?.implicit).toBeFalsy();
  });

  it('is undone by roster-restore, after which the next sync counts them in again', async () => {
    const { registry, deps, run } = setup();
    const eventId = await raid(run);
    await run('signup-implicit-sync', { eventId, memberIds: EXPECTED });
    const cade = byName(await deps.raids.listSignups('vintage', eventId)).get('Cade')!;
    await remove(registry, deps, cade.id);
    const restored = await run<RaidEvent>(
      'roster-restore',
      { eventId, memberId: 'm-cade' },
      leader,
    );
    expect(restored.removedMembers).toBeNull();
    const sync = await run<Sync>('signup-implicit-sync', { eventId, memberIds: EXPECTED });
    expect(sync.added).toEqual(['Cade']);

    const again = await registry.execute(
      { name: 'roster-restore', input: { eventId, memberId: 'm-cade' }, caller: leader },
      deps,
    );
    expect(again.success).toBe(false);
    expect(again.error?.code).toBe('MEMBER_NOT_REMOVED');
    const raider = await registry.execute(
      {
        name: 'roster-restore',
        input: { eventId, memberId: 'm-cade' },
        caller: caller('raider', 'm-cade'),
      },
      deps,
    );
    expect(raider.success).toBe(false);
  });

  it('leaves no mark on events nobody is counted in for (dungeons, open raids)', async () => {
    const { registry, deps, run } = setup();
    for (const over of [{ kind: 'dungeon', size: 5, name: 'Cathedral run' }, { access: 'open' }]) {
      const eventId = await raid(run, over);
      const own = await run<Signup>(
        'signup-set',
        { eventId, characterId: 'c-cade', status: 'accepted' },
        caller('raider', 'm-cade'),
      );
      const { preview, result } = await remove(registry, deps, own.id);
      expect(staysOff(preview)).toBe(false);
      expect(result.success).toBe(true);
      expect((await deps.raids.getEvent('vintage', eventId))?.removedMembers ?? null).toBeNull();
    }
  });
});
