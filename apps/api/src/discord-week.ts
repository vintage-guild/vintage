// The upcoming raids post's My signups button (coordinator `weekPost`):
//   button  my-signups  → a private reply listing each raid the post lists (signup card up, not
//                         started, not cancelled), the clicker's answer to it with its status icon,
//                         and a link to its signup card
// It runs `raid-list` as the clicker, so they see what the website shows them, and changes nothing.
// Pure over ports, so Convex (convex/discord.ts) and tests run the same flow.
import {
  cardLink,
  type MySignupRow,
  renderMySignups,
  upcomingWindow,
  withCards,
} from '@vintage/coordinator/commands';
import { type CoordinatorAction, MY_SIGNUPS_ID } from '@vintage/coordinator/contract';
import {
  type Interaction,
  type InteractionResponse,
  InteractionType,
  reply,
} from '@vintage/discord-kit';
import type { Caller, CommandResult } from '@vintage/guild-kit';
import type { LateMinutes, RaidEvent, SignupStatus } from '@vintage/raids/contract';
import { discordCaller, ephemeral, failureText, type MemberPorts } from './discord-common';

/** One row of `raid-list`, as far as the reply reads it. */
interface ListedRaid {
  event: RaidEvent;
  myStatus: SignupStatus | null;
  myCharacterName?: string | null;
  myLateMinutes?: LateMinutes | null;
  myAway?: boolean;
}

export interface WeekPorts extends MemberPorts {
  run(caller: Caller, name: string, input: unknown): Promise<CommandResult<unknown>>;
  /** The coordinator's log for these raids, to link each one's signup card. */
  actions(eventIds: string[]): Promise<CoordinatorAction[]>;
  /** Where links point: the Discord server for cards, else the site. */
  links: { discordGuildId: string | null; siteUrl: string | null };
  now(): number;
}

const NOT_FOUND =
  'Your signups need the Friend rank or higher. Ask an officer if that seems wrong.';

/** Handles the My signups button; null for every other interaction. */
export async function handleWeekInteraction(
  interaction: Interaction,
  ports: WeekPorts,
): Promise<InteractionResponse | null> {
  if (
    interaction.type !== InteractionType.MESSAGE_COMPONENT ||
    interaction.data?.custom_id !== MY_SIGNUPS_ID
  ) {
    return null;
  }
  const resolved = await discordCaller(interaction, ports, 'raids');
  if ('refusal' in resolved) return resolved.refusal;
  const { from, to } = upcomingWindow(ports.now());
  // Open and locked only (raid-list's default), so cancelled raids stay out, as on the post.
  const result = await ports.run(resolved.caller, 'raid-list', { from, to });
  if (!result.success) return ephemeral(failureText(result, NOT_FOUND));
  const listed = result.data as ListedRaid[];
  const actions = listed.length ? await ports.actions(listed.map((r) => r.event.id)) : [];
  // The same raids as the post: those whose signup card is up. A recurring event's raid is
  // created months ahead for the calendar, and only gets a card at its leadDays.
  const carded = withCards(actions);
  const raids = listed.filter((r) => carded.has(r.event.id));
  const rows: MySignupRow[] = raids.map((r) => ({
    event: r.event,
    status: r.myStatus,
    characterName: r.myCharacterName ?? null,
    lateMinutes: r.myLateMinutes ?? null,
    away: r.myAway ?? false,
    link: cardLink(ports.links, r.event.id, actions),
  }));
  return reply(renderMySignups(rows), { ephemeral: true });
}
