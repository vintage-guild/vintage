import { error, success } from '@vintage/guild-kit';
import { z } from 'zod';
import { APPLICATION_LIMITS, APPLICATION_STATUSES, OPEN_STATUSES } from '../contract';
import { command } from '../store';

const notFound = (id: string) =>
  error('APPLICATION_NOT_FOUND', `No application ${id}`, {
    suggestion: 'List them with application-list',
    retryable: false,
  });

const closed = (status: string) =>
  error('APPLICATION_CLOSED', `This application is already ${status}`, {
    suggestion: 'Only new and in-review applications can be answered',
    retryable: false,
  });

export const applicationList = command({
  name: 'application-list',
  description:
    'Applications, newest first, with their labels (what the text reads as, whether it is complete, fit to the open roles). Filter by status.',
  tier: 'officer',
  input: z.object({
    statuses: z.array(z.enum(APPLICATION_STATUSES)).optional(),
    limit: z.number().int().min(1).max(100).default(25),
  }),
  handler: async ({ statuses, limit }, { guildId, deps }) =>
    success(await deps.applications.list(guildId, { ...(statuses ? { statuses } : {}), limit })),
});

export const applicationReview = command({
  name: 'application-review',
  description:
    'Answer an application: move it to in-review (asking for more) or accept it, optionally with a reply the applicant gets in a DM. Accepting answers giveRole: the Discord role an officer gives them (the role mapped to recruit). Role sync then promotes them, and the bot DMs the onboarding note once.',
  tier: 'officer',
  mutation: true,
  input: z.object({
    applicationId: z.string().min(1),
    status: z.enum(['in-review', 'accepted']),
    reply: z.string().trim().min(1).max(APPLICATION_LIMITS.reply).optional(),
  }),
  handler: async ({ applicationId, status, reply }, { caller, guildId, deps, now }) => {
    const found = await deps.applications.get(guildId, applicationId);
    if (!found) return notFound(applicationId);
    if (!OPEN_STATUSES.includes(found.status)) return closed(found.status);
    const at = now();
    const saved = await deps.applications.update(guildId, applicationId, {
      status,
      ...(reply ? { reply } : {}),
      reviewedBy: caller.memberId ?? caller.surface,
      reviewedAt: at,
      // Explicit, so a row from before onboardedAt existed isn't read as onboarded once accepted.
      ...(status === 'accepted' ? { onboardedAt: null } : {}),
      updatedAt: at,
    });
    if (reply) await deps.applicationEffects.replied(guildId, applicationId);
    await deps.applicationEffects.changed(guildId, applicationId);
    if (status !== 'accepted') return success(saved, { reasoning: 'In review' });
    await deps.applicationEffects.accepted(guildId, applicationId);
    const giveRole = {
      rank: 'recruit' as const,
      roleId: await deps.applicationRoles.recruitRoleId(guildId),
    };
    return success(
      { ...saved, giveRole },
      {
        reasoning: giveRole.roleId
          ? `Accepted. Give them the recruit role (${giveRole.roleId}) in Discord; role sync promotes them and the onboarding DM follows`
          : 'Accepted. No Discord role is mapped to recruit yet (guild-roles-set); give them the recruit role once it is',
      },
    );
  },
});

export const applicationDecline = command({
  name: 'application-decline',
  description:
    'Decline an application, optionally with a reply the applicant gets in a DM. Shows the application first; confirm to decline.',
  tier: 'officer',
  destructive: true,
  input: z.object({
    applicationId: z.string().min(1),
    reply: z.string().trim().min(1).max(APPLICATION_LIMITS.reply).optional(),
  }),
  handler: async ({ applicationId, reply }, { caller, guildId, deps, dryRun, now }) => {
    const found = await deps.applications.get(guildId, applicationId);
    if (!found) return notFound(applicationId);
    if (!OPEN_STATUSES.includes(found.status)) return closed(found.status);
    if (dryRun) {
      return success({
        wouldDecline: {
          id: found.id,
          applicant: found.applicantName,
          character: `${found.characterName} (${found.spec} ${found.wowClass})`,
          reply: reply ?? null,
        },
      });
    }
    const at = now();
    const saved = await deps.applications.update(guildId, applicationId, {
      status: 'declined',
      ...(reply ? { reply } : {}),
      reviewedBy: caller.memberId ?? caller.surface,
      reviewedAt: at,
      updatedAt: at,
    });
    if (reply) await deps.applicationEffects.replied(guildId, applicationId);
    await deps.applicationEffects.changed(guildId, applicationId);
    return success(saved);
  },
});

export const applicationConfigGet = command({
  name: 'application-config-get',
  description:
    'Where new applications are posted, and the onboarding note accepted applicants get.',
  tier: 'officer',
  input: z.object({}),
  handler: async (_input, { guildId, deps }) => success(await deps.applications.getConfig(guildId)),
});

export const applicationConfigSet = command({
  name: 'application-config-set',
  description:
    'Set the recruitment channel new applications are posted to (a Discord channel id, or null to stop posting), the onboarding note (`{site}` becomes the website address, `{guild}` the guild’s name), and the guild’s rolling limit on new applications (`limitCount` per `limitWindowMinutes`; default 10 per 30). The channel must be visible to officers only: posts carry each applicant’s answers and labels.',
  tier: 'officer',
  mutation: true,
  input: z.object({
    channelId: z
      .string()
      .regex(/^\d{17,20}$/)
      .nullable()
      .optional(),
    onboarding: z.string().trim().min(1).max(APPLICATION_LIMITS.onboarding).optional(),
    /** The guild's rolling limit: at most this many new applications per window (#145). */
    limitCount: z.number().int().min(1).max(100).optional(),
    limitWindowMinutes: z.number().int().min(5).max(240).optional(),
  }),
  handler: async (input, { guildId, deps, now }) => {
    const { channelId, onboarding, limitCount, limitWindowMinutes } = input;
    if ([channelId, onboarding, limitCount, limitWindowMinutes].every((v) => v === undefined)) {
      return error('NOTHING_TO_CHANGE', 'Give a channelId, an onboarding note, or a limit', {
        suggestion: 'Read the settings with application-config-get',
        retryable: false,
      });
    }
    const patch = {
      ...(channelId !== undefined ? { channelId } : {}),
      ...(onboarding !== undefined ? { onboarding } : {}),
      ...(limitCount !== undefined ? { limitCount } : {}),
      ...(limitWindowMinutes !== undefined ? { limitWindowMinutes } : {}),
    };
    return success(await deps.applications.setConfig(guildId, patch, now()));
  },
});
