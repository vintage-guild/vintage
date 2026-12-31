import { describe, expect, it } from 'vitest';
import type { StoredRecipeItem } from '../src/contract';
import { recipeOrder } from '../src/domain/recipe-order';

const names = (rows: (Partial<StoredRecipeItem> & { name: string })[]) => {
  const items = rows.map((row, i) => ({ itemId: 1, quality: 'common', ...row, recipeId: i }));
  return rows
    .map((row, id) => ({ id, name: row.name }))
    .sort(recipeOrder(items))
    .map((row) => row.name);
};

describe('recipeOrder', () => {
  it('puts the highest item level first, then the rarest, then by name', () => {
    expect(
      names([
        { name: 'Low epic', itemLevel: 40, quality: 'epic' },
        { name: 'Uncommon', itemLevel: 60, quality: 'uncommon' },
        { name: 'Rare B', itemLevel: 60, quality: 'rare' },
        { name: 'Rare A', itemLevel: 60, quality: 'rare' },
        { name: 'Epic', itemLevel: 60, quality: 'epic' },
        { name: 'Top common', itemLevel: 61 },
      ]),
    ).toEqual(['Top common', 'Epic', 'Rare A', 'Rare B', 'Uncommon', 'Low epic']);
  });

  it('goes by the best material for an enchant, and puts unknown levels last', () => {
    const enchant = { itemId: null, quality: null, itemLevel: null };
    expect(
      names([
        { name: 'Not synced' },
        { name: 'Minor Stamina', ...enchant, materials: ['Strange Dust'] },
        { name: 'Odd', ...enchant, materials: ['Something New'] },
        { name: 'Crusader', ...enchant, materials: ['Large Brilliant Shard', 'Righteous Orb'] },
        { name: 'Agility', ...enchant, materials: ['Illusion Dust', 'Large Brilliant Shard'] },
      ]),
    ).toEqual(['Crusader', 'Agility', 'Minor Stamina', 'Not synced', 'Odd']);
  });
});
