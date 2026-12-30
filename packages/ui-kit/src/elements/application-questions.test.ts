import type { CommandResult } from '@vintage/guild-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CommandClient, setCommandClient } from '../client';
import { cleanup, mount, settle, shadowText } from '../test-helpers';
import type { VintageApplicationQuestions } from './application-questions';
import type { ApplyQuestion } from './apply-form';
import './application-questions';

let restore: CommandClient | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
  cleanup();
});

const question = (id: string): ApplyQuestion => ({
  id,
  prompt: `Prompt ${id}`,
  hint: null,
  kind: 'long',
  required: true,
  options: [],
});

function useClient(answer: CommandResult = { success: true, data: {} }) {
  const run = vi.fn(async (_name: string, _input?: unknown) => answer);
  restore = setCommandClient({ read: vi.fn(), run } as unknown as CommandClient);
  return run;
}

async function editor(ids = ['a', 'b']) {
  const el = await mount<VintageApplicationQuestions>(
    '<vintage-application-questions></vintage-application-questions>',
  );
  el.questions = ids.map(question);
  await settle();
  return { el, root: el.shadowRoot! };
}

const change = (el: Element | null, value: string, type = 'input') => {
  (el as HTMLInputElement).value = value;
  el!.dispatchEvent(new Event(type));
};

describe('vintage-application-questions', () => {
  it('sends the opened revision and keeps unsaved wording on conflict', async () => {
    const run = useClient({
      success: false,
      error: { code: 'APPLICATION_FORM_CHANGED', message: 'changed', retryable: false },
    });
    const { el, root } = await editor();
    el.revision = 'old';
    change(root.querySelector('.prompt'), 'My draft');
    await el.save();
    await settle();
    expect(run.mock.calls[0]?.[1]).toMatchObject({ revision: 'old' });
    expect(shadowText(el)).toContain('Someone else changed the questions');
    expect(root.querySelector<HTMLInputElement>('.prompt')?.value).toBe('My draft');
    expect(el.dirty).toBe(true);
  });

  it('edits wording, type, and options, and saves the whole list', async () => {
    const run = useClient();
    const { el, root } = await editor();
    expect(root.querySelector<HTMLButtonElement>('.primary')!.disabled).toBe(true);
    change(root.querySelector('.prompt'), ' Which nights? ');
    expect(root.querySelector('.options')).toBeNull();
    change(root.querySelector('.kind'), 'multi', 'change');
    await settle();
    change(root.querySelector('.options'), 'Wed\n\n Thu \n');
    root.querySelector<HTMLInputElement>('.required')!.click();
    const saved = vi.fn();
    el.addEventListener('questions-changed', saved);
    await el.save();
    expect(run).toHaveBeenCalledWith('application-form-set', {
      questions: [
        {
          id: 'a',
          prompt: 'Which nights?',
          hint: null,
          kind: 'multi',
          required: false,
          options: ['Wed', 'Thu'],
        },
        { ...question('b') },
      ],
    });
    expect(saved).toHaveBeenCalledOnce();
    expect(el.dirty).toBe(false);
  });

  it('adds, moves, removes, and undoes', async () => {
    const run = useClient();
    const { el, root } = await editor();
    root.querySelector<HTMLButtonElement>('.add')!.click();
    await settle();
    change(root.querySelectorAll('.prompt')[2]!, 'New');
    root.querySelectorAll<HTMLButtonElement>('.up')[2]!.click();
    await settle();
    root.querySelectorAll<HTMLButtonElement>('.remove')[0]!.click();
    await settle();
    await el.save();
    const sent = (run.mock.calls[0]![1] as { questions: ApplyQuestion[] }).questions;
    expect(sent.map((q) => [q.id, q.prompt])).toEqual([
      [undefined, 'New'],
      ['b', 'Prompt b'],
    ]);
    el.reset();
    expect(el.rows.map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('says Discord sends people to the website past three questions', async () => {
    const { el, root } = await editor(['a', 'b', 'c']);
    expect(root.querySelector('[part="discord-note"]')).toBeNull();
    el.add();
    await settle();
    expect(shadowText(el)).toContain('Discord fits 3 questions.');
  });

  it('keeps the edits when a save is refused', async () => {
    useClient({
      success: false,
      error: { code: 'OPTIONS_REQUIRED', message: 'needs at least two options', retryable: false },
    });
    const { el, root } = await editor();
    change(root.querySelector('.prompt'), 'Edited');
    await el.save();
    expect(el.statusText).toContain('needs at least two options');
    expect(el.dirty).toBe(true);
    expect(el.rows[0]!.prompt).toBe('Edited');
  });
});
