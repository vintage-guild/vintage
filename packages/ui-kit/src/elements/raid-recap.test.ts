import type { CommandResult } from '@vintage/guild-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type CommandClient, setCommandClient } from '../client';
import { cleanup, mount, settle } from '../test-helpers';
import { discordPieces, type VintageDiscordMessage } from './discord-message';
import type { RaidRecapPreview, VintageRaidRecap } from './raid-recap';
import './raid-recap';

let restore: CommandClient | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
  cleanup();
});

function useClient(answer: CommandResult = { success: true, data: {} }) {
  const run = vi.fn(async () => answer);
  restore = setCommandClient({ read: vi.fn(), run: run as never });
  return run;
}

/** Thursday Dec 31 2026, 9:00 in Chicago. */
const POSTS_AT = Date.UTC(2026, 11, 31, 15);

const preview = (over: Partial<RaidRecapPreview> = {}): RaidRecapPreview => ({
  week: '2026-12-31',
  dates: 'Dec 24 to 31',
  postsAt: POSTS_AT,
  recapPost: true,
  channelId: '111111111111111111',
  needsApproval: true,
  approved: null,
  posted: null,
  canApprove: true,
  raids: [
    { eventId: 'r1', name: 'Raid night', half: 'Raid 2 of 2', subRaid: 2, startsAt: POSTS_AT },
  ],
  missing: [
    { eventId: 'r2', name: 'OnO night', startsAt: POSTS_AT, exports: ['Raid 1 of 2'], loot: true },
  ],
  ungrouped: [{ eventId: 'r1', subRaid: 2 }],
  names: { '7': 'Oz' },
  message: {
    components: [
      {
        type: 17,
        accent_color: 0x0a0b0c,
        components: [
          { type: 12, items: [{ media: { url: '/art/hyjal-summit.webp' }, description: 'Hyjal' }] },
          {
            type: 9,
            components: [{ type: 10, content: '### Band of Dusk\n**Oswyn** <@7>\n-# Nythus' }],
            accessory: { type: 11, media: { url: 'https://wow.zamimg.com/i.jpg' } },
          },
        ],
      },
      {
        type: 1,
        components: [{ type: 2, label: 'Read the full recap', url: '/recaps/2026-12-31' }],
      },
    ],
  },
  ...over,
});

async function recap(over: Partial<RaidRecapPreview> = {}, edit = true) {
  const el = await mount<VintageRaidRecap>(
    `<vintage-raid-recap time-zone="America/Chicago" ${edit ? 'can-edit' : ''}></vintage-raid-recap>`,
  );
  el.groups = [{ id: 'g2', name: 'Group 2' }];
  el.preview = preview(over);
  await settle();
  return el;
}

const $$ = (el: Element, s: string) => [...(el.shadowRoot?.querySelectorAll(s) ?? [])];
const text = (e: Element | null | undefined) => (e?.textContent ?? '').replace(/\s+/g, ' ').trim();
const button = (el: Element, label: string) =>
  $$(el, 'button').find((b) => text(b) === label) as HTMLButtonElement | undefined;

describe('vintage-raid-recap', () => {
  it('shows the post, what’s missing, and the half that needs a group', async () => {
    const el = await recap();
    const post = $$(el, 'vintage-discord-message')[0] as VintageDiscordMessage;
    await settle();
    expect($$(post, 'p').map((p) => [p.className, text(p)])).toEqual([
      ['h3', 'Band of Dusk'],
      ['line', 'Oswyn @Oz'],
      ['small', 'Nythus'],
    ]);
    expect($$(post, 'img').map((i) => i.getAttribute('src'))).toEqual([
      '/art/hyjal-summit.webp',
      'https://wow.zamimg.com/i.jpg',
    ]);
    expect($$(post, '.container')[0]?.getAttribute('style')).toContain('#0a0b0c');
    expect(text($$(post, '.button a')[0])).toBe('Read the full recap');
    expect(text($$(el, '[part=missing] li')[0])).toContain(
      'Addon export (Raid 1 of 2), Gargul loot',
    );
    expect(text($$(el, '[part=ungrouped] li')[0])).toContain('Raid night, Raid 2 of 2');
  });

  it('approves the recap shown by its date', async () => {
    const run = useClient();
    const el = await recap();
    const changed = vi.fn();
    el.addEventListener('recap-changed', changed);
    button(el, 'Approve')?.click();
    await settle();
    expect(run).toHaveBeenCalledWith('coordinator-recap-approve', { week: '2026-12-31' });
    expect(changed).toHaveBeenCalledOnce();
  });

  it('gives a half its group', async () => {
    const run = useClient();
    const el = await recap();
    const select = $$(el, 'select')[0] as HTMLSelectElement;
    select.value = 'g2';
    select.dispatchEvent(new Event('change'));
    await settle();
    expect(run).toHaveBeenCalledWith('raid-group-pick', {
      eventId: 'r1',
      subRaid: 2,
      groupId: 'g2',
    });
  });

  it('lets leaders read but not approve or pick', async () => {
    const run = useClient();
    const el = await recap({}, false);
    expect(button(el, 'Approve')).toBeUndefined();
    expect($$(el, 'select')).toEqual([]);
    expect(await el.approve()).toMatchObject({ success: false });
    expect(run).not.toHaveBeenCalled();
  });

  it('says where the recap stands', async () => {
    const line = async (over: Partial<RaidRecapPreview>) => text($$(await recap(over), '.post')[0]);
    expect(await line({})).toBe('It posts Thu, Dec 31, 9:00 AM CST once an officer approves it.');
    expect(await line({ approved: { by: 'm1', at: 0 } })).toMatch(/^Approved\. It posts/);
    expect(await line({ posted: { channelId: '1', messageId: '2' } })).toBe('Posted in Discord.');
    expect(await line({ recapPost: false })).toContain('is off');
    expect(await line({ channelId: null })).toContain('Set a channel');
    expect(await line({ message: null })).toBe('No raids recorded yet.');
  });

  it('shows why an approval was refused', async () => {
    useClient({ success: false, error: { code: 'RECAP_OFF', message: 'The recap is off' } });
    const el = await recap();
    await el.approve();
    await settle();
    expect(text($$(el, '.status')[0])).toContain('The recap is off');
  });

  it('switches recaps', async () => {
    const el = await recap();
    const switched = vi.fn();
    el.addEventListener('recap-week-changed', (e) => switched((e as CustomEvent).detail));
    button(el, 'Last recap')?.click();
    button(el, 'Last recap')?.click();
    expect(switched.mock.calls).toEqual([['last']]);
  });

  it('reads a line’s bold, tags, emoji, and links', () => {
    expect(discordPieces('<:class_mage:12> **A** <@9> [b](https://c.d)', { '9': 'Oz' })).toEqual([
      {
        kind: 'emoji',
        text: 'class_mage',
        url: 'https://cdn.discordapp.com/emojis/12.webp?size=48',
      },
      { kind: 'text', text: ' ' },
      { kind: 'bold', text: 'A' },
      { kind: 'text', text: ' ' },
      { kind: 'tag', text: '@Oz' },
      { kind: 'text', text: ' ' },
      { kind: 'link', text: 'b', url: 'https://c.d' },
    ]);
    expect(discordPieces('[Recap](/recaps/2027-01-01)', {})).toEqual([
      { kind: 'link', text: 'Recap', url: '/recaps/2027-01-01' },
    ]);
  });
});
