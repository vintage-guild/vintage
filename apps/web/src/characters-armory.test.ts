// The characters page's Armory section over the example guild: the real armory commands, a fake
// Blizzard (fixtures/armory.ts), and the page's reads.
import { Updates } from '@lushly-dev/fast-element';
import { type CommandEntry, CommandRegistry, success } from '@lushly-dev/fast-element/command.js';
import type { Character } from '@vintage/identity/contract';
import { type CommandClient, setCommandClient } from '@vintage/ui-kit/client';
import type { ArmoryCardEntry } from '@vintage/ui-kit/elements/armory-card';
import type { BattleNetConnectLink } from '@vintage/ui-kit/elements/battlenet-connect';
import type { VintageRaidSetup } from '@vintage/ui-kit/elements/raid-setup';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inFlight } from './armory';
import { FIXTURE_NOW } from './fixtures/data';
import { createFixtureHost, createHostClient } from './fixtures/host';
import { seedFixtures } from './fixtures/seed';
import { setSession } from './session';

await import('./pages/characters');

type Page = HTMLElement & {
  load(): Promise<void>;
  loadArmory(): Promise<void>;
  loadBattleNet(): Promise<void>;
  consumeBattleNetRedirect(): Promise<void>;
  characters: Character[];
  armory: Record<string, ArmoryCardEntry>;
  armoryError: string;
  battleNet: BattleNetConnectLink | null;
  battleNetBanner: string;
  battleNetBannerKind: 'ok' | 'error';
  battleNetAdded(): Promise<void>;
  disconnectedCallback(): void;
};

let restore: CommandClient | undefined;
let open: Page | undefined;
afterEach(() => {
  if (restore) setCommandClient(restore);
  restore = undefined;
  open?.disconnectedCallback();
  open = undefined;
});

async function pageAs(displayName: string, now?: () => number) {
  const host = createFixtureHost(undefined, { now });
  await seedFixtures(host);
  const member = await host.member(displayName);
  if (!member) throw new Error(`no ${displayName}`);
  restore = setCommandClient(createHostClient(host, host.callerFor(member)));
  open = document.createElement('vintage-characters-page') as Page;
  await open.load();
  return { host, page: open, caller: host.callerFor(member) };
}

describe('the characters page’s armory', () => {
  it('shows the seeded link as found, with the level, item level, and gear', async () => {
    const { page } = await pageAs('Bloodfen');
    const [character] = page.characters;
    expect(character?.name).toBe('Bloodfen Il');
    const entry = page.armory[character!.id];
    expect(entry).toMatchObject({
      slug: 'bloodfen-il',
      status: 'found',
      profile: { level: 42, className: 'Warrior', guildName: 'Vintage', equippedItemLevel: 37 },
    });
    expect(entry?.equipment).toHaveLength(9);
    expect(page.armoryError).toBe('');
  });

  it('links a character by surname and reads the fetch once it lands', async () => {
    const { host, page, caller } = await pageAs('Gwendolyn');
    const [character] = page.characters;
    expect(page.armory[character!.id]).toBeUndefined();
    const linked = await host.execute(caller, 'armory-link', {
      characterId: character!.id,
      surname: 'Ashgrove',
    });
    expect(linked.success).toBe(true);
    await page.loadArmory();
    expect(inFlight(page.armory[character!.id]!)).toBe(true);
    await host.armoryIdle();
    await page.loadArmory();
    expect(page.armory[character!.id]).toMatchObject({ status: 'found', surname: 'Ashgrove' });
    expect(inFlight(page.armory[character!.id]!)).toBe(false);
  });

  it('says a surname corrected within the cooldown is saved, not looked up yet', async () => {
    let at = FIXTURE_NOW;
    const { host, page, caller } = await pageAs('Morwenna', () => at);
    const [character] = page.characters;
    const id = character!.id;
    await host.execute(caller, 'armory-link', { characterId: id, surname: 'Unknown' });
    await host.armoryIdle();
    at += 2 * 60_000;
    const fixed = await host.execute(caller, 'armory-link', {
      characterId: id,
      surname: 'Ashgrove',
    });
    expect(fixed.success).toBe(true);
    await page.loadArmory();
    const entry = page.armory[id]!;
    expect(entry).toMatchObject({ status: 'pending', surname: 'Ashgrove' });
    expect(inFlight(entry)).toBe(false);

    const card = document.createElement('vintage-armory-card') as HTMLElement & {
      character: unknown;
      entry: unknown;
      now: number;
      note: string;
    };
    card.character = character;
    card.entry = entry;
    card.now = at;
    expect(card.note).toContain('Saved as Morwenna Ashgrove');
    expect(card.note).toContain('press Refresh in 8 minutes');
  });
});

type Host = Awaited<ReturnType<typeof pageAs>>['host'];
type Caller = Awaited<ReturnType<typeof pageAs>>['caller'];

/** Connect as `starter`, and land back on the page Blizzard redirects to, signed in. */
async function connectBack(host: Host, starter: Caller, page: Page): Promise<void> {
  const started = await host.execute(starter, 'armory-battlenet-connect-start', {});
  if (!started.success) throw new Error('connect-start failed');
  history.pushState(null, '', (started.data as { authorizeUrl: string }).authorizeUrl);
  setSession({ memberId: 'x', tier: 'raider', rank: 'raider' } as never);
  try {
    await page.consumeBattleNetRedirect();
  } finally {
    setSession(null);
  }
  await page.loadBattleNet();
}

describe('the characters page’s Battle.net sign-in', () => {
  it('adds an unregistered Battle.net character, and re-reads it as registered and linked', async () => {
    sessionStorage.clear();
    const { host, page, caller } = await pageAs('Bloodfen');
    await connectBack(host, caller, page);
    const bySlug = () =>
      Object.fromEntries((page.battleNet?.characters ?? []).map((c) => [c.slug, c]));
    expect(bySlug()['bloodfen-il']?.characterId).toBeTruthy();
    expect(bySlug()['ashfen-il']).toMatchObject({
      characterId: null,
      suggestedClass: 'warrior',
      suggestedSpec: 'fury',
    });

    const added = await host.execute(caller, 'armory-battlenet-add', {
      slug: 'ashfen-il',
      spec: 'protection',
    });
    expect(added.success).toBe(true);
    await page.battleNetAdded();
    const ashfen = page.characters.find((c) => c.name === 'Ashfen Il');
    expect(ashfen).toMatchObject({ class: 'warrior', spec: 'protection', role: 'tank' });
    expect(bySlug()['ashfen-il']?.characterId).toBe(ashfen?.id);
    expect(page.armory[ashfen!.id]).toMatchObject({ slug: 'ashfen-il' });
  });

  it('is null until the member connects, then shows what came back', async () => {
    // The dev fixture persists a connected link in sessionStorage across the redirect (fixtures/battlenet.ts).
    sessionStorage.clear();
    const { host, page, caller } = await pageAs('Bloodfen');
    await page.loadBattleNet();
    expect(page.battleNet).toBeNull();

    await connectBack(host, caller, page);
    expect(page.battleNetBanner).toBe('Battle.net confirmed your characters.');
    expect(page.battleNet?.characters.map((c) => c.slug)).toContain('bloodfen-il');
    expect(location.search).toBe('');
  });

  it('saves nothing when you finish a sign-in someone else started (#454)', async () => {
    sessionStorage.clear();
    const { host, page } = await pageAs('Bloodfen');
    const other = await host.member('Gwendolyn');
    // Gwendolyn sends Bloodfen her connect link; Bloodfen finishes it, signed in as Bloodfen.
    await connectBack(host, host.callerFor(other!), page);
    expect(page.battleNetBannerKind).toBe('error');
    expect(page.battleNetBanner).toContain('someone else’s link');
    expect(page.battleNet).toBeNull();
    // And Gwendolyn can't pick it up afterwards either: the claim was used up.
    const gwen = await host.execute(host.callerFor(other!), 'armory-battlenet-get', {});
    expect((gwen as { data: { link: unknown } }).data.link).toBeNull();
  });

  it('shows ?bnet=error, or a claim id that isn’t one, as an error, then drops it from the address', async () => {
    const { page } = await pageAs('Bloodfen');
    for (const bnet of ['error', 'ok', 'not a claim']) {
      history.pushState(null, '', `/characters?bnet=${encodeURIComponent(bnet)}`);
      page.battleNetBanner = '';
      await page.consumeBattleNetRedirect();
      expect(page.battleNetBannerKind).toBe('error');
      expect(page.battleNetBanner).not.toBe('');
      expect(location.search).toBe('');
    }
  });

  it('ignores an address with no ?bnet= at all', async () => {
    const { page } = await pageAs('Bloodfen');
    history.pushState(null, '', '/characters');
    page.battleNetBanner = 'untouched';
    await page.consumeBattleNetRedirect();
    expect(page.battleNetBanner).toBe('untouched');
  });
});

describe('the characters page’s raid setup', () => {
  it('puts a raid setup on each character’s card, and saves a raid spec change', async () => {
    const { page } = await pageAs('Bloodfen');
    setSession({ memberId: 'x', tier: 'raider', rank: 'raider' } as never);
    document.body.append(page);
    try {
      await new Promise((r) => setTimeout(r, 50));
      const setups = [
        ...(page.shadowRoot?.querySelectorAll('vintage-raid-setup') ?? []),
      ] as (HTMLElement & {
        character: Character | null;
        setSpec(spec: string): Promise<unknown>;
      })[];
      expect(setups).toHaveLength(page.characters.length);
      const bloodfen = setups.find((s) => s.character?.name === 'Bloodfen Il');
      expect(bloodfen?.character?.class).toBe('warrior');
      const next = bloodfen!.character!.spec === 'fury' ? 'arms' : 'fury';
      await bloodfen!.setSpec(next);
      await new Promise((r) => setTimeout(r, 50));
      expect(page.characters.find((c) => c.name === 'Bloodfen Il')?.spec).toBe(next);
    } finally {
      page.remove();
      setSession(null);
    }
  });
});

describe('the characters page, Battle.net first', () => {
  it('puts Battle.net above the cards, has no separate list, and keeps the by-hand form folded', async () => {
    const { page } = await pageAs('Bloodfen');
    setSession({ memberId: 'x', tier: 'raider', rank: 'raider' } as never);
    document.body.append(page);
    try {
      await new Promise((r) => setTimeout(r, 50));
      const root = page.shadowRoot!;
      const headings = [...root.querySelectorAll('h2')].map((h) => h.id);
      expect(headings.indexOf('battlenet')).toBeLessThan(headings.indexOf('yours'));
      expect(headings.indexOf('yours')).toBeLessThan(headings.indexOf('add'));
      expect(root.querySelector('vintage-character-list')).toBeNull();
      const byHand = root.querySelector('details.by-hand') as HTMLDetailsElement;
      expect(byHand.open).toBe(false);

      // Edit details on a card opens the folded form on that character.
      const setup = root.querySelector('vintage-raid-setup') as HTMLElement & { edit(): void };
      setup.edit();
      await new Promise((r) => setTimeout(r, 20));
      const form = root.querySelector('vintage-character-form') as HTMLElement & {
        character: Character | null;
      };
      expect(byHand.open).toBe(true);
      expect(form.character?.id).toBe((setup as unknown as { character: Character }).character.id);
      expect(root.querySelector('#add')?.textContent).toContain('Edit ');

      // Cancel folds it again, back to adding.
      (page as unknown as { cancelEdit(): void }).cancelEdit();
      await new Promise((r) => setTimeout(r, 20));
      expect(byHand.open).toBe(false);
      expect(form.character).toBeNull();
    } finally {
      page.remove();
      setSession(null);
    }
  });

  it('announces a removed card, focuses Yours, and drops an edit of it', async () => {
    const { host, page, caller } = await pageAs('Bloodfen');
    setSession({ memberId: 'x', tier: 'raider', rank: 'raider' } as never);
    document.body.append(page);
    try {
      await host.execute(caller, 'character-add', { name: 'Ashfen', class: 'mage', spec: 'fire' });
      await page.load();
      await new Promise((r) => setTimeout(r, 50));
      const root = page.shadowRoot!;
      const setups = [...root.querySelectorAll('vintage-raid-setup')] as (HTMLElement & {
        character: Character;
        edit(): void;
        remove(): Promise<unknown>;
        confirmRemove(): Promise<unknown>;
      })[];
      const ashfen = setups.find((s) => s.character.name === 'Ashfen')!;
      ashfen.edit();
      await ashfen.remove();
      await ashfen.confirmRemove();
      await new Promise((r) => setTimeout(r, 50));
      expect(page.characters.some((c) => c.name === 'Ashfen')).toBe(false);
      expect(root.querySelector('[role="status"]')?.textContent).toContain('Removed Ashfen');
      expect(root.activeElement?.id).toBe('yours');
      expect((page as unknown as { editing: unknown }).editing).toBeNull();
      expect((root.querySelector('details.by-hand') as HTMLDetailsElement).open).toBe(false);
    } finally {
      page.remove();
      setSession(null);
    }
  });
});

describe('reading the armory', () => {
  it('reads once per load, not again on every change it makes', async () => {
    const host = createFixtureHost();
    await seedFixtures(host);
    const member = await host.member('Bloodfen');
    const inner = createHostClient(host, host.callerFor(member!));
    let reads = 0;
    // A page that re-read on its own change would loop; stop it loudly instead of hanging.
    restore = setCommandClient({
      ...inner,
      read: (async (name: string, input?: unknown) => {
        if (name === 'armory-list' && ++reads > 5) throw new Error('armory-list read in a loop');
        return inner.read(name, input);
      }) as CommandClient['read'],
    });
    open = document.createElement('vintage-characters-page') as Page;
    await open.load();
    await new Promise((done) => setTimeout(done, 20));
    expect(reads).toBe(1);
  });

  it('shows no verification badge or connection hint when armory-list fails, and recovers (#457)', async () => {
    sessionStorage.clear();
    const host = createFixtureHost();
    await seedFixtures(host);
    const member = await host.member('Bloodfen');
    if (!member) throw new Error('no Bloodfen');
    const caller = host.callerFor(member);

    // Verify Bloodfen Il locally without contacting Battle.net, and add a known unverified alt.
    const started = await host.execute<{ authorizeUrl: string }>(
      caller,
      'armory-battlenet-connect-start',
      {},
    );
    if (!started.success || !started.data) throw new Error('connect-start failed');
    const claimId = new URL(started.data.authorizeUrl, 'https://vintage.test').searchParams.get(
      'bnet',
    );
    if (!claimId) throw new Error('no claimId');
    const claimed = await host.execute(caller, 'armory-battlenet-claim', { claimId });
    expect(claimed.success).toBe(true);
    const added = await host.execute(caller, 'character-add', {
      name: 'Handfen',
      class: 'mage',
      spec: 'fire',
    });
    expect(added.success).toBe(true);

    const inner = createHostClient(host, caller);
    let failArmory: false | 'error' | 'reject' = 'error';
    restore = setCommandClient({
      ...inner,
      read: (async (name: string, input?: unknown) => {
        if (name === 'armory-list') {
          if (failArmory === 'error') {
            return {
              success: false,
              error: { code: 'ARMORY_UNAVAILABLE', message: 'Armory is temporarily unavailable' },
            };
          }
          if (failArmory === 'reject') {
            throw new Error('Armory request failed');
          }
        }
        return inner.read(name, input);
      }) as CommandClient['read'],
    });

    const page = document.createElement('vintage-characters-page') as Page;
    open = page;
    setSession({ memberId: member.id, tier: member.tier, rank: member.rank } as never);
    document.body.append(page);

    const cardsByName = () => {
      const cards = [
        ...(page.shadowRoot?.querySelectorAll('vintage-armory-card') ?? []),
      ] as (HTMLElement & { character: Character | null })[];
      return new Map(cards.map((c) => [c.character?.name ?? '', c]));
    };
    const badgeOf = (card: Element) =>
      card.shadowRoot
        ?.querySelector('[part="verified"], [part="unverified"]')
        ?.textContent?.trim() ?? null;
    const hasConnectHint = (card: Element) =>
      [...(card.shadowRoot?.querySelectorAll('[title]') ?? [])].some((node) =>
        (node.getAttribute('title') ?? '').includes('Connect Battle.net to verify it'),
      ) || (card.shadowRoot?.textContent ?? '').includes('Connect Battle.net to verify it');

    try {
      await page.load();
      await new Promise((r) => setTimeout(r, 50));

      // Initial armory-list failure: previously verified character must NOT show Unverified or hint.
      expect(page.armoryError).toBe('Armory is temporarily unavailable');
      expect(page.shadowRoot?.querySelector('p.error[role="alert"]')?.textContent).toContain(
        'Armory is temporarily unavailable',
      );
      let cards = cardsByName();
      const verifiedCard = cards.get('Bloodfen Il')!;
      const unverifiedCard = cards.get('Handfen')!;
      expect(verifiedCard).toBeTruthy();
      expect(unverifiedCard).toBeTruthy();
      expect(badgeOf(verifiedCard)).toBeNull();
      expect(hasConnectHint(verifiedCard)).toBe(false);
      expect(badgeOf(unverifiedCard)).toBeNull();
      expect(hasConnectHint(unverifiedCard)).toBe(false);

      // Recovery: next armory-list succeeds -> Verified for Bloodfen Il, Unverified + hint for Handfen.
      failArmory = false;
      await page.loadArmory();
      await new Promise((r) => setTimeout(r, 50));
      expect(page.armoryError).toBe('');
      cards = cardsByName();
      expect(badgeOf(cards.get('Bloodfen Il')!)).toBe('Verified');
      expect(hasConnectHint(cards.get('Bloodfen Il')!)).toBe(false);
      expect(badgeOf(cards.get('Handfen')!)).toBe('Unverified');
      expect(hasConnectHint(cards.get('Handfen')!)).toBe(true);

      // Subsequent armory-list failure (rejected promise) hides badges again while state is unknown.
      failArmory = 'reject';
      await page.loadArmory();
      await new Promise((r) => setTimeout(r, 50));
      expect(page.armoryError).toBe('Armory request failed');
      cards = cardsByName();
      expect(badgeOf(cards.get('Bloodfen Il')!)).toBeNull();
      expect(hasConnectHint(cards.get('Bloodfen Il')!)).toBe(false);
      expect(badgeOf(cards.get('Handfen')!)).toBeNull();
      expect(hasConnectHint(cards.get('Handfen')!)).toBe(false);

      // Recovery again restores both Verified and Unverified badges.
      failArmory = false;
      await page.loadArmory();
      await new Promise((r) => setTimeout(r, 50));
      expect(page.armoryError).toBe('');
      cards = cardsByName();
      expect(badgeOf(cards.get('Bloodfen Il')!)).toBe('Verified');
      expect(badgeOf(cards.get('Handfen')!)).toBe('Unverified');
    } finally {
      page.remove();
      setSession(null);
      sessionStorage.clear();
    }
  });
});

describe('overlapping reads', () => {
  it('keeps the newest armory when an older read finishes last', async () => {
    const answers: ((r: unknown) => void)[] = [];
    restore = setCommandClient({
      read: (() => new Promise((resolve) => answers.push(resolve))) as never,
      run: async () => ({ success: true }),
    });
    const p = document.createElement('vintage-characters-page') as Page;
    const older = p.loadArmory();
    const newer = p.loadArmory();
    const entry = (surname: string) => ({
      characterId: 'c1',
      name: 'Bloodfen',
      surname,
      status: 'found',
      requestedAt: 1,
      checkedAt: 2,
    });
    answers[1]!({ success: true, data: [entry('Il')] });
    await newer;
    answers[0]!({ success: true, data: [entry('Old')] });
    await older;
    expect(p.armory.c1?.surname).toBe('Il');
  });
});

describe('inFlight', () => {
  it('waits on a link never checked, or asked again since its last check', () => {
    expect(inFlight({ status: 'pending', requestedAt: 1, checkedAt: null })).toBe(true);
    expect(inFlight({ status: 'found', requestedAt: 5, checkedAt: 3 })).toBe(true);
    expect(inFlight({ status: 'found', requestedAt: 3, checkedAt: 5 })).toBe(false);
    expect(inFlight({ status: 'not-found', requestedAt: 3, checkedAt: 5 })).toBe(false);
    // Saved within the cooldown: no fetch was started, so nothing to wait on.
    expect(inFlight({ status: 'pending', requestedAt: 3, checkedAt: null, linkedAt: 5 })).toBe(
      false,
    );
  });
});

const CARD_COMMANDS = [
  'vintage.armory-link',
  'vintage.armory-refresh',
  'vintage.character-main-set',
  'vintage.character-remove',
] as const;

async function settle(): Promise<void> {
  await Updates.next();
  await Updates.next();
}

async function mountedTwoCardPage(now: () => number) {
  const { host, page, caller } = await pageAs('Bloodfen', now);
  await host.execute(caller, 'character-add', { name: 'Pipwick', class: 'mage', spec: 'frost' });
  await page.load();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  setSession({ memberId: 'x', tier: 'raider', rank: 'raider' } as never);
  document.body.append(page);
  await new Promise((r) => setTimeout(r, 50));
  await settle();
  const bloodfen = page.characters.find((c) => c.name === 'Bloodfen Il')!;
  const pipwick = page.characters.find((c) => c.name === 'Pipwick')!;
  return {
    host,
    page,
    warn,
    bloodfen,
    pipwick,
    dispose() {
      warn.mockRestore();
      page.remove();
      setSession(null);
    },
  };
}

function expectOwnedBy(owner: Element): void {
  for (const id of CARD_COMMANDS) {
    expect(CommandRegistry.get(id)?.source.deref()).toBe(owner);
  }
}

describe('page-level character card commands (#458)', () => {
  it('registers once without colliding and routes each command by characterId', async () => {
    let at = FIXTURE_NOW;
    const ctx = await mountedTwoCardPage(() => at);
    try {
      const { host, page, warn, bloodfen, pipwick } = ctx;
      expect(page.shadowRoot?.querySelectorAll('vintage-armory-card')).toHaveLength(2);
      expect(page.shadowRoot?.querySelectorAll('vintage-raid-setup')).toHaveLength(2);
      expect(warn).not.toHaveBeenCalled();
      expectOwnedBy(page);

      // Routes armory-link to Pipwick (both object and positional arguments).
      const linked = await CommandRegistry.execute('vintage.armory-link', {
        characterId: pipwick.id,
        surname: 'Ashgrove',
      });
      expect(linked.success).toBe(true);
      await host.armoryIdle();
      await page.loadArmory();
      expect(page.armory[pipwick.id]).toMatchObject({ surname: 'Ashgrove' });

      const relinked = await CommandRegistry.execute(
        'vintage.armory-link',
        pipwick.id,
        'Thornbury',
      );
      expect(relinked.success).toBe(true);
      await page.loadArmory();
      expect(page.armory[pipwick.id]).toMatchObject({ surname: 'Thornbury' });

      // Routes armory-refresh to Bloodfen (the first card, not last connected) past cooldown.
      at += 11 * 60_000;
      const beforeRefresh = page.armory[bloodfen.id]!.requestedAt;
      const refreshed = await CommandRegistry.execute('vintage.armory-refresh', bloodfen.id);
      expect(refreshed.success).toBe(true);
      await host.armoryIdle();
      await page.loadArmory();
      expect(page.armory[bloodfen.id]!.requestedAt).toBeGreaterThan(beforeRefresh);

      // Routes character-main-set to Pipwick, switching main from Bloodfen.
      const mainSet = await CommandRegistry.execute('vintage.character-main-set', pipwick.id);
      expect(mainSet.success).toBe(true);
      await new Promise((r) => setTimeout(r, 50));
      expect(page.characters.find((c) => c.id === pipwick.id)?.isMain).toBe(true);
      expect(page.characters.find((c) => c.id === bloodfen.id)?.isMain).toBe(false);

      // Routes character-remove to Pipwick's setup only, leaving Bloodfen's untouched.
      const preview = await CommandRegistry.execute('vintage.character-remove', {
        characterId: pipwick.id,
      });
      expect(preview.success).toBe(true);
      await settle();
      const liveSetups = [
        ...(page.shadowRoot?.querySelectorAll<VintageRaidSetup>('vintage-raid-setup') ?? []),
      ];
      expect(liveSetups.find((s) => s.character?.id === pipwick.id)?.pendingRemove?.id).toBe(
        pipwick.id,
      );
      expect(liveSetups.find((s) => s.character?.id === bloodfen.id)?.pendingRemove).toBeNull();
    } finally {
      ctx.dispose();
    }
  });

  it('rejects unknown ids, other members’ character ids, and missing parameters', async () => {
    const ctx = await mountedTwoCardPage(() => FIXTURE_NOW);
    try {
      const gwen = await ctx.host.member('Gwendolyn');
      const gwenMe = await ctx.host.execute(ctx.host.callerFor(gwen!), 'member-me', {});
      const otherId = (gwenMe as { data: { characters: Character[] } }).data.characters[0]!.id;

      for (const badId of ['no-such-character', otherId]) {
        for (const cmd of CARD_COMMANDS) {
          expect(await CommandRegistry.execute(cmd, badId)).toMatchObject({
            success: false,
            error: { code: 'CHARACTER_NOT_FOUND' },
          });
        }
      }
      for (const badInput of [undefined, '', 42, {}]) {
        for (const cmd of CARD_COMMANDS) {
          expect(await CommandRegistry.execute(cmd, badInput)).toMatchObject({
            success: false,
            error: { code: 'INVALID_PARAMETERS' },
          });
        }
      }
    } finally {
      ctx.dispose();
    }
  });

  it('keeps routing through card removal, page disconnect, and page reconnection', async () => {
    let at = FIXTURE_NOW;
    const ctx = await mountedTwoCardPage(() => at);
    try {
      const { page, warn, bloodfen, pipwick } = ctx;

      // Remove Pipwick through the routed command and its confirmation.
      expect((await CommandRegistry.execute('vintage.character-remove', pipwick.id)).success).toBe(
        true,
      );
      await settle();
      const setups = [
        ...(page.shadowRoot?.querySelectorAll<VintageRaidSetup>('vintage-raid-setup') ?? []),
      ];
      const pipSetup = setups.find((s) => s.character?.id === pipwick.id)!;
      expect((await pipSetup.confirmRemove()).success).toBe(true);
      await new Promise((r) => setTimeout(r, 50));
      await settle();

      // Commands remain registered; removed id fails cleanly; remaining card still routes.
      expect(page.characters.map((c) => c.id)).toEqual([bloodfen.id]);
      expectOwnedBy(page);
      expect(await CommandRegistry.execute('vintage.armory-refresh', pipwick.id)).toMatchObject({
        success: false,
        error: { code: 'CHARACTER_NOT_FOUND' },
      });
      at += 11 * 60_000;
      expect((await CommandRegistry.execute('vintage.armory-refresh', bloodfen.id)).success).toBe(
        true,
      );

      // Disconnect unregisters all four commands; reconnect re-registers and routes both card types.
      page.remove();
      for (const id of CARD_COMMANDS) {
        expect(CommandRegistry.get(id)).toBeUndefined();
      }

      document.body.append(page);
      await new Promise((r) => setTimeout(r, 50));
      await settle();
      expectOwnedBy(page);
      expect(warn).not.toHaveBeenCalled();

      at += 11 * 60_000;
      expect((await CommandRegistry.execute('vintage.armory-refresh', bloodfen.id)).success).toBe(
        true,
      );
      expect((await CommandRegistry.execute('vintage.character-remove', bloodfen.id)).success).toBe(
        true,
      );
      const reconnectedSetup =
        page.shadowRoot?.querySelector<VintageRaidSetup>('vintage-raid-setup');
      expect(reconnectedSetup?.pendingRemove?.id).toBe(bloodfen.id);
    } finally {
      ctx.dispose();
    }
  });

  it('preserves CommandRegistry ownership when another owner replaces a command before disconnect', async () => {
    const { page } = await pageAs('Bloodfen');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const replacement: CommandEntry = {
      id: 'vintage.armory-refresh',
      label: 'Other owner',
      execute: () => success({ owner: 'other' }),
      canExecute: true,
      when: true,
      source: new WeakRef(document.body),
    };
    setSession({ memberId: 'x', tier: 'raider', rank: 'raider' } as never);
    document.body.append(page);
    try {
      await new Promise((r) => setTimeout(r, 50));
      expectOwnedBy(page);
      CommandRegistry.register('vintage.armory-refresh', replacement);
      page.remove();

      // Disconnecting the page must not clobber the replacement entry it no longer owns,
      // while still unregistering the commands it still owns.
      expect(CommandRegistry.get('vintage.armory-refresh')).toBe(replacement);
      expect(CommandRegistry.get('vintage.armory-link')).toBeUndefined();
      expect(CommandRegistry.get('vintage.character-main-set')).toBeUndefined();
      expect(CommandRegistry.get('vintage.character-remove')).toBeUndefined();
    } finally {
      CommandRegistry.unregister('vintage.armory-refresh', replacement);
      warn.mockRestore();
      page.remove();
      setSession(null);
    }
  });
});
