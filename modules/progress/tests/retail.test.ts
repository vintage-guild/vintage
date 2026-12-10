// Progress on a retail deployment: the journal catalog's raids, each with difficulties, and a
// ledger per difficulty. The committed catalog is hand-seeded without bosses until the script
// runs, so this file swaps in a made-up one.

import { fixedClock, makeCaller, testRegistry } from '@vintage/testing';
import type { RaidCatalog } from '@vintage/wow-data';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const CATALOG: RaidCatalog = {
  expansion: { id: 900, name: 'Sample Expansion' },
  source: 'blizzard-journal',
  generatedAt: '2026-12-09T00:00:00.000Z',
  needsRefresh: false,
  raids: [
    {
      id: 'sample-spire',
      name: 'Sample Spire',
      journalInstanceId: 9100,
      difficulties: ['lfr', 'normal', 'heroic', 'mythic'],
      bosses: [
        { id: 'first-sample', name: 'First Sample', order: 1, journalEncounterId: 1 },
        { id: 'second-sample', name: 'Second Sample', order: 2, journalEncounterId: 2 },
      ],
    },
    {
      id: 'sample-lair',
      name: 'Sample Lair',
      journalInstanceId: 9200,
      difficulties: ['normal', 'heroic', 'mythic'],
      bosses: [{ id: 'lair-sample', name: 'Lair Sample', order: 1, journalEncounterId: 3 }],
    },
  ],
};

vi.mock('@vintage/wow-data', async (original) => ({
  ...(await original<typeof import('@vintage/wow-data')>()),
  RETAIL_RAID_CATALOG: CATALOG,
}));

const { progressCommands } = await import('../src/commands');
const { findBoss, raidsFor } = await import('../src/contract');
const { createMemoryProgressDeps } = await import('../src/testing');
type Deps = ReturnType<typeof createMemoryProgressDeps>;
type Progress = import('../src/contract').Progress;

const NOW = Date.UTC(2026, 11, 18, 3);
const HOUR = 60 * 60 * 1000;
const leader = makeCaller('leader');

let deps: Deps;
let registry: ReturnType<typeof testRegistry<Deps>>;

beforeEach(() => {
  deps = createMemoryProgressDeps('retail');
  registry = testRegistry<Deps>([...progressCommands], fixedClock(NOW));
});

const run = (name: string, input: unknown, caller = leader) =>
  registry.execute({ name, input, caller }, deps);
const code = (r: Awaited<ReturnType<typeof run>>) => (r.success ? 'OK' : r.error?.code);
const kill = (bossId: string, difficulty: string | null, hoursAgo: number) =>
  run('kill-record', {
    raidId: bossId === 'lair-sample' ? 'sample-lair' : 'sample-spire',
    bossId,
    difficulty,
    killedAt: NOW - hoursAgo * HOUR,
  });

describe('retail progress', () => {
  it('reads the retail catalog, with Blizzard’s names and Mythic’s 20 seats', () => {
    const raids = raidsFor('retail');
    expect(raids.map((r) => r.id)).toEqual(['sample-spire', 'sample-lair']);
    expect(raids[0]).toMatchObject({
      size: 20,
      difficulties: ['lfr', 'normal', 'heroic', 'mythic'],
    });
    expect(raids[0]!.bosses.every((b) => !b.datamined && b.encounterId === null)).toBe(true);
    expect(findBoss({ name: 'second sample' }, raids)?.boss.id).toBe('second-sample');
    expect(raidsFor().map((r) => r.id)).toEqual(['barrow-deeps', 'hyjal-summit', 'onyxias-lair']);
  });

  it('keeps a first kill per difficulty: Heroic then Mythic are both firsts', async () => {
    const heroic = await kill('first-sample', 'heroic', 48);
    expect(heroic.data).toMatchObject({ first: true, kill: { difficulty: 'heroic' } });
    const mythic = await kill('first-sample', 'mythic', 2);
    expect(mythic.data).toMatchObject({ first: true, duplicate: false });
    const again = await kill('first-sample', 'heroic', 1);
    expect(again.data).toMatchObject({ first: false });
    // The same kill again (same boss, difficulty and time) changes nothing.
    expect((await kill('first-sample', 'mythic', 2)).data).toMatchObject({ duplicate: true });

    const view = (await run('progress-get', {})).data as Progress;
    expect(view.open).toBe(true);
    const spire = view.raids[0]!;
    expect(spire.killed).toBe(1);
    expect(spire.bosses[0]!.firstKillAt).toBe(NOW - 48 * HOUR);
    expect(spire.bosses[0]!.firstKills).toEqual({
      heroic: NOW - 48 * HOUR,
      mythic: NOW - 2 * HOUR,
    });
    expect(spire.difficulties).toEqual([
      { difficulty: 'lfr', killed: 0, total: 2, nextBossId: 'first-sample' },
      { difficulty: 'normal', killed: 0, total: 2, nextBossId: 'first-sample' },
      { difficulty: 'heroic', killed: 1, total: 2, nextBossId: 'second-sample' },
      { difficulty: 'mythic', killed: 1, total: 2, nextBossId: 'second-sample' },
    ]);
    expect(view.latest).toMatchObject({ bossId: 'first-sample', difficulty: 'mythic' });
  });

  it('refuses a difficulty the raid doesn’t run at', async () => {
    expect(code(await kill('lair-sample', 'lfr', 1))).toBe('DIFFICULTY_NOT_ALLOWED');
    expect(code(await kill('lair-sample', 'epic', 1))).toBe('VALIDATION_ERROR');
    expect(code(await run('kill-record', { raidId: 'onyxias-lair', bossId: 'onyxia' }))).toBe(
      'RAID_NOT_FOUND',
    );
  });

  it('lists and removes kills per difficulty', async () => {
    await kill('first-sample', 'heroic', 48);
    await kill('first-sample', 'mythic', 2);
    const listed = await run('kill-list', { difficulty: 'mythic' });
    const kills = (listed.data as { kills: { bossName: string; first: boolean }[] }).kills;
    expect(kills).toHaveLength(1);
    expect(kills[0]).toMatchObject({ bossName: 'First Sample', first: true });

    const mythicId = [...deps.progress.kills.values()].find((k) => k.difficulty === 'mythic')!.id;
    const preview = await run('kill-remove', { killId: mythicId }, makeCaller('officer'));
    // Removing the Mythic first doesn't hand it to the Heroic kill.
    expect(preview.data).toMatchObject({
      preview: { willRemove: { difficulty: 'mythic' }, wasFirstKill: true, nextFirstKillAt: null },
    });
    // It names the difficulty, since the boss is still down on Heroic.
    const { confirmToken } = preview.data as { confirmToken: string };
    const confirmed = await registry.execute(
      {
        name: 'kill-remove',
        input: { killId: mythicId },
        caller: makeCaller('officer'),
        confirmToken,
      },
      deps,
    );
    expect(confirmed.reasoning).toContain('First Sample returns to unkilled on Mythic');
  });
});
