import { type ApplicationAnswer, type ApplicationQuestion, QUESTION_LIMITS } from '../contract';

/** An answer as an applicant sends it. */
export interface SentAnswer {
  questionId: string;
  values: string[];
}

export interface AnswerProblem {
  code: 'APPLICATION_FORM_CHANGED' | 'ANSWER_REQUIRED' | 'ANSWER_TOO_LONG' | 'ANSWER_INVALID';
  message: string;
  suggestion: string;
}

const formChanged: AnswerProblem = {
  code: 'APPLICATION_FORM_CHANGED',
  message: 'The application questions changed while you were writing',
  suggestion: 'Open the application again to see the new ones',
};

const problem = (
  code: AnswerProblem['code'],
  message: string,
  suggestion: string,
): AnswerProblem => ({ code, message, suggestion });

/** What is wrong with the values given for one question, or null. */
function problemWith(q: ApplicationQuestion, values: string[]): AnswerProblem | null {
  const [first] = values;
  if (first === undefined) {
    return q.required
      ? problem('ANSWER_REQUIRED', `"${q.prompt}" needs an answer`, 'Fill it in and send again')
      : null;
  }
  if (q.kind !== 'multi' && values.length > 1) {
    return problem('ANSWER_INVALID', `"${q.prompt}" takes one answer`, 'Send one value for it');
  }
  if (q.kind === 'single' || q.kind === 'multi') {
    return values.every((v) => q.options.includes(v)) ? null : formChanged;
  }
  const max = q.kind === 'short' ? QUESTION_LIMITS.shortAnswer : QUESTION_LIMITS.longAnswer;
  return first.length > max
    ? problem(
        'ANSWER_TOO_LONG',
        `"${q.prompt}" takes up to ${max} characters`,
        'Shorten it and send again',
      )
    : null;
}

/** Check what was sent against the form as it is now, in the form's order. */
export function readAnswers(
  questions: readonly ApplicationQuestion[],
  sent: readonly SentAnswer[],
): { answers: ApplicationAnswer[] } | { problem: AnswerProblem } {
  const given = new Map<string, string[]>();
  for (const { questionId, values } of sent) {
    const filled = [...new Set(values.map((v) => v.trim()).filter(Boolean))];
    if (filled.length > 0) given.set(questionId, filled);
  }
  const known = new Set(questions.map((q) => q.id));
  if ([...given.keys()].some((id) => !known.has(id))) return { problem: formChanged };
  const answers: ApplicationAnswer[] = [];
  for (const q of questions) {
    const values = given.get(q.id) ?? [];
    const wrong = problemWith(q, values);
    if (wrong) return { problem: wrong };
    if (values.length > 0) answers.push({ questionId: q.id, prompt: q.prompt, values });
  }
  return { answers };
}
