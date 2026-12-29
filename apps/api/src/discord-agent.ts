// The guild agent in Discord (#18). Pure over ports, so Convex (convex/discord.ts) and tests run
// the same flow:
//   /vintage ask question:…        → agent-ask as the member; a private "thinking" reply now, edited
//                                   with the answer when the run ends (convex/agent.ts)
//   button  agent:ok:<confirmId>  → agent-confirm as the clicker
//   button  agent:no:<confirmId>  → agent-decline as the clicker
// Commands decide everything (who may ask, caps, who may confirm); this file only translates.

import {
  type AgentStore,
  parseAgentCustomId,
  type ReplyView,
  renderAgentReply,
} from '@vintage/agent/commands';
import {
  type AgentConfirmation,
  type AgentDelivery,
  toConfirmationView,
} from '@vintage/agent/contract';
import {
  DiscordRestError,
  deferReply,
  deferUpdate,
  type Interaction,
  type InteractionResponse,
  InteractionType,
  interactionUser,
  type MessageData,
  reply,
  subcommandPath,
} from '@vintage/discord-kit';
import type { Caller, CommandResult } from '@vintage/guild-kit';
import type { Member } from '@vintage/identity/contract';
import { brand } from './brand';
import { slashCommand } from './discord-polls';

export const ASK_SUBCOMMAND = 'ask';

export interface AgentDiscordPorts {
  discordGuildId: string | undefined;
  guildId: string;
  memberByDiscordId(discordId: string): Promise<Member | null>;
  /** agent-ask as this caller; the answer is delivered by editing this interaction's reply. */
  ask(
    caller: Caller,
    input: { question: string; thread?: string },
    delivery: AgentDelivery,
  ): Promise<CommandResult<unknown>>;
  agent: Pick<AgentStore, 'getConfirmation'>;
  refresh(runId: string, delivery: AgentDelivery): Promise<void>;
  run(caller: Caller, name: string, input: unknown): Promise<CommandResult<unknown>>;
}

const ephemeral = (content: string) => reply(content, { ephemeral: true });

const refusal = (result: CommandResult<unknown>) => {
  const suggestion = result.error?.suggestion ? ` ${result.error.suggestion}.` : '';
  return ephemeral(`${result.error?.message ?? 'That did not work'}.${suggestion}`);
};

function isAgentInteraction(interaction: Interaction): boolean {
  if (interaction.type === InteractionType.APPLICATION_COMMAND) {
    const [sub] = subcommandPath(interaction);
    return interaction.data?.name === slashCommand() && sub === ASK_SUBCOMMAND;
  }
  return (
    interaction.type === InteractionType.MESSAGE_COMPONENT &&
    parseAgentCustomId(interaction.data?.custom_id ?? '') !== null
  );
}

function questionOf(interaction: Interaction): string {
  const option = interaction.data?.options
    ?.find((o) => o.name === ASK_SUBCOMMAND)
    ?.options?.find((o) => o.name === 'question');
  return typeof option?.value === 'string' ? option.value : '';
}

/** The clicking or asking member as a caller, or the reply that refuses them. */
async function callerFor(
  interaction: Interaction,
  ports: AgentDiscordPorts,
): Promise<Caller | InteractionResponse> {
  if (!ports.discordGuildId || interaction.guild_id !== ports.discordGuildId) {
    return ephemeral(
      `${brand().botName} only answers questions in the ${brand().guildName} guild server.`,
    );
  }
  const user = interactionUser(interaction);
  const member = user ? await ports.memberByDiscordId(user.id) : null;
  if (!member) {
    return ephemeral(
      "I don't know you yet. Discord roles sync every 15 minutes; if you just joined, try again shortly.",
    );
  }
  return {
    surface: 'discord',
    guildId: ports.guildId,
    tier: member.tier,
    memberId: member.id,
    discordId: member.discordId,
  };
}

async function ask(interaction: Interaction, ports: AgentDiscordPorts, caller: Caller) {
  const question = questionOf(interaction).trim();
  if (!question)
    return ephemeral(
      `Ask a question, for example \`/${slashCommand()} ask when is the next raid?\``,
    );
  const result = await ports.ask(
    caller,
    { question, ...(interaction.channel_id ? { thread: interaction.channel_id } : {}) },
    { kind: 'discord', applicationId: interaction.application_id, token: interaction.token },
  );
  return result.success ? deferReply({ ephemeral: true }) : refusal(result);
}

export async function handleAgentInteraction(
  interaction: Interaction,
  ports: AgentDiscordPorts,
): Promise<InteractionResponse | null> {
  if (!isAgentInteraction(interaction)) return null;
  const caller = await callerFor(interaction, ports);
  if (!('surface' in caller)) return caller;
  if (interaction.type === InteractionType.APPLICATION_COMMAND) {
    return ask(interaction, ports, caller);
  }
  const action = parseAgentCustomId(interaction.data?.custom_id ?? '');
  if (!action) return null;
  const result = await ports.run(caller, action.kind === 'ok' ? 'agent-confirm' : 'agent-decline', {
    confirmationId: action.confirmationId,
  });
  // A failed command or timeout can still have closed the confirmation. Only refresh
  // the asker's reply, and never trust the message text or a run id from Discord.
  const change = await ports.agent.getConfirmation(caller.guildId, action.confirmationId);
  if (
    !change ||
    !caller.memberId ||
    change.memberId !== caller.memberId ||
    change.status === 'pending'
  ) {
    return refusal(result);
  }
  await ports.refresh(change.runId, {
    kind: 'discord',
    applicationId: interaction.application_id,
    token: interaction.token,
  });
  return deferUpdate();
}

// The sweep may not have closed every overdue change yet.
export function discordConfirmations(changes: AgentConfirmation[], now: number) {
  return changes.map((change) => {
    const view = toConfirmationView(change);
    if (view.status === 'pending' && now > view.expiresAt) view.status = 'expired';
    return view;
  });
}

/** Concurrent edits can land out of order. After each write, repair it if another
 * click finished in flight. Each change can leave pending only once. */
export async function refreshAgentReply(
  read: () => Promise<ReplyView | null>,
  edit: (message: MessageData) => Promise<unknown>,
) {
  let retried = false;
  let view = await read();
  while (view) {
    const message = renderAgentReply(view);
    try {
      await edit(message);
    } catch (error) {
      // Discord may not have registered the deferred acknowledgement yet.
      if (retried || !(error instanceof DiscordRestError) || error.status !== 404) throw error;
      retried = true;
      await new Promise((resolve) => setTimeout(resolve, 2000));
      view = await read();
      continue;
    }
    if (!message.components?.length) return;
    const latest = await read();
    if (
      !latest ||
      latest.confirmations.every((c, i) => c.status === view?.confirmations[i]?.status)
    )
      return;
    view = latest;
  }
}
