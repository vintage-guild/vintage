import { afterEach, describe, expect, it, vi } from 'vitest';
import { gameFlavor, guildRealm, guildRealmFrom } from '../src/game-flavor';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('gameFlavor', () => {
  it('is read when called, so a changed env var needs no redeploy', () => {
    vi.stubEnv('VINTAGE_GAME_FLAVOR', '');
    expect(gameFlavor()).toBe('forever');
    vi.stubEnv('VINTAGE_GAME_FLAVOR', 'Retail');
    expect(gameFlavor()).toBe('retail');
  });

  it('names the variable when its value is unknown', () => {
    vi.stubEnv('VINTAGE_GAME_FLAVOR', 'retial');
    expect(() => gameFlavor()).toThrow(/^VINTAGE_GAME_FLAVOR: Unknown game flavor "retial"/);
  });

  it('never stops a module loading: a typo fails the game paths, not the whole backend (#506)', async () => {
    vi.stubEnv('VINTAGE_GAME_FLAVOR', 'retial');
    const loads = [
      import('../convex/http'),
      import('../convex/commands'),
      import('../convex/coordinator'),
      import('../convex/armory'),
      import('../convex/applications'),
      import('../convex/battlenet'),
      import('../convex/stores'),
      import('../src/discord-characters'),
      import('../src/discord-events'),
      import('../src/discord-event-form'),
      import('../src/discord-schedules'),
      import('../src/discord-signups'),
      import('../src/help'),
    ];
    for (const load of loads) await expect(load).resolves.toBeTruthy();
  });
});

describe('guildRealm', () => {
  it("is the env's realm on retail, read when called", () => {
    vi.stubEnv('VINTAGE_GAME_FLAVOR', 'retail');
    vi.stubEnv('BLIZZARD_GUILD_REALM', 'Terenas');
    expect(guildRealm()).toBe('terenas');
    vi.stubEnv('VINTAGE_GAME_FLAVOR', 'forever');
    expect(guildRealm()).toBeUndefined();
  });
});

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
