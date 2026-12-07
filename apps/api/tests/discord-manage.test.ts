import { coordinatorCommands } from '@vintage/coordinator/commands';
import { createMemoryCoordinatorDeps } from '@vintage/coordinator/testing';
import {
  type Interaction,
  type InteractionResponse,
  InteractionResponseType,
  InteractionType,
  MessageFlags,
} from '@vintage/discord-kit';
import type { Caller, Tier } from '@vintage/guild-kit';
import type { Member } from '@vintage/identity/contract';
import { raidsCommands } from '@vintage/raids/commands';
import type { RaidEvent } from '@vintage/raids/contract';
import { createMemoryRaidsDeps } from '@vintage/raids/testing';
import { fixedClock, testRegistry } from '@vintage/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  handleManageInteraction,
  type ManagePorts,
  NEEDS_LEADER_MANAGE,
  parseManageId,
} from '../src/discord-manage';

const GUILD = 'guild-test';
const DISCORD_GUILD = '600000000000000001';
/** Mon 26 Oct 2026, 12:00 New York. */
const NOW = Date.UTC(2026, 9, 26, 16);
/** Tue 10 Nov 2026, 20:00 Chicago (CST), the guild's clock with no schedule. */
const TUE_8PM = Date.UTC(2026, 10, 11, 2);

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

type Deps = ReturnType<typeof createMemoryRaidsDeps> &
  ReturnType<typeof createMemoryCoordinatorDeps>;
let deps: Deps;
let ports: ManagePorts;
let raid: RaidEvent;
const members = [member('rook', 'leader'), member('aeryn', 'raider')];
const caller = (m: Member): Caller => ({
  surface: 'discord',
  guildId: GUILD,
  tier: m.tier,
  memberId: m.id,
  discordId: m.discordId,
});

beforeEach(async () => {
  deps = {
    ...createMemoryRaidsDeps(members),
    ...createMemoryCoordinatorDeps(() => ({ guildId: GUILD, events: [], members: [] })),
  };
  const registry = testRegistry<Deps>([...raidsCommands, ...coordinatorCommands], fixedClock(NOW));
  ports = {
    discordGuildId: DISCORD_GUILD,
    guildId: GUILD,
    memberByDiscordId: async (discordId) => members.find((m) => m.discordId === discordId) ?? null,
    run: (who, name, input) => registry.execute({ name, input, caller: who }, deps),
    siteUrl: 'https://vintageguild.gg',
  };
  const made = await ports.run(caller(members[0]!), 'raid-create', {
    name: 'Raid night',
    instance: 'Molten Core',
    size: 40,
    startsAt: TUE_8PM,
  });
  expect(made.success).toBe(true);
  raid = made.data as RaidEvent;
});

const click = (who: string, customId: string): Interaction => ({
  id: 'i',
  application_id: 'app',
  token: 'token',
  type: InteractionType.MESSAGE_COMPONENT,
  guild_id: DISCORD_GUILD,
  member: { user: { id: `d-${who}`, username: who }, roles: [] },
  data: { custom_id: customId, component_type: 2 },
});

/** The message part of a response (a reply or an update). */
const dataOf = (r: InteractionResponse | null) =>
  (r && 'data' in r ? r.data : undefined) as { content?: string; flags?: number } | undefined;
const content = (r: InteractionResponse | null) => dataOf(r)?.content ?? '';
const event = async () => deps.raids.getEvent(GUILD, raid.id);

describe('parseManageId', () => {
  it('accepts only the event menu button', () => {
    expect(parseManageId('manage:ev1')).toEqual({ eventId: 'ev1' });
    expect(parseManageId('manage:move:ev1')).toBeNull();
    expect(parseManageId('manage:explode:ev1')).toBeNull();
    expect(parseManageId('manage:move:ev 1')).toBeNull();
    expect(parseManageId('signup:ev1:accepted')).toBeNull();
    expect(parseManageId(undefined)).toBeNull();
  });
});

describe('the Manage button', () => {
  it('ignores interactions that are not its own', async () => {
    expect(await handleManageInteraction(click('rook', 'roster:x'), ports)).toBeNull();
  });

  it('tells a raider privately that it needs a raid leader', async () => {
    const run = vi.spyOn(ports, 'run');
    const r = await handleManageInteraction(click('aeryn', `manage:${raid.id}`), ports);
    expect(r).toMatchObject({
      type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
      data: {
        flags: MessageFlags.EPHEMERAL,
        content: NEEDS_LEADER_MANAGE,
      },
    });
    expect(run).not.toHaveBeenCalled();
    // A raider can't reach a later step by crafting its id either.
    const confirm = await handleManageInteraction(
      click('aeryn', `manage:confirm:${raid.id}`),
      ports,
    );
    expect(content(confirm)).toBe(NEEDS_LEADER_MANAGE);
    expect((await event())?.status).toBe('open');
  });

  it('refuses clicks from another server', async () => {
    const r = await handleManageInteraction(
      { ...click('rook', `manage:${raid.id}`), guild_id: '999' },
      ports,
    );
    expect(content(r)).toMatch(/only runs raids in the Vintage guild server/);
  });

  it('sends a leader to the website event workspace without Discord action controls', async () => {
    const r = await handleManageInteraction(click('rook', `manage:${raid.id}`), ports);
    expect(dataOf(r)?.flags).toBe(MessageFlags.EPHEMERAL);
    expect(content(r)).toContain('**Raid night**');
    expect(JSON.stringify(dataOf(r))).toContain(
      `https://vintageguild.gg/officers/events/${raid.id}`,
    );
    expect(JSON.stringify(dataOf(r))).not.toMatch(/manage:(move|cancel|confirm):/);
  });
});
