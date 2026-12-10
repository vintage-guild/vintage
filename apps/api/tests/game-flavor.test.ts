import { describe, expect, it } from 'vitest';
import { guildRealmFrom } from '../src/game-flavor';

describe('guildRealmFrom', () => {
  it('slugs the retail guild realm', () => {
    expect(guildRealmFrom('retail', 'Area 52')).toBe('area-52');
    expect(guildRealmFrom('retail', "Kel'Thuzad")).toBe('kelthuzad');
  });

  it('is undefined on retail with no realm set', () => {
    expect(guildRealmFrom('retail', undefined)).toBeUndefined();
    expect(guildRealmFrom('retail', '  ')).toBeUndefined();
  });

  it('ignores the variable on WoW: Forever, which has no realms', () => {
    expect(guildRealmFrom('forever', 'Area 52')).toBeUndefined();
  });
});
