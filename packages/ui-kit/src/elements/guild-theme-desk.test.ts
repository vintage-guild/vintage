import type { CommandResult } from '@vintage/guild-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CommandClient, setCommandClient } from '../client';
import { cleanup, mount, settle, shadowText } from '../test-helpers';
import type { GuildThemeDeskTheme, VintageGuildThemeDesk } from './guild-theme-desk';
import './guild-theme-desk';

let restore: CommandClient | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
  cleanup();
});

function useClient(run: (name: string, input: unknown) => CommandResult) {
  const client: CommandClient = {
    read: vi.fn(),
    run: vi.fn(async (name: string, input?: unknown) => run(name, input)) as CommandClient['run'],
  };
  restore = setCommandClient(client);
  return client;
}

const SAVED: GuildThemeDeskTheme = {
  dark: { accent: '#d19a55', highlight: '#e0ae6e' },
  light: {},
  updatedAt: Date.UTC(2026, 11, 10, 19),
};

async function desk(theme: GuildThemeDeskTheme = SAVED, canEdit = true) {
  const el = await mount<VintageGuildThemeDesk>(
    `<vintage-guild-theme-desk ${canEdit ? 'can-edit' : ''} time-zone="UTC"></vintage-guild-theme-desk>`,
  );
  el.theme = structuredClone(theme);
  await settle();
  return el;
}

const $ = <T extends Element>(el: Element, selector: string) =>
  el.shadowRoot?.querySelector(selector) as T;
const pick = async (input: HTMLInputElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new Event('input'));
  await settle();
};
const button = (el: Element, text: string) =>
  [...(el.shadowRoot?.querySelectorAll('button') ?? [])].find(
    (b) => b.textContent?.trim() === text,
  );

describe('vintage-guild-theme-desk', () => {
  it.each(['America/New_York', 'Asia/Tokyo', 'Not/A_Zone'])(
    'shows the time for %s with browser fallback',
    async (zone) => {
      const el = await desk();
      el.timeZone = zone;
      const ms = Date.UTC(2026, 11, 10, 19);
      const label = new Date(ms).toLocaleString(undefined, {
        timeZone: zone === 'Not/A_Zone' ? undefined : zone,
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        year: 'numeric',
      });
      expect(el.metaLine()).toBe(`Last saved ${label}.`);
    },
  );

  it("shows the guild's colors, and the default where it has none", async () => {
    const el = await desk();
    expect($<HTMLInputElement>(el, '#dark-accent').value).toBe('#d19a55');
    expect($<HTMLInputElement>(el, '#dark-highlight').value).toBe('#e0ae6e');
    // The light theme has no colors of its own, so it shows the default crimson.
    expect($<HTMLInputElement>(el, '#light-accent').value).toBe('#5e0a0e');
    expect(shadowText(el)).toContain('Last saved Dec 10, 2026');
  });

  it('previews each theme on its own page colors', async () => {
    const el = await desk();
    const [dark, light] = el.shadowRoot?.querySelectorAll<HTMLElement>('.preview') ?? [];
    expect(dark?.getAttribute('style')).toContain('--pv-canvas: #100f15');
    expect(dark?.getAttribute('style')).toContain('--pv-accent: #d19a55');
    expect(dark?.getAttribute('style')).toContain('--pv-on-accent: #100f15');
    expect(light?.getAttribute('style')).toContain('--pv-canvas: #f3ead7');
  });

  it('reads out the contrast of every pair the colors make', async () => {
    const el = await desk();
    const checks = [...(el.shadowRoot?.querySelectorAll('.checks li') ?? [])].map((li) =>
      li.textContent?.replace(/\s+/g, ' ').trim(),
    );
    expect(checks).toContain('Button text on the button: 7.7:1 (reads well)');
    expect(checks).toContain('Highlighted words on the page: 9.5:1 (reads well)');
    expect(checks).toContain('The default colors, which already read well.');
  });

  it('saves the whole theme and tells the page', async () => {
    const client = useClient(() => ({ success: true, data: {} }));
    const el = await desk();
    const changed = vi.fn();
    el.addEventListener('theme-changed', changed);
    await pick($<HTMLInputElement>(el, '#light-accent'), '#A62F1A');
    expect((await el.save()).success).toBe(true);
    expect(client.run).toHaveBeenCalledWith('guild-theme-set', {
      dark: { accent: '#d19a55', highlight: '#e0ae6e' },
      light: { accent: '#a62f1a' },
    });
    expect(changed).toHaveBeenCalledOnce();
  });

  it('will not save a color that fails, and says which pair', async () => {
    const client = useClient(() => ({ success: true, data: {} }));
    const el = await desk();
    await pick($<HTMLInputElement>(el, '#dark-highlight'), '#7a4e1c');
    expect(shadowText(el)).toMatch(/Highlighted words on the page: 2\.7:1\s+\(needs 4\.5:1\)/);
    expect(button(el, 'Save the colors')?.disabled).toBe(true);
    const result = await el.save();
    expect(result.success).toBe(false);
    expect(client.run).not.toHaveBeenCalled();
  });

  it('puts one color back to the default', async () => {
    const el = await desk();
    button(el, 'Use the default')?.click();
    await settle();
    expect(el.input().dark).toEqual({ highlight: '#e0ae6e' });
    expect($<HTMLInputElement>(el, '#dark-accent').value).toBe('#4aa5ad');
  });

  it('resets every color to the default, applied on save', async () => {
    const client = useClient(() => ({ success: true, data: {} }));
    const el = await desk();
    button(el, 'Reset to default')?.click();
    await settle();
    expect(button(el, 'Reset to default')?.disabled).toBe(true);
    await el.save();
    expect(client.run).toHaveBeenCalledWith('guild-theme-set', { dark: {}, light: {} });
  });

  it('shows the error from the server', async () => {
    useClient(() => ({
      success: false,
      error: { code: 'LOW_CONTRAST', message: 'Some colors are hard to read' },
    }));
    const el = await desk();
    await pick($<HTMLInputElement>(el, '#dark-secondary'), '#f0705a');
    await el.save();
    await settle();
    expect(shadowText(el)).toContain('Some colors are hard to read');
  });

  it('is read-only for raid leaders', async () => {
    const el = await desk(SAVED, false);
    expect($<HTMLFieldSetElement>(el, 'fieldset').disabled).toBe(true);
    expect(button(el, 'Save the colors')).toBeUndefined();
    expect((await el.save()).success).toBe(false);
  });

  it('says when nobody has saved colors yet', async () => {
    const el = await desk({ dark: {}, light: {}, updatedAt: null });
    expect(shadowText(el)).toContain('Showing the default colors');
  });
});
