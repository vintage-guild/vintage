// A signup card's Manage button always directs leaders to the website event workspace.
import {
  actionRow,
  type Interaction,
  type InteractionResponse,
  InteractionType,
  linkButton,
  reply,
} from '@vintage/discord-kit';
import { type Caller, type CommandResult, tierAllows } from '@vintage/guild-kit';
import type { RaidEvent } from '@vintage/raids/contract';
import { discordCaller, ephemeral, type MemberPorts } from './discord-common';
import { when } from './discord-events';

export const MANAGE_PREFIX = 'manage';
export const NEEDS_LEADER_MANAGE =
  'Managing events needs the Raid Leader rank or higher. Ask a raid leader or officer.';

export interface ManagePorts extends MemberPorts {
  run(caller: Caller, name: string, input: unknown): Promise<CommandResult<unknown>>;
  siteUrl: string | null;
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;
export function parseManageId(customId: string | undefined): { eventId: string } | null {
  const parts = (customId ?? '').split(':');
  return parts[0] === MANAGE_PREFIX && parts.length === 2 && ID.test(parts[1]!)
    ? { eventId: parts[1]! }
    : null;
}

export async function handleManageInteraction(
  interaction: Interaction,
  ports: ManagePorts,
): Promise<InteractionResponse | null> {
  if (interaction.type !== InteractionType.MESSAGE_COMPONENT) return null;
  const parsed = parseManageId(interaction.data?.custom_id);
  if (!parsed) return null;
  const who = await discordCaller(interaction, ports, 'raids');
  if ('refusal' in who) return who.refusal;
  if (!tierAllows(who.caller.tier, 'leader')) return ephemeral(NEEDS_LEADER_MANAGE);
  const got = await ports.run(who.caller, 'raid-get', { eventId: parsed.eventId });
  const event = got.success ? (got.data as { event: RaidEvent }).event : null;
  if (!event) return ephemeral('I can’t find that event any more.');
  if (event.status !== 'open' && event.status !== 'locked') {
    return ephemeral(`**${event.name}** is ${event.status}, so it can’t be changed.`);
  }
  const url = ports.siteUrl
    ? `${ports.siteUrl.replace(/\/$/, '')}/officers/events/${encodeURIComponent(event.id)}`
    : null;
  return reply(
    {
      content: `**${event.name}** · ${when(event.startsAt)}\nManage this event on the website.`,
      components: url ? [actionRow(linkButton(url, 'Manage event on website'))] : [],
      allowed_mentions: { parse: [] },
    },
    { ephemeral: true },
  );
}
