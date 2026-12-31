import { findGearItem } from '@vintage/loot-table';
import { fixedClock, makeCaller, testRegistry } from '@vintage/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { bisWinsAt, itemFacts, lootCommands } from '../src/commands';
import type { GargulAwardView, LootItemDetails, LootLog } from '../src/contract';
import { fetchItem, fromBlizzard, fromWowhead, type ItemFacts } from '../src/domain/item-lookup';
import type { LootDeps } from '../src/store';
import { createMemoryLootDeps } from '../src/testing';

// Three drops the loot log showed without an icon or a tooltip, and one the item table has.
const POLEARM = 278678; // Drazhuul, Harvester of Empires
const PATTERN = 279318; // Pattern: Fel Cape
const SHARD = 277172;
const ROBES = 280450;

const NOW = Date.parse('2026-12-25T18:00:00Z');
const HOUR = 3_600_000;

/** Wowhead's tooltip JSON, laid out as its Forever tooltips are. */
const polearm = {
  name: 'Drazhuul, Harvester of Empires',
  quality: 4,
  icon: 'inv_spear_03',
  tooltip:
    '<table><tr><td><!--nstart--><b class="q4">Drazhuul, Harvester of Empires</b><!--nend-->' +
    '<span class="q"><br>Item Level <!--ilvl-->70</span><!--bo--><br>Binds when picked up<!--ue-->' +
    '<table width="100%"><tr><td>Two-Hand</td><th><!--scstart2:6--><span class="q1">Polearm</span><!--scend--></th></tr></table>' +
    '<!--rf--><table width="100%"><tr><td><!--dmg-->204 - 306 Damage</td><th>Speed <!--spd-->3.80</th></tr></table>' +
    '<!--dps-->(67.11 damage per second)<br><span><!--stat4-->+25 Strength</span><br>' +
    '<span><!--stat7-->+16 Stamina</span></td></tr></table><table><tr><td>Requires Level <!--rlvl-->60<br>' +
    '<span class="q2">Equip: Improves your chance to hit by 1.6%.</span><br>' +
    '<span class="q2">Equip: +<!--rtg127-->75 Attack Power against Demons.</span>' +
    '<div class="whtt-sellprice">Sell Price: <span class="moneygold">13</span></div>' +
    '<div class="whtt-extra whtt-droppedby">Dropped by: Umbrinoth</div>' +
    '<div class="whtt-extra whtt-dropchance">Drop Chance: 7.69%</div></td></tr></table>',
};
const crafted =
  '<br><br><span class="q4"><a href="/forever/item=1/fel-cape">Fel Cape</a></span>' +
  '<table width="100%"><tr><td>Back</td></tr></table><span><!--stat7-->+20 Stamina</span>';
const pattern = {
  name: 'Pattern: Fel Cape',
  quality: 4,
  icon: 'inv_scroll_06',
  tooltip:
    '<table><tr><td><b class="q4">Pattern: Fel Cape</b><br>' +
    '<span class="q whtt-extra whtt-ilvl">Item Level <!--ilvl-->60</span><br><!--bo-->Binds when picked up<br>' +
    'Requires <a class="q1" href="/forever/skill=197/tailoring">Tailoring</a> (300)<br>' +
    '<span class="q2">Use: <a href="/forever/spell=2/fel-cape">Teaches you how to sew a Fel Cape.</a></span>' +
    `${crafted}</td></tr></table>`,
};

describe('reading an item', () => {
  it('takes a weapon from Wowhead’s tooltip', () => {
    expect(fromWowhead(POLEARM, polearm)).toEqual({
      itemId: POLEARM,
      name: 'Drazhuul, Harvester of Empires',
      quality: 'epic',
      itemLevel: 70,
      slot: 'two-hand',
      lines: [
        'Binds when picked up',
        'Two-Hand\tPolearm',
        '204 - 306 Damage\tSpeed 3.80',
        '(67.11 damage per second)',
        '+25 Strength',
        '+16 Stamina',
        'Requires Level 60',
        '~Equip: Improves your chance to hit by 1.6%.',
        '~Equip: +75 Attack Power against Demons.',
      ],
      iconUrl: 'https://wow.zamimg.com/images/wow/icons/large/inv_spear_03.jpg',
      droppedBy: 'Umbrinoth',
      source: 'wowhead',
    });
  });

  it('does not give a recipe the slot and stats of what it makes', () => {
    const read = fromWowhead(PATTERN, pattern);
    expect(read?.slot).toBeNull();
    expect(read?.lines).toEqual([
      'Binds when picked up',
      'Requires Tailoring (300)',
      '~Use: Teaches you how to sew a Fel Cape.',
    ]);
  });

  it('leaves no markup, and no icon address it can’t trust', () => {
    const read = fromWowhead(1, {
      name: 'Odd',
      quality: 9,
      icon: '"); x',
      tooltip: '<b>Odd</b><br><scr<b>ipt>a &amp; b</scr</b>ipt>',
    });
    expect(read?.lines.join('')).not.toMatch(/[<>]/);
    expect(read).toMatchObject({ iconUrl: null, quality: null, slot: null });
    expect(fromWowhead(1, { error: 'not found' })).toBeNull();
    expect(fromWowhead(1, null)).toBeNull();
  });

  it('takes Blizzard’s item in the same shape', () => {
    const item = {
      id: ROBES,
      name: 'Manaflare Robes',
      quality: { type: 'EPIC' },
      level: 66,
      preview_item: {
        binding: { name: 'Binds when picked up' },
        inventory_type: { type: 'ROBE', name: 'Chest' },
        item_subclass: { name: 'Cloth' },
        armor: { display: { display_string: '110 Armor' } },
        stats: [{ display: { display_string: '+23 Stamina' } }],
        spells: [{ description: 'Equip: Improves your chance to hit by 1.2%.' }],
        requirements: { level: { display_string: 'Requires Level 60' } },
      },
    };
    const icon = 'https://render.worldofwarcraft.com/us/icons/56/inv_chest_cloth_12.jpg';
    expect(fromBlizzard(item, icon)).toMatchObject({
      quality: 'epic',
      itemLevel: 66,
      slot: 'chest',
      lines: [
        'Binds when picked up',
        'Chest\tCloth',
        '110 Armor',
        '+23 Stamina',
        'Requires Level 60',
        '~Equip: Improves your chance to hit by 1.2%.',
      ],
      iconUrl: icon,
    });
    expect(fromBlizzard(item, 'https://example.com/a.jpg')?.iconUrl).toBeNull();
  });
});

describe('looking an item up', () => {
  const shard = { id: SHARD, name: 'Shard', preview_item: { stats: [], spells: [] } };
  const icon = 'https://render.worldofwarcraft.com/us/icons/56/shard.jpg';

  it('asks Wowhead only for what Blizzard leaves out', async () => {
    const asked: number[] = [];
    const wowhead = async (id: number) => {
      asked.push(id);
      return polearm;
    };
    const blizzard = {
      item: async (id: number) => (id === POLEARM ? null : { ...shard, id }),
      itemIcon: async (id: number) => (id === SHARD ? icon : null),
    };
    expect((await fetchItem({ blizzard, wowhead }, SHARD)).item).toMatchObject({
      source: 'blizzard',
      iconUrl: icon,
    });
    expect(asked).toEqual([]);
    expect((await fetchItem({ blizzard, wowhead }, POLEARM)).item.source).toBe('wowhead');
    // Blizzard's words, Wowhead's icon.
    expect((await fetchItem({ blizzard, wowhead }, 5)).item).toMatchObject({
      name: 'Shard',
      source: 'blizzard',
      iconUrl: expect.stringContaining('inv_spear_03'),
    });
    expect(asked).toEqual([POLEARM, 5]);
  });

  it('goes on when a source fails, and says so', async () => {
    const down = async () => {
      throw new Error('answered 503');
    };
    const one = await fetchItem(
      { blizzard: { item: down, itemIcon: down }, wowhead: async () => polearm },
      POLEARM,
    );
    expect(one.item.name).toBe(polearm.name);
    expect(one.problems).toEqual(['Blizzard: answered 503']);
    const none = await fetchItem({ blizzard: null, wowhead: down }, POLEARM);
    expect(none.item).toMatchObject({ name: null, source: null, lines: [] });
    expect(none.problems).toEqual(['Wowhead: answered 503']);
  });
});

describe('the loot log’s unknown items', () => {
  let deps: ReturnType<typeof createMemoryLootDeps>;
  let lookups: string[];
  let clock = NOW;
  const registry = testRegistry<LootDeps>([...lootCommands], {
    ...fixedClock(NOW),
    now: () => clock,
  });
  const officer = makeCaller('officer', { memberId: 'm-bram' });
  const system = makeCaller('officer', { surface: 'system' });

  async function call<T>(name: string, input: unknown = {}, caller = officer) {
    const result = await registry.execute({ name, input, caller }, deps);
    return result as { success: boolean; data?: T; error?: { code: string } };
  }
  let sum = 0;
  const win = (awardedTo: string, itemID: number) => ({
    checksum: `sum-${++sum}`,
    itemID,
    itemLink: `[Item ${itemID}]`,
    awardedTo,
    awardedBy: 'Lead Er',
    timestamp: Date.parse('2026-12-22T03:00:00Z') / 1000 + sum,
    OS: false,
    Rolls: [
      { player: awardedTo, class: 'warrior', amount: 50, min: 1, max: 101, time: 1000 + sum },
    ],
  });
  const load = (awards: object[]) =>
    call('gargul-import', { exportString: JSON.stringify(awards) });
  const pending = async () =>
    (await call<{ itemIds: number[] }>('loot-items-pending', {}, system)).data?.itemIds;
  const record = (items: unknown[]) =>
    call<{ recorded: number; unknown: number[]; refused: { itemId: unknown }[] }>(
      'loot-items-record',
      { items },
      system,
    );
  interface Listed {
    awards: GargulAwardView[];
    items: LootItemDetails[];
  }
  const listed = async () => (await call<Listed>('gargul-list')).data as Listed;
  const read = fromWowhead(POLEARM, polearm) as ItemFacts;
  const nobodyKnows = (itemId: number): ItemFacts => ({
    ...read,
    itemId,
    name: null,
    quality: null,
    itemLevel: null,
    slot: null,
    lines: [],
    iconUrl: null,
    droppedBy: null,
    source: null,
  });

  beforeEach(() => {
    clock = NOW;
    lookups = [];
    deps = {
      ...createMemoryLootDeps(),
      lootItems: {
        lookUp: async (guildId) => {
          lookups.push(guildId);
        },
      },
    };
  });

  it('looks up an item in the table only when it was won as BIS, for its icon', async () => {
    await load([win('Aeryn Il', ROBES)]);
    expect(lookups).toEqual([officer.guildId]);
    expect(await pending()).toEqual([ROBES]);
    await record([{ ...read, itemId: ROBES }]);
    expect(await pending()).toEqual([]);
    // The table still names it, and pages already have what they need.
    expect((await listed()).items).toEqual([]);
    const [facts] = await itemFacts(deps, officer.guildId, [ROBES]);
    expect(facts).toMatchObject({ iconUrl: read.iconUrl, name: findGearItem(ROBES)?.itemName });
  });

  it('starts a lookup only for an import with an item it wants', async () => {
    const offspec = win('Aeryn Il', ROBES);
    await load([{ ...offspec, Rolls: [{ ...offspec.Rolls[0], max: 99 }] }]);
    expect(lookups).toEqual([]);
    expect(await pending()).toEqual([]);
    await load([win('Aeryn Il', POLEARM), win('Mina Il', SHARD), win('Bram Il', SHARD)]);
    expect(lookups).toEqual([officer.guildId]);
    expect(await pending()).toEqual([POLEARM, SHARD]);
  });

  it('counts a BIS win for its slot once the item is known', async () => {
    await load([win('Aeryn Il', POLEARM)]);
    expect((await listed()).awards[0]?.issue).toEqual({ kind: 'unknown-slot' });
    expect((await bisWinsAt(deps, officer.guildId, NOW)).wins).toEqual([]);

    expect((await record([read])).data).toEqual({ recorded: 1, unknown: [], refused: [] });
    const { awards, items } = await listed();
    expect(awards[0]).toMatchObject({ slot: 'two-hand', issue: null });
    expect(items).toEqual([{ ...read, checkedAt: NOW }]);
    expect((await bisWinsAt(deps, officer.guildId, NOW)).wins).toMatchObject([
      { name: 'Aeryn Il', slot: 'two-hand', itemId: POLEARM },
    ]);
    const log = (await call<LootLog>('loot-log-get', { name: 'Aeryn Il' })).data;
    expect(log?.items.map((item) => item.itemId)).toEqual([POLEARM]);
    expect(await pending()).toEqual([]);
  });

  it('asks again about what nobody knew, and keeps what was found', async () => {
    await load([win('Aeryn Il', POLEARM), win('Mina Il', SHARD)]);
    expect((await record([read, nobodyKnows(SHARD)])).data?.unknown).toEqual([SHARD]);
    expect((await listed()).items.map((item) => item.itemId)).toEqual([POLEARM]);
    expect(await pending()).toEqual([]);
    clock = NOW + 6 * HOUR;
    expect(await pending()).toEqual([SHARD]);
    clock = NOW + 30 * 24 * HOUR;
    expect(await pending()).toEqual([POLEARM, SHARD]);
    await record([nobodyKnows(POLEARM)]);
    expect((await listed()).items).toEqual([{ ...read, checkedAt: clock }]);
  });

  it('refuses an odd item without losing the rest, and any caller but the sync', async () => {
    const odd = { ...read, itemId: SHARD, iconUrl: 'https://example.com/a.jpg' };
    const result = await record([odd, read]);
    expect(result.data).toMatchObject({ recorded: 1, refused: [{ itemId: SHARD }] });
    expect((await call('loot-items-record', { items: [read] })).error?.code).toBe(
      'COMMAND_NOT_FOUND',
    );
    expect((await call('loot-items-pending')).error?.code).toBe('COMMAND_NOT_FOUND');
  });

  it('keeps droppedBy on refresh when Blizzard answers and Wowhead fails', async () => {
    const official = {
      id: POLEARM,
      name: 'Drazhuul, Harvester of Empires',
      quality: { type: 'EPIC' },
      level: 70,
    };
    const blizzard = { item: async () => official, itemIcon: async () => null };
    const first = await fetchItem({ blizzard, wowhead: async () => polearm }, POLEARM);
    expect((await record([first.item])).data).toEqual({ recorded: 1, unknown: [], refused: [] });
    expect((await deps.loot.listItems(officer.guildId))[0]).toMatchObject({
      source: 'blizzard',
      itemLevel: 70,
      iconUrl: read.iconUrl,
      droppedBy: 'Umbrinoth',
      checkedAt: NOW,
    });

    clock = NOW + 30 * 24 * HOUR;
    const refresh = await fetchItem(
      {
        blizzard: { item: async () => ({ ...official, level: 71 }), itemIcon: async () => null },
        wowhead: async () => {
          throw new Error('503');
        },
      },
      POLEARM,
    );
    expect(refresh.problems).toEqual(['Wowhead: 503']);
    const recorded = await record([refresh.item]);
    expect(recorded.success).toBe(true);
    expect(recorded.data).toEqual({ recorded: 1, unknown: [], refused: [] });
    const [saved] = await deps.loot.listItems(officer.guildId);
    expect(saved).toMatchObject({
      source: 'blizzard',
      itemLevel: 71,
      iconUrl: read.iconUrl,
      droppedBy: 'Umbrinoth',
      checkedAt: clock,
    });
  });
});
