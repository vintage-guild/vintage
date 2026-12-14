import { armoryCommands } from '@vintage/armory/commands';
import type { RecipeFinderResult } from '@vintage/armory/contract';
import { createMemoryArmoryDeps, type MemoryArmoryDeps } from '@vintage/armory/testing';
import {
  type Interaction,
  InteractionResponseType,
  InteractionType,
  MessageFlags,
  ApplicationCommandOptionType as T,
} from '@vintage/discord-kit';
import { type Caller, systemCaller } from '@vintage/guild-kit';
import type { Member } from '@vintage/identity/contract';
import { fixedClock, testRegistry } from '@vintage/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  formatRecipeFinderMessage,
  handleRecipeFinderAutocomplete,
  handleRecipeFinderInteraction,
  MAX_RECIPE_MESSAGE_CHARS,
  type RecipeFinderAutocompletePorts,
  type RecipeFinderPorts,
} from '../src/discord-recipes';

const GUILD_ID = 'vintage';
const DISCORD_GUILD_ID = 'discord-guild-1';

const makeMember = (
  id: string,
  discordId: string,
  displayName: string,
  tier: Member['tier'],
  rank: Member['rank'],
): Member => ({
  id,
  guildId: GUILD_ID,
  discordId,
  displayName,
  roleIds: [],
  inServer: true,
  rank,
  tier,
  prefs: { dmOptOut: false },
  syncedAt: 1,
  rankSince: 1,
});

const riley = makeMember('m-riley', 'u-riley', 'Riley', 'member', 'member');
const rowan = makeMember('m-rowan', 'u-rowan', 'Rowan', 'raider', 'raider');
const mira = makeMember('m-mira', 'u-mira', 'Mira', 'member', 'member');
const jax = makeMember('m-jax', 'u-jax', 'Jax', 'recruit', 'recruit');
const friend = makeMember('m-friend', 'u-friend', 'Friendly', 'friend', 'friend');

const MEMBERS = new Map<string, Member>(
  [riley, rowan, mira, jax, friend].map((m) => [m.discordId, m]),
);

function commandInteraction(
  opts: {
    profession?: string;
    recipes?: string;
    userId?: string;
    guildId?: string;
    command?: string;
  } = {},
): Interaction {
  return {
    id: 'i1',
    application_id: 'app1',
    token: 'tok',
    type: InteractionType.APPLICATION_COMMAND,
    guild_id: opts.guildId ?? DISCORD_GUILD_ID,
    member: { user: { id: opts.userId ?? riley.discordId, username: 'riley' }, roles: [] },
    data: {
      name: opts.command ?? 'vintage',
      options: [
        {
          name: 'recipe-finder',
          type: T.SUB_COMMAND,
          options: [
            ...(opts.profession !== undefined
              ? [{ name: 'profession', type: T.STRING, value: opts.profession }]
              : []),
            ...(opts.recipes !== undefined
              ? [{ name: 'recipes', type: T.STRING, value: opts.recipes }]
              : []),
          ],
        },
      ],
    },
  };
}

function autocompleteInteraction(
  opts: {
    profession?: string;
    recipes?: string;
    userId?: string;
    guildId?: string;
    command?: string;
  } = {},
): Interaction {
  return {
    id: 'i2',
    application_id: 'app1',
    token: 'tok',
    type: InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE,
    guild_id: opts.guildId ?? DISCORD_GUILD_ID,
    member: { user: { id: opts.userId ?? riley.discordId, username: 'riley' }, roles: [] },
    data: {
      name: opts.command ?? 'vintage',
      options: [
        {
          name: 'recipe-finder',
          type: T.SUB_COMMAND,
          options: [
            ...(opts.profession !== undefined
              ? [{ name: 'profession', type: T.STRING, value: opts.profession }]
              : []),
            {
              name: 'recipes',
              type: T.STRING,
              value: opts.recipes ?? '',
              focused: true,
            },
          ],
        },
      ],
    },
  };
}

let deps: MemoryArmoryDeps;
let registry: ReturnType<typeof testRegistry<MemoryArmoryDeps>>;
let ports: RecipeFinderPorts;
let acPorts: RecipeFinderAutocompletePorts;

beforeEach(async () => {
  deps = createMemoryArmoryDeps();
  registry = testRegistry([...armoryCommands], fixedClock(Date.UTC(2026, 11, 10)));

  await registry.execute(
    {
      name: 'armory-catalog-record',
      input: {
        profession: 'Leatherworking',
        professionId: 165,
        categories: [
          {
            name: 'Gear',
            recipes: [
              { id: 2001, name: 'Rugged Leather Pack' },
              { id: 2002, name: 'Reinforced Leather Gloves' },
              { id: 2003, name: 'Unclaimed Leather Belt' },
              { id: 2004, name: 'Hide, Reinforced' },
            ],
          },
        ],
      },
      caller: systemCaller(GUILD_ID),
    },
    deps,
  );
  await registry.execute(
    {
      name: 'armory-catalog-record',
      input: {
        profession: 'Alchemy',
        professionId: 171,
        categories: [{ name: 'Flasks', recipes: [{ id: 3001, name: 'Flask of the Titans' }] }],
      },
      caller: systemCaller(GUILD_ID),
    },
    deps,
  );
  await registry.execute(
    {
      name: 'armory-guild-roster-record',
      input: {
        members: [
          {
            blizzardId: 1,
            name: 'Rowan',
            surname: 'Oak',
            slug: 'rowan-oak',
            level: 60,
            guildRank: 3,
          },
          {
            blizzardId: 2,
            name: 'Mira',
            surname: 'Ash',
            slug: 'mira-ash',
            level: 60,
            guildRank: 6,
          },
          { blizzardId: 3, name: 'Jax', surname: 'Elm', slug: 'jax-elm', level: 60, guildRank: 5 },
        ],
        enriched: [
          {
            slug: 'rowan-oak',
            result: {
              status: 'found',
              className: 'Rogue',
              raceName: 'Human',
              professions: [{ name: 'Leatherworking', level: 300, maxLevel: 300 }],
              recipes: [
                { id: 2001, name: 'Rugged Leather Pack', profession: 'Leatherworking' },
                { id: 2002, name: 'Reinforced Leather Gloves', profession: 'Leatherworking' },
              ],
              profileUrl: null,
            },
          },
          {
            slug: 'mira-ash',
            result: {
              status: 'found',
              className: 'Druid',
              raceName: 'Night Elf',
              professions: [{ name: 'Leatherworking', level: 285, maxLevel: 300 }],
              recipes: [{ id: 2001, name: 'Rugged Leather Pack', profession: 'Leatherworking' }],
              profileUrl: null,
            },
          },
          {
            slug: 'jax-elm',
            result: {
              status: 'found',
              className: 'Hunter',
              raceName: 'Dwarf',
              professions: [{ name: 'Leatherworking', level: 270, maxLevel: 300 }],
              recipes: [
                { id: 2002, name: 'Reinforced Leather Gloves', profession: 'Leatherworking' },
              ],
              profileUrl: null,
            },
          },
        ],
      },
      caller: systemCaller(GUILD_ID),
    },
    deps,
  );

  deps.auditMembers.set(GUILD_ID, [
    {
      id: rowan.id,
      discordId: rowan.discordId,
      displayName: rowan.displayName,
      rank: 'raider',
      inServer: true,
    },
    {
      id: mira.id,
      discordId: mira.discordId,
      displayName: mira.displayName,
      rank: 'member',
      inServer: true,
    },
    {
      id: jax.id,
      discordId: jax.discordId,
      displayName: jax.displayName,
      rank: 'recruit',
      inServer: true,
    },
  ]);
  deps.characters.set(GUILD_ID, [
    { id: 'c-rowan', memberId: rowan.id, name: 'Rowan Oak', class: 'rogue' },
    { id: 'c-mira', memberId: mira.id, name: 'Mira Ash', class: 'druid' },
    { id: 'c-jax', memberId: jax.id, name: 'Jax Elm', class: 'hunter' },
  ]);

  ports = {
    discordGuildId: DISCORD_GUILD_ID,
    guildId: GUILD_ID,
    memberByDiscordId: async (id) => MEMBERS.get(id) ?? null,
    run: (caller: Caller, name: string, input: unknown) =>
      registry.execute({ name, input, caller }, deps),
  };

  acPorts = {
    discordGuildId: DISCORD_GUILD_ID,
    guildId: GUILD_ID,
    memberByDiscordId: async (id) => MEMBERS.get(id) ?? null,
    catalog: () => deps.armoryCatalog.listCatalog(GUILD_ID),
    rosterRecipes: () => deps.armoryRoster.listRecipes(GUILD_ID),
  };
});

afterEach(() => {
  delete process.env.VINTAGE_SLASH_COMMAND;
});

describe('handleRecipeFinderInteraction', () => {
  it('posts a public grouped response with member mentions, profession attribution, requester, and usage tip', async () => {
    const res = await handleRecipeFinderInteraction(
      commandInteraction({
        profession: 'Leatherworking',
        recipes: 'Rugged Leather Pack, Reinforced Leather Gloves',
      }),
      ports,
    );
    expect(res?.type).toBe(InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE);
    if (!res || res.type !== InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE) return;

    // Public channel message (no EPHEMERAL flag).
    expect((res.data.flags ?? 0) & MessageFlags.EPHEMERAL).toBe(0);
    expect(res.data.allowed_mentions).toEqual({
      parse: [],
      users: ['u-rowan', 'u-mira', 'u-jax'],
    });
    expect(res.data.content).toBe(
      [
        '**Recipe makers · Leatherworking**\nRequested by <@u-riley>',
        '**Rugged Leather Pack**\n<@u-rowan> · Leatherworking\n<@u-mira> · Leatherworking',
        '**Reinforced Leather Gloves**\n<@u-rowan> · Leatherworking\n<@u-jax> · Leatherworking',
        'Tip: use `/vintage recipe-finder`, choose a profession, then type recipe names separated by commas.',
      ].join('\n\n'),
    );
  });

  it('shows no-maker recipes, unknown recipes, and deduplicates duplicates publicly', async () => {
    const res = await handleRecipeFinderInteraction(
      commandInteraction({
        profession: 'Leatherworking',
        recipes: 'Unclaimed Leather Belt, unclaimed leather belt, Mystery Boots',
      }),
      ports,
    );
    expect(res?.type).toBe(InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE);
    if (!res || res.type !== InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE) return;

    expect((res.data.flags ?? 0) & MessageFlags.EPHEMERAL).toBe(0);
    expect(res.data.allowed_mentions).toEqual({ parse: [] });
    expect(res.data.content).toContain('**Unclaimed Leather Belt**\nNo known makers yet.');
    expect(res.data.content).toContain(
      '**Unknown recipes (Leatherworking)**\n• `Mystery Boots` — not found in Leatherworking recipes.',
    );
  });

  it('replies publicly with a concise correction for all-unknown or empty recipe input', async () => {
    const unknownRes = await handleRecipeFinderInteraction(
      commandInteraction({
        profession: 'Leatherworking',
        recipes: 'Not A Real Recipe',
      }),
      ports,
    );
    expect(unknownRes?.type).toBe(InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE);
    if (unknownRes?.type === InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE) {
      expect((unknownRes.data.flags ?? 0) & MessageFlags.EPHEMERAL).toBe(0);
      expect(unknownRes.data.content).toContain('Could not find `Not A Real Recipe`');
      expect(unknownRes.data.content).toContain('Tip: use `/vintage recipe-finder`');
    }

    const emptyRes = await handleRecipeFinderInteraction(
      commandInteraction({
        profession: 'Leatherworking',
        recipes: ' , , ',
      }),
      ports,
    );
    expect(emptyRes?.type).toBe(InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE);
    if (emptyRes?.type === InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE) {
      expect((emptyRes.data.flags ?? 0) & MessageFlags.EPHEMERAL).toBe(0);
      expect(emptyRes.data.content).toContain('Enter at least one Leatherworking recipe name');
      expect(emptyRes.data.content).toContain('Tip: use `/vintage recipe-finder`');
    }
  });

  it('refuses foreign guilds, unknown users, and below-member tiers privately', async () => {
    const foreign = await handleRecipeFinderInteraction(
      commandInteraction({
        guildId: 'other-discord-guild',
        profession: 'Leatherworking',
        recipes: 'Rugged Leather Pack',
      }),
      ports,
    );
    expect(foreign?.type).toBe(InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE);
    if (foreign?.type === InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE) {
      expect((foreign.data.flags ?? 0) & MessageFlags.EPHEMERAL).toBe(MessageFlags.EPHEMERAL);
    }

    const friendRes = await handleRecipeFinderInteraction(
      commandInteraction({
        userId: friend.discordId,
        profession: 'Leatherworking',
        recipes: 'Rugged Leather Pack',
      }),
      ports,
    );
    expect(friendRes?.type).toBe(InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE);
    if (friendRes?.type === InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE) {
      expect((friendRes.data.flags ?? 0) & MessageFlags.EPHEMERAL).toBe(MessageFlags.EPHEMERAL);
      expect(friendRes.data.content).toContain('Member rank or higher');
    }
  });

  it('uses VINTAGE_SLASH_COMMAND in the tip and matches configured command name', async () => {
    process.env.VINTAGE_SLASH_COMMAND = 'mwm';
    const res = await handleRecipeFinderInteraction(
      commandInteraction({
        command: 'mwm',
        profession: 'Leatherworking',
        recipes: 'Rugged Leather Pack',
      }),
      ports,
    );
    expect(res?.type).toBe(InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE);
    if (res?.type === InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE) {
      expect(res.data.content).toContain('Tip: use `/mwm recipe-finder`');
    }
  });

  it('keeps very large maker lists within Discord’s 2,000-character limit and preserves the tip', () => {
    const huge: RecipeFinderResult = {
      profession: 'Leatherworking',
      hasCatalogData: true,
      unknown: [],
      duplicateCount: 0,
      recipes: Array.from({ length: 10 }, (_, r) => ({
        name: `Recipe Number ${r + 1}`,
        recipeIds: [1000 + r],
        profession: 'Leatherworking',
        makers: Array.from({ length: 15 }, (_, m) => ({
          memberId: `m-${r}-${m}`,
          discordId: `1000000000000000${String(r)}${String(m).padStart(2, '0')}`,
          displayName: `Maker ${m}`,
          profession: 'Leatherworking',
          skill: 300,
          maxSkill: 300,
          characters: [`Crafter${m}`],
        })),
      })),
    };
    const { content, allowedUserIds } = formatRecipeFinderMessage(huge, 'u-riley');
    expect(content.length).toBeLessThanOrEqual(MAX_RECIPE_MESSAGE_CHARS);
    expect(content).toContain('Tip: use `/vintage recipe-finder`');
    expect(content).toContain('… and');
    for (const id of allowedUserIds) {
      expect(content).toContain(`<@${id}>`);
    }
  });

  it('round-trips escaped comma recipe names, formats unlinked crafters cleanly, and sanitizes untrusted unknown names', async () => {
    // Seed an unlinked crafter who knows "Hide, Reinforced" in this guild, plus a rival guild's data.
    await registry.execute(
      {
        name: 'armory-guild-roster-record',
        input: {
          members: [
            {
              blizzardId: 1,
              name: 'Rowan',
              surname: 'Oak',
              slug: 'rowan-oak',
              level: 60,
              guildRank: 3,
            },
            {
              blizzardId: 4,
              name: 'Solo',
              surname: 'Tanner',
              slug: 'solo-tanner',
              level: 60,
              guildRank: 6,
            },
          ],
          enriched: [
            {
              slug: 'solo-tanner',
              result: {
                status: 'found',
                className: 'Hunter',
                raceName: 'Dwarf',
                professions: [{ name: 'Leatherworking', level: 260, maxLevel: 300 }],
                recipes: [{ id: 2004, name: 'Hide, Reinforced', profession: 'Leatherworking' }],
                profileUrl: null,
              },
            },
          ],
        },
        caller: systemCaller(GUILD_ID),
      },
      deps,
    );

    const ac = await handleRecipeFinderAutocomplete(
      autocompleteInteraction({
        profession: 'Leatherworking',
        recipes: 'Rugged Leather Pack, hide',
      }),
      acPorts,
    );
    expect(ac?.type).toBe(InteractionResponseType.APPLICATION_COMMAND_AUTOCOMPLETE_RESULT);
    const chosenValue =
      ac?.type === InteractionResponseType.APPLICATION_COMMAND_AUTOCOMPLETE_RESULT
        ? ac.data.choices[0]?.value
        : undefined;
    expect(chosenValue).toBe('Rugged Leather Pack, Hide\\, Reinforced');

    const submitted = await handleRecipeFinderInteraction(
      commandInteraction({
        profession: 'Leatherworking',
        recipes: `${chosenValue}, @everyone \`bad\nrecipe\``,
      }),
      ports,
    );
    expect(submitted?.type).toBe(InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE);
    if (submitted?.type === InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE) {
      expect((submitted.data.flags ?? 0) & MessageFlags.EPHEMERAL).toBe(0);
      expect(submitted.data.content).toContain(
        '**Hide, Reinforced**\nSolo Tanner · Leatherworking',
      );
      expect(submitted.data.content).not.toContain('<@null>');
      expect(submitted.data.content).toContain(
        '• `@everyone bad recipe` — not found in Leatherworking recipes.',
      );
      expect(submitted.data.allowed_mentions).toEqual({
        parse: [],
        users: ['u-rowan'],
      });
    }

    const eleven = Array.from({ length: 11 }, (_, i) => `Recipe ${i + 1}`).join(', ');
    const tooMany = await handleRecipeFinderInteraction(
      commandInteraction({ profession: 'Leatherworking', recipes: eleven }),
      ports,
    );
    expect(tooMany?.type).toBe(InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE);
    if (tooMany?.type === InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE) {
      expect((tooMany.data.flags ?? 0) & MessageFlags.EPHEMERAL).toBe(0);
      expect(tooMany.data.content).toContain('at most 10 distinct recipes');
    }
  });
});

describe('handleRecipeFinderAutocomplete', () => {
  it('filters by selected profession, supports comma continuation, excludes selected recipes, and escapes commas', async () => {
    const first = await handleRecipeFinderAutocomplete(
      autocompleteInteraction({ profession: 'Leatherworking', recipes: 'rug' }),
      acPorts,
    );
    expect(first).toEqual({
      type: InteractionResponseType.APPLICATION_COMMAND_AUTOCOMPLETE_RESULT,
      data: { choices: [{ name: 'Rugged Leather Pack', value: 'Rugged Leather Pack' }] },
    });

    const second = await handleRecipeFinderAutocomplete(
      autocompleteInteraction({ profession: 'Leatherworking', recipes: 'Rugged Leather Pack, ' }),
      acPorts,
    );
    expect(second?.type).toBe(InteractionResponseType.APPLICATION_COMMAND_AUTOCOMPLETE_RESULT);
    if (second?.type === InteractionResponseType.APPLICATION_COMMAND_AUTOCOMPLETE_RESULT) {
      const names = second.data.choices.map((c) => c.name);
      expect(names).not.toContain('Rugged Leather Pack');
      expect(names).not.toContain('Flask of the Titans');
      expect(second.data.choices).toContainEqual({
        name: 'Reinforced Leather Gloves',
        value: 'Rugged Leather Pack, Reinforced Leather Gloves',
      });
      expect(second.data.choices).toContainEqual({
        name: 'Hide, Reinforced',
        value: 'Rugged Leather Pack, Hide\\, Reinforced',
      });
    }
  });

  it('returns no suggestions for foreign guilds, unknown or below-member callers, or missing profession', async () => {
    const empty = {
      type: InteractionResponseType.APPLICATION_COMMAND_AUTOCOMPLETE_RESULT,
      data: { choices: [] },
    };
    expect(
      await handleRecipeFinderAutocomplete(
        autocompleteInteraction({
          guildId: 'wrong-guild',
          profession: 'Leatherworking',
          recipes: 'rug',
        }),
        acPorts,
      ),
    ).toEqual(empty);
    expect(
      await handleRecipeFinderAutocomplete(
        autocompleteInteraction({
          userId: 'u-unknown',
          profession: 'Leatherworking',
          recipes: 'rug',
        }),
        acPorts,
      ),
    ).toEqual(empty);
    expect(
      await handleRecipeFinderAutocomplete(
        autocompleteInteraction({
          userId: friend.discordId,
          profession: 'Leatherworking',
          recipes: 'rug',
        }),
        acPorts,
      ),
    ).toEqual(empty);
    expect(
      await handleRecipeFinderAutocomplete(autocompleteInteraction({ recipes: 'rug' }), acPorts),
    ).toEqual(empty);
  });

  it('omits autocomplete suggestions that would exceed Discord’s 100-character value limit and isolates guilds', async () => {
    await registry.execute(
      {
        name: 'armory-catalog-record',
        input: {
          profession: 'Leatherworking',
          professionId: 165,
          categories: [
            {
              name: 'Other Guild',
              recipes: [{ id: 9999, name: 'Rival Secret Saddle' }],
            },
          ],
        },
        caller: systemCaller('other-guild'),
      },
      deps,
    );
    await registry.execute(
      {
        name: 'armory-catalog-record',
        input: {
          profession: 'Leatherworking',
          professionId: 165,
          categories: [
            {
              name: 'Gear',
              recipes: [
                { id: 2001, name: 'Rugged Leather Pack' },
                { id: 2002, name: 'Reinforced Leather Gloves' },
                { id: 2005, name: 'Long Pattern Of Extraordinary Leatherwork' },
                { id: 2006, name: 'Fur Cap' },
              ],
            },
          ],
        },
        caller: systemCaller(GUILD_ID),
      },
      deps,
    );

    const prefix =
      'Rugged Leather Pack, Reinforced Leather Gloves, Long Pattern Of Extraordinary Leatherwork';
    // prefix is 89 chars; ", Fur Cap" = 98 (fits), ", Rival Secret Saddle" is in another guild.
    expect(prefix.length).toBe(89);
    const res = await handleRecipeFinderAutocomplete(
      autocompleteInteraction({ profession: 'Leatherworking', recipes: `${prefix}, ` }),
      acPorts,
    );
    expect(res).toEqual({
      type: InteractionResponseType.APPLICATION_COMMAND_AUTOCOMPLETE_RESULT,
      data: {
        choices: [{ name: 'Fur Cap', value: `${prefix}, Fur Cap` }],
      },
    });
  });
});
