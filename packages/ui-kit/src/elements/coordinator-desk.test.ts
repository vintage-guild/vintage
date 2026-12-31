import type { CommandResult } from '@vintage/guild-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CommandClient, setCommandClient } from '../client';
import { ruleLead, ruleWords, summarizeRules } from '../labels';
import { cleanup, mount, settle, shadowText } from '../test-helpers';
import {
  type CoordinatorDeskConfig,
  RUN_REREAD_MS,
  type VintageCoordinatorDesk,
} from './coordinator-desk';
import './coordinator-desk';

let restore: CommandClient | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
  vi.useRealTimers();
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

const SIGNUPS = '111111111111111111';
const OPS = '222222222222222222';

const config = (over: Partial<CoordinatorDeskConfig> = {}): CoordinatorDeskConfig => ({
  signupChannelId: SIGNUPS,
  opsChannelId: OPS,
  expectedRanks: ['officer', 'raid-leader', 'raider', 'flex-raider'],
  dmReminders: true,
  paused: false,
  ...over,
});

async function desk(
  opts: { act?: boolean; configure?: boolean; config?: CoordinatorDeskConfig } = {},
) {
  const flags = [
    opts.act === false ? '' : 'can-act',
    opts.configure === false ? '' : 'can-configure',
  ];
  const el = await mount<VintageCoordinatorDesk>(
    `<vintage-coordinator-desk time-zone="America/New_York" ${flags.join(' ')}></vintage-coordinator-desk>`,
  );
  el.config = opts.config ?? config();
  el.entries = [
    {
      id: 'a1',
      eventId: 'r1',
      raidName: 'Raid night',
      rule: 'post',
      status: 'sent',
      detail: null,
      at: Date.UTC(2026, 9, 28, 16),
    },
    {
      id: 'a2',
      eventId: 'r1',
      raidName: 'Raid night',
      rule: 'remind-72h',
      status: 'skipped',
      detail: 'Everyone expected has answered',
      at: Date.UTC(2026, 10, 2, 1),
    },
  ];
  await settle();
  return el;
}

const $ = <T extends Element = HTMLElement>(el: Element, s: string) =>
  el.shadowRoot?.querySelector(s) as T;
const $$ = (el: Element, s: string) => [...(el.shadowRoot?.querySelectorAll(s) ?? [])];
const text = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
const button = (el: Element, label: string) =>
  $$(el, 'button').find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const typeInto = (input: HTMLInputElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new Event('input'));
};

describe('rule words', () => {
  it('words every rule the coordinator logs, with the lead time where it has one', () => {
    expect(ruleWords('import-string')).toBe('Sent officers the addon import string');
    expect(ruleWords('promoted-s1-123')).toBe('Told the next in line a spot opened');
    expect(ruleWords('mystery-rule')).toBe('Mystery Rule');
    expect(ruleLead('remind-72h')).toBe('72 hours before');
    expect(ruleLead('dm-1h')).toBe('1 hour before');
    // A rescheduled raid's rules carry its new start time.
    expect(ruleLead('remind-24h@1793833200000')).toBe('24 hours before');
    expect(ruleWords('lock@1793833200000')).toBe('Locked the roster');
    expect(ruleLead('lock')).toBe('');
    expect(ruleWords('final-roster', 'todo')).toBe('Post the final roster');
    expect(ruleWords('tentative-check')).toBe('Asked Tentative signups if they can make it');
    expect(ruleWords('tentative-answer')).toBe('Got an answer to the Tentative check');
    expect(ruleWords('test-dm')).toBe('Sent a test reminder DM');
    expect(ruleWords('test-tentative-check')).toBe('Sent a test Tentative check');
  });

  it('summarizes a raid’s sends by kind, with lead times and per-member counts', () => {
    expect(summarizeRules(['post', 'remind-72h', 'remind-24h', 'dm-24h', 'dm-24h', 'dm-24h'])).toBe(
      'Posted the signups, Reminded the people who haven’t answered (72 and 24 hours before), Sent reminder DMs ×3 (24 hours before)',
    );
    expect(summarizeRules(['lock'], 'todo')).toBe('Lock the roster');
  });
});

describe('vintage-coordinator-desk', () => {
  it('says Vintage is running, then shows the settings and the log after them', async () => {
    const el = await desk();
    expect(text($(el, '#h-state'))).toBe('Vintage is running');
    expect(text($(el, '.state .meta'))).toBe(
      'It checks every few minutes. Each raid’s progress is on the Calendar tab.',
    );
    expect($$(el, 'h2').map(text)).toEqual(['Vintage is running', 'Settings', 'Vintage’s log']);
    // The page's weekly plan goes between the settings and the log.
    expect($(el, 'slot[name="plan"]').previousElementSibling?.matches('.settings')).toBe(true);
    expect($(el, '.raid')).toBeNull();
  });

  it('logs newest first with the reason and a flag for anything not sent', async () => {
    const el = await desk();
    const lines = $$(el, '.log .entry').map(text);
    expect(lines[0]).toContain(
      'Reminded the people who haven’t answered (72 hours before) · Raid night',
    );
    expect(lines[0]).toContain('skipped');
    expect(lines[0]).toContain('Everyone expected has answered');
    expect(lines[1]).toContain('Posted the signups · Raid night');
  });

  it('names who a DM went to', async () => {
    const el = await desk();
    el.entries = [
      {
        id: 'd1',
        eventId: 'r1',
        raidName: 'Raid night',
        rule: 'dm-24h',
        status: 'sent',
        detail: null,
        at: Date.UTC(2026, 10, 3, 1),
        who: 'Aeryn',
      },
    ];
    await settle();
    expect(text($(el, '.log .entry .what'))).toBe(
      'Sent reminder DMs (24 hours before) · Raid night · Aeryn',
    );
  });

  it('names paused and not-set-up, and only runs a check when running', async () => {
    const paused = await desk({ config: config({ paused: true }) });
    expect(text($(paused, '#h-state'))).toBe('Vintage is paused');
    expect(button(paused, 'Resume Vintage')).toBeTruthy();
    expect(button(paused, 'Pause Vintage')).toBeUndefined();
    expect(button(paused, 'Run a check now')?.disabled).toBe(true);
    cleanup();
    const bare = await desk({ config: config({ signupChannelId: null }), configure: false });
    expect(text($(bare, '#h-state'))).toBe('Vintage isn’t set up');
    expect(shadowText(bare)).toContain('An officer needs to give it a signup channel');
  });

  it('pauses, then asks the page to read again', async () => {
    const client = useClient();
    const el = await desk();
    const changed = vi.fn();
    el.addEventListener('coordinator-changed', changed);
    button(el, 'Pause Vintage')?.click();
    await vi.waitFor(() => expect(changed).toHaveBeenCalled());
    expect(client.run).toHaveBeenCalledWith('coordinator-pause', {});
    expect(text($(el, '.status'))).toContain('Paused');
  });

  it('reads again a few seconds after a check, when the tick has had time to run', async () => {
    vi.useFakeTimers();
    const client = useClient();
    const el = await desk();
    const changed = vi.fn();
    el.addEventListener('coordinator-changed', changed);
    await el.run();
    expect(client.run).toHaveBeenCalledWith('coordinator-run', {});
    expect(changed).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(RUN_REREAD_MS);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('sends the leader test DMs, even while paused, and reads again once they’ve gone', async () => {
    vi.useFakeTimers();
    const client = useClient();
    const el = await desk({ config: config({ paused: true }) });
    const changed = vi.fn();
    el.addEventListener('coordinator-changed', changed);
    const send = button(el, 'Send me test DMs');
    expect(send?.disabled).toBe(false);
    send?.click();
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(client.run).toHaveBeenCalledWith('coordinator-test-dm', {});
    expect(text($(el, '.status'))).toContain('Check your Discord DMs');
    vi.advanceTimersByTime(RUN_REREAD_MS);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('shows a server refusal in the status line', async () => {
    useClient(() => ({
      success: false,
      error: {
        code: 'COORDINATOR_PAUSED',
        message: 'The coordinator is paused',
        suggestion: 'Run coordinator-resume first',
      },
    }));
    const el = await desk();
    const result = await el.run();
    expect(result.success).toBe(false);
    await settle();
    expect(text($(el, '.status'))).toBe('The coordinator is paused. Run coordinator-resume first.');
  });

  it('saves only the settings that changed', async () => {
    const client = useClient();
    const el = await desk();
    typeInto($<HTMLInputElement>(el, '#ops'), '');
    const ranks = $$(el, '.ranks input') as HTMLInputElement[];
    ranks[5]!.checked = true; // recruits
    ranks[5]!.dispatchEvent(new Event('change'));
    await settle();
    button(el, 'Save settings')?.click();
    await vi.waitFor(() => expect(client.run).toHaveBeenCalled());
    expect(client.run).toHaveBeenCalledWith('coordinator-config-set', {
      opsChannelId: null,
      expectedRanks: ['officer', 'raid-leader', 'raider', 'flex-raider', 'recruit'],
    });
  });

  it('turns the Tentative check on, read as off when the server leaves it out', async () => {
    const client = useClient();
    const el = await desk();
    const box = $$(el, 'label.check')
      .find((l) => text(l).startsWith('DM Tentative'))
      ?.querySelector('input') as HTMLInputElement;
    expect(box.checked).toBe(false);
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await settle();
    button(el, 'Save settings')?.click();
    await vi.waitFor(() => expect(client.run).toHaveBeenCalled());
    expect(client.run).toHaveBeenCalledWith('coordinator-config-set', { tentativeCheck: true });
  });

  it('turns the week post on, read as off when the server leaves it out', async () => {
    const client = useClient();
    const el = await desk();
    const box = $$(el, 'label.check')
      .find((l) => text(l).startsWith('Keep a post of upcoming raids'))
      ?.querySelector('input') as HTMLInputElement;
    expect(box.checked).toBe(false);
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await settle();
    button(el, 'Save settings')?.click();
    await vi.waitFor(() => expect(client.run).toHaveBeenCalled());
    expect(client.run).toHaveBeenCalledWith('coordinator-config-set', { weekPost: true });
  });

  it('switches attendance to opt-out, read as signups when the server leaves it out', async () => {
    const client = useClient();
    const el = await desk();
    const radios = $$(el, '.attendance input[type="radio"]') as HTMLInputElement[];
    expect(radios.map((r) => [r.value, r.checked])).toEqual([
      ['signup', true],
      ['opt-out', false],
    ]);
    expect(text($(el, '.attendance'))).toContain('No reminders or reminder DMs');
    expect($$(el, 'legend').map(text)).toContain('Whose answers Vintage chases');
    radios[1]!.checked = true;
    radios[1]!.dispatchEvent(new Event('change'));
    await settle();
    expect($$(el, 'legend').map(text)).toContain('Who Vintage counts in');
    button(el, 'Save settings')?.click();
    await vi.waitFor(() => expect(client.run).toHaveBeenCalled());
    expect(client.run).toHaveBeenCalledWith('coordinator-config-set', { attendance: 'opt-out' });
  });

  it('shows a saved opt-out guild as opt-out and saves nothing until something changes', async () => {
    const client = useClient();
    const el = await desk({ config: config({ attendance: 'opt-out' }) });
    const checked = ($$(el, '.attendance input') as HTMLInputElement[]).find((r) => r.checked);
    expect(checked?.value).toBe('opt-out');
    expect(button(el, 'Save settings')?.disabled).toBe(true);
    expect((await el.save()).success).toBe(false);
    expect(client.run).not.toHaveBeenCalled();
  });

  it('sets the roster channel, checks its id, and clears it back to null', async () => {
    const client = useClient();
    const el = await desk();
    const roster = $<HTMLInputElement>(el, '#roster');
    expect(roster.value).toBe('');
    typeInto(roster, '#raid-discussion');
    await el.save();
    await settle();
    expect(text($(el, '.status'))).toBe(
      'The roster channel id should be 17 to 20 digits, copied from Discord.',
    );
    expect(client.run).not.toHaveBeenCalled();
    typeInto(roster, '333333333333333333');
    await el.save();
    expect(client.run).toHaveBeenCalledWith('coordinator-config-set', {
      rosterChannelId: '333333333333333333',
    });

    const saved = await desk({ config: config({ rosterChannelId: '333333333333333333' }) });
    const field = $<HTMLInputElement>(saved, '#roster');
    expect(field.value).toBe('333333333333333333');
    typeInto(field, '');
    await saved.save();
    expect(client.run).toHaveBeenLastCalledWith('coordinator-config-set', {
      rosterChannelId: null,
    });
  });

  it('turns the weekly plan post on with its day, time, zone, and channel', async () => {
    const client = useClient();
    const el = await desk();
    expect($<HTMLSelectElement>(el, '#plan-day').value).toBe('wed');
    expect($<HTMLInputElement>(el, '#plan-time').value).toBe('18:00');
    expect($<HTMLInputElement>(el, '#plan-zone').value).toBe('');
    const box = $$(el, 'label.check')
      .find((l) => text(l).startsWith('Post the week’s plan'))
      ?.querySelector('input') as HTMLInputElement;
    expect(box.checked).toBe(false);
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    const day = $<HTMLSelectElement>(el, '#plan-day');
    day.value = 'mon';
    day.dispatchEvent(new Event('change'));
    typeInto($<HTMLInputElement>(el, '#plan-time'), '19:30');
    typeInto($<HTMLInputElement>(el, '#plan-zone'), 'America/New_York');
    typeInto($<HTMLInputElement>(el, '#plan-channel'), '333333333333333333');
    await settle();
    button(el, 'Save settings')?.click();
    await vi.waitFor(() => expect(client.run).toHaveBeenCalled());
    expect(client.run).toHaveBeenCalledWith('coordinator-config-set', {
      planPost: true,
      planPostDay: 'mon',
      planPostTime: '19:30',
      planPostTimeZone: 'America/New_York',
      planPostChannelId: '333333333333333333',
    });
  });

  it('turns the raid recap on for Thursday at 9, and asks for its channel', async () => {
    const client = useClient();
    const el = await desk();
    const check = (start: string) =>
      $$(el, 'label.check')
        .find((l) => text(l).startsWith(start))
        ?.querySelector('input') as HTMLInputElement;
    expect($<HTMLSelectElement>(el, '#recap-day').value).toBe('fri');
    expect($<HTMLInputElement>(el, '#recap-time').value).toBe('09:00');
    expect(check('Wait for an officer').checked).toBe(true);
    const on = check('Post the week’s raids');
    on.checked = true;
    on.dispatchEvent(new Event('change'));
    expect(await el.save()).toMatchObject({ success: false });
    expect(client.run).not.toHaveBeenCalled();
    typeInto($<HTMLInputElement>(el, '#recap-zone'), 'America/Chicago');
    typeInto($<HTMLInputElement>(el, '#recap-channel'), '333333333333333333');
    const approval = check('Wait for an officer');
    approval.checked = false;
    approval.dispatchEvent(new Event('change'));
    await el.save();
    expect(client.run).toHaveBeenCalledWith('coordinator-config-set', {
      recapPost: true,
      recapApproval: false,
      recapPostTimeZone: 'America/Chicago',
      recapChannelId: '333333333333333333',
    });
  });

  it('shows the saved plan post settings and clears the zone and channel back to null', async () => {
    const client = useClient();
    const el = await desk({
      config: config({
        planPost: true,
        planPostDay: 'fri',
        planPostTime: '07:15',
        planPostTimeZone: 'Europe/London',
        planPostChannelId: '444444444444444444',
      }),
    });
    expect($<HTMLSelectElement>(el, '#plan-day').value).toBe('fri');
    expect($<HTMLInputElement>(el, '#plan-time').value).toBe('07:15');
    typeInto($<HTMLInputElement>(el, '#plan-zone'), '');
    typeInto($<HTMLInputElement>(el, '#plan-channel'), ' ');
    await el.save();
    expect(client.run).toHaveBeenCalledWith('coordinator-config-set', {
      planPostTimeZone: null,
      planPostChannelId: null,
    });
  });

  it('refuses a plan post zone, time, or channel the server would, without asking it', async () => {
    const client = useClient();
    const el = await desk();
    typeInto($<HTMLInputElement>(el, '#plan-zone'), 'Mars/Olympus');
    await el.save();
    await settle();
    expect(text($(el, '.status'))).toBe(
      'Use a time zone from the list, like America/Chicago, or leave it empty.',
    );
    typeInto($<HTMLInputElement>(el, '#plan-zone'), '');
    typeInto($<HTMLInputElement>(el, '#plan-time'), '');
    await el.save();
    await settle();
    expect(text($(el, '.status'))).toBe('Give the plan post a time, like 18:00.');
    typeInto($<HTMLInputElement>(el, '#plan-time'), '18:00');
    typeInto($<HTMLInputElement>(el, '#plan-channel'), '#plans');
    await el.save();
    await settle();
    expect(text($(el, '.status'))).toBe(
      'The plan post channel id should be 17 to 20 digits, copied from Discord.',
    );
    expect(client.run).not.toHaveBeenCalled();
  });

  it('refuses a channel id that isn’t one, and an empty rank list, without asking the server', async () => {
    const client = useClient();
    const el = await desk();
    typeInto($<HTMLInputElement>(el, '#signup'), '#raid-signups');
    await el.save();
    await settle();
    expect(text($(el, '.status'))).toBe(
      'The signup channel id should be 17 to 20 digits, copied from Discord.',
    );
    typeInto($<HTMLInputElement>(el, '#signup'), SIGNUPS);
    for (const r of ['officer', 'raid-leader', 'raider', 'flex-raider']) el.toggleRank(r, false);
    await el.save();
    await settle();
    expect(text($(el, '.status'))).toBe('Pick at least one rank for Vintage to chase.');
    expect(client.run).not.toHaveBeenCalled();
  });

  it('puts clicked boxes and choices back on Undo changes', async () => {
    const el = await desk();
    const click = (input: HTMLInputElement) => {
      input.checked = !input.checked;
      input.dispatchEvent(new Event('change'));
    };
    const optOut = $<HTMLInputElement>(el, '.attendance input[value="opt-out"]');
    const signup = $<HTMLInputElement>(el, '.attendance input[value="signup"]');
    const raiders = ($$(el, '.ranks input') as HTMLInputElement[])[2]!;
    const planPost = $$(el, 'label.check')
      .find((l) => text(l).startsWith('Post the week’s plan'))
      ?.querySelector('input') as HTMLInputElement;
    click(optOut);
    click(raiders);
    click(planPost);
    await settle();
    expect([signup.checked, optOut.checked, raiders.checked, planPost.checked]).toEqual([
      false,
      true,
      false,
      true,
    ]);
    button(el, 'Undo changes')?.click();
    await settle();
    expect([signup.checked, optOut.checked, raiders.checked, planPost.checked]).toEqual([
      true,
      false,
      true,
      false,
    ]);
  });

  it('keeps an officer’s unsaved edits when the page reads again', async () => {
    const el = await desk();
    typeInto($<HTMLInputElement>(el, '#ops'), '333333333333333333');
    el.config = config({ paused: true });
    await settle();
    expect($<HTMLInputElement>(el, '#ops').value).toBe('333333333333333333');
    el.reset();
    await settle();
    expect($<HTMLInputElement>(el, '#ops').value).toBe(OPS);
  });

  it('lets a raid leader run Vintage but only read its settings', async () => {
    const client = useClient();
    const el = await desk({ configure: false });
    expect(button(el, 'Save settings')).toBeUndefined();
    expect(($$(el, '.settings fieldset') as HTMLFieldSetElement[]).every((f) => f.disabled)).toBe(
      true,
    );
    expect(shadowText(el)).toContain('Officers change Vintage’s settings');
    expect((await el.save()).success).toBe(false);
    expect(client.run).not.toHaveBeenCalled();
    expect(button(el, 'Pause Vintage')).toBeTruthy();
  });

  it('hides the controls without can-act', async () => {
    const el = await desk({ act: false, configure: false });
    expect(button(el, 'Pause Vintage')).toBeUndefined();
    expect($$(el, '.raid button')).toHaveLength(0);
  });
});
