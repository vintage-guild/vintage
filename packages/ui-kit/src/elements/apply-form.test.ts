import type { CommandResult } from '@vintage/guild-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CommandClient, setCommandClient } from '../client';
import { cleanup, mount, settle, shadowText } from '../test-helpers';
import type { ApplyQuestion, OwnApplication, VintageApplyForm } from './apply-form';
import './apply-form';

const QUESTIONS: ApplyQuestion[] = [
  { id: 'about', prompt: 'About you', hint: null, kind: 'long', required: true, options: [] },
  {
    id: 'nights',
    prompt: 'Which nights',
    hint: 'Server time',
    kind: 'multi',
    required: false,
    options: ['Wed', 'Thu'],
  },
  {
    id: 'loot',
    prompt: 'Loot council OK?',
    hint: null,
    kind: 'single',
    required: true,
    options: ['Yes', 'No'],
  },
];

let restore: CommandClient | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
  cleanup();
});

function useClient(answer: (name: string, input: unknown) => CommandResult) {
  const calls: { name: string; input: unknown }[] = [];
  const client: CommandClient = {
    read: vi.fn(),
    run: vi.fn(async (name: string, input?: unknown) => {
      calls.push({ name, input });
      return answer(name, input);
    }) as CommandClient['run'],
  };
  restore = setCommandClient(client);
  return calls;
}

const mine = (status: OwnApplication['status'], reply: string | null = null): OwnApplication => ({
  id: 'app-1',
  characterName: 'Kol',
  wowClass: 'shaman',
  spec: 'restoration',
  role: 'raider',
  status,
  reply,
});

async function form(application: OwnApplication | null = null) {
  const el = await mount<VintageApplyForm>(
    '<vintage-apply-form applicant-name="Kol"></vintage-apply-form>',
  );
  el.application = application;
  await settle();
  return el;
}

describe('vintage-apply-form', () => {
  it('sends the application with the applicant name, then shows its status', async () => {
    const calls = useClient(() => ({ success: true, data: mine('new') }));
    const el = await form();
    expect(el.shadowRoot?.querySelector('#name')?.getAttribute('maxlength')).toBe('25');
    el.set('characterName', ' Kol ');
    el.set('wowClass', 'shaman');
    el.set('spec', 'restoration');
    el.questions = QUESTIONS;
    el.answer('about', [' Healer. ']);
    el.pick(QUESTIONS[1]!, 'Thu', true);
    el.pick(QUESTIONS[1]!, 'Wed', true);
    el.answer('gone', ['a question taken off the form']);
    await el.send();
    expect(calls[0]).toEqual({
      name: 'application-submit',
      input: {
        characterName: 'Kol',
        wowClass: 'shaman',
        spec: 'restoration',
        role: 'raider',
        answers: [
          { questionId: 'about', values: ['Healer.'] },
          { questionId: 'nights', values: ['Wed', 'Thu'] },
        ],
        applicantName: 'Kol',
      },
    });
    await settle();
    expect(shadowText(el)).toContain('The officers have it and will answer in Discord.');
    expect(el.shadowRoot?.querySelector('form')).toBeNull();
  });

  it('shows the officers reply and lets them withdraw while open', async () => {
    const calls = useClient(() => ({ success: true, data: mine('withdrawn') }));
    const el = await form(mine('in-review', 'Can you do Sundays?'));
    expect(shadowText(el)).toContain('Can you do Sundays?');
    await el.withdraw();
    expect(calls[0]).toEqual({ name: 'application-withdraw', input: { applicationId: 'app-1' } });
    await settle();
    expect(shadowText(el)).toContain('You withdrew it.');
    expect(el.shadowRoot?.querySelector('form')).not.toBeNull(); // closed: may apply again
  });

  it('draws each question by its type and collects what is typed and picked', async () => {
    useClient(() => ({ success: true, data: mine('new') }));
    const el = await form();
    el.questions = QUESTIONS;
    await settle();
    const root = el.shadowRoot!;
    const text = shadowText(el);
    expect(text).toContain('Which nights (optional)');
    expect(text).toContain('Server time');
    const about = root.querySelector<HTMLTextAreaElement>('#q-about')!;
    expect(about.required).toBe(true);
    about.value = 'Healer';
    about.dispatchEvent(new Event('input'));
    const boxes = [...root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes.map((b) => b.value)).toEqual(['Wed', 'Thu']);
    boxes[0]!.click();
    const radios = [...root.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    radios[0]!.click();
    radios[1]!.click();
    expect(el.answers).toEqual({ about: ['Healer'], nights: ['Wed'], loot: ['No'] });
  });

  it('asks the page for the new questions when they changed, keeping what is typed', async () => {
    useClient(() => ({
      success: false,
      error: { code: 'APPLICATION_FORM_CHANGED', message: 'changed', retryable: false },
    }));
    const el = await form();
    const changed = vi.fn();
    el.addEventListener('form-changed', changed);
    el.answer('about', ['Healer']);
    await el.send();
    expect(changed).toHaveBeenCalledOnce();
    expect(el.text('about')).toBe('Healer');
  });

  it('keeps unchanged answers, flags reworded answers and drops removed choices on reload', async () => {
    const calls = useClient(() => ({
      success: false,
      error: { code: 'APPLICATION_FORM_CHANGED', message: 'changed', retryable: false },
    }));
    const el = await form();
    el.questions = QUESTIONS;
    el.revision = 'old';
    el.answer('about', ['Healer']);
    el.answer('nights', ['Wed', 'Thu']);
    el.answer('loot', ['Yes']);
    await el.send();
    expect(calls[0]?.input).toMatchObject({ revision: 'old' });
    el.questions = [
      QUESTIONS[0]!,
      { ...QUESTIONS[1]!, hint: 'Local time', options: ['Wed', 'Fri'] },
      { ...QUESTIONS[2]!, prompt: 'Sunday?' },
    ];
    await settle();
    expect(el.answers).toEqual({ about: ['Healer'], nights: ['Wed'], loot: ['Yes'] });
    expect(shadowText(el)).toContain('Which nights (optional) (check your answer)');
    expect(shadowText(el)).toContain('Sunday? (check your answer)');
    expect(shadowText(el)).toContain(
      'The questions changed while you were writing. Check your answers and send again.',
    );
  });

  it('says why a submit was refused', async () => {
    useClient(() => ({
      success: false,
      error: {
        code: 'APPLICATION_OPEN',
        message: 'Your application is still with the officers',
        retryable: false,
      },
    }));
    const el = await form();
    await el.send();
    expect(el.statusKind).toBe('error');
    expect(el.statusText).toMatch(/still with the officers/);
  });
});
