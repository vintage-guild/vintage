// raid-night-poll (#64): offer a few start times for a raid, let members vote, and let the tick
// turn the winner into the raid. The poll itself is made by polls' poll-create, run as this leader.
import {
  groupSizeSchema,
  keystoneLevelSchema,
  roleTargetsSchema,
} from '@vintage/comp-solver/schemas';
import { error, instantSchema, success, TIERS, type Tier, tierAllows } from '@vintage/guild-kit';
import { eventProblem, kindRules, RAID_ACCESS } from '@vintage/raids/contract';
import { DEFAULT_GAME_FLAVOR } from '@vintage/wow-data';
import { raidDifficultySchema } from '@vintage/wow-data/schemas';
import { z } from 'zod';
import { RAID_NIGHT_KINDS, RAID_NIGHT_TAG } from '../contract';
import { candidateLines, startLabel } from '../domain/raid-night';
import { command } from '../store';

const timeZoneSchema = z.string().refine(
  (tz) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  },
  { message: 'an IANA time zone, e.g. America/Chicago' },
);

const invalid = (message: string, suggestion: string) =>
  error('INVALID_TIME', message, { suggestion, retryable: false });

function validateRaidNightTimes(
  startTimes: number[],
  closesAt: number,
  timeZone: string,
  now: number,
) {
  const unique = [...new Set(startTimes)].sort((a, b) => a - b);
  if (unique.length < 2) {
    return {
      ok: false as const,
      problem: invalid('The start times are all the same', 'Offer at least two different times'),
    };
  }
  if (closesAt <= now) {
    return {
      ok: false as const,
      problem: invalid('closesAt is in the past', 'Close the poll some time from now'),
    };
  }
  if (unique[0]! <= closesAt) {
    return {
      ok: false as const,
      problem: invalid(
        'A start time is before the poll closes',
        'Close the poll before the earliest raid time',
      ),
    };
  }
  const labels = unique.map((t) => startLabel(t, timeZone));
  if (new Set(labels).size !== labels.length) {
    return {
      ok: false as const,
      problem: invalid(
        'Two start times fall in the same minute',
        'Use times a minute or more apart',
      ),
    };
  }
  return { ok: true as const, startTimes: unique, labels };
}

export const raidNightPoll = command({
  name: 'raid-night-poll',
  description:
    'Ask the raid which night works: post a poll of 2–10 start times for a one-off raid (or ' +
    'another kind: dungeon, mythic-plus on retail, battleground, other, with optional ' +
    'roleTargets; other may leave out size for an open event and instance). On retail, raids ' +
    'may set difficulty and mythic-plus runs may set keystoneLevel. When the poll closes, the ' +
    'coordinator creates the event at the winning time; a tie, a missed quorum, or no votes goes ' +
    "to the ops channel instead. Labels use timeZone (the guild's default zone when left out); " +
    'the post shows each time in every reader’s own zone.',
  tier: 'leader',
  mutation: true,
  input: z
    .object({
      name: z.string().trim().min(1).max(60),
      // Both optional only for kind `other`, as raid-create has them (kindRules).
      instance: z.string().trim().max(60).default(''),
      kind: z.enum(RAID_NIGHT_KINDS).default('raid'),
      access: z.enum(RAID_ACCESS).default('guild'),
      size: groupSizeSchema
        .nullable()
        .optional()
        .transform((v) => v ?? null),
      difficulty: raidDifficultySchema.nullable().optional(),
      keystoneLevel: keystoneLevelSchema.nullable().optional(),
      roleTargets: roleTargetsSchema.nullable().default(null),
      durationMinutes: z
        .number()
        .int()
        .min(30)
        .max(8 * 60)
        .default(180),
      startTimes: z.array(instantSchema).min(2).max(10),
      closesAt: instantSchema,
      timeZone: timeZoneSchema.optional(),
      question: z.string().trim().min(1).max(300).optional(),
      eligibleTier: z
        .enum(TIERS)
        .refine((t: Tier) => tierAllows(t, 'member'))
        .default('raider'),
      quorum: z.number().int().min(1).nullable().default(null),
    })
    // The same rule raid-create uses (comp-solver), so the winner is never refused.
    .superRefine(kindRules),
  handler: async (rawInput, { caller, guildId, deps, now, brand }) => {
    const input = { ...rawInput, timeZone: rawInput.timeZone ?? brand.defaultTimeZone };
    // The same checks raid-create makes, so the raid made from the winner can't be refused.
    const flavor = deps.gameFlavor ?? DEFAULT_GAME_FLAVOR;
    const difficulty = input.difficulty ?? null;
    const keystoneLevel = input.keystoneLevel ?? null;
    const problem = eventProblem(flavor, input);
    if (problem)
      return error(problem.code, problem.message, {
        suggestion: problem.suggestion,
        retryable: false,
      });

    const times = validateRaidNightTimes(input.startTimes, input.closesAt, input.timeZone, now());
    if (!times.ok) return times.problem;
    const { startTimes, labels } = times;

    const config = await deps.coordinator.getConfig(guildId);
    const created = await deps.coordinatorPolls.create(
      caller,
      {
        question: input.question ?? `When should we run ${input.name}?`,
        description: candidateLines(input.name, startTimes, input.kind),
        options: startTimes.map((t, i) => ({ label: labels[i]!, value: String(t) })),
        method: 'single',
        eligibleTier: input.eligibleTier,
        quorum: input.quorum,
        closesAt: input.closesAt,
        tags: [RAID_NIGHT_TAG],
      },
      config.signupChannelId,
    );
    if (!created.success) return created;
    const poll = created.data!;

    const raidNight = await deps.coordinator.insertRaidNight({
      guildId,
      pollId: poll.id,
      name: input.name,
      instance: input.instance,
      kind: input.kind,
      access: input.access,
      size: input.size,
      // Only written when set, so Forever rows keep their shape.
      ...(difficulty ? { difficulty } : {}),
      ...(keystoneLevel ? { keystoneLevel } : {}),
      roleTargets: input.roleTargets,
      durationMinutes: input.durationMinutes,
      createdBy: caller.memberId ?? caller.surface,
      createdAt: now(),
      outcome: 'pending',
      raidEventId: null,
      detail: null,
    });
    const where = config.signupChannelId ? ' It is posted in the signup channel.' : '';
    return success(
      { poll, raidNight },
      { reasoning: `Poll open until the close time; the winner becomes ${input.name}.${where}` },
    );
  },
});
