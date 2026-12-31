// Raid-leader buttons posted in `#leads` (signup-improvements §1a & §4, J61, J64):
//   button  party-approve:<eventId>                        → approve drafted parties and post
//   button  recap-approve:<week>                           → approve that week's raid recap
//   button  party-redraft:<eventId>                        → retired (#416): replies that party
//   button  seat:<eventId>:<signupId>:<role>:<group>          changes are made on the website,
//                                                            for buttons on older posts
// Party and roster changes are made on the website's Tonight board only (#416). Pure over ports,
// so Convex (`convex/discord.ts`) and tests run the same flow.

import { RECAP_APPROVE_PREFIX } from '@vintage/coordinator/contract';
import {
  type Interaction,
  type InteractionResponse,
  InteractionType,
  interactionUser,
  reply,
} from '@vintage/discord-kit';
import { type Caller, type CommandResult, tierAllows } from '@vintage/guild-kit';
import type { Member } from '@vintage/identity/contract';
import type { RaidEvent } from '@vintage/raids/contract';
import { brand } from './brand';

const NEEDS_LEADER = 'That needs the Raid Leader rank.';

/** What a retired Redraft or Seat button says (#416). */
export const ON_THE_WEBSITE =
  "Party and roster changes are made on the website now: open the raid on Officers' quarters' " +
  "Tonight tab (the draft's **Edit on the website** button). Nothing was changed.";

export interface LeadsPorts {
  discordGuildId: string | undefined;
  guildId: string;
  memberByDiscordId(discordId: string): Promise<Member | null>;
  event(eventId: string): Promise<RaidEvent | null>;
  /** Run a command through the registry as the leader who clicked. */
  run(caller: Caller, name: string, input: unknown): Promise<CommandResult<unknown>>;
  /** Schedule a coordinator tick so cards, drafts, and `#leads` update. */
  afterChange(): Promise<void>;
}

type Parsed =
  | { kind: 'approve'; eventId: string }
  | { kind: 'retired'; eventId: string }
  | { kind: 'recap'; week: string };

const isToken = (s: string | undefined): s is string => !!s && /^[A-Za-z0-9_-]{1,64}$/.test(s);

export function parseLeadsInteraction(interaction: Interaction): Parsed | null {
  if (interaction.type !== InteractionType.MESSAGE_COMPONENT) return null;
  const parts = (interaction.data?.custom_id ?? '').split(':');
  const [prefix, eventId] = parts;
  if (!isToken(eventId)) return null;
  if (prefix === RECAP_APPROVE_PREFIX && parts.length === 2) {
    return { kind: 'recap', week: eventId };
  }
  if (prefix === 'party-approve' && parts.length === 2) return { kind: 'approve', eventId };
  // Buttons on posts from before #416: they no longer change anything.
  if (prefix === 'party-redraft' && parts.length === 2) return { kind: 'retired', eventId };
  if (prefix === 'seat' && parts.length === 5) return { kind: 'retired', eventId };
  return null;
}

const ephemeral = (content: string) => reply(content, { ephemeral: true });

async function handleApprove(
  ports: LeadsPorts,
  caller: Caller,
  event: RaidEvent,
): Promise<InteractionResponse> {
  const result = await ports.run(caller, 'roster-approve', { eventId: event.id });
  if (!result.success) {
    return ephemeral(result.error?.message ?? 'Could not approve parties.');
  }
  await ports.afterChange();
  return ephemeral(`Approved parties for **${event.name}**. The roster will post shortly.`);
}

/** Leaders see the draft, but only officers approve it. The command runs a tick itself. */
async function handleRecap(
  ports: LeadsPorts,
  caller: Caller,
  week: string,
): Promise<InteractionResponse> {
  if (!tierAllows(caller.tier, 'officer')) return ephemeral('That needs the Officer rank.');
  const result = await ports.run(caller, 'coordinator-recap-approve', { week });
  if (!result.success) return ephemeral(result.error?.message ?? 'Could not approve the recap.');
  return ephemeral('Recap approved.');
}

export async function handleLeadsInteraction(
  interaction: Interaction,
  ports: LeadsPorts,
): Promise<InteractionResponse | null> {
  const parsed = parseLeadsInteraction(interaction);
  if (!parsed) return null;
  if (!ports.discordGuildId || interaction.guild_id !== ports.discordGuildId) {
    return ephemeral(
      `${brand().botName} only handles raid lead buttons in the ${brand().guildName} guild server.`,
    );
  }
  const user = interactionUser(interaction);
  const member = user ? await ports.memberByDiscordId(user.id) : null;
  if (!member || !tierAllows(member.tier, 'leader')) {
    return ephemeral(NEEDS_LEADER);
  }
  const caller: Caller = {
    surface: 'discord',
    guildId: ports.guildId,
    tier: member.tier,
    memberId: member.id,
    discordId: member.discordId,
  };
  if (parsed.kind === 'recap') return handleRecap(ports, caller, parsed.week);
  const event = await ports.event(parsed.eventId);
  if (!event) return ephemeral('That raid no longer exists.');
  if (parsed.kind === 'retired') return ephemeral(ON_THE_WEBSITE);
  return handleApprove(ports, caller, event);
}
