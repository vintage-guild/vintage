import { describe, expect, it } from 'vitest';
import { FOREVER_TIER_TOKENS, findTierToken } from './tokens';

/** The addon's twin, `Core/Tokens.lua`, read as `[itemId] = "slot"` pairs. */
function luaSlots(): Map<number, string> {
  const files = import.meta.glob('../../../addon/Vintage/Core/Tokens.lua', {
    eager: true,
    query: '?raw',
    import: 'default',
  });
  const source = Object.values(files)[0];
  if (source === undefined) throw new Error('addon/Vintage/Core/Tokens.lua not found');
  const pairs = [...source.matchAll(/\[(\d+)\]\s*=\s*"([a-z-]+)"/g)];
  return new Map(pairs.map(([, id, slot]) => [Number(id), slot as string]));
}

describe('Forever tier tokens', () => {
  it('holds the 18 tokens of the Forever block, three per slot', () => {
    expect(FOREVER_TIER_TOKENS).toHaveLength(18);
    const perSlot = new Map<string, number>();
    for (const token of FOREVER_TIER_TOKENS) {
      perSlot.set(token.slot, (perSlot.get(token.slot) ?? 0) + 1);
    }
    expect(Object.fromEntries(perSlot)).toEqual({
      chest: 3,
      shoulder: 3,
      head: 3,
      hands: 3,
      legs: 3,
      feet: 3,
    });
    expect(new Set(FOREVER_TIER_TOKENS.map((t) => t.itemId)).size).toBe(18);
  });

  it('names each token after its family', () => {
    for (const token of FOREVER_TIER_TOKENS) {
      expect(token.itemName.toLowerCase()).toMatch(new RegExp(`of the ${token.set}$`));
    }
  });

  it('finds a token by item id, and leaves out 279027 and other games’ tokens', () => {
    expect(findTierToken(279031)?.slot).toBe('head');
    expect(findTierToken(279027)).toBeUndefined();
    expect(findTierToken(22349)).toBeUndefined(); // Naxxramas, Classic Era
  });

  it('matches the addon’s Core/Tokens.lua', () => {
    const lua = luaSlots();
    expect(lua.size).toBe(FOREVER_TIER_TOKENS.length);
    for (const token of FOREVER_TIER_TOKENS) {
      expect(lua.get(token.itemId), String(token.itemId)).toBe(token.slot);
    }
  });
});
