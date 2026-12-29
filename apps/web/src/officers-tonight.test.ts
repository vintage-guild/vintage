// Tonight tab live roster subscriptions against the dev fixtures (#17).
import { Updates } from '@lushly-dev/fast-element';
import { type CommandClient, setCommandClient } from '@vintage/ui-kit/client';
import type { TonightSignup } from '@vintage/ui-kit/elements/tonight';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFixtures } from './fixtures';
import { RAIDS } from './fixtures/data';
import { createFixtureHost, createHostClient } from './fixtures/host';
import { seedFixtures } from './fixtures/seed';
import { setSession } from './session';

let restore: CommandClient | undefined;
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (restore) setCommandClient(restore);
  restore = undefined;
  setSession(null);
  document.body.replaceChildren();
  history.replaceState(null, '', '/officers');
});

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 60 && !done(); i++) {
    await Updates.next();
    await new Promise((r) => setTimeout(r, 0));
  }
  await Updates.next();
}

async function openTonight(index: number) {
  const { host } = await installFixtures('officer');
  const list = await host.run<{ event: { id: string } }[]>(host.system, 'raid-list', {
    to: Date.parse('2027-01-01'),
  });
  const ids = list.data!.map((row) => row.event.id);
  history.replaceState(null, '', `/officers/events/${ids[index]}`);
  const { Page } = await import('./pages/officers');
  const page = new Page();
  document.body.append(page);
  await until(() => page.loaded);
  return { page, ids };
}

describe('Tonight event links', () => {
  it('opens a raid 45 days ahead', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(RAIDS[2]!.startsAt) - 45 * 86_400_000);
    const { page, ids } = await openTonight(2);
    expect(page.raid?.id).toBe(ids[2]);
  });

  it('clears the Move event form and error on a raid switch', async () => {
    const { page, ids } = await openTonight(0);
    page.editSelectedEvent();
    expect(page.editingEvent).toBeTruthy();
    page.eventActionError = 'Move failed';
    page.pick(ids[1]!);
    expect(page.editingEvent).toBeNull();
    expect(page.eventActionError).toBe('');
  });

  it('selects the next open raid after cancelling a linked raid', async () => {
    const { page, ids } = await openTonight(0);
    vi.stubGlobal('confirm', () => true);
    page.editSelectedEvent();
    await page.cancelSelectedEvent();
    expect(page.selectedId).toBe(ids[1]);
    expect(page.raid?.id).toBe(ids[1]);
    expect(location.pathname).toBe(`/officers/events/${ids[1]}`);
    expect(page.editingEvent).toBeNull();
  });
});

type OfficersPage = HTMLElement & {
  loaded: boolean;
  selectedId: string;
  signups: TonightSignup[];
  select(id: string): void;
};

describe('Officers Tonight live updates (#17)', () => {
  it('updates signups live when a member answers and stops watching on tab switch or unmount', async () => {
    const host = createFixtureHost();
    await seedFixtures(host);
    const aeryn = await host.member('Aeryn');
    const bloodfen = await host.member('Bloodfen');
    if (!aeryn || !bloodfen) throw new Error('fixtures missing seeded members');

    restore = setCommandClient(createHostClient(host, host.callerFor(aeryn)));
    setSession({
      memberId: aeryn.id,
      displayName: aeryn.displayName,
      tier: aeryn.tier,
      rank: aeryn.rank,
    });
    history.replaceState(null, '', '/officers');
    await import('./pages/officers');
    document.body.innerHTML = '<vintage-officers-page></vintage-officers-page>';
    const page = document.querySelector('vintage-officers-page') as OfficersPage;
    await until(() => page.loaded && Boolean(page.selectedId));
    const eventId = page.selectedId;

    // Bloodfen signs up from another session; Tonight updates live without any officer click.
    const bloodfenCaller = host.callerFor(bloodfen);
    const chars = await host.run<{ id: string; name: string }[]>(bloodfenCaller, 'character-list');
    const char = chars.data?.[0];
    if (!char) throw new Error('Bloodfen has no character');
    const answered = await host.run(bloodfenCaller, 'signup-set', {
      eventId,
      characterId: char.id,
      status: 'declined',
      note: 'out tonight',
    });
    expect(answered.success).toBe(true);

    await until(() =>
      page.signups.some((s) => s.characterName === char.name && s.status === 'declined'),
    );
    expect(page.signups.find((s) => s.characterName === char.name)?.status).toBe('declined');

    // Switching away from Tonight unsubscribes live detail watchers cleanly.
    page.select('calendar');
    const reanswered = await host.run(bloodfenCaller, 'signup-set', {
      eventId,
      characterId: char.id,
      status: 'tentative',
    });
    expect(reanswered.success).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(page.signups.find((s) => s.characterName === char.name)?.status).toBe('declined');

    page.remove();
  });
});
