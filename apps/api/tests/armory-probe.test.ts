import { fetchRosterEntry } from '@vintage/armory/commands';
import {
  type CharacterProfessions,
  createForeverApi,
  type FetchLike,
  OAUTH_TOKEN_URL,
} from '@vintage/forever-api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  characterPath,
  checkRetailProfessionTiers,
  createFixtureFetch,
  guildRosterPath,
  main,
  parseProbeArgs,
  runArmoryProbe,
} from '../scripts/armory-probe';

afterEach(() => {
  vi.unstubAllGlobals();
});

const stubNoExternalFetch = () => {
  const spy = vi.fn(() => {
    throw new Error('External network fetch is forbidden in offline probe tests');
  });
  vi.stubGlobal('fetch', spy);
  return spy;
};

describe('parseProbeArgs', () => {
  it('defaults to Forever with <Name> <Surname> [region] and live credentials', () => {
    const parsed = parseProbeArgs(['Judgement', 'Judy', 'eu'], {
      BLIZZARD_CLIENT_ID: 'cid',
      BLIZZARD_CLIENT_SECRET: 'csec',
      BLIZZARD_GUILD_SLUG: 'vintage',
      BLIZZARD_GUILD_REALM: 'terenas',
    });
    expect(parsed).toEqual({
      ok: true,
      config: {
        flavor: 'forever',
        region: 'eu',
        ref: { name: 'Judgement', surname: 'Judy' },
        raw: false,
        offline: false,
        clientId: 'cid',
        clientSecret: 'csec',
        guildSlug: 'vintage',
      },
    });
  });

  it('parses retail mode from --retail, --flavor, or VINTAGE_GAME_FLAVOR and slugs realms', () => {
    const env = { BLIZZARD_CLIENT_ID: 'cid', BLIZZARD_CLIENT_SECRET: 'csec' };
    const viaFlag = parseProbeArgs(
      [
        '--retail',
        'Thrall',
        'Area 52',
        'us',
        '--guild',
        'Mistakes Were Made',
        '--guild-realm',
        "Kel'Thuzad",
        '--raw',
      ],
      env,
    );
    expect(viaFlag).toEqual({
      ok: true,
      config: {
        flavor: 'retail',
        region: 'us',
        ref: { name: 'Thrall', surname: '', realm: 'area-52' },
        raw: true,
        offline: false,
        clientId: 'cid',
        clientSecret: 'csec',
        guildSlug: 'mistakes-were-made',
        guildRealm: 'kelthuzad',
      },
    });

    const viaFlavor = parseProbeArgs(['--flavor=retail', 'Thrall', 'Terenas'], env);
    expect(viaFlavor.ok && viaFlavor.config.flavor).toBe('retail');
    expect(viaFlavor.ok && viaFlavor.config.ref).toEqual({
      name: 'Thrall',
      surname: '',
      realm: 'terenas',
    });

    const viaEnv = parseProbeArgs(['Thrall', 'Terenas'], {
      ...env,
      VINTAGE_GAME_FLAVOR: 'retail',
      BLIZZARD_GUILD_REALM: 'Terenas',
    });
    expect(viaEnv.ok && viaEnv.config).toMatchObject({
      flavor: 'retail',
      ref: { name: 'Thrall', surname: '', realm: 'terenas' },
      guildRealm: 'terenas',
    });
  });

  it('supports offline fixture mode without credentials and provides flavor defaults', () => {
    const retailDefault = parseProbeArgs(['--retail', '--offline'], {});
    expect(retailDefault).toEqual({
      ok: true,
      config: {
        flavor: 'retail',
        region: 'us',
        ref: { name: 'Thrall', surname: '', realm: 'terenas' },
        raw: false,
        offline: true,
        clientId: 'offline-fixture-id',
        clientSecret: 'offline-fixture-secret',
      },
    });

    const foreverDefault = parseProbeArgs(['--fixtures'], {
      // Real env secrets must not be used in offline mode.
      BLIZZARD_CLIENT_ID: 'real-id',
      BLIZZARD_CLIENT_SECRET: 'real-secret',
    });
    expect(foreverDefault).toEqual({
      ok: true,
      config: {
        flavor: 'forever',
        region: 'us',
        ref: { name: 'Judgement', surname: 'Judy' },
        raw: false,
        offline: true,
        clientId: 'offline-fixture-id',
        clientSecret: 'offline-fixture-secret',
      },
    });
  });

  it('rejects invalid flags, missing credentials, conflicts, and bad regions', () => {
    expect(parseProbeArgs(['Judgement', 'Judy'], {}).ok).toBe(false);
    expect(parseProbeArgs(['--retail', '--flavor', 'forever', '--offline'], {}).ok).toBe(false);
    expect(parseProbeArgs(['--guild-realm', 'terenas', '--offline'], {}).ok).toBe(false);
    expect(parseProbeArgs(['--unknown', '--offline'], {}).ok).toBe(false);
    expect(parseProbeArgs(['--flavor'], {}).ok).toBe(false);
    expect(parseProbeArgs(['--flavor='], {}).ok).toBe(false);
    expect(parseProbeArgs(['--retail', '--offline', 'Thrall', 'terenas', 'cn'], {}).ok).toBe(false);
    expect(parseProbeArgs(['--retail', '--offline', 'Thrall'], {}).ok).toBe(false);
  });
});

describe('retail offline probe', () => {
  it('checks retail namespaces, realm paths, connected-realm roster, and profession tier selection without external calls', async () => {
    const globalFetch = stubNoExternalFetch();
    const parsed = parseProbeArgs(['--retail', '--offline'], {});
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const requests: { url: string; method: string }[] = [];
    const baseFixture = createFixtureFetch({
      flavor: parsed.config.flavor,
      region: parsed.config.region,
      ref: parsed.config.ref,
    });
    const spyFetch: FetchLike = async (url, init) => {
      requests.push({ url, method: init.method ?? 'GET' });
      return baseFixture(url, init);
    };

    const lines: string[] = [];
    const result = await runArmoryProbe(parsed.config, {
      fetch: spyFetch,
      log: (line) => lines.push(line),
    });

    expect(globalFetch).not.toHaveBeenCalled();
    expect(result.ok).toBe(true);
    expect(result.flavor).toBe('retail');
    expect(result.guild).toBe('example-guild');
    expect(result.guildRealm).toBe('terenas');
    expect(result.checks.map((c) => [c.name, c.ok])).toEqual([
      ['profile', true],
      ['professions shape', true],
      ['professions schema', true],
      ['profession levels', true],
      ['profession tier', true],
      ['static profession tier', true],
      ['roster entry', true],
      ['guild roster', true],
    ]);

    const byName = new Map(result.checks.map((c) => [c.name, c]));
    // Highest tier id (2872 / 2875) wins over Classic's 300/300.
    expect(byName.get('profession levels')?.note).toBe('Blacksmithing 65/100, Cooking 50/100');
    expect(byName.get('profession tier')?.note).toContain('tier 2872');
    expect(byName.get('profession tier')?.note).toContain('tier 2875');
    expect(byName.get('profession tier')?.note).toContain('2 current-tier recipe(s)');
    expect(byName.get('static profession tier')?.note).toContain('static-us');
    expect(byName.get('static profession tier')?.note).toContain('tier 2872');
    expect(byName.get('roster entry')?.note).toContain(
      'https://worldofwarcraft.blizzard.com/en-us/character/us/terenas/thrall',
    );
    expect(byName.get('guild roster')?.note).toBe('3 member(s) across 2 realm(s)');

    const apiUrls = requests.filter((r) => r.url !== OAUTH_TOKEN_URL).map((r) => new URL(r.url));
    expect(apiUrls.every((u) => u.origin === 'https://us.api.blizzard.com')).toBe(true);
    // Every profile request uses profile-us (never profile-forever-us) and realm-qualified paths.
    const profileUrls = apiUrls.filter((u) => !u.pathname.startsWith('/data/wow/profession/'));
    expect(profileUrls.length).toBeGreaterThan(0);
    expect(profileUrls.every((u) => u.searchParams.get('namespace') === 'profile-us')).toBe(true);
    expect(profileUrls.some((u) => u.pathname === '/profile/wow/character/terenas/thrall')).toBe(
      true,
    );
    expect(
      profileUrls.some((u) => u.pathname === '/data/wow/guild/terenas/example-guild/roster'),
    ).toBe(true);

    // Static requests use static-us and fetch only the newest skill tier (2872), never 2477 or 2822.
    const staticUrls = apiUrls.filter((u) => u.pathname.startsWith('/data/wow/profession/'));
    expect(staticUrls.length).toBeGreaterThan(0);
    expect(staticUrls.every((u) => u.searchParams.get('namespace') === 'static-us')).toBe(true);
    expect(staticUrls.some((u) => u.pathname === '/data/wow/profession/164')).toBe(true);
    expect(staticUrls.some((u) => u.pathname === '/data/wow/profession/164/skill-tier/2872')).toBe(
      true,
    );
    expect(staticUrls.some((u) => u.pathname.includes('/skill-tier/2477'))).toBe(false);
    expect(staticUrls.some((u) => u.pathname.includes('/skill-tier/2822'))).toBe(false);

    // Output never leaks credentials or bearer tokens.
    const output = lines.join('\n');
    expect(output).not.toContain('offline-fixture-id');
    expect(output).not.toContain('offline-fixture-secret');
    expect(output).not.toContain('offline-fixture-token');
  });

  it('handles non-ASCII character names, slugged realms, EU region, and connected-realm guild lookups', async () => {
    stubNoExternalFetch();
    const parsed = parseProbeArgs(
      ['--retail', '--offline', 'Krøhn', "Kel'Thuzad", 'eu', '--guild-realm', 'Area 52'],
      {},
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const result = await runArmoryProbe(parsed.config, { log: () => {} });
    expect(result.ok).toBe(true);
    expect(result.region).toBe('eu');
    expect(result.ref).toEqual({ name: 'Krøhn', surname: '', realm: 'kelthuzad' });
    expect(result.guildRealm).toBe('area-52');
    expect(characterPath(result.ref)).toBe('/profile/wow/character/kelthuzad/kr%C3%B8hn');
    expect(guildRosterPath('example-guild', result.guildRealm)).toBe(
      '/data/wow/guild/area-52/example-guild/roster',
    );
  });

  it('derives retail guild slug from guild.name and guild realm from profile.guild.realm when guild.slug is absent', async () => {
    stubNoExternalFetch();
    const base = createFixtureFetch({
      flavor: 'retail',
      region: 'us',
      ref: { name: 'Jaina', surname: '', realm: 'area-52' },
      guild: 'mistakes-were-made',
      guildRealm: 'terenas',
    });
    const fetchWithoutGuildSlug: FetchLike = async (url, init) => {
      const res = await base(url, init);
      if (url.includes('/profile/wow/character/area-52/jaina?')) {
        const body = (await res.json()) as Record<string, unknown>;
        body.guild = {
          name: 'Mistakes Were Made',
          realm: { slug: 'terenas', name: 'Terenas' },
        };
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return res;
    };

    const result = await runArmoryProbe(
      {
        flavor: 'retail',
        region: 'us',
        ref: { name: 'Jaina', surname: '', realm: 'area-52' },
        raw: false,
        offline: true,
        clientId: 'offline-fixture-id',
        clientSecret: 'offline-fixture-secret',
      },
      { fetch: fetchWithoutGuildSlug, log: () => {} },
    );
    expect(result.ok).toBe(true);
    expect(result.guild).toBe('mistakes-were-made');
    expect(result.guildRealm).toBe('terenas');
  });
});

describe('Forever offline probe (unchanged behavior)', () => {
  it('keeps Forever namespaces, surname paths, and six Forever checks intact without external calls', async () => {
    const globalFetch = stubNoExternalFetch();
    const parsed = parseProbeArgs(['--offline'], {});
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const requests: string[] = [];
    const baseFixture = createFixtureFetch({
      flavor: 'forever',
      region: 'us',
      ref: parsed.config.ref,
    });
    const spyFetch: FetchLike = async (url, init) => {
      requests.push(url);
      return baseFixture(url, init);
    };

    const result = await runArmoryProbe(parsed.config, {
      fetch: spyFetch,
      log: () => {},
    });

    expect(globalFetch).not.toHaveBeenCalled();
    expect(result.ok).toBe(true);
    expect(result.flavor).toBe('forever');
    expect(result.guild).toBe('vintage');
    expect(result.guildRealm).toBeUndefined();
    expect(result.checks.map((c) => [c.name, c.ok])).toEqual([
      ['profile', true],
      ['professions shape', true],
      ['professions schema', true],
      ['profession levels', true],
      ['roster entry', true],
      ['guild roster', true],
    ]);

    const byName = new Map(result.checks.map((c) => [c.name, c]));
    expect(byName.get('profession levels')?.note).toBe('Blacksmithing 150/225, Cooking 50/75');
    expect(byName.get('roster entry')?.note).toBe('Protection Paladin, 2 profession(s)');
    expect(byName.get('guild roster')?.note).toBe('2 member(s)');

    const apiUrls = requests.filter((u) => u !== OAUTH_TOKEN_URL).map((u) => new URL(u));
    expect(apiUrls.every((u) => u.searchParams.get('namespace') === 'profile-forever-us')).toBe(
      true,
    );
    expect(apiUrls.some((u) => u.pathname === '/profile/wow/character/judgement-judy')).toBe(true);
    expect(apiUrls.some((u) => u.pathname === '/data/wow/guild/vintage/roster')).toBe(true);
    expect(apiUrls.some((u) => u.pathname.startsWith('/data/wow/profession/'))).toBe(false);
  });
});

describe('falsifiable checks and strict fixtures', () => {
  it('fails checkRetailProfessionTiers when Forever tier aggregation leaks an older tier', async () => {
    const professions: CharacterProfessions = {
      primaries: [
        {
          profession: { id: 164, name: 'Blacksmithing' },
          tiers: [
            {
              tier: { id: 2477, name: 'Classic Blacksmithing' },
              skill_points: 300,
              max_skill_points: 300,
              known_recipes: [{ id: 101, name: 'Copper Chain Belt' }],
            },
            {
              tier: { id: 2872, name: 'Khaz Algar Blacksmithing' },
              skill_points: 65,
              max_skill_points: 100,
              known_recipes: [{ id: 103, name: 'Everforged Breastplate' }],
            },
          ],
        },
      ],
      secondaries: [],
    };
    const api = createForeverApi({
      region: 'us',
      flavor: 'retail',
      clientId: 'offline-fixture-id',
      clientSecret: 'offline-fixture-secret',
      fetch: createFixtureFetch({
        flavor: 'retail',
        region: 'us',
        ref: { name: 'Thrall', surname: '', realm: 'terenas' },
      }),
    });
    // Deliberately pass 'forever' to fetchRosterEntry so Classic's 300/300 wins.
    const wrongEntry = await fetchRosterEntry(
      api,
      'us',
      { name: 'Thrall', surname: '', realm: 'terenas' },
      'forever',
    );
    const check = checkRetailProfessionTiers(professions, wrongEntry);
    expect(check.ok).toBe(false);
    expect(check.note).toContain('300/300');
    expect(check.note).toContain('tier 2872');
  });

  it('fails retail checks when multi-tier professions omit tier.id or a roster member lacks a realm', async () => {
    stubNoExternalFetch();
    const base = createFixtureFetch({
      flavor: 'retail',
      region: 'us',
      ref: { name: 'Thrall', surname: '', realm: 'terenas' },
    });
    const brokenFetch: FetchLike = async (url, init) => {
      const res = await base(url, init);
      if (url.includes('/professions?')) {
        return new Response(
          JSON.stringify({
            primaries: [
              {
                profession: { id: 164, name: 'Blacksmithing' },
                tiers: [
                  { skill_points: 300, max_skill_points: 300, known_recipes: [] },
                  { skill_points: 65, max_skill_points: 100, known_recipes: [] },
                ],
              },
            ],
            secondaries: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/roster?')) {
        return new Response(
          JSON.stringify({
            guild: { name: 'Example Guild', slug: 'example-guild' },
            members: [{ character: { id: 7001, name: 'Thrall', level: 90 }, rank: 0 }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return res;
    };

    const result = await runArmoryProbe(
      {
        flavor: 'retail',
        region: 'us',
        ref: { name: 'Thrall', surname: '', realm: 'terenas' },
        raw: false,
        offline: true,
        clientId: 'offline-fixture-id',
        clientSecret: 'offline-fixture-secret',
      },
      { fetch: brokenFetch, log: () => {} },
    );
    expect(result.ok).toBe(false);
    const byName = new Map(result.checks.map((c) => [c.name, c]));
    expect(byName.get('profession tier')?.ok).toBe(false);
    expect(byName.get('profession tier')?.note).toContain('without tier.id');
    expect(byName.get('guild roster')?.ok).toBe(false);
    expect(byName.get('guild roster')?.note).toContain('without a realm');
  });

  it('fails checkRetailProfessionTiers when an older-tier recipe leaks even if skill points match', () => {
    const professions: CharacterProfessions = {
      primaries: [
        {
          profession: { id: 164, name: 'Blacksmithing' },
          tiers: [
            {
              tier: { id: 2477, name: 'Classic Blacksmithing' },
              skill_points: 65,
              max_skill_points: 100,
              known_recipes: [{ id: 101, name: 'Copper Chain Belt' }],
            },
            {
              tier: { id: 2872, name: 'Khaz Algar Blacksmithing' },
              skill_points: 65,
              max_skill_points: 100,
              known_recipes: [{ id: 103, name: 'Everforged Breastplate' }],
            },
          ],
        },
      ],
      secondaries: [],
    };
    const leaked = checkRetailProfessionTiers(professions, {
      status: 'found',
      className: 'Shaman',
      raceName: 'Orc',
      activeSpec: 'Enhancement',
      professions: [{ name: 'Blacksmithing', level: 65, maxLevel: 100 }],
      recipes: [
        { id: 101, name: 'Copper Chain Belt', profession: 'Blacksmithing' },
        { id: 103, name: 'Everforged Breastplate', profession: 'Blacksmithing' },
      ],
      avatarUrl: null,
      profileUrl: 'https://worldofwarcraft.blizzard.com/en-us/character/us/terenas/thrall',
    });
    expect(leaked.ok).toBe(false);
    expect(leaked.note).toContain('extra: [101]');
  });

  it('falls back to static profession index when a retail character has no professions, and fails when static 404s', async () => {
    stubNoExternalFetch();
    const base = createFixtureFetch({
      flavor: 'retail',
      region: 'us',
      ref: { name: 'Thrall', surname: '', realm: 'terenas' },
    });
    const noProfsFetch: FetchLike = async (url, init) => {
      if (url.includes('/professions?')) {
        return new Response(JSON.stringify({ primaries: [], secondaries: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return base(url, init);
    };
    const cfg = {
      flavor: 'retail' as const,
      region: 'us' as const,
      ref: { name: 'Thrall', surname: '', realm: 'terenas' },
      raw: false,
      offline: true,
      clientId: 'offline-fixture-id',
      clientSecret: 'offline-fixture-secret',
    };
    const noProfsRes = await runArmoryProbe(cfg, { fetch: noProfsFetch, log: () => {} });
    expect(noProfsRes.ok).toBe(true);
    const staticCheck = noProfsRes.checks.find((c) => c.name === 'static profession tier');
    expect(staticCheck?.ok).toBe(true);
    expect(staticCheck?.note).toContain('static-us: 2 profession(s) in index');

    const brokenStaticFetch: FetchLike = async (url, init) => {
      if (url.includes('/data/wow/profession/164')) {
        return new Response('{}', { status: 404 });
      }
      return base(url, init);
    };
    const brokenStaticRes = await runArmoryProbe(cfg, {
      fetch: brokenStaticFetch,
      log: () => {},
    });
    expect(brokenStaticRes.ok).toBe(false);
    expect(brokenStaticRes.checks.find((c) => c.name === 'static profession tier')?.ok).toBe(false);
  });

  it('fails Forever guild roster check when a member lacks a surname', async () => {
    stubNoExternalFetch();
    const base = createFixtureFetch({
      flavor: 'forever',
      region: 'us',
      ref: { name: 'Judgement', surname: 'Judy' },
    });
    const missingSurnameFetch: FetchLike = async (url, init) => {
      if (url.includes('/roster?')) {
        return new Response(
          JSON.stringify({
            guild: { name: 'Vintage', slug: 'vintage' },
            members: [{ character: { id: 1, name: 'Nameless', level: 60 }, rank: 0 }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return base(url, init);
    };
    const res = await runArmoryProbe(
      {
        flavor: 'forever',
        region: 'us',
        ref: { name: 'Judgement', surname: 'Judy' },
        raw: false,
        offline: true,
        clientId: 'offline-fixture-id',
        clientSecret: 'offline-fixture-secret',
      },
      { fetch: missingSurnameFetch, log: () => {} },
    );
    expect(res.ok).toBe(false);
    expect(res.checks.find((c) => c.name === 'guild roster')).toMatchObject({
      ok: false,
      note: expect.stringContaining('without a surname'),
    });
  });

  it('rejects wrong namespace or path shape in fixture fetch with 404', async () => {
    const retailFetch = createFixtureFetch({
      flavor: 'retail',
      region: 'us',
      ref: { name: 'Thrall', surname: '', realm: 'terenas' },
    });
    const auth = { headers: { authorization: 'Bearer offline-fixture-token' } };
    // Wrong namespace (Forever namespace against retail fixture)
    const wrongNs = await retailFetch(
      'https://us.api.blizzard.com/profile/wow/character/terenas/thrall?namespace=profile-forever-us&locale=en_US',
      auth,
    );
    expect(wrongNs.status).toBe(404);
    // Wrong path shape (Forever surname slug against retail fixture)
    const wrongPath = await retailFetch(
      'https://us.api.blizzard.com/profile/wow/character/thrall-terenas?namespace=profile-us&locale=en_US',
      auth,
    );
    expect(wrongPath.status).toBe(404);
    // Older static profession skill tier must 404
    const oldTier = await retailFetch(
      'https://us.api.blizzard.com/data/wow/profession/164/skill-tier/2477?namespace=static-us&locale=en_US',
      auth,
    );
    expect(oldTier.status).toBe(404);
  });

  it('returns exit codes 0, 1, and 2 from main()', async () => {
    stubNoExternalFetch();
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await main(['--retail', '--offline'], {}, { log: () => {} })).toBe(0);
      expect(await main(['--offline'], {}, { log: () => {} })).toBe(0);
      expect(await main(['--retail', '--bogus'], {}, { log: () => {} })).toBe(2);
      // Force a 404 on every API call so main() exits 1.
      const failFetch: FetchLike = async (url) =>
        url === OAUTH_TOKEN_URL
          ? new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }), { status: 200 })
          : new Response('{}', { status: 404 });
      expect(await main(['--retail', '--offline'], {}, { fetch: failFetch, log: () => {} })).toBe(
        1,
      );
    } finally {
      errSpy.mockRestore();
    }
  });
});
