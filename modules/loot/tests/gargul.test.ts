import { fixedClock, makeCaller, testRegistry } from '@vintage/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { bisWinsAt, lootCommands } from '../src/commands';
import type { GargulAwardView, LootCharacter, LootLog, LootTier } from '../src/contract';
import { isNight, nightOf, nightStart } from '../src/domain/night';
import type { LootDeps } from '../src/store';
import { createMemoryLootDeps } from '../src/testing';

const ZONE = 'America/Chicago';
const NOW = Date.parse('2026-12-29T18:00:00Z');
const GLOVES = 279036; // Corrupted Gloves of the Harbinger, a tier token
const HELM = 279033;
const CHEST = 280450; // Manaflare Robes
const MAIN_HAND = 810; // Hammer of the Northern Wind
const OFF_HAND = 1131; // Totem of Infliction
const ONE_HAND = 864; // Knightly Longsword
const TWO_HAND = 1566; // Edge of the People's Militia
const BAG = 999001; // not in the item table

const person = (name: string, extra: Partial<LootCharacter> = {}): LootCharacter => ({
  id: `c-${name.toLowerCase().replace(' ', '-')}`,
  name,
  class: 'shaman',
  memberId: `m-${name.toLowerCase().replace(' ', '-')}`,
  memberName: `${name.split(' ')[0]}#1`,
  isMain: true,
  raids: true,
  ...extra,
});

type Range = 101 | 100 | 99 | 50;
let rolledAt = 0;
/** Each roll has its own second unless a test says otherwise, as in separate roll-offs. */
const roll = (player: string, max: Range, amount = 50, more: object = {}) => ({
  player,
  class: 'shaman',
  amount,
  min: 1,
  max,
  classification: { 101: 'BIS', 100: 'MS', 99: 'OS', 50: '?' }[max],
  time: ++rolledAt,
  ...more,
});

let seq = 0;
/** One award as Gargul writes it. `at` is a UTC time; Dec 21 evening in Chicago by default. */
const exported = (
  awardedTo: string,
  itemID: number,
  Rolls: object[],
  { at = '2026-12-22T03:00:00Z', ...more }: Record<string, unknown> = {},
) => ({
  checksum: `sum-${++seq}`,
  itemID,
  itemLink: `[Item ${itemID}]`,
  awardedTo,
  awardedBy: 'Lead Er',
  timestamp: Date.parse(String(at)) / 1000 + seq,
  OS: false,
  Rolls,
  ...more,
});

let deps: ReturnType<typeof createMemoryLootDeps>;
const registry = testRegistry<LootDeps>([...lootCommands], fixedClock(NOW));
const officer = makeCaller('officer', { memberId: 'm-bram-ble' });

async function call<T>(name: string, input: unknown = {}, caller = officer) {
  return (await registry.execute({ name, input, caller }, deps)) as {
    success: boolean;
    data?: T;
    reasoning?: string;
    error?: { code: string; message: string };
  };
}
const load = (awards: object[]) => call('gargul-import', { exportString: JSON.stringify(awards) });
interface Listed {
  tier: LootTier;
  awards: GargulAwardView[];
  nights: { night: string; name: string | null }[];
}
const list = async (tierId?: string) =>
  (await call<Listed>('gargul-list', tierId ? { tierId } : {})).data as Listed;
interface Slots {
  tiers: { id: string; name: string; state: string }[];
  raiders: { name: string; characterId: string | null; used: Record<string, { itemId: number }> }[];
  others: { name: string; class: string | null; used: Record<string, { itemId: number }> }[];
}
const slots = async (input: object = {}) =>
  (await call<Slots>('bis-slots-get', input)).data as Slots;
const usedBy = async (name: string, input: object = {}) =>
  Object.fromEntries(
    Object.entries((await slots(input)).raiders.find((r) => r.name === name)?.used ?? {}).map(
      ([slot, win]) => [slot, win.itemId],
    ),
  );

beforeEach(() => {
  deps = createMemoryLootDeps({
    characters: [
      person('Bram Ble'),
      person('Mina Vale'),
      person('Cass Alt', { isMain: false }),
      person('Friend Ly', { raids: false }),
    ],
  });
});

describe('raid nights', () => {
  it('keeps a raid that runs past midnight on one night', () => {
    expect(nightOf(Date.parse('2026-12-22T03:00:00Z'), ZONE)).toBe('2026-12-21');
    expect(nightOf(Date.parse('2026-12-22T07:30:00Z'), ZONE)).toBe('2026-12-21');
    expect(nightOf(Date.parse('2026-12-22T13:00:00Z'), ZONE)).toBe('2026-12-22');
  });

  it('starts a night at 6 in the morning, across clock changes', () => {
    for (const night of ['2026-12-28', '2027-03-14', '2027-11-07', '2026-07-01']) {
      const start = nightStart(night, ZONE);
      expect(nightOf(start, ZONE)).toBe(night);
      expect(nightOf(start - 1, ZONE)).not.toBe(night);
    }
  });

  it('takes only real dates', () => {
    expect(isNight('2026-12-28')).toBe(true);
    expect(isNight('2026-02-30')).toBe(false);
    expect(isNight('12/28/2026')).toBe(false);
  });
});

describe('gargul-import', () => {
  it('reads the roll type from the range, not the label or the winning type', async () => {
    await load([
      exported('Bram Ble', GLOVES, [roll('Bram Ble', 101, 76, { classification: 'Prio' })]),
      exported('Mina Vale', HELM, [roll('Mina Vale', 100, 60), roll('Bram Ble', 99, 97)], {
        // Left over from the raider it was first given to.
        winningRollType: 'OS',
      }),
      exported('Mina Vale', CHEST, [roll('Mina Vale', 99, 12)]),
    ]);
    const { awards } = await list();
    expect(awards.map((a) => [a.winner, a.rollType, a.roll])).toEqual([
      ['Bram Ble', 'bis', 76],
      ['Mina Vale', 'ms', 60],
      ['Mina Vale', 'os', 12],
    ]);
    expect(awards.every((a) => a.issue === null)).toBe(true);
  });

  it('settles a winner who rolled twice by the winning type, and asks when it can’t', async () => {
    const both = [roll('Mina Vale', 101, 5), roll('Mina Vale', 100, 90)];
    await load([
      exported('Mina Vale', HELM, both, { winningRollType: 'MS' }),
      exported('Mina Vale', CHEST, both),
    ]);
    const { awards } = await list();
    expect(awards.map((a) => [a.rollType, a.roll, a.issue?.kind ?? null])).toEqual([
      ['ms', 90, null],
      [null, null, 'several-rolls'],
    ]);
  });

  it('knows disenchanted items, and asks about a winner with no roll', async () => {
    await load([
      exported('|de|', HELM, []),
      exported('||de||', HELM, []),
      exported('Mina Vale', HELM, {} as never),
      exported('Mina Vale', CHEST, [roll('Mina Vale', 50)]),
    ]);
    const { awards } = await list();
    expect(awards.map((a) => [a.winner, a.issue?.kind ?? null])).toEqual([
      [null, null],
      [null, null],
      ['Mina Vale', 'no-roll'],
      ['Mina Vale', 'no-roll'],
    ]);
  });

  it('adds nothing twice, and never loses rolls to a copy with fewer', async () => {
    const award = exported('Bram Ble', GLOVES, [roll('Bram Ble', 101, 76), roll('Mina Vale', 100)]);
    expect((await load([award])).reasoning).toBe('1 award added');
    expect((await load([{ ...award, Rolls: [] }])).reasoning).toBe('No new awards, 1 already here');
    const { awards } = await list();
    expect(awards).toHaveLength(1);
    expect(awards[0]).toMatchObject({ rollType: 'bis', rolls: [{ amount: 76 }, { amount: 50 }] });
  });

  it('follows Gargul when an award was given to someone else before anyone corrected it', async () => {
    const award = exported('Bram Ble', GLOVES, [roll('Bram Ble', 101), roll('Mina Vale', 100)]);
    await load([award]);
    await load([{ ...award, awardedTo: 'Mina Vale' }]);
    expect((await list()).awards[0]).toMatchObject({ winner: 'Mina Vale', rollType: 'ms' });
  });

  it('says what is wrong with anything else', async () => {
    const paste = (exportString: string) => call('gargul-import', { exportString });
    expect((await paste('2026-12-21;Bram;279036')).error?.message).toMatch(/complete Gargul/);
    expect((await paste('[{"itemID":')).error?.message).toMatch(/complete Gargul/);
    expect((await paste('[]')).error?.message).toMatch(/Detailed \(JSON\)/);
    expect((await paste('{"wishlists":{}}')).error?.message).toMatch(/Detailed \(JSON\)/);
    expect((await list()).awards).toEqual([]);
  });

  it('is for officers', async () => {
    for (const name of ['gargul-import', 'gargul-award-remove', 'loot-tier-start']) {
      expect((await call(name, {}, makeCaller('leader'))).error?.code).toBe('COMMAND_NOT_FOUND');
    }
  });
});

describe('a trade Gargul recorded more than once', () => {
  const RING = 278311; // Ring of Last Light
  const rolls = () => [
    roll('Bram Ble', 101, 54, { time: 800 }),
    roll('Mina Vale', 101, 43, { time: 801 }),
  ];
  const statuses = async () => (await list()).awards.map((a) => [a.winner, a.removed]);

  it('keeps the first award and removes the retries, also from a raid already here', async () => {
    const retry = exported('Bram Ble', RING, rolls());
    const first = exported('Bram Ble', RING, rolls(), { itemGUID: 'Item-1' });
    const again = exported('Bram Ble', RING, rolls());
    // As they were saved before the import knew about retries.
    for (const award of [first, retry, again]) await load([award]);
    expect(await usedBy('Bram Ble')).toEqual({ 'finger-1': RING, 'finger-2': RING });

    const all = [first, retry, again];
    expect((await load(all)).reasoning).toBe('No new awards, 3 already here, 2 duplicates removed');
    expect(await usedBy('Bram Ble')).toEqual({ 'finger-1': RING });
    const kept = (await list()).awards.filter((a) => !a.removed);
    expect(kept.map((a) => a.ref)).toEqual([first.checksum]);
    expect((await load(all)).reasoning).toBe('No new awards, 3 already here');
    // The addon skips them too.
    expect((await bisWinsAt(deps, officer.guildId, NOW)).corrected).toHaveLength(2);
  });

  it('re-import does not count auto-removed duplicates as officer corrections', async () => {
    const sameRolls = [roll('Bram Ble', 100, 50, { time: 777 })];
    const a = exported('Bram Ble', HELM, sameRolls);
    const b = exported('Bram Ble', HELM, sameRolls);
    const first = await load([a, b]);
    expect(first.data).toMatchObject({ added: 1, updated: 0, corrected: 0, duplicates: 1 });

    const again = await load([a, b]);
    expect(again.data).toMatchObject({ added: 0, updated: 2, corrected: 0, duplicates: 0 });
    expect(again.reasoning).toBe('No new awards, 2 already here');
    // The addon still needs the auto-removed duplicate in its corrected list.
    expect((await bisWinsAt(deps, officer.guildId, NOW)).corrected).toEqual([
      { itemId: HELM, at: b.timestamp * 1000 },
    ]);

    // An officer's own removal still counts, while the auto-removed duplicate does not.
    await call('gargul-award-remove', { ref: a.checksum, reason: 'Traded back' });
    const afterOfficerRemove = await load([a, b]);
    expect(afterOfficerRemove.data).toMatchObject({ corrected: 1, duplicates: 0 });
    expect(afterOfficerRemove.reasoning).toBe('No new awards, 2 already here, 1 correction kept');
    expect((await bisWinsAt(deps, officer.guildId, NOW)).corrected).toHaveLength(2);
  });

  it('keeps one an officer brings back', async () => {
    const all = [exported('Bram Ble', RING, rolls()), exported('Bram Ble', RING, rolls())];
    expect((await load(all)).reasoning).toBe('1 award added, 1 duplicate removed');
    await call('gargul-award-restore', { ref: all[1]?.checksum });
    await load(all);
    expect(await statuses()).toEqual([
      ['Bram Ble', false],
      ['Bram Ble', false],
    ]);
  });

  it('removes the retry of an award an officer gave to someone else', async () => {
    const all = [exported('Bram Ble', RING, rolls()), exported('Bram Ble', RING, rolls())];
    await load(all.slice(0, 1));
    await call('gargul-award-edit', {
      ref: all[0]?.checksum,
      itemId: RING,
      winner: 'Mina Vale',
      rollType: 'bis',
      reason: 'Passed it on',
    });
    await load(all);
    expect(await statuses()).toEqual([
      ['Mina Vale', false],
      ['Bram Ble', true],
    ]);
  });

  it('never removes a second copy of an item', async () => {
    await load([
      // Two winners of one roll-off, then the same winner of another.
      exported('Bram Ble', RING, rolls()),
      exported('Mina Vale', RING, rolls()),
      exported('Bram Ble', RING, [roll('Bram Ble', 101, 54, { time: 900 })]),
      // One roll-off for two copies, each with its own id, and two to the disenchanter.
      exported('Cass Alt', HELM, [roll('Cass Alt', 99, 9, { time: 850 })], { itemGUID: 'Item-1' }),
      exported('Cass Alt', HELM, [roll('Cass Alt', 99, 9, { time: 850 })], { itemGUID: 'Item-2' }),
      exported('|de|', CHEST, []),
      exported('|de|', CHEST, []),
    ]);
    const { awards } = await list();
    expect(awards.map((a) => [a.removed, a.issue])).toEqual(awards.map(() => [false, null]));
  });

  it('asks an officer when there are no rolls to compare', async () => {
    const bare = exported('Mina Vale', HELM, []);
    await load([exported('Mina Vale', HELM, [roll('Mina Vale', 101)]), bare]);
    const issues = async () => (await list()).awards.map((a) => a.issue?.kind ?? null);
    expect(await issues()).toEqual(['duplicate', null]);
    await call('gargul-award-edit', {
      ref: bare.checksum,
      itemId: HELM,
      winner: 'Mina Vale',
      rollType: null,
      reason: 'Two dropped',
    });
    expect(await issues()).toEqual([null, null]);
  });
});

describe('gargul-list for raiders', () => {
  it('gives the awards and rolls, and keeps corrections to officers', async () => {
    const gone = exported('Bram Ble', CHEST, [roll('Bram Ble', 100)]);
    const moved = exported('Bram Ble', GLOVES, [roll('Bram Ble', 101), roll('Mina Vale', 100)]);
    await load([gone, moved, exported('Mina Vale', HELM, [])]);
    await call('gargul-award-remove', { ref: gone.checksum, reason: 'Never dropped' });
    await call('gargul-award-edit', {
      ref: moved.checksum,
      itemId: GLOVES,
      winner: 'Mina Vale',
      rollType: 'ms',
      reason: 'Private reason',
    });
    const seen = await call<Listed>('gargul-list', {}, makeCaller('raider'));
    expect(seen.data?.awards.map((a) => [a.itemId, a.winner, a.rolls.length])).toEqual([
      [GLOVES, 'Mina Vale', 2],
      [HELM, 'Mina Vale', 0],
    ]);
    expect(seen.data?.awards).toMatchObject([
      { exported: null, changes: [], issue: null },
      { exported: null, changes: [], issue: null },
    ]);
    expect(JSON.stringify(seen)).not.toContain('Private reason');
    expect(seen.reasoning).toBe('2 awards in Tier 1');
    expect((await list()).awards).toHaveLength(3);
    expect((await call('gargul-list', {}, makeCaller('recruit'))).error?.code).toBe(
      'COMMAND_NOT_FOUND',
    );
  });
});

describe('one BIS win per slot', () => {
  it('counts a tier token for its set piece’s slot, and never a second win there', async () => {
    const gloves2 = 278205; // Hunter gloves from the item table
    await load([
      exported('Bram Ble', GLOVES, [roll('Bram Ble', 101)]),
      exported('Bram Ble', gloves2, [roll('Bram Ble', 101)]),
    ]);
    const { awards } = await list();
    expect(awards[1]?.issue).toMatchObject({ kind: 'repeat', wins: [{ itemId: GLOVES }] });
    expect(await usedBy('Bram Ble')).toEqual({ hands: GLOVES });
  });

  it.each([
    ['in one import', false],
    ['after the first weapons are already recorded on the website', true],
  ])(
    'sets a repeat two-hander aside in the ledger while keeping it in the log %s',
    async (_, split) => {
      const first = [
        exported('Bram Ble', MAIN_HAND, [roll('Bram Ble', 101)]),
        exported('Mina Vale', OFF_HAND, [roll('Mina Vale', 101)]),
        exported('Tessa Stone', ONE_HAND, [roll('Tessa Stone', 101)]),
        exported('Aeryn Vale', TWO_HAND, [roll('Aeryn Vale', 101)]),
      ];
      const later = [
        exported('Bram Ble', TWO_HAND, [roll('Bram Ble', 101)]),
        exported('Bram Ble', OFF_HAND, [roll('Bram Ble', 101)]),
        exported('Mina Vale', TWO_HAND, [roll('Mina Vale', 101)]),
        exported('Mina Vale', MAIN_HAND, [roll('Mina Vale', 101)]),
        exported('Tessa Stone', TWO_HAND, [roll('Tessa Stone', 101)]),
      ];
      const siteWins = async () =>
        (await bisWinsAt(deps, officer.guildId, NOW)).wins.map(({ name, slot, itemId }) => ({
          name,
          slot,
          itemId,
        }));
      if (split) {
        await load(first);
        expect(await siteWins()).toEqual([
          { name: 'Bram Ble', slot: 'main-hand', itemId: MAIN_HAND },
          { name: 'Mina Vale', slot: 'off-hand', itemId: OFF_HAND },
          { name: 'Tessa Stone', slot: 'one-hand', itemId: ONE_HAND },
          { name: 'Aeryn Vale', slot: 'two-hand', itemId: TWO_HAND },
        ]);
        await load(later);
      } else {
        await load([...first, ...later]);
      }
      const { awards } = await list();
      expect(awards.filter((a) => a.issue?.kind === 'repeat').map((a) => a.winner)).toEqual([
        'Bram Ble',
        'Mina Vale',
        'Tessa Stone',
      ]);
      expect(await usedBy('Bram Ble')).toEqual({ 'main-hand': MAIN_HAND, 'off-hand': OFF_HAND });
      expect(await usedBy('Mina Vale')).toEqual({ 'main-hand': MAIN_HAND, 'off-hand': OFF_HAND });
      const others = (await slots()).others;
      const otherUsed = (name: string) =>
        Object.fromEntries(
          Object.entries(others.find((r) => r.name === name)?.used ?? {}).map(([s, w]) => [
            s,
            w.itemId,
          ]),
        );
      expect(otherUsed('Tessa Stone')).toEqual({ 'main-hand': ONE_HAND });
      expect(otherUsed('Aeryn Vale')).toEqual({ 'main-hand': TWO_HAND, 'off-hand': TWO_HAND });
      expect(await siteWins()).toEqual([
        { name: 'Bram Ble', slot: 'main-hand', itemId: MAIN_HAND },
        { name: 'Bram Ble', slot: 'off-hand', itemId: OFF_HAND },
        { name: 'Mina Vale', slot: 'off-hand', itemId: OFF_HAND },
        { name: 'Mina Vale', slot: 'main-hand', itemId: MAIN_HAND },
        { name: 'Tessa Stone', slot: 'one-hand', itemId: ONE_HAND },
        { name: 'Aeryn Vale', slot: 'two-hand', itemId: TWO_HAND },
      ]);
    },
  );

  it('uses nothing for a lost BIS roll, another roll, or a disenchanted item', async () => {
    await load([
      exported('Mina Vale', GLOVES, [roll('Mina Vale', 100), roll('Bram Ble', 101)]),
      exported('|de|', HELM, [roll('Bram Ble', 101)]),
    ]);
    expect(await usedBy('Bram Ble')).toEqual({});
    expect(await usedBy('Mina Vale')).toEqual({});
  });

  it('asks for a slot when the item isn’t in the table', async () => {
    await load([exported('Bram Ble', BAG, [roll('Bram Ble', 101)])]);
    expect((await list()).awards[0]).toMatchObject({
      itemName: `Item ${BAG}`,
      issue: { kind: 'unknown-slot' },
    });
  });

  it('lists a raider nobody registered, and their loot log', async () => {
    deps = createMemoryLootDeps({
      characters: [person('Bram Ble', { id: null, memberId: null, memberName: null, class: null })],
    });
    await load([exported('Bram Ble', GLOVES, [roll('Bram Ble', 101)])]);
    expect((await slots()).raiders).toMatchObject([{ name: 'Bram Ble', characterId: null }]);
    expect(await usedBy('Bram Ble')).toEqual({ hands: GLOVES });
    const log = await call<LootLog>('loot-log-get', { name: 'bram-ble' });
    expect(log.data).toMatchObject({ characterId: null, name: 'Bram Ble', class: 'shaman' });
  });

  it('lists raiders with loot, whatever they won it with, and everyone else apart', async () => {
    await load([
      exported('Cass Alt', GLOVES, [roll('Cass Alt', 101)]),
      exported('Bram Ble', HELM, [roll('Bram Ble', 99)]),
      exported('Pug Ger', HELM, [roll('Pug Ger', 101)]),
      exported('Friend Ly', HELM, [roll('Friend Ly', 101)]),
    ]);
    expect((await slots()).raiders.map((r) => [r.name, Object.keys(r.used)])).toEqual([
      ['Bram Ble', []],
      ['Cass Alt', ['hands']],
    ]);
    expect((await slots()).others.map((r) => [r.name, r.class, Object.keys(r.used)])).toEqual([
      ['Friend Ly', 'shaman', ['head']],
      ['Pug Ger', 'shaman', ['head']],
    ]);
    // One character's page still reads theirs without any loot.
    const mina = await slots({ characterId: 'c-mina-vale' });
    expect([mina.raiders.length, mina.others.length]).toEqual([1, 0]);
  });

  it('is for raiders and up', async () => {
    expect((await call('bis-slots-get', {}, makeCaller('recruit'))).error?.code).toBe(
      'COMMAND_NOT_FOUND',
    );
    expect((await call('bis-slots-get', {}, makeCaller('raider'))).success).toBe(true);
  });
});

describe('a character’s loot log', () => {
  const log = async (name: string) => (await call<LootLog>('loot-log-get', { name })).data;

  it('lists everything they won by tier, newest first, without what was removed', async () => {
    const removed = exported('Bram Ble', BAG, [roll('Bram Ble', 100)]);
    await load([
      exported('Bram Ble', GLOVES, [roll('Bram Ble', 101)], { at: '2026-12-15T03:00:00Z' }),
      exported('Bram Ble', HELM, [roll('Bram Ble', 99)]),
      exported('Bram-Ble', CHEST, [roll('Bram-Ble', 100)]),
      exported('Mina Vale', HELM, [roll('Mina Vale', 101), roll('Bram Ble', 101)]),
      removed,
    ]);
    await call('gargul-award-remove', { ref: removed.checksum, reason: 'Never dropped' });
    await call('loot-tier-start', { name: 'Tier 2', startsOn: '2026-12-21' });
    const bram = await log('bram-ble');
    expect(bram).toMatchObject({ characterId: 'c-bram-ble', name: 'Bram Ble', class: 'shaman' });
    expect(
      bram?.tiers.map((t) => [t.name, t.entries.map((e) => [e.itemId, e.rollType, e.night])]),
    ).toEqual([
      [
        'Tier 2',
        [
          [CHEST, 'ms', '2026-12-21'],
          [HELM, 'os', '2026-12-21'],
        ],
      ],
      ['Tier 1', [[GLOVES, 'bis', '2026-12-14']]],
    ]);
  });

  it('reads someone unregistered from Gargul, and a raider with no loot', async () => {
    await load([exported('Pug Ger', HELM, [roll('Pug Ger', 101)])]);
    expect(await log('pug-ger')).toMatchObject({
      characterId: null,
      name: 'Pug Ger',
      class: 'shaman',
    });
    expect(await log('Mina Vale')).toMatchObject({ name: 'Mina Vale', tiers: [] });
    expect((await call('loot-log-get', { name: 'Nobody' })).error?.code).toBe(
      'CHARACTER_NOT_FOUND',
    );
  });

  it('is for raiders and up', async () => {
    const as = (tier: 'recruit' | 'raider') =>
      call('loot-log-get', { name: 'Bram Ble' }, makeCaller(tier));
    expect((await as('recruit')).error?.code).toBe('COMMAND_NOT_FOUND');
    expect((await as('raider')).success).toBe(true);
  });
});

describe('correcting an award', () => {
  const change = (ref: string, facts: object) =>
    call('gargul-award-edit', {
      ref,
      itemId: GLOVES,
      winner: 'Mina Vale',
      rollType: 'bis',
      reason: 'Given to the wrong person in game',
      ...facts,
    });

  it('moves the slot to the right raider and survives the next import', async () => {
    const award = exported('Bram Ble', GLOVES, [roll('Bram Ble', 101)]);
    await load([award]);
    expect((await change(award.checksum, {})).success).toBe(true);
    expect((await load([award])).reasoning).toBe(
      'No new awards, 1 already here, 1 correction kept',
    );
    expect(await usedBy('Bram Ble')).toEqual({});
    expect(await usedBy('Mina Vale')).toEqual({ hands: GLOVES });
    expect((await list()).awards[0]?.changes).toMatchObject([
      {
        action: 'edited',
        byName: 'Bram#1',
        reason: 'Given to the wrong person in game',
        before: { winner: 'Bram Ble' },
        after: { winner: 'Mina Vale' },
      },
    ]);
  });

  it('refuses a correction that makes a repeat, for either raider', async () => {
    const first = exported('Bram Ble', GLOVES, [roll('Bram Ble', 100)]);
    const second = exported('Mina Vale', GLOVES, [roll('Mina Vale', 101)]);
    await load([first, second]);
    // Mina would have two.
    const onto = await change(first.checksum, {});
    expect(onto.error).toMatchObject({
      code: 'BIS_SLOT_USED',
      message: 'Mina Vale later won Corrupted Gloves of the Harbinger with BIS for the same slot.',
    });
    await change(first.checksum, { winner: 'Bram Ble' });
    const twice = await change(second.checksum, { winner: 'Bram Ble' });
    expect(twice.error?.message).toBe(
      'Bram Ble already used BIS for that slot on Corrupted Gloves of the Harbinger.',
    );
    expect((await list()).awards.map((a) => a.winner)).toEqual(['Bram Ble', 'Mina Vale']);
  });

  it('settles an award with no roll once an officer saves it', async () => {
    const award = exported('Mina Vale', HELM, []);
    await load([award]);
    await change(award.checksum, { itemId: HELM, rollType: null });
    expect((await list()).awards[0]?.issue).toBeNull();
  });

  it('takes an award out, keeps it out, and puts it back', async () => {
    const award = exported('Bram Ble', GLOVES, [roll('Bram Ble', 101)]);
    await load([award]);
    await call('gargul-award-remove', { ref: award.checksum, reason: 'Traded back' });
    await load([award]);
    expect((await list()).awards[0]).toMatchObject({ removed: true, issue: null });
    expect(await usedBy('Bram Ble')).toEqual({});
    await call('gargul-award-restore', { ref: award.checksum });
    expect(await usedBy('Bram Ble')).toEqual({ hands: GLOVES });
    expect((await list()).awards[0]?.changes.map((c) => c.action)).toEqual(['removed', 'restored']);
  });

  it('goes back to the export, and follows it again afterwards', async () => {
    const award = exported('Bram Ble', GLOVES, [roll('Bram Ble', 101), roll('Mina Vale', 100)]);
    await load([award]);
    await change(award.checksum, {});
    await call('gargul-award-restore', { ref: award.checksum });
    expect((await list()).awards[0]).toMatchObject({ winner: 'Bram Ble', rollType: 'bis' });
    expect((await call('gargul-award-restore', { ref: award.checksum })).error?.code).toBe(
      'NOTHING_TO_RESTORE',
    );
    await load([{ ...award, awardedTo: 'Mina Vale' }]);
    expect((await list()).awards[0]).toMatchObject({ winner: 'Mina Vale', rollType: 'ms' });
  });

  it('won’t put back an award whose slot was used since', async () => {
    const first = exported('Bram Ble', GLOVES, [roll('Bram Ble', 101)]);
    const second = exported('Bram Ble', GLOVES, [roll('Bram Ble', 101)]);
    await load([first]);
    await call('gargul-award-remove', { ref: first.checksum, reason: 'Traded back' });
    await load([second]);
    expect((await call('gargul-award-restore', { ref: first.checksum })).error?.code).toBe(
      'BIS_SLOT_USED',
    );
  });

  it('adds a missing award to a night, after that night’s others', async () => {
    await load([exported('Bram Ble', GLOVES, [roll('Bram Ble', 101)])]);
    const add = (facts: object) =>
      call('gargul-award-add', {
        night: '2026-12-21',
        itemId: HELM,
        winner: 'Bram Ble',
        rollType: 'bis',
        reason: 'Missing from the export',
        ...facts,
      });
    expect((await add({ itemId: GLOVES })).error?.code).toBe('BIS_SLOT_USED');
    expect((await add({})).success).toBe(true);
    const { awards } = await list();
    expect(awards[1]).toMatchObject({ night: '2026-12-21', exported: null, itemId: HELM });
    expect(await usedBy('Bram Ble')).toEqual({ hands: GLOVES, head: HELM });
    expect((await add({ reason: '' })).error?.code).toBe('VALIDATION_ERROR');
  });

  it('keeps an officer-filled itemName when re-importing an export without an itemLink', async () => {
    const award = exported('Bram Ble', BAG, [roll('Bram Ble', 100)], { itemLink: undefined });
    await load([award]);
    expect((await list()).awards[0]?.itemName).toBeNull();

    const edited = await call('gargul-award-edit', {
      ref: award.checksum,
      itemId: BAG,
      itemName: 'Big Bag',
      winner: 'Bram Ble',
      rollType: 'ms',
      reason: 'Fill in missing item name',
    });
    expect(edited.success).toBe(true);
    expect((await list()).awards[0]?.itemName).toBe('Big Bag');

    const reimported = await load([award]);
    expect(reimported.success).toBe(true);
    expect(reimported.data).toMatchObject({ added: 0, updated: 1, corrected: 0, duplicates: 0 });
    expect((await list()).awards[0]?.itemName).toBe('Big Bag');
    // Name-only edits stay out of the addon's corrected list.
    expect((await bisWinsAt(deps, officer.guildId, NOW)).corrected).toEqual([]);

    // Once an export supplies a name, that name takes over; a different item does not inherit the old name.
    const named = await load([{ ...award, itemLink: '[Real Bag]' }]);
    expect(named.success).toBe(true);
    expect(named.data).toMatchObject({ added: 0, updated: 1 });
    expect((await list()).awards[0]?.itemName).toBe('Real Bag');
    const changedItem = await load([{ ...award, itemID: BAG + 1, itemLink: undefined }]);
    expect(changedItem.success).toBe(true);
    expect(changedItem.data).toMatchObject({ added: 0, updated: 1 });
    expect((await list()).awards[0]).toMatchObject({ itemId: BAG + 1, itemName: null });
  });
});

describe('raid tiers', () => {
  const start = (name: string, startsOn: string) => call('loot-tier-start', { name, startsOn });

  it('starts everyone empty and keeps the old tier readable', async () => {
    await load([
      exported('Bram Ble', GLOVES, [roll('Bram Ble', 101)]),
      // After midnight, but still the night before the new tier.
      exported('Mina Vale', HELM, [roll('Mina Vale', 101)], { at: '2026-12-28T08:00:00Z' }),
      exported('Bram Ble', GLOVES, [roll('Bram Ble', 101)], { at: '2026-12-29T03:00:00Z' }),
    ]);
    expect((await list()).awards[2]?.issue?.kind).toBe('repeat');
    await start('Tier 2', '2026-12-28');
    const now = await list();
    expect(now.tier.name).toBe('Tier 2');
    expect(now.awards.map((a) => [a.winner, a.issue])).toEqual([['Bram Ble', null]]);
    expect((await list('first')).awards).toHaveLength(2);
    expect(await usedBy('Mina Vale', { tierId: 'first' })).toEqual({ head: HELM });
    expect(await usedBy('Mina Vale')).toEqual({});
    expect((await slots()).tiers.map((t) => [t.name, t.state])).toEqual([
      ['Tier 2', 'running'],
      ['Tier 1', 'archived'],
    ]);
  });

  it('keeps the old tier running until the new one’s first raid', async () => {
    await start('Tier 2', '2027-01-04');
    expect((await slots()).tiers.map((t) => t.state)).toEqual(['upcoming', 'running']);
    expect((await list()).tier.name).toBe('Tier 1');
  });

  it('refuses a taken name and a date before the last tier', async () => {
    expect((await start('tier 1', '2026-12-28')).error?.code).toBe('TIER_NAME_TAKEN');
    await start('Tier 2', '2026-12-28');
    expect((await start('Tier 3', '2026-12-28')).error?.code).toBe('TIER_TOO_EARLY');
  });

  it('renames any tier, moves a start date, and keeps tiers in order', async () => {
    await call('loot-tier-update', { tierId: 'first', name: 'Barrow Deeps', startsOn: null });
    await start('Tier 2', '2026-12-28');
    const [second, first] = (await slots()).tiers;
    expect(first?.name).toBe('Barrow Deeps');
    await call('loot-tier-update', { tierId: first?.id, name: 'Barrow', startsOn: null });
    const move = (startsOn: string | null) =>
      call('loot-tier-update', { tierId: second?.id, name: 'Tier 2', startsOn });
    expect((await move('2027-01-04')).success).toBe(true);
    expect((await move(null)).error?.code).toBe('TIER_OUT_OF_ORDER');
    expect((await slots()).tiers.map((t) => [t.name, t.state])).toEqual([
      ['Tier 2', 'upcoming'],
      ['Barrow', 'running'],
    ]);
  });
});

it('names a night after its raids', async () => {
  deps.lootRaids.schedule.push(
    { name: 'Barrow Deeps', startsAt: Date.parse('2026-12-22T01:00:00Z') },
    { name: 'Onyxia', startsAt: Date.parse('2026-12-22T04:00:00Z') },
    { name: 'Hyjal', startsAt: Date.parse('2026-12-24T01:00:00Z') },
  );
  await load([
    exported('Bram Ble', GLOVES, [roll('Bram Ble', 101)]),
    exported('Bram Ble', HELM, [roll('Bram Ble', 101)], { at: '2026-12-17T03:00:00Z' }),
  ]);
  expect((await list()).nights).toEqual([
    { night: '2026-12-21', name: 'Barrow Deeps, Onyxia' },
    { night: '2026-12-16', name: null },
  ]);
});

describe('BIS wins for the addon import', () => {
  const wins = (at = NOW) => bisWinsAt(deps, officer.guildId, at);

  it('gives the running tier’s wins, and what officers corrected as Gargul has it', async () => {
    await load([
      exported('Bram Ble', GLOVES, [roll('Bram Ble', 101)]),
      exported('Mina Vale', HELM, [roll('Mina Vale', 101)]),
      exported('Mina Vale', CHEST, [roll('Mina Vale', 100)]),
    ]);
    const helm = (await list()).awards.find((award) => award.itemId === HELM);
    await call('gargul-award-edit', {
      ref: helm?.ref,
      itemId: HELM,
      winner: 'Cass Alt',
      rollType: 'bis',
      reason: 'Wrong person',
    });
    const read = await wins();
    expect(read.tierStartsAt).toBe(0);
    expect(read.wins.map(({ name, slot, itemId }) => [name, slot, itemId])).toEqual([
      ['Bram Ble', 'hands', GLOVES],
      ['Cass Alt', 'head', HELM],
    ]);
    expect(read.corrected).toEqual([{ itemId: HELM, at: helm?.awardedAt }]);
  });

  it('starts empty with a new tier', async () => {
    await load([exported('Bram Ble', GLOVES, [roll('Bram Ble', 101)])]);
    await call('loot-tier-start', { name: 'Tier 2', startsOn: '2027-01-04' });
    expect((await wins()).wins).toHaveLength(1);
    expect(await wins(Date.parse('2027-01-05T03:00:00Z'))).toEqual({
      tierStartsAt: nightStart('2027-01-04', ZONE),
      wins: [],
      corrected: [],
    });
  });
});
