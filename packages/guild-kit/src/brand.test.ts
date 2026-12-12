import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { brandFromEnv, DEFAULT_BRAND } from './brand';
import { defineGuildCommand } from './define';
import { success } from './index';
import { createGuildRegistry } from './registry';

const MWM = {
  VINTAGE_GUILD_NAME: 'Mistakes Were Made',
  VINTAGE_BOT_NAME: 'Patch',
  VINTAGE_SLASH_COMMAND: 'mwm',
  VINTAGE_DEFAULT_TIME_ZONE: 'America/New_York',
};

describe('brandFromEnv', () => {
  it('is Vintage when nothing is set, or only blanks', () => {
    const vintage = {
      guildName: 'Vintage',
      botName: 'Random',
      slashCommand: 'vintage',
      defaultTimeZone: 'America/Chicago',
    };
    expect(brandFromEnv({})).toEqual(vintage);
    expect(DEFAULT_BRAND).toEqual(vintage);
    expect(
      brandFromEnv({ VINTAGE_GUILD_NAME: '  ', VINTAGE_BOT_NAME: '', VINTAGE_SLASH_COMMAND: ' ' }),
    ).toEqual(vintage);
  });

  it('reads another guild’s names, trimmed, and drops a leading slash', () => {
    expect(
      brandFromEnv({
        ...MWM,
        VINTAGE_GUILD_NAME: ' Mistakes Were Made ',
        VINTAGE_SLASH_COMMAND: '/mwm',
      }),
    ).toEqual({
      guildName: 'Mistakes Were Made',
      botName: 'Patch',
      slashCommand: 'mwm',
      defaultTimeZone: 'America/New_York',
    });
  });

  it('refuses a slash command Discord would refuse, and an unknown zone', () => {
    expect(() => brandFromEnv({ VINTAGE_SLASH_COMMAND: 'Mistakes Were Made' })).toThrow(
      /VINTAGE_SLASH_COMMAND/,
    );
    expect(() => brandFromEnv({ VINTAGE_SLASH_COMMAND: 'x'.repeat(33) })).toThrow();
    expect(() => brandFromEnv({ VINTAGE_DEFAULT_TIME_ZONE: 'Central' })).toThrow(
      /VINTAGE_DEFAULT_TIME_ZONE/,
    );
  });
});

describe('the registry’s brand', () => {
  const whoAmI = defineGuildCommand({
    name: 'brand-get',
    description: 'Who the deployment is',
    tier: 'public',
    input: z.object({}),
    handler: async (_input, { brand }) => success(brand),
  });
  const caller = { surface: 'web' as const, guildId: 'g1', tier: 'public' as const };

  it('hands handlers Vintage’s brand by default, and the host’s when given', async () => {
    const vintage = createGuildRegistry({ commands: [whoAmI], confirmSecret: 's' });
    expect((await vintage.execute({ name: 'brand-get', input: {}, caller }, {})).data).toEqual(
      DEFAULT_BRAND,
    );
    const mwm = createGuildRegistry({
      commands: [whoAmI],
      confirmSecret: 's',
      brand: brandFromEnv(MWM),
    });
    expect((await mwm.execute({ name: 'brand-get', input: {}, caller }, {})).data).toMatchObject({
      guildName: 'Mistakes Were Made',
      botName: 'Patch',
    });
  });
});
