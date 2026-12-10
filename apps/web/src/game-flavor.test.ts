// @vitest-environment node
import { readFileSync } from 'node:fs';
import { GAME_FLAVORS } from '@vintage/wow-data';
import { describe, expect, it } from 'vitest';

// vite.config.ts can't import wow-data (Node loads it without a TS loader), so it keeps its own
// list. Read it as text: importing the config here would run its Node-only plugins.
const config = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');

describe('the build-time game flavor check', () => {
  it('accepts the same flavors as wow-data', () => {
    const list = /BUILD_GAME_FLAVORS: readonly string\[\] = \[([^\]]*)\]/.exec(config)?.[1];
    expect(list?.match(/'[^']+'/g)?.map((s) => s.slice(1, -1))).toEqual([...GAME_FLAVORS]);
  });
});
