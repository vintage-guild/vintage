import { expect, it, vi } from 'vitest';
import { setRecipes } from '../convex/roster';
import type { RosterRecipe } from '../src/contract';

const first = { id: 1, name: 'Oil', profession: 'Alchemy' };
const second = { id: 2, name: 'Ink', profession: 'Inscription' };

async function save(existing: RosterRecipe[], recipes: RosterRecipe[]) {
  const db = {
    normalizeId: () => 'entry',
    get: () => ({ guildId: 'guild' }),
    query: () => ({
      withIndex: () => ({ first: () => ({ _id: 'row', recipes: existing }) }),
    }),
    patch: vi.fn(),
    insert: vi.fn(),
  };
  const args = { guildId: 'guild', entryId: 'entry', recipes };
  // Observe writes directly since a redundant patch leaves the same stored value.
  const mutation = setRecipes as unknown as {
    _handler(ctx: { db: typeof db }, input: typeof args): Promise<void>;
  };
  await mutation._handler({ db }, args);
  expect(db.insert).not.toHaveBeenCalled();
  return db.patch;
}

it('skips writes for identical recipes, including an empty list', async () => {
  expect(await save([first, second], [{ ...first }, { ...second }])).not.toHaveBeenCalled();
  expect(await save([], [])).not.toHaveBeenCalled();
});

it.each([
  ['added', [first, second, { ...first, id: 3 }]],
  ['removed', [first]],
  ['cleared', []],
  ['renamed', [first, { ...second, name: 'Dark Ink' }]],
  ['changed id', [first, { ...second, id: 3 }]],
  ['changed profession', [first, { ...second, profession: 'Alchemy' }]],
  ['reordered', [second, first]],
] as const)('saves the exact recipe list when %s', async (_, recipes) => {
  const patch = await save([first, second], [...recipes]);
  expect(patch).toHaveBeenCalledExactlyOnceWith('row', { recipes });
});
