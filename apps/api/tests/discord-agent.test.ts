import { agentCustomId } from '@vintage/agent/commands';
import type { AgentConfirmation, AgentDelivery } from '@vintage/agent/contract';
import { DiscordRestError, type Interaction, InteractionType } from '@vintage/discord-kit';
import type { Caller, CommandResult, Tier } from '@vintage/guild-kit';
import type { Member } from '@vintage/identity/contract';
import { describe, expect, it, vi } from 'vitest';
import {
  type AgentDiscordPorts,
  handleAgentInteraction,
  refreshAgentReply,
} from '../src/discord-agent';

const GUILD = 'guild-test';
const DISCORD_GUILD = '600000000000000001';
const CHANNEL = '400000000000000009';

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

const change = (id: string, status: AgentConfirmation['status']): AgentConfirmation => ({
  id,
  status,
  runId: 'r1',
  guildId: GUILD,
  memberId: 'kol',
  summary: id,
  command: 'signup-set',
  input: {},
  preview: null,
  confirmToken: null,
  createdAt: 0,
  expiresAt: 1,
  finishedAt: null,
  result: null,
});

function ports(answer: CommandResult<unknown> = { success: true, data: { runId: 'r1' } }) {
  const asked: { caller: Caller; input: unknown; delivery: AgentDelivery }[] = [];
  const ran: { caller: Caller; name: string; input: unknown }[] = [];
  const refreshed: string[] = [];
  const p: AgentDiscordPorts = {
    discordGuildId: DISCORD_GUILD,
    guildId: GUILD,
    memberByDiscordId: async (id) => (id === 'd-kol' ? member('kol', 'raider') : null),
    agent: { getConfirmation: async () => change('c1', 'done') },
    refresh: async (runId) => {
      refreshed.push(runId);
    },
    ask: async (caller, input, delivery) => {
      asked.push({ caller, input, delivery });
      return answer;
    },
    run: async (caller, name, input) => {
      ran.push({ caller, name, input });
      return name === 'agent-confirm'
        ? { success: true, data: {} }
        : {
            success: false,
            error: {
              code: 'CONFIRMATION_CLOSED',
              message: 'That change is already done',
              retryable: false,
            },
          };
    },
  };
  return { p, asked, ran, refreshed };
}

const base = {
  id: 'i1',
  application_id: 'app-1',
  token: 'tok-1',
  version: 1,
  guild_id: DISCORD_GUILD,
  channel_id: CHANNEL,
  member: { user: { id: 'd-kol', username: 'kol' } },
};

const askCommand = (question: string, overrides: Partial<Interaction> = {}) =>
  ({
    ...base,
    type: InteractionType.APPLICATION_COMMAND,
    data: {
      name: 'vintage',
      options: [
        { name: 'ask', type: 1, options: [{ name: 'question', type: 3, value: question }] },
      ],
    },
    ...overrides,
  }) as unknown as Interaction;

const click = (customId: string, content = 'Your signup will change. **Change 1:** signup-set') =>
  ({
    ...base,
    type: InteractionType.MESSAGE_COMPONENT,
    data: { custom_id: customId, component_type: 2 },
    message: { id: 'm1', content },
  }) as unknown as Interaction;

describe('/vintage ask', () => {
  it('queues the question as the member and answers with a private deferred reply', async () => {
    const { p, asked } = ports();
    const response = await handleAgentInteraction(askCommand('  when is raid?  '), p);
    expect(response).toEqual({ type: 5, data: { flags: 64 } });
    expect(asked).toEqual([
      {
        caller: {
          surface: 'discord',
          guildId: GUILD,
          tier: 'raider',
          memberId: 'kol',
          discordId: 'd-kol',
        },
        input: { question: 'when is raid?', thread: CHANNEL },
        delivery: { kind: 'discord', applicationId: 'app-1', token: 'tok-1' },
      },
    ]);
  });

  it('answers a refusal right away, with its suggestion', async () => {
    const { p } = ports({
      success: false,
      error: {
        code: 'AGENT_DAILY_LIMIT',
        message: 'You have asked 20 questions today (limit 20)',
        suggestion: 'The limit resets at midnight UTC',
        retryable: false,
      },
    });
    const response = await handleAgentInteraction(askCommand('q'), p);
    expect(response).toMatchObject({
      type: 4,
      data: {
        content: 'You have asked 20 questions today (limit 20). The limit resets at midnight UTC.',
        flags: 64,
      },
    });
  });

  it('refuses other servers and people Random does not know, and ignores other interactions', async () => {
    const { p, asked } = ports();
    const elsewhere = await handleAgentInteraction(
      askCommand('q', { guild_id: '999' } as never),
      p,
    );
    expect(JSON.stringify(elsewhere)).toMatch(/only answers questions in the Vintage guild/);
    const stranger = await handleAgentInteraction(
      askCommand('q', { member: { user: { id: 'd-nobody', username: 'x' } } } as never),
      p,
    );
    expect(JSON.stringify(stranger)).toMatch(/I don't know you yet/);
    const poll = await handleAgentInteraction(
      {
        ...base,
        type: InteractionType.APPLICATION_COMMAND,
        data: { name: 'vintage', options: [{ name: 'poll', type: 2, options: [] }] },
      } as unknown as Interaction,
      p,
    );
    expect(poll).toBeNull();
    expect(asked).toEqual([]);
  });
});

describe('Confirm and Drop buttons', () => {
  it('Confirm runs agent-confirm as the clicker and defers a refresh of the saved run', async () => {
    const { p, ran, refreshed } = ports();
    const response = await handleAgentInteraction(click(agentCustomId('ok', 'c1')), p);
    expect(ran).toEqual([
      expect.objectContaining({ name: 'agent-confirm', input: { confirmationId: 'c1' } }),
    ]);
    expect(ran[0]?.caller.memberId).toBe('kol');
    expect(response).toEqual({ type: 6 });
    expect(refreshed).toEqual(['r1']);
  });

  it('refreshes the saved outcome on a stale Drop without claiming it succeeded', async () => {
    const { p, ran, refreshed } = ports();
    const response = await handleAgentInteraction(click(agentCustomId('no', 'c1')), p);
    expect(ran[0]?.name).toBe('agent-decline');
    expect(response).toEqual({ type: 6 });
    expect(refreshed).toEqual(['r1']);
  });

  it('retries an edit once if Discord has not registered the acknowledgement yet', async () => {
    vi.useFakeTimers();
    try {
      const edit = vi
        .fn()
        .mockRejectedValueOnce(new DiscordRestError('PATCH', '/test', 404, {}))
        .mockResolvedValue(undefined);
      const refresh = refreshAgentReply(
        async () => ({
          status: 'answered',
          answer: 'saved',
          error: null,
          confirmations: [change('c1', 'done')],
        }),
        edit,
      );
      await vi.runAllTimersAsync();
      await refresh;
      expect(edit).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('repairs a late edit that would bring back a used button', async () => {
    let second = change('c2', 'pending');
    const read = async () => ({
      status: 'answered' as const,
      answer: 'saved',
      error: null,
      confirmations: [change('c1', 'done'), second],
    });
    const edits: number[] = [];
    await refreshAgentReply(read, async (message) => {
      if (second.status === 'pending') {
        second = change('c2', 'declined');
        await refreshAgentReply(read, async (newer) => edits.push(newer.components!.length));
      }
      edits.push(message.components!.length);
    });
    expect(edits).toEqual([0, 1, 0]);
  });
});
