import type { Caller, CommandResult } from '@vintage/guild-kit';
import { type CommandClient, setCommandClient } from '@vintage/ui-kit/client';
import type { RaidGroupOption, RaidGroupRow } from '@vintage/ui-kit/elements/raid-groups';
import type { RaidRecapPreview, VintageRaidRecap } from '@vintage/ui-kit/elements/raid-recap';
import { afterEach, describe, expect, it, vi } from 'vitest';
import './pages/officers';
import { createFixtureHost, createHostClient } from './fixtures/host';
import { seedFixtures } from './fixtures/seed';

type RecapPage = HTMLElement & {
  loadRecap(): Promise<void>;
  loadRaidGroups(): Promise<void>;
  reloadRaidGroups(): void;
  showRecapWeek(week: string): void;
  recapWeek: string;
  recapPreview: RaidRecapPreview | null;
  recapError: string;
  recapLoaded: boolean;
  raidGroups: RaidGroupRow[];
  raidGroupMembers: RaidGroupOption[];
  raidGroupsError: string;
};

let restore: CommandClient | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
});

const page = () => document.createElement('vintage-officers-page') as RecapPage;

describe('the Bot tab’s raid recap', () => {
  it('reads the example week, and a pick settles the half nobody’s regulars were in', async () => {
    const host = createFixtureHost();
    await seedFixtures(host);
    const officer: Caller = { surface: 'web', guildId: host.guildId, tier: 'officer' };
    restore = setCommandClient(createHostClient(host, officer));
    const p = page();
    await Promise.all([p.loadRecap(), p.loadRaidGroups()]);
    expect(p.recapError).toBe('');
    expect(p.raidGroups.map((g) => g.name)).toEqual(['Group 1', 'Group 2', 'Main raid', 'OnO']);
    // Tanks and healers only.
    const names = p.raidGroupMembers.map((m) => m.name);
    expect(names).toContain('Garrick');
    expect(names).not.toContain('Kaelthir');

    const words = () => JSON.stringify(p.recapPreview?.message?.components);
    expect(words()).toContain('**Main raid** · 12/13 bosses');
    expect(words()).toContain('**Group 1** · **8/8, full clear**');
    // Everyone who won something is tagged, whoever has room for a picture.
    for (const name of ['Morwenna', 'Caddoc', 'Kaelthir', 'Stridulent', 'Ulfric', 'Maelis']) {
      expect(words()).toMatch(new RegExp(`\\*\\*${name}\\*\\* <@\\d+>`));
    }
    expect(p.recapPreview?.ungrouped).toHaveLength(1);

    const section = document.createElement('vintage-raid-recap') as VintageRaidRecap;
    section.canEdit = true;
    section.preview = p.recapPreview;
    const [row] = section.ungroupedRows;
    const group2 = p.raidGroups.find((g) => g.name === 'Group 2');
    expect(await section.choose(row!.raid, group2!.id)).toMatchObject({ success: true });
    await p.loadRecap();
    expect(p.recapPreview?.ungrouped).toEqual([]);
    expect(words()).toContain('**Group 2** · **8/8, full clear**');
  });

  it('reads each list once when the groups change', async () => {
    const read = vi.fn(async (): Promise<CommandResult> => ({ success: true, data: [] }));
    restore = setCommandClient({ read: read as never, run: vi.fn() as never });
    page().reloadRaidGroups();
    await new Promise((resolve) => setTimeout(resolve, 20));
    // raid-group-list, schedule-list, member-list, character-list, and the recap.
    expect(read).toHaveBeenCalledTimes(5);
  });

  it('switches recaps, keeps the newest read, and says why one can’t be read', async () => {
    const asked: string[] = [];
    restore = setCommandClient({
      read: (async (_name: string, input: { week: string }) => {
        asked.push(input.week);
        return input.week === 'last'
          ? { success: false, error: { code: 'X', message: 'No' } }
          : { success: true, data: { week: '2026-12-31' } };
      }) as never,
      run: vi.fn() as never,
    });
    const p = page();
    await p.loadRecap();
    p.showRecapWeek('last');
    expect(p.recapPreview).toBeNull();
    await vi.waitFor(() => expect(p.recapLoaded).toBe(true));
    expect(p.recapError).toBe('Couldn’t read the raid recap: No.');
    p.showRecapWeek('sometime');
    expect(asked).toEqual(['next', 'last']);
  });
});
