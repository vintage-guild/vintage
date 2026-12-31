// Raid groups for the weekly recap: who runs which recurring raid, and the tanks and healers that
// stay the same when a night splits in two (domain/raid-groups.ts matches each half by them).
import { error, success } from '@vintage/guild-kit';
import { z } from 'zod';
import {
  kindOf,
  RAID_GROUP_CORE_MAX,
  RAID_GROUP_NAME_MAX,
  type RaidGroup,
  raidGroupKey,
} from '../contract';
import { command, type RaidsDeps } from '../store';
import { eventNotFound } from './shared';

/** Most raid groups a guild may have. */
export const RAID_GROUPS_MAX = 12;

const groupNotFound = () =>
  error('RAID_GROUP_NOT_FOUND', 'No such raid group', {
    suggestion: 'List them with raid-group-list',
    retryable: false,
  });

const unique = (ids: readonly string[]) => [...new Set(ids)];

export const raidGroupList = command({
  name: 'raid-group-list',
  description:
    'List the raid groups the weekly recap reports on: each with its name, the recurring raids ' +
    'it runs (scheduleIds), its core (coreMemberIds: the tanks and healers who are always in ' +
    'it), and ono, true for an OnO (One Night Only) group.',
  tier: 'leader',
  input: z.object({}),
  handler: async (_input, { guildId, deps }) => success(await deps.raids.listRaidGroups(guildId)),
});

/** Why a group can't be saved, or null. */
async function problemWith(
  deps: RaidsDeps,
  guildId: string,
  groups: readonly RaidGroup[],
  draft: Pick<RaidGroup, 'name' | 'scheduleIds' | 'coreMemberIds'>,
  current: RaidGroup | undefined,
) {
  if (
    groups.some((g) => g.id !== current?.id && raidGroupKey(g.name) === raidGroupKey(draft.name))
  ) {
    return error('RAID_GROUP_EXISTS', `There’s already a raid group called ${draft.name}`, {
      suggestion: 'Use a different name',
      retryable: false,
    });
  }
  // Only what's being added is checked: someone who left since mustn't block a rename.
  const schedules = new Set((await deps.raids.listSchedules(guildId)).map((s) => s.id));
  if (draft.scheduleIds.some((id) => !schedules.has(id) && !current?.scheduleIds.includes(id))) {
    return error('SCHEDULE_NOT_FOUND', 'One of those recurring raids no longer exists', {
      suggestion: 'Pick from schedule-list',
      retryable: false,
    });
  }
  const added = draft.coreMemberIds.filter((id) => !current?.coreMemberIds.includes(id));
  if ((await deps.members.getMembers(guildId, added)).length !== added.length) {
    return error('MEMBER_NOT_FOUND', 'One of those members is no longer in the guild', {
      suggestion: 'Pick from member-list',
      retryable: false,
    });
  }
  return null;
}

export const raidGroupSet = command({
  name: 'raid-group-set',
  description:
    'Add a raid group for the weekly recap, or change one (give groupId; fields left out stay as ' +
    'they are). scheduleIds: the recurring raids it runs. coreMemberIds: the tanks and healers ' +
    'who are always in it, so each half of a split night goes to the right group; leave it ' +
    'empty for a group that is everyone in its raids. ono: an OnO (One Night Only) group, ' +
    'reported under its own heading. Officers.',
  tier: 'officer',
  mutation: true,
  input: z.object({
    groupId: z.string().min(1).optional(),
    name: z.string().trim().min(1).max(RAID_GROUP_NAME_MAX).optional(),
    ono: z.boolean().optional(),
    scheduleIds: z.array(z.string().min(1)).max(20).optional(),
    coreMemberIds: z.array(z.string().min(1)).max(RAID_GROUP_CORE_MAX).optional(),
  }),
  handler: async (input, { caller, guildId, deps, now }) => {
    const groups = await deps.raids.listRaidGroups(guildId);
    const current = input.groupId ? groups.find((g) => g.id === input.groupId) : undefined;
    if (input.groupId && !current) return groupNotFound();
    const name = (input.name ?? current?.name)?.replace(/\s+/g, ' ');
    if (!name) {
      return error('NAME_REQUIRED', 'A new raid group needs a name', {
        suggestion: 'Give name, like Main raid',
        retryable: false,
      });
    }
    if (!current && groups.length >= RAID_GROUPS_MAX) {
      return error('RAID_GROUP_LIMIT', `The guild already has ${RAID_GROUPS_MAX} raid groups`, {
        suggestion: 'Change or delete one with raid-group-set or raid-group-delete',
        retryable: false,
      });
    }
    const draft = {
      name,
      ono: input.ono ?? current?.ono ?? false,
      scheduleIds: unique(input.scheduleIds ?? current?.scheduleIds ?? []),
      coreMemberIds: unique(input.coreMemberIds ?? current?.coreMemberIds ?? []),
    };
    const problem = await problemWith(deps, guildId, groups, draft, current);
    if (problem) return problem;
    const at = now();
    const saved = current
      ? await deps.raids.updateRaidGroup(guildId, { ...current, ...draft, updatedAt: at })
      : await deps.raids.insertRaidGroup({
          ...draft,
          guildId,
          createdBy: caller.memberId ?? caller.discordId ?? caller.surface,
          createdAt: at,
          updatedAt: at,
        });
    return success(saved, { reasoning: `${saved.name} saved` });
  },
});

export const raidGroupDelete = command({
  name: 'raid-group-delete',
  description:
    'Delete a raid group. Raids it was picked for go back to being matched by who was there. Officers.',
  tier: 'officer',
  destructive: true,
  input: z.object({ groupId: z.string().min(1) }),
  handler: async ({ groupId }, { guildId, deps, dryRun }) => {
    const group = (await deps.raids.listRaidGroups(guildId)).find((g) => g.id === groupId);
    if (!group) return groupNotFound();
    if (dryRun) return success({ willDelete: group }, { reasoning: `Deletes ${group.name}` });
    await deps.raids.deleteRaidGroup(guildId, groupId);
    return success({ deleted: group }, { reasoning: `${group.name} deleted` });
  },
});

export const raidGroupPick = command({
  name: 'raid-group-pick',
  description:
    'Say which raid group ran a raid, or one half of a split raid (subRaid), when the weekly ' +
    'recap couldn’t tell from who was there. groupId: null clears the pick. Officers.',
  tier: 'officer',
  mutation: true,
  input: z.object({
    eventId: z.string().min(1),
    subRaid: z.number().int().min(1).nullable().default(null),
    groupId: z.string().min(1).nullable(),
  }),
  handler: async ({ eventId, subRaid, groupId }, { guildId, deps }) => {
    const event = await deps.raids.getEvent(guildId, eventId);
    if (!event || kindOf(event) !== 'raid') return eventNotFound();
    if (subRaid !== null && subRaid > (event.subRaidCount ?? 0)) {
      return error('SUBRAID_NOT_FOUND', `${event.name} has no such half`, {
        suggestion: 'Give a subRaid the raid was split into, or leave it out',
        retryable: false,
      });
    }
    const group = groupId
      ? (await deps.raids.listRaidGroups(guildId)).find((g) => g.id === groupId)
      : null;
    if (group === undefined) return groupNotFound();
    const rest = (event.raidGroupPicks ?? []).filter((p) => p.subRaid !== subRaid);
    const picks = group ? [...rest, { subRaid, groupId: group.id }] : rest;
    const updated = await deps.raids.updateEvent(guildId, eventId, {
      raidGroupPicks: picks.length ? picks : null,
    });
    return success(
      { eventId, subRaid, groupId: group?.id ?? null, picks: updated.raidGroupPicks ?? [] },
      { reasoning: group ? `${event.name} is ${group.name}` : 'Pick cleared' },
    );
  },
});
