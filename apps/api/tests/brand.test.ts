// Guild identity from config (second-guild plan A1): with the VINTAGE_* identity vars unset the
// bot is Vintage's Random on /vintage; set, every reply, help page, and route uses the new names.
import {
  ApplicationCommandOptionType,
  type CommandInteractionOption,
  type Interaction,
  InteractionType,
} from '@vintage/discord-kit';
import type { Tier } from '@vintage/guild-kit';
import type { Member } from '@vintage/identity/contract';
import { fixedClock, testRegistry } from '@vintage/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appEmoji, brand, slashCommand } from '../src/brand';
import { discordCaller } from '../src/discord-common';
import { OLD_DRAFT } from '../src/discord-event-form';
import { type HelpPorts, handleHelpInteraction } from '../src/discord-help';
import { NO_SCHEDULES } from '../src/discord-schedules';
import { commands, type VintageDeps } from '../src/registry';

vi.mock('@vintage/features', () => ({ FEATURES: { polls: true }, featureOn: () => true }));

const T = ApplicationCommandOptionType;
const GUILD = 'guild-test';
const DISCORD_GUILD = '600000000000000001';

const member = (id: string, tier: Tier): Member => ({
  id,
  guildId: GUILD,
  discordId: `d-${id}`,
  displayName: id,
  roleIds: [],
  inServer: true,
  rank: null,
  tier,
  prefs: { dmOptOut: false },
  syncedAt: 0,
  rankSince: null,
});
const MEMBERS = [member('aeryn', 'raider')];

const help = (name: string, guildId = DISCORD_GUILD, options: CommandInteractionOption[] = []) =>
  ({
    id: 'i1',
    application_id: 'app',
    type: InteractionType.APPLICATION_COMMAND,
    token: 'tok',
    version: 1,
    guild_id: guildId,
    member: { user: { id: 'd-aeryn', username: 'aeryn' }, roles: [] },
    data: { id: 'c1', name, options: [{ name: 'help', type: T.SUB_COMMAND, options }] },
  }) as unknown as Interaction;

const ports = (): HelpPorts => {
  // The Convex registry passes brand() in the same way (convex/commands.ts).
  const registry = testRegistry<VintageDeps>(commands, fixedClock(0), brand());
  return {
    discordGuildId: DISCORD_GUILD,
    guildId: GUILD,
    memberByDiscordId: async (discordId) => MEMBERS.find((m) => m.discordId === discordId) ?? null,
    run: (caller, name, input) => registry.execute({ name, input, caller }, {} as VintageDeps),
  };
};

const page = (response: unknown) =>
  (response as { data: { embeds: { title: string; description: string }[] } }).data.embeds[0]!;
const content = (response: unknown) => (response as { data: { content: string } }).data.content;

function useMwm() {
  vi.stubEnv('VINTAGE_GUILD_NAME', 'Mistakes Were Made');
  vi.stubEnv('VINTAGE_BOT_NAME', 'Patch');
  vi.stubEnv('VINTAGE_SLASH_COMMAND', 'mwm');
  vi.stubEnv('VINTAGE_DEFAULT_TIME_ZONE', 'America/New_York');
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('guild identity from config', () => {
  it('is Vintage with the vars unset', async () => {
    vi.stubEnv('VINTAGE_GUILD_NAME', undefined);
    vi.stubEnv('VINTAGE_BOT_NAME', undefined);
    vi.stubEnv('VINTAGE_SLASH_COMMAND', undefined);
    vi.stubEnv('VINTAGE_DEFAULT_TIME_ZONE', undefined);
    expect(brand()).toEqual({
      guildName: 'Vintage',
      botName: 'Random',
      slashCommand: 'vintage',
      defaultTimeZone: 'America/Chicago',
    });
    const overview = page(await handleHelpInteraction(help('vintage'), ports()));
    expect(overview.title).toBe('Random help');
    expect(overview.description).toContain('Random is Vintage’s guild bot.');
    expect(overview.description).toContain('`/vintage poll create`');
  });

  it('answers the configured command with the configured names', async () => {
    useMwm();
    expect(slashCommand()).toBe('mwm');
    const overview = page(await handleHelpInteraction(help('mwm'), ports()));
    expect(overview.title).toBe('Patch help');
    expect(overview.description).toContain('Patch is Mistakes Were Made’s guild bot.');
    expect(overview.description).toContain('`/mwm poll create`');
    // The addon keeps its name (Vintage) in every guild.
    expect(overview.description).not.toMatch(/\/vintage|Random|Vintage(?! addon)/);

    const ask = page(
      await handleHelpInteraction(
        help('mwm', DISCORD_GUILD, [{ name: 'topic', type: T.STRING, value: 'ask' }]),
        ports(),
      ),
    );
    expect(ask.title).toBe('Patch help: Ask Patch');
    expect(ask.description).toContain('Ask Patch about raids');
    expect(ask.description).toContain('`/mwm ask question:When is the next raid?`');
  });

  it('leaves another command name alone, and refuses other servers in its own words', async () => {
    useMwm();
    expect(await handleHelpInteraction(help('vintage'), ports())).toBeNull();
    expect(content(await handleHelpInteraction(help('mwm', 'elsewhere'), ports()))).toBe(
      'Patch only answers help in the Mistakes Were Made guild server.',
    );
    const refused = await discordCaller(help('mwm', 'elsewhere'), ports(), 'polls');
    expect('refusal' in refused && content(refused.refusal)).toBe(
      'Patch only runs polls in the Mistakes Were Made guild server.',
    );
  });

  it('reads the deployment’s app emoji, or null for Vintage’s map', () => {
    vi.stubEnv('VINTAGE_APP_EMOJI', '');
    expect(appEmoji()).toBeNull();
    vi.stubEnv('VINTAGE_APP_EMOJI', '{"class_druid":"123456789012345678"}');
    expect(appEmoji()).toEqual({ class_druid: '123456789012345678' });
    // A bad value is logged and means no icons; it never throws into the tick or a reply.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('VINTAGE_APP_EMOJI', '{"class_druid":42}');
    expect(appEmoji()).toEqual({});
    vi.stubEnv('VINTAGE_APP_EMOJI', '{"class_druid":"1234567890123456789",');
    expect(appEmoji()).toEqual({});
    expect(appEmoji()).toEqual({});
    expect(logged).toHaveBeenCalledTimes(2);
    expect(logged.mock.calls[0]?.[0]).toMatch(/VINTAGE_APP_EMOJI/);
    logged.mockRestore();
  });

  it('names the configured command in the form and schedule replies, read per call', () => {
    useMwm();
    expect(NO_SCHEDULES()).toContain('`/mwm schedule create`');
    expect(OLD_DRAFT()).toContain('`/mwm event create`');
    vi.stubEnv('VINTAGE_SLASH_COMMAND', undefined);
    expect(NO_SCHEDULES()).toContain('`/vintage schedule create`');
  });
});
