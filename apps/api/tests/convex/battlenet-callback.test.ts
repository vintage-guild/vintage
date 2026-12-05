// The Battle.net OAuth callback over convex-test, Blizzard faked: it never records a sign-in
// itself, only holds it for the member who started it to claim from the signed-in site (#454).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { components } from '../../convex/_generated/api';
import { GUILD_ID } from '../../convex/commands';
import { issueState } from '../../src/battlenet-oauth';
import { createConvexBackend } from './harness';

const SECRET = 'bnet-state-test-secret';
const ENV = {
  BLIZZARD_CLIENT_ID: 'client',
  BLIZZARD_CLIENT_SECRET: 'secret',
  BLIZZARD_REGION: 'us',
  VINTAGE_BNET_STATE_SECRET: SECRET,
  CONVEX_SITE_URL: 'https://api.example.test',
  SITE_URL: 'https://site.example.test',
  VINTAGE_CONFIRM_SECRET: 'confirm-test-secret',
};

/** Blizzard: a token for anything, one account with one character, no armory profiles. */
function fakeBlizzard(characterCount = 1): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    if (url.includes('/token')) {
      return json({ access_token: 'tok', token_type: 'bearer', expires_in: 3600 });
    }
    if (url.includes('/profile/user/wow')) {
      return json({
        id: 4242,
        wow_accounts: [
          {
            characters: Array.from({ length: characterCount }, (_, i) => ({
              id: i + 1,
              name: i === 0 ? 'Mendfen' : `Fen${i}`,
              surname: 'Il',
              level: 40,
            })),
          },
        ],
      });
    }
    return json({}, 404);
  }) as typeof fetch;
}

let saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved = Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]]));
  Object.assign(process.env, ENV);
  vi.stubGlobal('fetch', fakeBlizzard());
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  vi.unstubAllGlobals();
});

describe('/armory/battlenet/callback', () => {
  it('holds the sign-in under a claim id and redirects with it, recording nothing', {
    timeout: 30_000,
  }, async () => {
    const t = await createConvexBackend();
    const state = await issueState(SECRET, { memberId: 'm-alice', guildId: GUILD_ID }, Date.now());
    const res = await t.fetch(
      `/armory/battlenet/callback?code=abc&state=${encodeURIComponent(state)}`,
      { method: 'GET', redirect: 'manual' },
    );
    expect(res.status).toBe(302);
    const location = res.headers.get('Location') ?? '';
    const claimId = new URL(location).searchParams.get('bnet') ?? '';
    expect(location.startsWith('https://site.example.test/characters?bnet=')).toBe(true);
    expect(claimId).toMatch(/^[0-9a-f]{32}$/);

    const link = await t.run((ctx) =>
      ctx.runQuery(components.armory.battlenet.get, { guildId: GUILD_ID, memberId: 'm-alice' }),
    );
    expect(link).toBeNull();
    const held = await t.run((ctx) =>
      ctx.runMutation(components.armory.battlenet.take, { guildId: GUILD_ID, claimId }),
    );
    expect(held).toMatchObject({
      memberId: 'm-alice',
      bnetAccountId: 4242,
      characters: [{ slug: 'mendfen-il' }],
    });
  });

  it('says error, not a dead claim id, when the hold is refused', { timeout: 30_000 }, async () => {
    // More characters than a hold takes (200): the hold refuses, so there's nothing to claim.
    vi.stubGlobal('fetch', fakeBlizzard(201));
    const t = await createConvexBackend();
    const state = await issueState(SECRET, { memberId: 'm-alice', guildId: GUILD_ID }, Date.now());
    const res = await t.fetch(
      `/armory/battlenet/callback?code=abc&state=${encodeURIComponent(state)}`,
      { method: 'GET', redirect: 'manual' },
    );
    expect(res.headers.get('Location')).toBe('https://site.example.test/characters?bnet=error');
  });

  it('sends a forged or missing state back with an error, holding nothing', async () => {
    const t = await createConvexBackend();
    const forged = await issueState('wrong-secret', { memberId: 'm-x', guildId: GUILD_ID }, 0);
    for (const query of [`code=abc&state=${encodeURIComponent(forged)}`, 'code=abc']) {
      const res = await t.fetch(`/armory/battlenet/callback?${query}`, {
        method: 'GET',
        redirect: 'manual',
      });
      expect(res.headers.get('Location')).toBe('https://site.example.test/characters?bnet=error');
    }
  });
});
