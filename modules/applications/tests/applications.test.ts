import { createFakeDecisions } from '@vintage/decisions/testing';
import type { Caller, CommandResult } from '@vintage/guild-kit';
import { fixedClock, makeCaller, previewAndConfirm, testRegistry } from '@vintage/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { applicationsCommands } from '../src/commands';
import {
  type AcceptedApplication,
  type Application,
  type ApplicationQuestion,
  DEFAULT_QUESTIONS,
} from '../src/contract';
import { labelApplication, labelRequest, readLabels } from '../src/domain/labels';
import {
  applicationCustomId,
  applyFormCustomId,
  applyFullModal,
  applyStartCustomId,
  labelsLine,
  parseApplicationCustomId,
  parseClassSpec,
  renderAcceptReply,
  renderApplicationPost,
  renderOnboardingDm,
  renderRecruitingPost,
} from '../src/render/discord';
import type { ApplicationsDeps } from '../src/store';
import { createMemoryApplicationsDeps } from '../src/testing';

const NOW = Date.UTC(2026, 9, 27, 18);
const guest = makeCaller('public', { discordId: 'd-kol', surface: 'discord' });
const stranger = makeCaller('public', { discordId: 'd-other', surface: 'discord' });
const officer = makeCaller('officer');
const raider = makeCaller('raider');

const form = {
  characterName: 'kol',
  wowClass: 'shaman',
  spec: 'Restoration',
  role: 'raider',
  about: 'Long-time healer, calm on voice.',
  experience: 'Cleared MC and BWL in 2019 as main heals.',
  availability: 'Tue, Thu, Sun evenings EU',
  applicantName: 'Kol',
};

let clock: ReturnType<typeof fixedClock>;
let harness: ReturnType<typeof createMemoryApplicationsDeps>;
let registry: ReturnType<typeof testRegistry<ApplicationsDeps>>;

beforeEach(() => {
  clock = fixedClock(NOW);
  harness = createMemoryApplicationsDeps();
  registry = testRegistry<ApplicationsDeps>([...applicationsCommands], clock);
});

const run = (name: string, input: unknown, caller: Caller) =>
  registry.execute({ name, input, caller }, harness.deps);
const code = (r: CommandResult<unknown>) => (r.success ? 'OK' : r.error?.code);
const data = <T>(r: CommandResult<unknown>) => {
  if (!r.success) throw new Error(`failed: ${r.error?.code}`);
  return r.data as T;
};

describe('application-submit', () => {
  it('saves the application as new and schedules labeling and the post', async () => {
    const own = data<{ id: string; status: string }>(await run('application-submit', form, guest));
    expect(own).toMatchObject({ status: 'new', characterName: 'Kol', role: 'raider' });
    expect(own).not.toHaveProperty('labels');
    expect(harness.effects).toEqual([{ effect: 'submitted', applicationId: own.id }]);
    expect(harness.deps.applications.rows.get(own.id)).toMatchObject({
      discordId: 'd-kol',
      applicantName: 'Kol',
    });
  });

  it('takes a class of the deployment’s game only', async () => {
    const evoker = { ...form, wowClass: 'evoker', spec: 'Preservation' };
    expect(code(await run('application-submit', evoker, guest))).toBe('INVALID_CLASS');
    const retail = { ...harness.deps, gameFlavor: 'retail' as const };
    const saved = await registry.execute(
      { name: 'application-submit', input: evoker, caller: guest },
      retail,
    );
    expect(saved).toMatchObject({ success: true, data: { wowClass: 'evoker' } });
  });

  it('needs a Discord account, refuses raiders, and allows one open application', async () => {
    expect(code(await run('application-submit', form, makeCaller('public')))).toBe(
      'DISCORD_REQUIRED',
    );
    expect(code(await run('application-submit', form, raider))).toBe('ALREADY_RAIDING');
    await run('application-submit', form, guest);
    expect(code(await run('application-submit', form, guest))).toBe('APPLICATION_OPEN');
  });

  it('keeps one open application however old it is', async () => {
    await run('application-submit', form, guest);
    clock.advance(31 * 24 * 60 * 60 * 1000);
    expect(code(await run('application-submit', form, guest))).toBe('APPLICATION_OPEN');
  });

  it('caps applications per person per month', async () => {
    for (let i = 0; i < 3; i++) {
      const { id } = data<{ id: string }>(await run('application-submit', form, guest));
      await run('application-withdraw', { applicationId: id }, guest);
    }
    expect(code(await run('application-submit', form, guest))).toBe('TOO_MANY_APPLICATIONS');
    clock.advance(31 * 24 * 60 * 60 * 1000);
    expect(code(await run('application-submit', form, guest))).toBe('OK');
  });

  it('validates the class and the role', async () => {
    expect(code(await run('application-submit', { ...form, wowClass: 'tinker' }, guest))).toBe(
      'VALIDATION_ERROR',
    );
    expect(code(await run('application-submit', { ...form, role: 'social' }, guest))).toBe(
      'VALIDATION_ERROR',
    );
  });
});

describe('application-form-get and application-form-set', () => {
  const nights = {
    prompt: 'Which nights',
    kind: 'multi',
    options: ['Wed', 'Thu'],
    required: false,
  };
  const about = { id: 'about', prompt: 'Who are you?', kind: 'long' };
  const { about: _a, experience: _e, availability: _v, ...bare } = form;
  const questions = async () =>
    data<{ questions: ApplicationQuestion[] }>(await run('application-form-get', {}, guest))
      .questions;
  const save = (list: unknown[], caller = officer) =>
    run('application-form-set', { questions: list }, caller);
  const send = (answers: unknown[], caller = guest) =>
    run('application-submit', { ...bare, answers }, caller);

  const opened = async () =>
    data<{ revision: string; questions: ApplicationQuestion[] }>(
      await run('application-form-get', {}, guest),
    );

  it.each(['reword', 'require'])(
    'refuses an old application after a %s change before validating answers',
    async (change) => {
      const { revision, questions: list } = await opened();
      if (change === 'reword') list[0]!.prompt = 'Can you raid Sunday?';
      expect(
        code(
          await save(change === 'require' ? [...list, { prompt: 'When?', kind: 'short' }] : list),
        ),
      ).toBe('OK');
      expect(code(await run('application-submit', { ...form, revision }, guest))).toBe(
        'APPLICATION_FORM_CHANGED',
      );
      expect(harness.deps.applications.rows.size).toBe(0);
      expect(harness.effects).toEqual([]);
    },
  );

  it('keeps the first of two officer edits from the same revision', async () => {
    const { revision } = await opened();
    const edit = (prompt: string) =>
      run('application-form-set', { revision, questions: [{ ...about, prompt }] }, officer);
    expect(code(await edit('First'))).toBe('OK');
    expect(code(await edit('Second'))).toBe('APPLICATION_FORM_CHANGED');
    expect((await questions())[0]?.prompt).toBe('First');
  });

  it('starts with the default questions, and only officers change them', async () => {
    expect(await questions()).toEqual(DEFAULT_QUESTIONS);
    expect(code(await save([about], raider))).toBe('COMMAND_NOT_FOUND');
    expect(code(await save([about, nights]))).toBe('OK');
    const [first, second] = await questions();
    expect(first).toMatchObject({ id: 'about', prompt: 'Who are you?', required: true });
    expect(second).toMatchObject({ kind: 'multi', options: ['Wed', 'Thu'], required: false });
    expect(second!.id).not.toBe('about');
  });

  it('refuses a form that could not be answered or that lost its place', async () => {
    expect(code(await save([]))).toBe('VALIDATION_ERROR');
    expect(code(await save([{ ...nights, options: ['Wed'] }]))).toBe('OPTIONS_REQUIRED');
    expect(code(await save([{ ...nights, options: ['Wed', 'Wed'] }]))).toBe('DUPLICATE_OPTION');
    expect(code(await save([{ ...about, id: 'gone' }]))).toBe('QUESTION_NOT_FOUND');
    expect(code(await save([about, about]))).toBe('QUESTION_NOT_FOUND');
    expect(await questions()).toEqual(DEFAULT_QUESTIONS);
  });

  it('checks answers against the form, and keeps each question as it read then', async () => {
    await save([about, nights]);
    const id = (await questions())[1]!.id;
    const me = { questionId: 'about', values: ['A healer'] };
    expect(code(await send([]))).toBe('ANSWER_REQUIRED');
    expect(code(await send([{ questionId: 'about', values: ['  '] }]))).toBe('ANSWER_REQUIRED');
    expect(code(await send([me, { questionId: 'gone', values: ['x'] }]))).toBe(
      'APPLICATION_FORM_CHANGED',
    );
    expect(code(await send([me, { questionId: id, values: ['Mon'] }]))).toBe(
      'APPLICATION_FORM_CHANGED',
    );
    expect(code(await send([{ questionId: 'about', values: ['a', 'b'] }]))).toBe('ANSWER_INVALID');
    expect(harness.deps.applications.rows.size).toBe(0);
    expect(code(await send([me, { questionId: id, values: ['Wed', 'Thu'] }]))).toBe('OK');
    await save([{ ...about, prompt: 'Reworded' }]);
    expect([...harness.deps.applications.rows.values()][0]!.answers).toEqual([
      { questionId: 'about', prompt: 'Who are you?', values: ['A healer'] },
      { questionId: id, prompt: 'Which nights', values: ['Wed', 'Thu'] },
    ]);
  });

  it('holds a short answer to one line’s length', async () => {
    await save([{ ...about, kind: 'short' }]);
    expect(code(await send([{ questionId: 'about', values: ['x'.repeat(401)] }]))).toBe(
      'ANSWER_TOO_LONG',
    );
  });
});

describe('who may apply (#145)', () => {
  const MINUTE = 60_000;
  const web = (discordId: string) => makeCaller('public', { discordId, surface: 'web' });
  const applicant = (n: number) =>
    makeCaller('public', { discordId: `d-${n}`, surface: 'discord' });
  const check = async (caller: Caller) =>
    data<{ canApply: boolean; reason: string | null; suggestion: string | null }>(
      await run('application-check', {}, caller),
    );

  it('answers in order: sign in, raiding, in the server, open, too many', async () => {
    expect((await check(makeCaller('public'))).reason).toBe('sign-in');
    expect((await check(raider)).reason).toBe('already-raiding');
    harness.notInServer.add('d-web');
    expect((await check(web('d-web'))).reason).toBe('not-in-server');
    harness.notInServer.delete('d-web');
    expect(await check(web('d-web'))).toMatchObject({ canApply: true, reason: null });
    await run('application-submit', form, guest);
    expect((await check(guest)).reason).toBe('open');
  });

  it('asks website applicants to join the Discord first; /vintage apply is already there', async () => {
    harness.notInServer.add('d-web');
    const refused = await run('application-submit', form, web('d-web'));
    expect(code(refused)).toBe('JOIN_DISCORD_FIRST');
    expect(refused.error?.suggestion).toMatch(/join/i);
    // Someone using /vintage is in the server whatever the last sync said.
    harness.notInServer.add('d-kol');
    expect(code(await run('application-submit', form, guest))).toBe('OK');
  });

  it('holds new applications once the guild limit is reached, and says when to try again', async () => {
    await run('application-config-set', { limitCount: 3, limitWindowMinutes: 10 }, officer);
    for (let n = 0; n < 3; n++) {
      expect(code(await run('application-submit', form, applicant(n)))).toBe('OK');
      clock.advance(MINUTE);
    }
    // Three came in at 0, 1, and 2 minutes; at 3 minutes the first frees a slot at 10.
    const refused = await run('application-submit', form, applicant(3));
    expect(code(refused)).toBe('APPLICATIONS_BUSY');
    expect(refused.error).toMatchObject({
      message: 'The application limit has been reached',
      suggestion: 'Try again in 7 minutes',
      retryable: true,
    });
    expect(await check(applicant(4))).toMatchObject({
      reason: 'busy',
      suggestion: 'Try again in 7 minutes',
    });
    clock.advance(7 * MINUTE);
    expect(code(await run('application-submit', form, applicant(3)))).toBe('OK');
  });

  it('alerts the officers once per window, however many are held', async () => {
    await run('application-config-set', { limitCount: 2, limitWindowMinutes: 10 }, officer);
    await run('application-submit', form, applicant(0));
    await run('application-submit', form, applicant(1));
    for (let n = 2; n < 6; n++) await run('application-submit', form, applicant(n));
    expect(harness.limitAlerts).toEqual([NOW + 10 * MINUTE]);
    // A later window that fills up gets its own alert.
    clock.advance(30 * MINUTE);
    await run('application-submit', form, applicant(6));
    await run('application-submit', form, applicant(7));
    await run('application-submit', form, applicant(8));
    expect(harness.limitAlerts).toEqual([NOW + 10 * MINUTE, NOW + 40 * MINUTE]);
  });

  it('defaults to 10 per 30 minutes, which officers may change within bounds', async () => {
    const config = data<{ limitCount: number; limitWindowMinutes: number }>(
      await run('application-config-get', {}, officer),
    );
    expect(config).toMatchObject({ limitCount: 10, limitWindowMinutes: 30 });
    expect(code(await run('application-config-set', { limitCount: 0 }, officer))).toBe(
      'VALIDATION_ERROR',
    );
    expect(code(await run('application-config-set', { limitWindowMinutes: 1 }, officer))).toBe(
      'VALIDATION_ERROR',
    );
  });
});

describe('reading applications', () => {
  it('shows applicants their own status, officers everything, others nothing', async () => {
    const { id } = data<{ id: string }>(await run('application-submit', form, guest));
    expect(data<{ id: string }>(await run('application-get', {}, guest)).id).toBe(id);
    expect(data(await run('application-get', {}, stranger))).toBeNull();
    expect(code(await run('application-get', { applicationId: id }, stranger))).toBe(
      'APPLICATION_NOT_FOUND',
    );
    expect(
      data<Application>(await run('application-get', { applicationId: id }, officer)),
    ).toHaveProperty('answers');
    expect(code(await run('application-list', {}, raider))).toBe('COMMAND_NOT_FOUND');
    expect(
      data<Application[]>(await run('application-list', { statuses: ['new'] }, officer)),
    ).toHaveLength(1);
  });
});

describe('review and decline', () => {
  it('accepting with a reply schedules the reply, the post refresh, and onboarding', async () => {
    const { id } = data<{ id: string }>(await run('application-submit', form, guest));
    harness.effects.length = 0;
    const saved = data<AcceptedApplication>(
      await run(
        'application-review',
        { applicationId: id, status: 'accepted', reply: 'Welcome!' },
        officer,
      ),
    );
    expect(saved).toMatchObject({
      status: 'accepted',
      reply: 'Welcome!',
      reviewedBy: officer.memberId,
      giveRole: { rank: 'recruit', roleId: null },
    });
    expect(harness.effects.map((e) => e.effect)).toEqual(['replied', 'changed', 'accepted']);
    expect(
      code(await run('application-review', { applicationId: id, status: 'in-review' }, officer)),
    ).toBe('APPLICATION_CLOSED');
  });

  it('names the Discord role mapped to recruit, which an officer gives', async () => {
    harness = createMemoryApplicationsDeps('300000000000000005');
    const { id } = data<{ id: string }>(await run('application-submit', form, guest));
    const result = await run(
      'application-review',
      { applicationId: id, status: 'accepted' },
      officer,
    );
    expect(data<AcceptedApplication>(result).giveRole).toEqual({
      rank: 'recruit',
      roleId: '300000000000000005',
    });
    expect(result.reasoning).toMatch(/Give them the recruit role \(300000000000000005\)/);
  });

  it('declines only after a preview, and the applicant sees it', async () => {
    const { id } = data<{ id: string }>(await run('application-submit', form, guest));
    const { preview, result } = await previewAndConfirm(
      registry,
      {
        name: 'application-decline',
        input: { applicationId: id, reply: 'Full on healers' },
        caller: officer,
      },
      harness.deps,
    );
    expect(JSON.stringify(preview)).toMatch(/wouldDecline/);
    expect(code(result)).toBe('OK');
    expect(
      data<{ status: string; reply: string }>(await run('application-get', {}, guest)),
    ).toMatchObject({
      status: 'declined',
      reply: 'Full on healers',
    });
  });

  it('config: channel and onboarding, officer only', async () => {
    expect(code(await run('application-config-set', {}, officer))).toBe('NOTHING_TO_CHANGE');
    const saved = data<{ channelId: string }>(
      await run('application-config-set', { channelId: '400000000000000011' }, officer),
    );
    expect(saved.channelId).toBe('400000000000000011');
    expect(code(await run('application-config-set', { channelId: 'nope' }, officer))).toBe(
      'VALIDATION_ERROR',
    );
    expect(code(await run('application-config-get', {}, raider))).toBe('COMMAND_NOT_FOUND');
  });
});

describe('application-onboard', () => {
  const system = makeCaller('officer', { surface: 'system' });
  const runOnboard = async (dmOptOut = false) =>
    data<{ onboarded: boolean; applicationId: string | null }>(
      await run('application-onboard', { discordId: 'd-kol', dmOptOut }, system),
    );
  const accept = async () => {
    const { id } = data<{ id: string }>(await run('application-submit', form, guest));
    await run('application-review', { applicationId: id, status: 'accepted' }, officer);
    harness.effects.length = 0;
    return id;
  };

  it('schedules the onboarding DM once for an accepted application', async () => {
    const id = await accept();
    expect(await runOnboard()).toEqual({ onboarded: true, applicationId: id });
    expect(harness.effects).toEqual([{ effect: 'onboard', applicationId: id }]);
    expect(harness.deps.applications.rows.get(id)?.onboardedAt).toBe(NOW);
    expect(await runOnboard()).toEqual({ onboarded: false, applicationId: id });
    expect(harness.effects).toHaveLength(1);
  });

  it('marks an opted-out member onboarded without a DM, so none goes out later', async () => {
    const id = await accept();
    expect(await runOnboard(true)).toEqual({ onboarded: false, applicationId: id });
    expect(await runOnboard(false)).toEqual({ onboarded: false, applicationId: id });
    expect(harness.effects).toEqual([]);
  });

  it('never welcomes someone twice, even after a second accepted application', async () => {
    await accept();
    await runOnboard();
    const second = await accept();
    expect(await runOnboard()).toEqual({ onboarded: false, applicationId: second });
    expect(harness.effects).toEqual([]);
  });

  it('does nothing without an accepted application', async () => {
    await run('application-submit', form, guest);
    expect(await runOnboard()).toEqual({ onboarded: false, applicationId: null });
    expect(harness.effects.map((e) => e.effect)).toEqual(['submitted']);
  });

  it('is system only', async () => {
    expect(
      code(await run('application-onboard', { discordId: 'd-kol', dmOptOut: false }, officer)),
    ).toBe('COMMAND_NOT_FOUND');
  });
});

const sample = (overrides: Partial<Application> = {}): Application => ({
  id: 'app-1',
  guildId: 'g',
  discordId: 'd-kol',
  applicantName: 'Kol',
  characterName: 'Kol',
  wowClass: 'shaman',
  spec: 'restoration',
  role: 'raider',
  answers: [{ questionId: 'about', prompt: 'A few words about you', values: ['a'] }],
  status: 'new',
  labels: null,
  reply: null,
  reviewedBy: null,
  reviewedAt: null,
  postChannelId: null,
  postMessageId: null,
  onboardedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
});

describe('labels', () => {
  it('asks three questions over the application and the open needs', () => {
    const request = labelRequest(
      sample(),
      [
        { wowClass: 'shaman', specs: 'restoration', need: 'high' },
        { wowClass: 'rogue', specs: 'any', need: 'closed' },
      ],
      'g',
    );
    expect(request.input).toContain('Open recruiting needs: shaman (restoration, high).');
    expect(request.input).toContain('Character: Kol, restoration shaman');
    expect(request.questions.map((q) => q.name)).toEqual(['role', 'complete', 'fit']);
  });

  it('reads confident answers and leaves the rest unsure', async () => {
    const sure = createFakeDecisions({
      role: { choice: 'raider', confidence: 0.95 },
      complete: { predicate: 0.9 },
      fit: { score: 2.7, confidence: 0.8 },
    });
    expect(await labelApplication(sure, sample(), [], NOW)).toEqual({
      role: 'raider',
      complete: true,
      fit: 3,
      labeledAt: NOW,
    });
    const unsure = createFakeDecisions({
      role: { choice: 'social', confidence: 0.5 },
      complete: { predicate: 0.5 },
      fit: { score: 1, confidence: 0.3 },
    });
    expect(await labelApplication(unsure, sample(), [], NOW)).toEqual({
      role: null,
      complete: null,
      fit: null,
      labeledAt: NOW,
    });
    expect(
      readLabels(
        await createFakeDecisions({ complete: { predicate: 0.1 } }).ask(
          labelRequest(sample(), [], 'g'),
        ),
        NOW,
      ).complete,
    ).toBe(false);
    const failing = createFakeDecisions();
    failing.failNext();
    expect(await labelApplication(failing, sample(), [], NOW)).toBeNull();
    expect(await labelApplication(null, sample(), [], NOW)).toBeNull();
  });
});

describe('Discord rendering', () => {
  it('keeps a colon in the character name out of the spec, and both short answers whole', () => {
    const roundTrip = (characterName: string, spec: string) =>
      parseApplicationCustomId(
        applyFormCustomId({ wowClass: 'shaman', role: 'raider', characterName, spec }) ?? '',
      );
    expect(roundTrip('Kol:foo', 'restoration')).toMatchObject({
      form: { characterName: 'Kol foo', spec: 'restoration' },
    });
    const longest = `${'A'.repeat(12)} ${'B'.repeat(12)}`;
    expect(roundTrip(longest, 's'.repeat(40))).toMatchObject({
      form: { characterName: longest, spec: 's'.repeat(40) },
    });
  });

  it('fits the revision alongside the longest name and spec without truncation', () => {
    const form = {
      wowClass: 'demonhunter',
      role: 'raider',
      characterName: 'A'.repeat(25),
      spec: 's'.repeat(40),
      revision: 'r'.repeat(16),
    } as const;
    const id = applyFormCustomId(form);
    expect(id?.length).toBeLessThanOrEqual(100);
    expect(parseApplicationCustomId(id ?? '')).toEqual({ action: 'form', form });
  });

  it('gives no apply form id when the answers could not be read back', () => {
    const id = (characterName: string, spec: string) =>
      applyFormCustomId({ wowClass: 'shaman', role: 'raider', characterName, spec });
    expect(id('Kol', ':::')).toBeNull();
    expect(id(':::', 'restoration')).toBeNull();
    // 100 characters fit; one more would cost the spec its end.
    expect(id('A'.repeat(75), 'restoration')).toHaveLength(100);
    expect(id('A'.repeat(76), 'restoration')).toBeNull();
  });

  it('takes a first and last name in the recruiting post’s form', () => {
    const { data } = applyFullModal('raider', DEFAULT_QUESTIONS) as {
      data: { components: { component: { custom_id: string; max_length?: number } }[] };
    };
    const inputs = data.components.map((field) => field.component);
    expect(inputs.find((i) => i.custom_id === 'character')?.max_length).toBe(25);
  });

  it('keeps the longest possible form inside an embed’s 6000 characters', () => {
    const [post] = renderApplicationPost(
      sample({
        applicantName: 'n'.repeat(64),
        reply: 'r'.repeat(1500),
        answers: Array.from({ length: 10 }, (_, i) => ({
          questionId: `q${i}`,
          prompt: 'p'.repeat(45),
          values: ['v'.repeat(1000)],
        })),
      }),
    ).embeds!;
    const size =
      post!.title!.length +
      post!.footer!.text.length +
      post!.fields!.reduce((n, f) => n + f.name.length + f.value.length, 0);
    expect(post!.fields!.length).toBeGreaterThanOrEqual(14);
    expect(size).toBeLessThanOrEqual(6000);
  });

  it('round-trips custom ids, including the apply form', () => {
    const id = applyFormCustomId({
      wowClass: 'shaman',
      role: 'flex-raider',
      characterName: 'Kol',
      spec: 'Resto: heals',
    });
    expect(id?.length).toBeLessThanOrEqual(100);
    expect(parseApplicationCustomId(id ?? '')).toEqual({
      action: 'form',
      form: { wowClass: 'shaman', role: 'flex-raider', characterName: 'Kol', spec: 'Resto  heals' },
    });
    expect(parseApplicationCustomId(applicationCustomId('nn', 'app-9'))).toEqual({
      action: 'nn',
      applicationId: 'app-9',
    });
    expect(parseApplicationCustomId(applyStartCustomId('start', 'flex-raider'))).toEqual({
      action: 'start',
      role: 'flex-raider',
    });
    expect(parseApplicationCustomId(applyStartCustomId('open', 'raider'))).toEqual({
      action: 'open',
      role: 'raider',
    });
    expect(parseApplicationCustomId('app:start:7')).toBeNull();
    expect(parseApplicationCustomId('poll:v:1')).toBeNull();
    expect(parseApplicationCustomId('app:zz:1')).toBeNull();
  });

  it('shows labels and buttons while open, and only the outcome once closed', () => {
    const open = renderApplicationPost(
      sample({ labels: { role: 'raider', complete: true, fit: 3, labeledAt: NOW } }),
    );
    expect(JSON.stringify(open.embeds)).toMatch(/Reads as raider · complete · fit strong/);
    expect(open.components).toHaveLength(1);
    expect(JSON.stringify(open.components)).toMatch(/"Accept".*"Ask more".*"Decline"/);
    const closed = renderApplicationPost(sample({ status: 'accepted', reply: 'Welcome' }));
    expect(closed.components).toEqual([]);
    expect(JSON.stringify(closed.embeds)).toMatch(/Accepted · application app-1/);
    expect(labelsLine(null)).toMatch(/Not labeled/);
  });

  it('names the class as the game writes it, retail two-word classes too (#518)', () => {
    const forever = JSON.stringify(renderApplicationPost(sample()).embeds);
    expect(forever).toContain('Kol · Restoration Shaman');
    const retail = JSON.stringify(
      renderApplicationPost(sample({ wowClass: 'deathknight', spec: 'blood' })).embeds,
    );
    expect(retail).toContain('Kol · Blood Death Knight');
    const post = JSON.stringify(
      renderRecruitingPost(
        'Mythic progression.',
        [
          { wowClass: 'demonhunter', role: 'melee', specs: '', need: 'high' },
          { wowClass: 'priest', specs: 'holy', need: 'high' },
        ],
        null,
      ),
    );
    expect(post).toContain('**Demon Hunter** · Melee');
    expect(post).toContain('**Priest**');
  });

  it('reads the class out of "spec and class", in either order', () => {
    expect(parseClassSpec('Restoration Shaman')).toEqual({
      wowClass: 'shaman',
      spec: 'Restoration',
    });
    expect(parseClassSpec('  warrior   fury prot ')).toEqual({
      wowClass: 'warrior',
      spec: 'fury prot',
    });
    expect(parseClassSpec('Holy')).toBeNull();
    // Retail's two-word classes, tried before single words so a demon hunter isn't a hunter.
    expect(parseClassSpec('Havoc Demon Hunter')).toEqual({
      wowClass: 'demonhunter',
      spec: 'Havoc',
    });
    expect(parseClassSpec('blood death knight')).toEqual({
      wowClass: 'deathknight',
      spec: 'blood',
    });
    expect(parseClassSpec('Demon Hunter')).toBeNull();
    expect(parseClassSpec('Survival Hunter')).toEqual({ wowClass: 'hunter', spec: 'Survival' });
    expect(parseClassSpec('Priest')).toBeNull();
  });

  it('tells the accepting officer which role to give, without pinging', () => {
    const app = sample({ status: 'accepted' });
    const mapped = renderAcceptReply(app, { rank: 'recruit', roleId: '300000000000000005' });
    expect(mapped.content).toContain('Give them <@&300000000000000005> in Discord');
    expect(mapped.allowed_mentions).toEqual({ parse: [] });
    expect(renderAcceptReply(app, { rank: 'recruit', roleId: null }).content).toMatch(
      /No Discord role is mapped to recruit yet/,
    );
  });

  it('fills the site into the onboarding note', () => {
    expect(renderOnboardingDm('Sign in at {site}.', 'https://vintageguild.gg/').content).toBe(
      'Sign in at https://vintageguild.gg.',
    );
    expect(renderOnboardingDm('Sign in at {site}.', null).content).toBe(
      'Sign in at the Vintage website.',
    );
  });
});

describe('the recruiting post', () => {
  const needs = [{ wowClass: 'priest' as const, specs: 'holy', need: 'high' as const }];
  const text = (siteUrl: string | null) =>
    JSON.stringify(renderRecruitingPost('Two healers for the twenties.', needs, siteUrl));

  it('points to the website apply page when the site is known', () => {
    expect(text('https://vintageguild.gg/')).toContain('https://vintageguild.gg/apply');
    expect(text('https://vintageguild.gg//')).toContain('https://vintageguild.gg/apply');
    expect(text('https://vintageguild.gg')).toContain('https://vintageguild.gg/apply');
  });

  it('has Apply buttons for raiders and flex raiders', () => {
    const post = renderRecruitingPost('Two healers.', needs, null);
    const ids = JSON.stringify(post.components);
    expect(ids).toContain(applyStartCustomId('start', 'raider'));
    expect(ids).toContain(applyStartCustomId('start', 'flex-raider'));
  });

  it('points only to Discord without a site', () => {
    expect(text(null)).not.toContain('https://');
    expect(text(null)).not.toContain('on the site');
  });

  it('names each open line’s role and demand, and leaves out closed lines', () => {
    const post = JSON.stringify(
      renderRecruitingPost(
        'Tanks.',
        [
          { wowClass: 'druid', role: 'tank', specs: 'feral', need: 'high' },
          { wowClass: 'mage', role: 'any', specs: 'any', need: 'low' },
          { wowClass: 'rogue', role: 'melee', specs: 'any', need: 'closed' },
        ],
        null,
      ),
    );
    expect(post).toContain('**Druid** · Tank · feral · high need');
    expect(post).toContain('**Mage** · low need');
    expect(post).not.toContain('Rogue');
  });
});
