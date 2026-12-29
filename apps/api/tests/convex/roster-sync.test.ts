// Guild roster sync over convex-test with a faked Blizzard API: verifies bounded concurrency
// (four characters at a time), rate-limit pacing, failure isolation within a wave (including
// unexpected rejections), and saved state equivalence (#601).
import { performance } from 'node:perf_hooks';
import { createForeverApi } from '@vintage/forever-api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { internal } from '../../convex/_generated/api';
import { enrichRosterBatch } from '../../convex/armory';
import { GUILD_ID } from '../../convex/commands';
import { rosterStore } from '../../convex/stores';
import { createConvexBackend } from './harness';

const BASE_ENV = {
  BLIZZARD_CLIENT_SECRET: 'roster-test-secret',
  BLIZZARD_REGION: 'us',
  BLIZZARD_GUILD_SLUG: 'vintage',
  VINTAGE_CONFIRM_SECRET: 'roster-confirm-secret',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface FakeRosterOptions {
  count: number;
  delayMs?: number;
  failProfileStatus?: Record<string, number>;
  throwProfile?: Set<string>;
  failProfessions?: Set<string>;
}

const buildRosterMembers = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    character: {
      id: i + 1,
      name: `Hero${String(i + 1).padStart(2, '0')}`,
      surname: 'Vintage',
      level: 60,
    },
    rank: i % 6,
  }));

function buildCharacterResponse(
  url: string,
  slug: string,
  options: Pick<FakeRosterOptions, 'failProfileStatus' | 'throwProfile' | 'failProfessions'>,
): Response {
  const idx = Number(slug.replace(/^hero(\d+)-vintage$/, '$1'));
  if (url.includes('/character-media')) {
    return json({ assets: [{ key: 'avatar', value: `https://render.example/${slug}.jpg` }] });
  }
  if (url.includes('/specializations')) {
    return json({
      specialization_groups: [
        {
          is_active: true,
          specializations: [{ specialization: { name: 'Protection' }, spent_points: 31 }],
        },
      ],
    });
  }
  if (url.includes('/professions')) {
    if (options.failProfessions?.has(slug)) return json({ detail: 'rate limited' }, 429);
    return json({
      primaries: [
        {
          profession: { id: 164, name: 'Blacksmithing' },
          tiers: [
            {
              skill_points: 300,
              max_skill_points: 300,
              known_recipes: [{ id: 1000 + idx, name: `Recipe ${idx}` }],
            },
          ],
        },
      ],
      secondaries: [],
    });
  }
  if (options.throwProfile?.has(slug)) throw new TypeError(`network down for ${slug}`);
  const status = options.failProfileStatus?.[slug];
  if (status !== undefined) return json({}, status);
  return json({
    id: idx,
    name: `Hero${String(idx).padStart(2, '0')}`,
    surname: 'Vintage',
    level: 60,
    character_class: { id: 1, name: 'Warrior' },
    race: { id: 1, name: 'Human' },
  });
}

const isProfileEndpoint = (url: string, slug: string | undefined): slug is string =>
  Boolean(slug) &&
  !url.includes('/character-media') &&
  !url.includes('/specializations') &&
  !url.includes('/professions');

function maxPerSecond(timestamps: number[]): number {
  let peak = 0;
  for (let i = 0; i < timestamps.length; i++) {
    const start = timestamps[i] ?? 0;
    let j = i;
    while (j < timestamps.length && (timestamps[j] ?? 0) - start < 1000) j++;
    peak = Math.max(peak, j - i);
  }
  return peak;
}

function makeFakeBlizzard(options: FakeRosterOptions) {
  const rosterMembers = buildRosterMembers(options.count);
  const delayMs = options.delayMs ?? 0;

  let inFlightHttp = 0;
  let peakHttp = 0;
  let inFlightProfiles = 0;
  let peakProfiles = 0;
  const activeCharCounts = new Map<string, number>();
  let peakChars = 0;
  const profileOrder: string[] = [];
  const requestTimestamps: number[] = [];

  const trackStart = (slug: string | undefined, profile: boolean) => {
    requestTimestamps.push(performance.now());
    inFlightHttp++;
    peakHttp = Math.max(peakHttp, inFlightHttp);
    if (profile && slug) {
      profileOrder.push(slug);
      inFlightProfiles++;
      peakProfiles = Math.max(peakProfiles, inFlightProfiles);
    }
    if (slug) {
      activeCharCounts.set(slug, (activeCharCounts.get(slug) ?? 0) + 1);
      peakChars = Math.max(peakChars, activeCharCounts.size);
    }
  };

  const trackEnd = (slug: string | undefined, profile: boolean) => {
    inFlightHttp--;
    if (profile) inFlightProfiles--;
    if (!slug) return;
    const left = (activeCharCounts.get(slug) ?? 1) - 1;
    if (left <= 0) activeCharCounts.delete(slug);
    else activeCharCounts.set(slug, left);
  };

  const fakeFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    const slug = url.match(/\/profile\/wow\/character\/([^/?]+)/)?.[1];
    const profile = isProfileEndpoint(url, slug);
    trackStart(slug, profile);
    try {
      await (delayMs > 0 ? delay(delayMs) : Promise.resolve());
      if (url.includes('/token')) {
        return json({ access_token: 'tok', token_type: 'bearer', expires_in: 3600 });
      }
      if (url.includes('/data/wow/guild/')) return json({ members: rosterMembers });
      return slug ? buildCharacterResponse(url, slug, options) : json({}, 404);
    } finally {
      trackEnd(slug, profile);
    }
  }) as typeof fetch;

  return {
    fakeFetch,
    metrics: () => ({
      peakHttp,
      peakProfiles,
      peakChars,
      profileOrder,
      maxRequestsPerSecond: maxPerSecond(requestTimestamps),
    }),
  };
}

const readRoster = (t: Awaited<ReturnType<typeof createConvexBackend>>) =>
  t.run(async (ctx) => {
    const store = rosterStore(ctx);
    const [entries, recipes] = await Promise.all([
      store.listEntries(GUILD_ID),
      store.listRecipes(GUILD_ID),
    ]);
    return { entries, recipes };
  });

let savedEnv: Record<string, string | undefined> = {};
let clientSeq = 0;

beforeEach(() => {
  const keys = [...Object.keys(BASE_ENV), 'BLIZZARD_CLIENT_ID', 'VINTAGE_GAME_FLAVOR'];
  savedEnv = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  Object.assign(process.env, BASE_ENV, {
    BLIZZARD_CLIENT_ID: `roster-test-client-${++clientSeq}`,
  });
  delete process.env.VINTAGE_GAME_FLAVOR;
});

afterEach(() => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  vi.unstubAllGlobals();
});

describe('armory:rosterSync', () => {
  it('fetches four characters at a time and saves every entry and recipe', {
    timeout: 30_000,
  }, async () => {
    // 10 characters: two full waves of 4 plus a partial tail wave of 2.
    const fake = makeFakeBlizzard({ count: 10, delayMs: 25 });
    vi.stubGlobal('fetch', fake.fakeFetch);

    const t = await createConvexBackend();
    await t.action(internal.armory.rosterSync, { guildId: GUILD_ID });

    const { peakChars, peakProfiles, peakHttp, profileOrder } = fake.metrics();
    expect(peakChars).toBe(4);
    expect(peakProfiles).toBe(4);
    expect(peakHttp).toBeLessThanOrEqual(12);
    expect(profileOrder).toHaveLength(10);

    const { entries, recipes } = await readRoster(t);
    expect(entries).toHaveLength(10);
    expect(recipes).toHaveLength(10);
    for (const entry of entries) {
      expect(entry).toMatchObject({
        status: 'found',
        className: 'Warrior',
        raceName: 'Human',
        activeSpec: 'Protection',
        professions: [{ name: 'Blacksmithing', level: 300, maxLevel: 300 }],
        avatarUrl: `https://render.example/${entry.slug}.jpg`,
        profileUrl: `https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/${entry.slug}`,
        error: null,
      });
      const row = recipes.find((r) => r.entryId === entry.id);
      expect(row?.recipes).toEqual([
        {
          id: 1000 + entry.blizzardId,
          name: `Recipe ${entry.blizzardId}`,
          profession: 'Blacksmithing',
        },
      ]);
    }
  });

  it('isolates failed characters within a wave without affecting the others', {
    timeout: 30_000,
  }, async () => {
    const fake = makeFakeBlizzard({
      count: 8,
      delayMs: 15,
      failProfileStatus: {
        'hero02-vintage': 503,
        'hero03-vintage': 404,
      },
      throwProfile: new Set(['hero05-vintage']),
      failProfessions: new Set(['hero06-vintage']),
    });
    vi.stubGlobal('fetch', fake.fakeFetch);

    const t = await createConvexBackend();
    await t.action(internal.armory.rosterSync, { guildId: GUILD_ID });

    expect(fake.metrics().peakChars).toBe(4);

    const { entries, recipes } = await readRoster(t);
    const bySlug = new Map(entries.map((e) => [e.slug, e]));
    const recipesBySlug = new Map(
      recipes.map((r) => [entries.find((e) => e.id === r.entryId)?.slug ?? '', r.recipes]),
    );

    expect(entries).toHaveLength(8);
    expect(bySlug.get('hero02-vintage')).toMatchObject({
      status: 'error',
      error: expect.stringContaining('503'),
    });
    expect(bySlug.get('hero03-vintage')).toMatchObject({
      status: 'error',
      error: 'Not in the armory yet',
    });
    expect(bySlug.get('hero05-vintage')).toMatchObject({
      status: 'error',
      error: expect.stringContaining('network down'),
    });
    // Partial failure (/professions 429) still saves the profile and omits professions/recipes.
    expect(bySlug.get('hero06-vintage')).toMatchObject({
      status: 'found',
      className: 'Warrior',
      activeSpec: 'Protection',
      professions: [],
      avatarUrl: 'https://render.example/hero06-vintage.jpg',
    });
    expect(recipesBySlug.has('hero06-vintage')).toBe(false);

    // Siblings in both waves succeed completely with their recipes.
    for (const okSlug of ['hero01-vintage', 'hero04-vintage', 'hero07-vintage', 'hero08-vintage']) {
      const entry = bySlug.get(okSlug);
      expect(entry).toMatchObject({
        status: 'found',
        className: 'Warrior',
        raceName: 'Human',
        activeSpec: 'Protection',
        professions: [{ name: 'Blacksmithing', level: 300, maxLevel: 300 }],
        error: null,
      });
      expect(recipesBySlug.get(okSlug)).toEqual([
        {
          id: 1000 + (entry?.blizzardId ?? 0),
          name: `Recipe ${entry?.blizzardId}`,
          profession: 'Blacksmithing',
        },
      ]);
    }
  });

  it('turns an unexpected fetch rejection into that character’s error without dropping siblings', {
    timeout: 30_000,
  }, async () => {
    const members = Array.from({ length: 4 }, (_, i) => ({
      blizzardId: i + 1,
      name: `Hero0${i + 1}`,
      surname: 'Vintage',
      slug: `hero0${i + 1}-vintage`,
      level: 60,
      guildRank: i,
    }));
    const api = createForeverApi({
      region: 'us',
      clientId: 'unused',
      clientSecret: 'unused',
    });

    const enriched = await enrichRosterBatch(
      api,
      members,
      'forever',
      async (_api, _region, ref) => {
        if (ref.name === 'Hero02') throw new Error('unexpected parser boom');
        return {
          status: 'found',
          className: 'Warrior',
          raceName: 'Human',
          activeSpec: 'Protection',
          professions: [],
          recipes: [],
          avatarUrl: null,
          profileUrl: `https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/${ref.name.toLowerCase()}-vintage`,
        };
      },
    );

    expect(enriched.map((e) => e.slug)).toEqual(members.map((m) => m.slug));
    const t = await createConvexBackend();
    const recorded = await t.mutation(internal.armory.rosterRecord, { members, enriched });
    expect(recorded.success).toBe(true);

    const { entries } = await readRoster(t);
    const bySlug = new Map(entries.map((e) => [e.slug, e]));
    expect(bySlug.get('hero02-vintage')).toMatchObject({
      status: 'error',
      error: 'unexpected parser boom',
    });
    for (const okSlug of ['hero01-vintage', 'hero03-vintage', 'hero04-vintage']) {
      expect(bySlug.get(okSlug)).toMatchObject({ status: 'found', className: 'Warrior' });
    }
  });

  it('syncs a full 60-character batch under Blizzard’s 100 req/s limit even at zero API latency', {
    timeout: 30_000,
  }, async () => {
    const fake = makeFakeBlizzard({ count: 62 });
    vi.stubGlobal('fetch', fake.fakeFetch);

    const t = await createConvexBackend();
    await t.action(internal.armory.rosterSync, { guildId: GUILD_ID });

    const { peakChars, peakHttp, profileOrder, maxRequestsPerSecond } = fake.metrics();
    expect(peakChars).toBe(4);
    expect(peakHttp).toBeLessThanOrEqual(12);
    expect(profileOrder).toHaveLength(60);
    expect(maxRequestsPerSecond).toBeLessThanOrEqual(85);

    const { entries, recipes } = await readRoster(t);
    expect(entries).toHaveLength(62);
    expect(entries.filter((e) => e.status === 'found')).toHaveLength(60);
    expect(entries.filter((e) => e.status === 'pending').map((e) => e.blizzardId)).toEqual([
      61, 62,
    ]);
    expect(recipes).toHaveLength(60);
  });
});
