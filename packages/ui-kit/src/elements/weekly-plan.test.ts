import type { CommandResult } from '@vintage/guild-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CommandClient, setCommandClient } from '../client';
import { cleanup, mount, settle, shadowText } from '../test-helpers';
import { PLAN_TEXT_MAX, type VintageWeeklyPlan, type WeeklyPlanPreview } from './weekly-plan';
import './weekly-plan';

let restore: CommandClient | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
  cleanup();
});

function useClient(
  run: (name: string, input: unknown) => CommandResult = () => ({ success: true }),
) {
  const client: CommandClient = {
    read: vi.fn(),
    run: vi.fn(async (name: string, input?: unknown) => run(name, input)) as CommandClient['run'],
  };
  restore = setCommandClient(client);
  return client;
}

/** Wednesday Dec 16 2026, 18:00 in New York. */
const POSTS_AT = Date.UTC(2026, 11, 16, 23);
const DAY = 86_400_000;

const preview = (over: Partial<WeeklyPlanPreview> = {}): WeeklyPlanPreview => ({
  week: '2026-12-16',
  postsAt: POSTS_AT,
  endsAt: POSTS_AT + 7 * DAY,
  planPost: true,
  channelId: '111111111111111111',
  posted: null,
  plan: { text: 'Kara Thursday, ZA Monday.', updatedAt: POSTS_AT - DAY },
  raids: [
    {
      eventId: 'r1',
      name: 'Raid night',
      startsAt: POSTS_AT + DAY + 3_600_000,
      out: ['Aeryn', 'Bram'],
    },
    { eventId: 'r2', name: 'Second night', startsAt: POSTS_AT + 5 * DAY, out: [] },
  ],
  ...over,
});

async function plan(opts: { edit?: boolean; preview?: WeeklyPlanPreview | null } = {}) {
  const el = await mount<VintageWeeklyPlan>(
    `<vintage-weekly-plan time-zone="America/New_York" ${opts.edit === false ? '' : 'can-edit'}></vintage-weekly-plan>`,
  );
  el.preview = opts.preview === undefined ? preview() : opts.preview;
  await settle();
  return el;
}

const $ = <T extends Element = HTMLElement>(el: Element, s: string) =>
  el.shadowRoot?.querySelector(s) as T;
const $$ = (el: Element, s: string) => [...(el.shadowRoot?.querySelectorAll(s) ?? [])];
const text = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
const button = (el: Element, label: string) =>
  $$(el, 'button').find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const typeInto = (box: HTMLTextAreaElement, value: string) => {
  box.value = value;
  box.dispatchEvent(new Event('input'));
};

describe('vintage-weekly-plan', () => {
  it('names the week and when its post goes out, then each raid with who’s out', async () => {
    const el = await plan();
    expect(text($(el, '#h-plan'))).toBe('Weekly plan');
    expect(text($(el, '.meta'))).toBe(
      'The week of Wednesday, December 16. The post goes out Wed, Dec 16, 6:00 PM EST.',
    );
    expect($<HTMLTextAreaElement>(el, '#plan-text').value).toBe('Kara Thursday, ZA Monday.');
    const raids = $$(el, '.raids .raid').map(text);
    expect(raids[0]).toContain('Raid night');
    expect(raids[0]).toContain('Out: Aeryn, Bram');
    expect(raids[1]).toContain('Second night');
    expect(raids[1]).toContain('No one’s out');
  });

  it('says whether the post is up, and why it won’t go out', async () => {
    const el = await plan({
      preview: preview({ posted: { channelId: '111111111111111111', messageId: 'm1' } }),
    });
    expect(text($(el, '.post'))).toBe(
      'The post is up in Discord. Saving the plan edits it to match.',
    );
    expect($(el, '.post').classList.contains('up')).toBe(true);
    el.preview = preview({ planPost: false });
    await settle();
    expect(text($(el, '.post'))).toBe(
      'The weekly plan post is off. Officers turn it on in the settings above.',
    );
    el.preview = preview({ channelId: null });
    await settle();
    expect(text($(el, '.post'))).toContain('There’s no channel to post it in');
    el.preview = preview({ postsAt: Date.now() + DAY });
    await settle();
    expect(text($(el, '.post'))).toMatch(/^It goes up /);
    el.preview = preview({ postsAt: Date.now() - 60_000 });
    await settle();
    expect(text($(el, '.post'))).toBe('It isn’t up yet. Vintage posts it on its next check.');
  });

  it('says when no guild raids are left in the week', async () => {
    const el = await plan({ preview: preview({ raids: [] }) });
    expect(shadowText(el)).toContain('No guild raids left in this week yet.');
  });

  it('saves the plan for the week shown, by its date, and asks the page to read again', async () => {
    const client = useClient();
    const el = await plan();
    const changed = vi.fn();
    el.addEventListener('plan-changed', changed);
    expect(button(el, 'Save plan')?.disabled).toBe(true);
    typeInto($(el, '#plan-text'), '  Kara Thursday. Bring resist gear.  ');
    await settle();
    button(el, 'Save plan')?.click();
    await vi.waitFor(() => expect(changed).toHaveBeenCalled());
    expect(client.run).toHaveBeenCalledWith('coordinator-plan-set', {
      text: 'Kara Thursday. Bring resist gear.',
      week: '2026-12-16',
    });
    expect(text($(el, '.status'))).toBe('Plan saved for the week of Wednesday, December 16.');
    expect(el.dirty).toBe(false);
  });

  it('clears the plan when the box is emptied, and says a live post updates', async () => {
    const client = useClient();
    const el = await plan({
      preview: preview({ posted: { channelId: '111111111111111111', messageId: 'm1' } }),
    });
    typeInto($(el, '#plan-text'), '   ');
    await el.save();
    await settle();
    expect(client.run).toHaveBeenCalledWith('coordinator-plan-set', {
      text: null,
      week: '2026-12-16',
    });
    expect(text($(el, '.status'))).toBe(
      'Plan cleared for the week of Wednesday, December 16. The post in Discord is edited to match.',
    );
  });

  it('counts the characters left and stops the box at the limit', async () => {
    const el = await plan();
    const box = $<HTMLTextAreaElement>(el, '#plan-text');
    expect(box.maxLength).toBe(PLAN_TEXT_MAX);
    typeInto(box, 'x'.repeat(1990));
    await settle();
    expect(text($(el, '.editor small'))).toMatch(/^10 characters left\./);
  });

  it('saves nothing when the plan didn’t change', async () => {
    const client = useClient();
    const el = await plan();
    typeInto($(el, '#plan-text'), 'Kara Thursday, ZA Monday. ');
    expect((await el.save()).success).toBe(false);
    expect(client.run).not.toHaveBeenCalled();
  });

  it('shows a server refusal and keeps the edit', async () => {
    useClient(() => ({
      success: false,
      error: {
        code: 'WEEK_PASSED',
        message: 'The week of Dec 16 is over',
        suggestion: 'Give week: this or next, or a date from this week on',
      },
    }));
    const el = await plan();
    typeInto($(el, '#plan-text'), 'Late plan');
    await el.save();
    await settle();
    expect(text($(el, '.status'))).toBe(
      'The week of Dec 16 is over. Give week: this or next, or a date from this week on.',
    );
    expect(el.dirty).toBe(true);
    expect($<HTMLTextAreaElement>(el, '#plan-text').value).toBe('Late plan');
  });

  it('keeps an officer’s unsaved plan when the page reads the week again', async () => {
    const el = await plan();
    typeInto($(el, '#plan-text'), 'Half written');
    el.preview = preview({ raids: [] });
    await settle();
    expect($<HTMLTextAreaElement>(el, '#plan-text').value).toBe('Half written');
    button(el, 'Undo changes')?.click();
    await settle();
    expect($<HTMLTextAreaElement>(el, '#plan-text').value).toBe('Kara Thursday, ZA Monday.');
  });

  it('switches to next week, but not over unsaved changes', async () => {
    const el = await plan();
    const picked = vi.fn();
    el.addEventListener('plan-week-changed', (e) => picked((e as CustomEvent).detail));
    expect(button(el, 'This week')?.getAttribute('aria-pressed')).toBe('true');
    typeInto($(el, '#plan-text'), 'Unsaved');
    await settle();
    expect(button(el, 'Next week')?.disabled).toBe(true);
    expect(shadowText(el)).toContain('Save or undo your changes to switch weeks.');
    el.pick('next');
    expect(picked).not.toHaveBeenCalled();
    el.reset();
    await settle();
    button(el, 'Next week')?.click();
    await settle();
    expect(picked).toHaveBeenCalledWith('next');
    expect(button(el, 'Next week')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('shows a raid leader the plan without the editor', async () => {
    const client = useClient();
    const el = await plan({ edit: false });
    expect($(el, '#plan-text')).toBeNull();
    expect(button(el, 'Save plan')).toBeUndefined();
    expect(text($(el, '.plan-text'))).toBe('Kara Thursday, ZA Monday.');
    expect(shadowText(el)).toContain('Officers write the plan.');
    expect((await el.save()).success).toBe(false);
    expect(client.run).not.toHaveBeenCalled();
    el.preview = preview({ plan: null });
    await settle();
    expect(shadowText(el)).toContain('No plan from the officers yet.');
    // Who's out still shows.
    expect($$(el, '.raids .raid')).toHaveLength(2);
  });

  it('says it is reading, or why it couldn’t', async () => {
    const el = await plan({ preview: null });
    el.loading = true;
    await settle();
    expect(shadowText(el)).toContain('Reading the week…');
    el.loading = false;
    el.error = 'Couldn’t read the week’s plan: Unknown command.';
    await settle();
    expect(text($(el, '.error'))).toBe('Couldn’t read the week’s plan: Unknown command.');
  });
});
