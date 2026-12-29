// raid-split divides a raid into sub-raids, still one event (#418 decision 8); raid-subraid-leader
// assigns who runs each. Which party groups belong to which sub-raid is pure math
// (domain/sub-raids.ts): splitting never moves anyone or touches `signups.group`.
import { error, success } from '@vintage/guild-kit';
import { z } from 'zod';
import { type RaidEvent, SUB_RAID_COUNTS, subRaidSplitInvalid } from '../contract';
import { command } from '../store';
import { eventNotFound, isLive, raidClosed, rosterApproved, splitByParts } from './shared';

const subRaidSplitInvalidError = (event: RaidEvent, subRaidCount: number) => {
  const reason = subRaidSplitInvalid(event.size, subRaidCount);
  return reason
    ? error('SUBRAID_SPLIT_INVALID', `${event.name} can’t split: ${reason}`, {
        suggestion: `Split a 20 into ${SUB_RAID_COUNTS[0]}, or a 40 into ${SUB_RAID_COUNTS.join(' or ')}`,
        retryable: false,
      })
    : null;
};

/** Why this raid can't be split or un-split now: finished, approved, or split by its raids. */
function splitRefused(event: RaidEvent) {
  if (!isLive(event)) return raidClosed(event);
  if (event.rosterApprovedAt !== null) return rosterApproved(event);
  if (event.parts) return splitByParts(event);
  return null;
}

const subRaidNotFound = (event: RaidEvent) =>
  error('SUBRAID_NOT_FOUND', `${event.name} has no such sub-raid`, {
    suggestion: event.subRaidCount
      ? `Give a subRaid from 1 to ${event.subRaidCount}`
      : 'This raid isn’t split; use raid-split first',
    retryable: false,
  });

export const raidSplit = command({
  name: 'raid-split',
  description:
    'Split a raid into sub-raids (#418), still one event: each a contiguous slice of party ' +
    'groups 1..N, run and recorded separately (its own leader, import string, and export). ' +
    'subRaidCount of 2 or 4, each sized to whole party groups; null un-splits it back to one ' +
    'raid. Refused once the roster is approved and posted (use before Approve and post).',
  tier: 'leader',
  mutation: true,
  input: z.object({
    eventId: z.string().min(1),
    subRaidCount: z.union([z.literal(2), z.literal(4)]).nullable(),
  }),
  handler: async ({ eventId, subRaidCount }, { caller, guildId, deps, now }) => {
    const event = await deps.raids.getEvent(guildId, eventId);
    if (!event) return eventNotFound();
    const refused = splitRefused(event);
    if (refused) return refused;
    if (subRaidCount !== null) {
      const invalid = subRaidSplitInvalidError(event, subRaidCount);
      if (invalid) return invalid;
    }

    // Each raid's size, as the coordinator's notice reads: a 20 split in two is 2 × 10-player.
    const eachSize = (event.size ?? 0) / (subRaidCount ?? 1);
    const at = now();
    const by = caller.memberId ?? caller.discordId ?? null;
    const updated = await deps.raids.updateEvent(guildId, eventId, {
      subRaidCount,
      // Changing the split (including un-splitting) clears leaders: old sub-raid numbers may no
      // longer exist. Calling it again with the same count leaves them alone.
      subRaidLeaders:
        subRaidCount === (event.subRaidCount ?? null) ? (event.subRaidLeaders ?? null) : null,
      raidTypeChange: {
        at,
        by,
        raidTypeId: event.raidTypeId ?? null,
        name: event.instance,
        size: eachSize,
        raidsCount: subRaidCount ?? 1,
      },
      updatedAt: at,
      updatedBy: by,
    });
    return success(updated, {
      reasoning:
        subRaidCount === null
          ? `${event.name} is one raid again`
          : `${event.name} split into ${subRaidCount} × ${eachSize}-player sub-raids`,
    });
  },
});

export const raidSubRaidLeader = command({
  name: 'raid-subraid-leader',
  description:
    'Assign or clear who leads one sub-raid of a split raid (#418): shown on the roster post ' +
    'and signup sheet. Give null memberId to clear.',
  tier: 'leader',
  mutation: true,
  input: z.object({
    eventId: z.string().min(1),
    subRaid: z.number().int().min(1),
    memberId: z.string().min(1).nullable(),
  }),
  handler: async ({ eventId, subRaid, memberId }, { guildId, deps }) => {
    const event = await deps.raids.getEvent(guildId, eventId);
    if (!event) return eventNotFound();
    if (!isLive(event)) return raidClosed(event);
    if (!event.subRaidCount || subRaid > event.subRaidCount) return subRaidNotFound(event);
    if (memberId) {
      const signup = await deps.raids.getSignupByMember(guildId, eventId, memberId);
      if (!signup) {
        return error('MEMBER_NOT_SIGNED_UP', 'That member isn’t signed up for this raid', {
          suggestion: 'Pick someone who signed up, or check the memberId',
          retryable: false,
        });
      }
    }
    const next = (event.subRaidLeaders ?? []).filter((l) => l.subRaid !== subRaid);
    const subRaidLeaders = memberId ? [...next, { subRaid, memberId }] : next.length ? next : null;
    const updated = await deps.raids.updateEvent(guildId, eventId, { subRaidLeaders });
    return success(updated, {
      reasoning: memberId
        ? `Raid ${subRaid} of ${event.name} now led by this member`
        : `Raid ${subRaid} of ${event.name} has no leader`,
    });
  },
});
