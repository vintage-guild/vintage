import { error, hashInput, success } from '@vintage/guild-kit';
import { z } from 'zod';
import {
  type ApplicationFormView,
  type ApplicationQuestion,
  QUESTION_KINDS,
  QUESTION_LIMITS,
  type QuestionKind,
} from '../contract';
import { command } from '../store';

// 96 bits in base64url leave room for the longest Discord name and spec.
async function formRevision(questions: ApplicationQuestion[]) {
  return (await hashInput(questions)).slice(0, 16);
}

export async function formChanged(questions: ApplicationQuestion[], revision: string | undefined) {
  return revision !== undefined && revision !== (await formRevision(questions));
}

async function formView(questions: ApplicationQuestion[]) {
  return success<ApplicationFormView>({ questions, revision: await formRevision(questions) });
}

export const applicationFormGet = command({
  name: 'application-form-get',
  description:
    'The questions the guild’s application asks after the character, class, spec, and role, in ' +
    'order. Send the revision back with application-submit or application-form-set.',
  tier: 'public',
  input: z.object({}),
  handler: async (_input, { guildId, deps }) =>
    formView((await deps.applications.getConfig(guildId)).questions),
});

const questionInput = z.object({
  /** Keep a question's id when editing it; leave it out for a new question. */
  id: z.string().min(1).max(40).optional(),
  prompt: z.string().trim().min(1).max(QUESTION_LIMITS.prompt),
  hint: z.string().trim().max(QUESTION_LIMITS.hint).nullable().default(null),
  kind: z.enum(QUESTION_KINDS),
  required: z.boolean().default(true),
  options: z
    .array(z.string().trim().min(1).max(QUESTION_LIMITS.option))
    .max(QUESTION_LIMITS.maxOptions)
    .default([]),
});

const isChoice = (kind: QuestionKind) => kind === 'single' || kind === 'multi';

function optionsProblem(q: z.infer<typeof questionInput>) {
  if (!isChoice(q.kind)) return null;
  if (q.options.length < QUESTION_LIMITS.minOptions) {
    return {
      code: 'OPTIONS_REQUIRED',
      message: `"${q.prompt}" needs at least two options`,
      suggestion: 'Add options, or make it a short or long answer',
    };
  }
  if (new Set(q.options).size !== q.options.length) {
    return {
      code: 'DUPLICATE_OPTION',
      message: `"${q.prompt}" lists the same option twice`,
      suggestion: 'Remove one of them',
    };
  }
  return null;
}

export const applicationFormSet = command({
  name: 'application-form-set',
  description:
    'Replace the questions the application asks, in order: 1 to 10, each short (one line), long ' +
    '(a paragraph), single (pick one option) or multi (pick any), with 2 to 10 options for the ' +
    'last two. Send every question to keep, with its id; one left out comes off the form. ' +
    'Applications already sent keep their questions and answers. Discord’s form fits three; with ' +
    'more, Discord sends applicants to the website.',
  tier: 'officer',
  mutation: true,
  input: z.object({
    revision: z.string().optional(),
    questions: z.array(questionInput).min(1).max(QUESTION_LIMITS.questions),
  }),
  handler: async ({ questions, revision }, { guildId, deps, now }) => {
    const at = now();
    const { questions: existing } = await deps.applications.getConfig(guildId);
    if (await formChanged(existing, revision)) {
      return error('APPLICATION_FORM_CHANGED', 'Someone else changed the questions', {
        suggestion: 'Read the latest form and reapply your edits',
        retryable: false,
      });
    }
    const current = new Set(existing.map((q) => q.id));
    const kept = questions.flatMap((q) => (q.id === undefined ? [] : [q.id]));
    const missing = questions.find((q) => q.id !== undefined && !current.has(q.id));
    if (missing || new Set(kept).size !== kept.length) {
      return error('QUESTION_NOT_FOUND', 'The questions no longer match the saved form', {
        suggestion: 'Someone else may have changed them. Reload and try again',
        retryable: false,
      });
    }
    for (const q of questions) {
      const wrong = optionsProblem(q);
      if (wrong)
        return error(wrong.code, wrong.message, {
          suggestion: wrong.suggestion,
          retryable: false,
        });
    }
    const saved = questions.map(
      (q, i): ApplicationQuestion => ({
        id: q.id ?? `q${at.toString(36)}-${i}`,
        prompt: q.prompt,
        hint: q.hint || null,
        kind: q.kind,
        required: q.required,
        options: isChoice(q.kind) ? q.options : [],
      }),
    );
    const config = await deps.applications.setConfig(guildId, { questions: saved }, at);
    return formView(config.questions);
  },
});
