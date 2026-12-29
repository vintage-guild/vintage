// The order ranks are seated and listed on Standby.
import { GUILD_RANKS } from '@vintage/identity/contract';
import { describe, expect, it } from 'vitest';
import { RANK_PRIORITY } from '../src/domain/comp';

describe('RANK_PRIORITY', () => {
  it('seats raiders, then OnO raiders, recruits, flex raiders, members, and friends', () => {
    const below = GUILD_RANKS.filter((r) => RANK_PRIORITY[r] < RANK_PRIORITY.raider);
    expect(below.sort((a, b) => RANK_PRIORITY[b] - RANK_PRIORITY[a])).toEqual([
      'ono-raider',
      'recruit',
      'flex-raider',
      'member',
      'friend',
    ]);
    expect(RANK_PRIORITY.officer).toBe(RANK_PRIORITY.raider);
    expect(RANK_PRIORITY['raid-leader']).toBe(RANK_PRIORITY.raider);
  });
});
