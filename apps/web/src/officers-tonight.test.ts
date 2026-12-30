// Tonight tab live roster subscriptions against the dev fixtures (#17).
import { Updates } from '@lushly-dev/fast-element';
import { type CommandClient, setCommandClient } from '@vintage/ui-kit/client';
import type { TonightSignup } from '@vintage/ui-kit/elements/tonight';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_NOW, RAIDS } from './fixtures/data';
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

async function openTonight(index: number, now = FIXTURE_NOW) {
  let clock = FIXTURE_NOW;
  const host = createFixtureHost(undefined, { now: () => clock });
  await seedFixtures(host);
  const me = (await host.member('Aeryn'))!;
  const client = createHostClient(host, host.callerFor(me));
  const subscriptions = vi.spyOn(client, 'watch');
  restore = setCommandClient(client);
  setSession({ memberId: me.id, displayName: me.displayName, tier: me.tier, rank: me.rank });
  const list = await host.run<{ event: { id: string } }[]>(host.system, 'raid-list', {
    to: Date.parse('2027-01-01'),
  });
  const ids = list.data!.map((row) => row.event.id);
  clock = now;
  vi.spyOn(Date, 'now').mockReturnValue(now);
  history.replaceState(null, '', `/officers/events/${ids[index]}`);
  const { Page } = await import('./pages/officers');
  const page = new Page();
  document.body.append(page);
  await until(() => page.loaded);
  return { page, ids, client, subscriptions };
}

describe('Tonight event links', () => {
  it('keeps one live coordinator subscription through three raid changes', async () => {
    const { page, ids, client, subscriptions } = await openTonight(0);
    const status = await client.read<{
      upcoming: { eventId: string; waiting: typeof page.waiting }[];
    }>('coordinator-status', {});
    const waitingFor = (index: number) =>
      status.data!.upcoming.find((row) => row.eventId === ids[index])?.waiting ?? [];
    expect(
      new Set(ids.slice(0, 3).map((_, i) => JSON.stringify(waitingFor(i)))).size,
    ).toBeGreaterThan(1);
    for (const index of [1, 2, 0]) {
      page.pick(ids[index]!);
      await Updates.next();
      expect(page.waiting).toEqual(waitingFor(index));
    }
    const count = (command: string) =>
      subscriptions.mock.calls.filter(([name]) => name === command).length;
    expect(count('signup-list')).toBe(4);
    expect(count('coordinator-status')).toBe(1);
  });

  it('scopes a one-shot status read to the picked raid', async () => {
    const { page, ids, client } = await openTonight(0);
    const read = vi.spyOn(client, 'read');
    page.pick(ids[1]!);
    await page.load();
    expect(read).toHaveBeenCalledWith('coordinator-status', { eventId: ids[1] });
  });

  it('opens a raid 45 days ahead', async () => {
    const { page, ids } = await openTonight(2, Date.parse(RAIDS[2]!.startsAt) - 45 * 86_400_000);
    expect(page.raid?.id).toBe(ids[2]);
  });

  it.each([
    ['already started', 0, Date.parse(RAIDS[0]!.startsAt) + 60_000],
    ['beyond the schedule window', 2, Date.parse(RAIDS[2]!.startsAt) - 120 * 86_400_000],
  ] as const)('keeps a linked open raid %s', async (_, index, now) => {
    const { page, ids } = await openTonight(index, now);
    expect(page.raid?.id).toBe(ids[index]);
    await page.load();
    expect(page.raid?.id).toBe(ids[index]);
    expect(location.pathname).toBe(`/officers/events/${ids[index]}`);
  });

  it('watches a started raid again after switching away and back', async () => {
    const { page, ids, client } = await openTonight(0, Date.parse(RAIDS[0]!.startsAt) + 60_000);
    page.pick(ids[1]!);
    const watch = vi.spyOn(client, 'watch');
    page.pick(ids[0]!);
    await until(() => watch.mock.calls.some(([name]) => name === 'raid-get'));
    expect(
      watch.mock.calls.some(
        ([name, input]) => name === 'raid-get' && (input as { eventId: string }).eventId === ids[0],
      ),
    ).toBe(true);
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
