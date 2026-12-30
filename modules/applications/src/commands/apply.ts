import { error, success, tierAllows } from '@vintage/guild-kit';
import {
  classInFlavor,
  DEFAULT_GAME_FLAVOR,
  flavorData,
  normalizeCharacterName,
} from '@vintage/wow-data';
import { characterNameSchema, classSchema } from '@vintage/wow-data/schemas';
import { z } from 'zod';
import {
  APPLICATION_LIMITS,
  APPLY_ROLES,
  type Application,
  type ApplyCheck,
  OPEN_STATUSES,
  QUESTION_LIMITS,
  toOwnView,
} from '../contract';
import { readAnswers } from '../domain/answers';
import { blocksFor, checkApply, SUBMIT_LIMIT } from '../domain/eligibility';
import { command } from '../store';
import { formChanged } from './form';

export { SUBMIT_LIMIT };

export const applicationCheck = command({
  name: 'application-check',
  description:
    'Whether you can apply right now, and if not, why: sign in with Discord, already raiding, ' +
    "not in the guild's Discord yet, an application still open, too many this month, or the " +
    "guild's limit reached for a few minutes (with when to try again). Read it before showing " +
    'the form, so nobody fills one in only to be refused.',
  tier: 'public',
  input: z.object({}),
  handler: async (_input, { caller, guildId, deps, now, brand }) =>
    success<ApplyCheck>(await checkApply(caller, deps, guildId, now(), brand)),
});

const text = (max: number) => z.string().trim().min(1).max(max);

export const applicationSubmit = command({
  name: 'application-submit',
  description:
    'Apply to raid with the guild as a raider or flex raider: your character, what you play, and ' +
    'your answers to the questions in application-form-get, by id. Needs a Discord account ' +
    '(apply from Discord, or sign in with Discord on the site). Officers answer in Discord.',
  tier: 'public',
  mutation: true,
  input: z.object({
    characterName: characterNameSchema,
    wowClass: classSchema,
    spec: text(APPLICATION_LIMITS.spec),
    role: z.enum(APPLY_ROLES),
    revision: z.string().optional(),
    /** By question id: one value for text and pick-one questions, any number for pick-any. */
    answers: z
      .array(
        z.object({
          questionId: z.string().min(1).max(40),
          values: z
            .array(z.string().trim().max(QUESTION_LIMITS.longAnswer))
            .max(QUESTION_LIMITS.maxOptions),
        }),
      )
      .max(QUESTION_LIMITS.questions)
      .default([]),
    /** The answers to the questions with these ids, as sent before the form could be edited. */
    about: text(QUESTION_LIMITS.longAnswer).optional(),
    experience: text(QUESTION_LIMITS.longAnswer).optional(),
    availability: text(QUESTION_LIMITS.shortAnswer).optional(),
    /** How officers see you; the Discord display name when you apply from Discord. */
    applicantName: z.string().trim().min(1).max(64).optional(),
  }),
  handler: async (input, { caller, guildId, deps, now, brand }) => {
    const flavor = deps.gameFlavor ?? DEFAULT_GAME_FLAVOR;
    if (!classInFlavor(input.wowClass, flavor)) {
      return error('INVALID_CLASS', `There are no ${input.wowClass} characters in this game`, {
        suggestion: `Pick one of ${flavorData(flavor).classNames.join(', ')}`,
        retryable: false,
      });
    }
    const at = now();
    const check = await checkApply(caller, deps, guildId, at, brand);
    if (!check.canApply || !caller.discordId) {
      const reason = check.reason ?? 'sign-in';
      if (reason === 'busy' && check.retryAt) await alertOnce(deps, guildId, at, check.retryAt);
      const block = blocksFor(brand)[reason];
      return error(block.code, check.message ?? block.message, {
        suggestion: check.suggestion ?? block.suggestion,
        retryable: reason === 'busy',
        ...(check.retryAt ? { details: { retryAt: check.retryAt } } : {}),
      });
    }
    const { questions } = await deps.applications.getConfig(guildId);
    if (await formChanged(questions, input.revision)) {
      return error('APPLICATION_FORM_CHANGED', 'The application questions changed', {
        suggestion: 'Open the form again and check your answers',
        retryable: false,
      });
    }
    const named = (['about', 'experience', 'availability'] as const).flatMap((id) =>
      input[id] ? [{ questionId: id, values: [input[id]] }] : [],
    );
    const read = readAnswers(questions, [...named, ...input.answers]);
    if ('problem' in read) {
      const { code, message, suggestion } = read.problem;
      return error(code, message, { suggestion, retryable: false });
    }
    const saved = await deps.applications.insert({
      guildId,
      discordId: caller.discordId,
      applicantName: input.applicantName ?? caller.discordId,
      characterName: normalizeCharacterName(input.characterName),
      wowClass: input.wowClass,
      spec: input.spec,
      role: input.role,
      answers: read.answers,
      status: 'new',
      labels: null,
      reply: null,
      reviewedBy: null,
      reviewedAt: null,
      postChannelId: null,
      postMessageId: null,
      onboardedAt: null,
      createdAt: at,
      updatedAt: at,
    });
    await deps.applicationEffects.submitted(guildId, saved.id);
    return success(toOwnView(saved), { reasoning: 'Sent to the officers' });
  },
});

/** One officer alert per window: the first refusal after the window last alerted. */
async function alertOnce(
  deps: Parameters<typeof checkApply>[1],
  guildId: string,
  at: number,
  retryAt: number,
) {
  const config = await deps.applications.getConfig(guildId);
  const windowStart = at - config.limitWindowMinutes * 60_000;
  if (config.limitAlertedAt !== null && config.limitAlertedAt >= windowStart) return;
  await deps.applications.setConfig(guildId, { limitAlertedAt: at }, at);
  await deps.applicationEffects.limitReached(guildId, retryAt);
}

const notFound = (id: string) =>
  error('APPLICATION_NOT_FOUND', `No application ${id}`, {
    suggestion: 'Use application-list (officers) or application-get without an id for your own',
    retryable: false,
  });

export const applicationGet = command({
  name: 'application-get',
  description:
    'Your latest application and where it stands (no id), or one application by id. Officers see ' +
    'the whole application with its labels; applicants see their own status and the reply.',
  tier: 'public',
  input: z.object({ applicationId: z.string().min(1).optional() }),
  handler: async ({ applicationId }, { caller, guildId, deps }) => {
    const officer = tierAllows(caller.tier, 'officer');
    if (applicationId) {
      const found = await deps.applications.get(guildId, applicationId);
      if (!found) return notFound(applicationId);
      if (officer) return success(found);
      if (caller.discordId && found.discordId === caller.discordId)
        return success(toOwnView(found));
      return notFound(applicationId);
    }
    if (!caller.discordId) return success(null);
    const [latest] = await deps.applications.list(guildId, {
      discordId: caller.discordId,
      limit: 1,
    });
    return success(latest ? toOwnView(latest) : null);
  },
});

export const applicationWithdraw = command({
  name: 'application-withdraw',
  description: 'Take back your open application.',
  tier: 'public',
  mutation: true,
  input: z.object({ applicationId: z.string().min(1) }),
  handler: async ({ applicationId }, { caller, guildId, deps, now }) => {
    const found = await deps.applications.get(guildId, applicationId);
    if (!found || !caller.discordId || found.discordId !== caller.discordId) {
      return notFound(applicationId);
    }
    if (!OPEN_STATUSES.includes(found.status)) {
      return error('APPLICATION_CLOSED', `This application is already ${found.status}`, {
        suggestion: 'Nothing to withdraw',
        retryable: false,
      });
    }
    const saved = await deps.applications.update(guildId, applicationId, {
      status: 'withdrawn',
      updatedAt: now(),
    });
    await deps.applicationEffects.changed(guildId, applicationId);
    return success(toOwnView(saved));
  },
});

export type { Application };
