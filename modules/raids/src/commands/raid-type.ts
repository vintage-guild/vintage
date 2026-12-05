import { error, success } from '@vintage/guild-kit';
import { z } from 'zod';
import {
  findRaidType,
  MAX_EVENT_SIZE,
  mergeRaidTypes,
  RAID_TYPE_BOSSES_MAX,
  RAID_TYPE_NAME_MAX,
  RAID_TYPE_SIZES,
} from '../contract';
import { command } from '../store';

/** Most raid types a guild may add, so a runaway agent can't flood the dropdown. */
export const RAID_TYPES_MAX = 50;

const sizesText = () => RAID_TYPE_SIZES.join(', ');

export const raidTypeList = command({
  name: 'raid-type-list',
  description:
    'List the raid types events can use (#418): the built-in launch raids and any the guild added, ' +
    'each with its name, seats, and boss count. Built-ins come first; each group by seats, then name.',
  tier: 'member',
  input: z.object({}),
  handler: async (_input, { guildId, deps }) => {
    const types = mergeRaidTypes(await deps.raids.listRaidTypes(guildId));
    return success({ types, sizes: [...RAID_TYPE_SIZES] });
  },
});

export const raidTypeAdd = command({
  name: 'raid-type-add',
  description:
    'Add a raid type (#418): a name, its seats (10, 20, or 40), and how many bosses it has. Names ' +
    'are unique, ignoring case, spacing, and apostrophe style, including the built-in launch ' +
    'raids. Raid leaders and officers.',
  tier: 'leader',
  mutation: true,
  input: z.object({
    name: z.string().trim().min(1).max(RAID_TYPE_NAME_MAX),
    size: z.number().int().min(1).max(MAX_EVENT_SIZE),
    bosses: z.number().int().min(1).max(RAID_TYPE_BOSSES_MAX),
  }),
  handler: async (input, { caller, guildId, deps, now }) => {
    const name = input.name.replace(/\s+/g, ' ');
    if (!RAID_TYPE_SIZES.includes(input.size)) {
      return error('SIZE_NOT_ALLOWED', `A raid type can't be ${input.size} players`, {
        suggestion: `Use ${sizesText()} seats`,
        retryable: false,
      });
    }
    const added = await deps.raids.listRaidTypes(guildId);
    const existing = findRaidType(mergeRaidTypes(added), name);
    if (existing) {
      return error('RAID_TYPE_EXISTS', `${existing.name} is already a raid type`, {
        suggestion: 'Pick it from raid-type-list, or use a different name',
        retryable: false,
      });
    }
    if (added.length >= RAID_TYPES_MAX) {
      return error('RAID_TYPE_LIMIT', `The guild already has ${RAID_TYPES_MAX} raid types`, {
        suggestion: 'Pick an existing raid type from raid-type-list',
        retryable: false,
      });
    }
    const raidType = await deps.raids.insertRaidType({
      guildId,
      name,
      size: input.size,
      bosses: input.bosses,
      createdBy: caller.memberId ?? caller.discordId ?? caller.surface,
      createdAt: now(),
    });
    return success(
      { ...raidType, builtIn: false },
      {
        reasoning: `Added ${raidType.name}: ${raidType.size} seats, ${raidType.bosses} bosses`,
      },
    );
  },
});
