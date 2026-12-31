import type { RecipeDetailFetch } from '@vintage/armory/commands';
import type { ForeverApi } from '@vintage/forever-api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchRecipeDetails } from '../convex/armory';

const api = {} as ForeverApi;
const detail = (recipeId: number) => ({ recipeId }) as RecipeDetailFetch;

afterEach(() => vi.restoreAllMocks());

describe('fetchRecipeDetails', () => {
  it('asks once more for a recipe that failed', async () => {
    const asked: number[] = [];
    const fetchOne = async (_: unknown, id: number) => {
      asked.push(id);
      if (id === 7 && asked.filter((a) => a === 7).length === 1) throw new Error('429');
      return detail(id);
    };
    const got = await fetchRecipeDetails(api, [1, 2, 3, 4, 5, 6, 7, 8], { fetchOne, waveMs: 0 });
    expect(got.map((d) => d.recipeId).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(asked).toHaveLength(9);
  });

  it('leaves out one that fails twice, and says so', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchOne = async (_: unknown, id: number) => {
      if (id === 2) throw new Error('500');
      return detail(id);
    };
    const got = await fetchRecipeDetails(api, [1, 2, 3], { fetchOne, waveMs: 0 });
    expect(got.map((d) => d.recipeId)).toEqual([1, 3]);
    expect(error).toHaveBeenCalledWith('armory catalog sync: 1 recipe(s) failed twice');
  });
});
