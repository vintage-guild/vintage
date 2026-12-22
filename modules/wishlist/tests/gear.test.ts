import { fixedClock, makeCaller, TEST_GUILD_ID, testRegistry } from '@vintage/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { type WishlistDeps, wishlistCommands } from '../src/commands';
import type { GearPick } from '../src/contract';
import { createMemoryWishlistDeps, createWishlistReader } from '../src/testing';

const HUNTER_LINK =
  'https://www.wowhead.com/forever/gear-planner/hunter/orc/FQBgcL8BRvgwXhGwXlQ8A4Ci64XiRGvgakgdATAA0dXBB47u41UYBC47-q8AosDAD48UhBF47130oZAG47sEBH47uE1UYBI48Ue0oXBJ47vD8Aok3BK47qd13YAL472BAM47uBAN1MRAO0c5BP0L8zIaBQz6MzIqBR0L61jYBS47xq8A22KAY46uz';

const ROBES = 280450; // Manaflare Robes, turned in for token 279024
const CHEST_TOKEN = 279024;
const TWO_HANDER = 13505; // Runeblade of Baron Rivendare

const registry = testRegistry<WishlistDeps>(wishlistCommands, fixedClock(1000));
const owner = makeCaller('recruit', { memberId: 'm-hol' });
let deps: WishlistDeps;

async function call(name: string, input: unknown, caller = owner) {
  return (await registry.execute({ name, input, caller }, deps)) as {
    success: boolean;
    data?: { picks: GearPick[]; class: string; updatedAt: number | null };
    error?: { code: string; message: string };
  };
}
const set = (picks: { slot: string; itemId: number; itemName?: string }[], caller = owner) =>
  call('gear-set', { characterId: 'c-hol', picks }, caller);

beforeEach(() => {
  deps = createMemoryWishlistDeps({
    [TEST_GUILD_ID]: [
      { id: 'c-hol', memberId: 'm-hol', name: 'Hollis Fenmark', class: 'hunter' },
      { id: 'c-str', memberId: 'm-str', name: 'Str Wind', class: 'shaman' },
    ],
  });
});

describe('gear-set and gear-get', () => {
  it('saves the whole list in slot order, named from the item table', async () => {
    await set([
      { slot: 'ranged', itemId: 5_000_001, itemName: 'Mystery Bow' },
      { slot: 'chest', itemId: ROBES, itemName: 'wrong name' },
    ]);
    const { data } = await call('gear-get', { characterId: 'c-hol' }, makeCaller('member'));
    expect(data).toMatchObject({ class: 'hunter', updatedAt: 1000 });
    expect(data?.picks).toEqual([
      { slot: 'chest', itemId: ROBES, itemName: 'Manaflare Robes' },
      { slot: 'ranged', itemId: 5_000_001, itemName: 'Mystery Bow' },
    ]);
    await set([]);
    expect((await call('gear-get', { characterId: 'c-hol' })).data?.picks).toEqual([]);
  });

  it('refuses an item in the wrong slot, a token, and a slot given twice', async () => {
    expect((await set([{ slot: 'head', itemId: ROBES }])).error?.code).toBe('WRONG_SLOT');
    expect((await set([{ slot: 'chest', itemId: CHEST_TOKEN }])).error?.code).toBe('TIER_TOKEN');
    const twice = [
      { slot: 'chest', itemId: ROBES },
      { slot: 'chest', itemId: 5_000_001 },
    ];
    expect((await set(twice)).error?.code).toBe('DUPLICATE_SLOT');
  });

  it('leaves no off hand beside a two-hander', async () => {
    const weapon = { slot: 'main-hand', itemId: TWO_HANDER };
    expect((await set([weapon])).success).toBe(true);
    const both = [weapon, { slot: 'off-hand', itemId: 13353 }];
    expect((await set(both)).error?.code).toBe('TWO_HANDER');
  });

  it('lets the owner or an officer edit, and nobody else', async () => {
    const picks = [{ slot: 'chest', itemId: ROBES }];
    const other = makeCaller('raider', { memberId: 'm-str' });
    expect((await set(picks, other)).error?.code).toBe('CHARACTER_NOT_FOUND');
    expect((await set(picks, makeCaller('officer', { memberId: 'm-x' }))).success).toBe(true);
  });
});

describe('gear-link-read', () => {
  const read = (characterId: string, link: string) => call('gear-link-read', { characterId, link });

  it('reads a set without saving it, and the picks save as they are', async () => {
    const { data } = await read('c-hol', HUNTER_LINK);
    expect(data?.picks).toHaveLength(17);
    expect((await call('gear-get', { characterId: 'c-hol' })).data?.picks).toEqual([]);
    expect(
      (await set((data?.picks ?? []).map((p) => ({ slot: p.slot, itemId: p.itemId })))).success,
    ).toBe(true);
  });

  it('refuses another class’s set and explains a guide page', async () => {
    expect((await read('c-str', HUNTER_LINK)).error?.message).toBe(
      'That set is for a hunter and Str Wind is a shaman.',
    );
    expect(
      (await read('c-hol', 'https://www.wowhead.com/forever/guide/classes/hunter/bis')).error
        ?.message,
    ).toMatch(/Open in Gear Planner/);
  });
});

describe('what a loot council sees', () => {
  it('counts a gear list first, a token for its pieces, and each character once', async () => {
    await set([{ slot: 'chest', itemId: ROBES }]);
    const entry = (characterId: string, rank: number) => ({
      guildId: TEST_GUILD_ID,
      characterId,
      memberId: characterId.replace('c-', 'm-'),
      itemId: ROBES,
      itemName: null,
      rank,
      note: null,
      updatedAt: 1,
      updatedBy: 'x',
    });
    await deps.wishlist.replaceForCharacter(TEST_GUILD_ID, 'c-hol', [entry('c-hol', 4)]);
    await deps.wishlist.replaceForCharacter(TEST_GUILD_ID, 'c-str', [entry('c-str', 2)]);
    const reader = createWishlistReader(deps.wishlist);
    const interest = async (itemId: number) =>
      (await reader.listForItem(TEST_GUILD_ID, itemId)).map((i) => [i.characterId, i.rank]);
    expect(await interest(ROBES)).toEqual([
      ['c-hol', 1],
      ['c-str', 2],
    ]);
    expect(await interest(CHEST_TOKEN)).toEqual([['c-hol', 1]]);
    expect(await reader.listForItem('other-guild', ROBES)).toEqual([]);
  });
});
