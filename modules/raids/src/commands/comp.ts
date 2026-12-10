import { success } from '@vintage/guild-kit';
import type { GuildRank } from '@vintage/identity/contract';
import { z } from 'zod';
import { solveEventComp } from '../contract';
import { command } from '../store';
import { eventNotFound, flavorOf } from './shared';

export const compSuggest = command({
  name: 'comp-suggest',
  description:
    'Suggest a raid comp from the signups: who plays, who sits, and what the raid is missing ' +
    '("need 1 healer", "no Mark of the Wild"), each with a reason.',
  tier: 'raider',
  input: z.object({ eventId: z.string().min(1) }),
  handler: async ({ eventId }, { guildId, deps }) => {
    const event = await deps.raids.getEvent(guildId, eventId);
    if (!event) return eventNotFound();
    const signups = await deps.raids.listSignups(guildId, eventId);
    const ranks = new Map<string, GuildRank | null>();
    for (const memberId of new Set(signups.map((s) => s.memberId))) {
      ranks.set(memberId, (await deps.members.getMember(guildId, memberId))?.rank ?? null);
    }
    const result = solveEventComp(event, signups, ranks, {
      goingOnly: true,
      flavor: flavorOf(deps),
    });
    const of = event.size === null ? '' : `/${event.size}`;
    const reasoning = result.gaps.length
      ? result.gaps.map((g) => g.reason).join(' · ')
      : `${result.counts.selected}${of}, no gaps`;
    return success({ event, ...result }, { reasoning });
  },
});
