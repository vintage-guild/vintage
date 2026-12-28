import { describe, expect, it } from 'vitest';
import {
  armoryProfileUrl,
  characterRefSlug,
  characterSlug,
  createForeverApi,
  exchangeUserCode,
  type FetchLike,
  ForeverApiError,
  guildSlug,
  namespaces,
  parseRegion,
  realmSlug,
  userAuthorizeUrl,
  userCharacters,
} from './client';

interface Call {
  url: string;
  init: RequestInit;
}

/** A fake fetch that replays `responses` in order and records each call. */
function fakeFetch(...responses: Array<() => Response>) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const next = responses[calls.length - 1];
    if (!next) throw new Error(`unexpected call ${calls.length}: ${url}`);
    return next();
  };
  return { fetch, calls };
}

const json = (status: number, body: unknown) => () =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const tokenOk = json(200, { access_token: 'tok-1', token_type: 'bearer', expires_in: 86399 });

/** Trimmed from a live US response (forum post 60334, Nov 2026), plus fields Retail sends. */
const PROFILE = {
  _links: { self: { href: 'https://us.api.blizzard.com/profile/wow/character/judgement-judy' } },
  id: 3889172,
  name: 'Judgement',
  surname: 'Judy',
  ruleset: { key: { href: '…' }, name: 'Normal', id: 1 },
  gender: { type: 'FEMALE', name: 'Female' },
  faction: { type: 'ALLIANCE', name: 'Alliance' },
  race: { id: 1, name: 'Human' },
  character_class: { id: 2, name: 'Paladin' },
  guild: { name: 'Vintage', id: 99, slug: 'vintage', faction: { type: 'ALLIANCE' } },
  level: 41,
  experience: 1200,
  equipped_item_level: 38,
  average_item_level: 39,
  last_login_timestamp: 1_794_000_000_000,
};

const api = (fetch: FetchLike, now = () => 0) =>
  createForeverApi({ region: 'us', clientId: 'id', clientSecret: 'secret', fetch, now });

describe('slugs', () => {
  it('builds a character slug from name and surname, lowercased', () => {
    expect(characterSlug('Judgement', 'Judy')).toBe('judgement-judy');
    expect(characterSlug(' Ærin ', 'Stormwind')).toBe('ærin-stormwind');
  });

  it('builds a guild slug the way Blizzard does', () => {
    expect(guildSlug('Vintage')).toBe('vintage');
    expect(guildSlug("Knights of the Silver Hand's Rest")).toBe('knights-of-the-silver-hands-rest');
  });

  it('reads a region from config text', () => {
    expect(parseRegion(' EU ')).toBe('eu');
    expect(parseRegion('cn')).toBeNull();
    expect(parseRegion(undefined)).toBeNull();
  });

  it('builds the public armory page url, not an API call', () => {
    expect(armoryProfileUrl('us', { name: 'Lornn', surname: 'Arcos' })).toBe(
      'https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/lornn-arcos',
    );
    expect(armoryProfileUrl('eu', { name: ' Ærin ', surname: 'Stormwind' })).toBe(
      'https://worldofwarcraft.blizzard.com/en-us/forever/eu/armory/character/ærin-stormwind',
    );
  });

  it('builds a retail armory page by realm and name', () => {
    expect(armoryProfileUrl('us', { name: 'Thrall', realm: 'terenas' }, 'retail')).toBe(
      'https://worldofwarcraft.blizzard.com/en-us/character/us/terenas/thrall',
    );
    expect(armoryProfileUrl('us', { name: 'Ærin', realm: 'Area 52' }, 'retail')).toBe(
      'https://worldofwarcraft.blizzard.com/en-us/character/us/area-52/%C3%A6rin',
    );
  });

  it('slugs a realm character as name-realm and a Forever one as name-surname', () => {
    expect(characterRefSlug({ name: 'Thrall', surname: '', realm: 'area-52' })).toBe(
      'thrall-area-52',
    );
    expect(characterRefSlug({ name: 'Judgement', surname: 'Judy' })).toBe('judgement-judy');
    expect(realmSlug("Kel'Thuzad")).toBe('kelthuzad');
  });

  it('names each game’s namespaces', () => {
    expect(namespaces('us')).toEqual({
      profile: 'profile-forever-us',
      static: 'static-forever-us',
      dynamic: 'dynamic-forever-us',
    });
    expect(namespaces('eu', 'retail')).toEqual({
      profile: 'profile-eu',
      static: 'static-eu',
      dynamic: 'dynamic-eu',
    });
  });
});

describe('createForeverApi (retail)', () => {
  it('reads characters by realm and the guild roster by realm, in the retail namespace', async () => {
    const { fetch, calls } = fakeFetch(
      tokenOk,
      json(200, { id: 7, name: 'Thrall', level: 90, realm: { slug: 'terenas', name: 'Terenas' } }),
      json(200, {
        members: [
          {
            character: { id: 7, name: 'Thrall', level: 90, realm: { slug: 'terenas', id: 1 } },
            rank: 0,
          },
        ],
      }),
    );
    const client = createForeverApi({
      region: 'us',
      flavor: 'retail',
      clientId: 'id',
      clientSecret: 'secret',
      fetch,
    });
    expect(client.flavor).toBe('retail');
    const profile = await client.characterProfile({
      name: 'Thrall',
      surname: '',
      realm: 'terenas',
    });
    expect(profile?.realm?.slug).toBe('terenas');
    const roster = await client.guildRoster('mistakes-were-made', 'terenas');
    expect(roster?.members[0]?.character.realm?.slug).toBe('terenas');
    const urls = calls.slice(1).map((c) => new URL(c.url));
    expect(urls.map((u) => u.pathname)).toEqual([
      '/profile/wow/character/terenas/thrall',
      '/data/wow/guild/terenas/mistakes-were-made/roster',
    ]);
    expect(urls.map((u) => u.searchParams.get('namespace'))).toEqual(['profile-us', 'profile-us']);
  });
});

describe('createForeverApi', () => {
  it('takes a client-credentials token, then reads the profile in the Forever namespace', async () => {
    const { fetch, calls } = fakeFetch(tokenOk, json(200, PROFILE));
    const profile = await api(fetch).characterProfile({ name: 'Judgement', surname: 'Judy' });
    expect(profile).toMatchObject({
      id: 3889172,
      name: 'Judgement',
      surname: 'Judy',
      level: 41,
      character_class: { id: 2, name: 'Paladin' },
      guild: { name: 'Vintage', slug: 'vintage' },
      equipped_item_level: 38,
    });
    // Fields Vintage doesn't read are dropped, not kept.
    expect(profile).not.toHaveProperty('experience');

    const [tokenCall, profileCall] = calls;
    expect(tokenCall!.url).toBe('https://oauth.battle.net/token');
    expect(tokenCall!.init.method).toBe('POST');
    expect(tokenCall!.init.body).toBe('grant_type=client_credentials');
    expect((tokenCall!.init.headers as Record<string, string>).authorization).toBe(
      `Basic ${btoa('id:secret')}`,
    );
    expect(profileCall!.url).toBe(
      'https://us.api.blizzard.com/profile/wow/character/judgement-judy?namespace=profile-forever-us&locale=en_US',
    );
    expect((profileCall!.init.headers as Record<string, string>).authorization).toBe(
      'Bearer tok-1',
    );
  });

  it('keeps the token until a minute before it expires', async () => {
    let at = 0;
    const { fetch, calls } = fakeFetch(
      tokenOk,
      json(200, PROFILE),
      json(200, PROFILE),
      json(200, { access_token: 'tok-2', expires_in: 86399 }),
      json(200, PROFILE),
    );
    const client = api(fetch, () => at);
    await client.characterProfile({ name: 'Judgement', surname: 'Judy' });
    at = 86_000_000;
    await client.characterProfile({ name: 'Judgement', surname: 'Judy' });
    at = 86_399_000 - 60_000 + 1;
    await client.characterProfile({ name: 'Judgement', surname: 'Judy' });
    expect(calls.map((c) => c.url.split('?')[0]!.split('/').pop())).toEqual([
      'token',
      'judgement-judy',
      'judgement-judy',
      'token',
      'judgement-judy',
    ]);
  });

  it('shares one token request between parallel reads on a fresh client', async () => {
    let tokens = 0;
    const fetch: FetchLike = async (url) => {
      if (url.startsWith('https://oauth.battle.net/')) {
        tokens++;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return tokenOk();
      }
      return json(200, PROFILE)();
    };
    const client = api(fetch);
    await Promise.all([
      client.characterProfile({ name: 'Judgement', surname: 'Judy' }),
      client.characterProfile({ name: 'Judgement', surname: 'Judy' }),
      client.characterProfile({ name: 'Judgement', surname: 'Judy' }),
    ]);
    expect(tokens).toBe(1);
  });

  it('takes a new token once when Blizzard answers 401', async () => {
    const { fetch, calls } = fakeFetch(
      tokenOk,
      json(401, {}),
      json(200, { access_token: 'tok-2', expires_in: 86399 }),
      json(200, PROFILE),
    );
    expect(await api(fetch).characterProfile({ name: 'Judgement', surname: 'Judy' })).toMatchObject(
      { id: 3889172 },
    );
    expect((calls[3]!.init.headers as Record<string, string>).authorization).toBe('Bearer tok-2');
  });

  it('answers null for a character the armory does not have', async () => {
    const { fetch } = fakeFetch(tokenOk, json(404, { code: 404, type: 'BLZWEBAPI00000404' }));
    expect(await api(fetch).characterProfile({ name: 'Nobody', surname: 'Here' })).toBeNull();
  });

  it('reads equipment, media, and a guild roster', async () => {
    const { fetch, calls } = fakeFetch(
      tokenOk,
      json(200, {
        character: { name: 'Judgement', surname: 'Judy', id: 3889172 },
        equipped_items: [
          {
            item: { id: 2017, key: { href: '…' } },
            slot: { type: 'HEAD', name: 'Head' },
            quality: { type: 'RARE', name: 'Rare' },
            name: 'Glowing Leather Bracers',
            level: { value: 38, display_string: 'Item Level 38' },
            stats: [],
          },
        ],
      }),
      json(200, { assets: [{ key: 'avatar', value: 'https://render.worldofwarcraft.com/a.jpg' }] }),
      json(200, {
        guild: { name: 'Vintage', slug: 'vintage', id: 99 },
        members: [
          {
            character: {
              name: 'Judgement',
              surname: 'Judy',
              id: 3889172,
              level: 41,
              playable_class: { id: 2 },
              playable_race: { id: 1 },
            },
            rank: 0,
          },
        ],
      }),
    );
    const client = api(fetch);
    const equipment = await client.characterEquipment({ name: 'Judgement', surname: 'Judy' });
    expect(equipment?.equipped_items[0]).toMatchObject({
      item: { id: 2017 },
      slot: { type: 'HEAD' },
      level: { value: 38 },
    });
    expect(
      (await client.characterMedia({ name: 'Judgement', surname: 'Judy' }))?.assets[0]?.key,
    ).toBe('avatar');
    const roster = await client.guildRoster('vintage');
    expect(roster?.members[0]).toMatchObject({ character: { surname: 'Judy' }, rank: 0 });
    expect(calls.slice(1).map((c) => new URL(c.url).pathname)).toEqual([
      '/profile/wow/character/judgement-judy/equipment',
      '/profile/wow/character/judgement-judy/character-media',
      '/data/wow/guild/vintage/roster',
    ]);
  });

  it('reads the profession catalog from the static namespace', async () => {
    const { fetch, calls } = fakeFetch(
      tokenOk,
      json(200, { professions: [{ id: 164, name: 'Blacksmithing' }] }),
      json(200, {
        id: 164,
        name: 'Blacksmithing',
        type: { type: 'PRIMARY', name: 'Primary' },
        skill_tiers: [{ id: 2938, name: 'Blacksmithing' }],
      }),
      json(200, {
        id: 2938,
        name: 'Blacksmithing',
        categories: [
          { name: 'Weapon Stones', recipes: [{ id: 1631, name: 'Rough Sharpening Stone' }] },
        ],
      }),
    );
    const client = api(fetch);
    expect((await client.professionIndex())?.professions).toEqual([
      { id: 164, name: 'Blacksmithing' },
    ]);
    expect((await client.profession(164))?.skill_tiers).toEqual([
      { id: 2938, name: 'Blacksmithing' },
    ]);
    expect((await client.professionSkillTier(164, 2938))?.categories).toEqual([
      { name: 'Weapon Stones', recipes: [{ id: 1631, name: 'Rough Sharpening Stone' }] },
    ]);
    const urls = calls.slice(1).map((c) => new URL(c.url));
    expect(urls.map((u) => u.pathname)).toEqual([
      '/data/wow/profession/index',
      '/data/wow/profession/164',
      '/data/wow/profession/164/skill-tier/2938',
    ]);
    expect(urls.every((u) => u.searchParams.get('namespace') === 'static-forever-us')).toBe(true);
  });

  it('reads a recipe and its crafted item from the static namespace', async () => {
    const { fetch, calls } = fakeFetch(
      tokenOk,
      json(200, {
        id: 9331,
        name: 'Lionheart Helm',
        crafted_item: { id: 12640, name: 'Lionheart Helm' },
        reagents: [{ reagent: { id: 12359, name: 'Thorium Bar' }, quantity: 80 }],
        crafted_quantity: { value: 1 },
      }),
      json(200, {
        id: 12640,
        name: 'Lionheart Helm',
        quality: { type: 'EPIC', name: 'Epic' },
        preview_item: {
          binding: { type: 'ON_EQUIP', name: 'Binds when equipped' },
          stats: [{ value: 18, display: { display_string: '+18 Strength' } }],
          sell_price: { value: 21894 },
        },
      }),
    );
    const client = api(fetch);
    expect((await client.recipe(9331))?.reagents).toEqual([
      { reagent: { id: 12359, name: 'Thorium Bar' }, quantity: 80 },
    ]);
    const item = await client.item(12640);
    expect(item?.preview_item?.stats[0]?.display?.display_string).toBe('+18 Strength');
    expect(calls.slice(1).map((c) => new URL(c.url).pathname)).toEqual([
      '/data/wow/recipe/9331',
      '/data/wow/item/12640',
    ]);
  });

  it('reads an item’s icon address, or null without one', async () => {
    const url = 'https://render.worldofwarcraft.com/us/icons/56/inv_helmet_36.jpg';
    const { fetch, calls } = fakeFetch(
      tokenOk,
      json(200, { id: 12640, assets: [{ key: 'icon', value: url, file_data_id: 133135 }] }),
      json(404, {}),
    );
    const client = api(fetch);
    expect(await client.itemIcon(12640)).toBe(url);
    expect(await client.itemIcon(1)).toBeNull();
    expect(new URL(calls[1]?.url ?? '').pathname).toBe('/data/wow/media/item/12640');
  });

  it('reads professions, trimmed to what Vintage shows', async () => {
    const { fetch, calls } = fakeFetch(
      tokenOk,
      // Forever's live shape: skill points per tier, and every recipe the character knows.
      json(200, {
        character: { id: 1, name: 'Judgement', surname: 'Judy' },
        primaries: [
          {
            profession: { id: 164, name: 'Blacksmithing' },
            tiers: [
              {
                skill_points: 150,
                max_skill_points: 225,
                tier: { id: 2938, name: 'Blacksmithing' },
                known_recipes: [{ id: 1993, name: 'Green Iron Bracers' }],
              },
            ],
          },
        ],
        secondaries: [
          {
            profession: { id: 185, name: 'Cooking' },
            tiers: [{ skill_points: 50, max_skill_points: 75 }],
          },
        ],
      }),
    );
    const professions = await api(fetch).characterProfessions({
      name: 'Judgement',
      surname: 'Judy',
    });
    expect(professions?.primaries[0]).toEqual({
      profession: { id: 164, name: 'Blacksmithing' },
      tiers: [
        {
          skill_points: 150,
          max_skill_points: 225,
          tier: { id: 2938, name: 'Blacksmithing' },
          known_recipes: [{ id: 1993, name: 'Green Iron Bracers' }],
        },
      ],
    });
    expect(professions?.secondaries[0]).toMatchObject({ profession: { name: 'Cooking' } });
    expect(new URL(calls[1]!.url).pathname).toBe(
      '/profile/wow/character/judgement-judy/professions',
    );
  });

  it('refuses a body that no longer has the shape Vintage reads', async () => {
    const { fetch } = fakeFetch(tokenOk, json(200, { ...PROFILE, level: 'forty-one' }));
    const err = await api(fetch)
      .characterProfile({ name: 'Judgement', surname: 'Judy' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ForeverApiError);
    expect(err).toMatchObject({ kind: 'shape', retryable: false });
    expect((err as Error).message).toContain('level');
  });

  it('says a 429 or 5xx may work later and a 403 will not', async () => {
    const busy = await api(fakeFetch(tokenOk, json(429, {})).fetch)
      .characterProfile({ name: 'A', surname: 'B' })
      .then(
        () => {
          throw new Error('expected a failure');
        },
        (e: ForeverApiError) => e,
      );
    expect(busy).toMatchObject({ kind: 'http', status: 429, retryable: true });

    const down = await api(fakeFetch(tokenOk, json(503, {})).fetch)
      .characterProfile({ name: 'A', surname: 'B' })
      .then(
        () => {
          throw new Error('expected a failure');
        },
        (e: ForeverApiError) => e,
      );
    expect(down).toMatchObject({ status: 503, retryable: true });

    const denied = await api(fakeFetch(tokenOk, json(403, {})).fetch)
      .characterProfile({ name: 'A', surname: 'B' })
      .then(
        () => {
          throw new Error('expected a failure');
        },
        (e: ForeverApiError) => e,
      );
    expect(denied).toMatchObject({ kind: 'auth', status: 403, retryable: false });
  });

  it('reports bad credentials and dropped connections', async () => {
    const bad = await api(fakeFetch(json(401, { error: 'invalid_client' })).fetch)
      .characterProfile({ name: 'A', surname: 'B' })
      .then(
        () => {
          throw new Error('expected a failure');
        },
        (e: ForeverApiError) => e,
      );
    expect(bad).toMatchObject({ kind: 'auth', path: '/token', retryable: false });
    // The secret never reaches the message.
    expect(bad.message).not.toContain('secret');

    const offline: FetchLike = async () => {
      throw new TypeError('fetch failed');
    };
    const dropped = await api(offline)
      .characterProfile({ name: 'A', surname: 'B' })
      .then(
        () => {
          throw new Error('expected a failure');
        },
        (e: ForeverApiError) => e,
      );
    expect(dropped).toMatchObject({ kind: 'network', retryable: true });
  });
});

describe('userAuthorizeUrl', () => {
  it('builds Battle.net’s sign-in link with the wow.profile scope', () => {
    const url = new URL(
      userAuthorizeUrl({
        clientId: 'id-1',
        redirectUri: 'https://api.example.test/armory/battlenet/callback',
        state: 'the-state',
      }),
    );
    expect(url.origin + url.pathname).toBe('https://oauth.battle.net/authorize');
    expect(url.searchParams.get('client_id')).toBe('id-1');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://api.example.test/armory/battlenet/callback',
    );
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('scope')).toBe('wow.profile');
    expect(url.searchParams.get('state')).toBe('the-state');
  });
});

describe('exchangeUserCode', () => {
  it('trades the code for a user access token over Basic auth', async () => {
    const { fetch, calls } = fakeFetch(tokenOk);
    const token = await exchangeUserCode(
      { clientId: 'id-1', clientSecret: 'secret-1', fetch },
      'the-code',
      'https://api.example.test/armory/battlenet/callback',
    );
    expect(token).toBe('tok-1');
    expect(calls[0]?.url).toBe('https://oauth.battle.net/token');
    const init = calls[0]!.init;
    expect(init.headers).toMatchObject({
      authorization: `Basic ${btoa('id-1:secret-1')}`,
      'content-type': 'application/x-www-form-urlencoded',
    });
    expect(init.body).toBe(
      new URLSearchParams({
        grant_type: 'authorization_code',
        code: 'the-code',
        redirect_uri: 'https://api.example.test/armory/battlenet/callback',
      }).toString(),
    );
  });

  it('reports a rejected code without leaking the secret', async () => {
    const { fetch } = fakeFetch(json(400, { error: 'invalid_grant' }));
    const err = await exchangeUserCode(
      { clientId: 'id-1', clientSecret: 'secret-1', fetch },
      'stale-code',
      'https://api.example.test/armory/battlenet/callback',
    ).then(
      () => {
        throw new Error('expected a failure');
      },
      (e: ForeverApiError) => e,
    );
    expect(err).toMatchObject({ kind: 'auth', path: '/token', status: 400, retryable: false });
    expect(err.message).not.toContain('secret-1');
  });
});

describe('userCharacters', () => {
  const FOREVER_PROFILE = {
    id: 50254467,
    wow_accounts: [
      {
        id: 46562431,
        characters: [
          { id: 1891516, name: 'Moist', surname: 'Brisket', level: 2 },
          { id: 6210084, name: 'Strattaca', surname: 'Windfury', level: 60 },
        ],
      },
    ],
  };

  it('flattens every WoW account’s Forever characters, slugged', async () => {
    const { fetch, calls } = fakeFetch(json(200, FOREVER_PROFILE));
    const result = await userCharacters({ region: 'us', fetch }, 'user-token-1');
    expect(calls[0]?.url).toContain('https://us.api.blizzard.com/profile/user/wow?');
    expect(calls[0]?.url).toContain('namespace=profile-forever-us');
    expect(calls[0]?.init.headers).toMatchObject({ authorization: 'Bearer user-token-1' });
    expect(result).toEqual({
      bnetAccountId: 50254467,
      characters: [
        { name: 'Moist', surname: 'Brisket', slug: 'moist-brisket', level: 2 },
        { name: 'Strattaca', surname: 'Windfury', slug: 'strattaca-windfury', level: 60 },
      ],
    });
  });

  it('keeps retail characters by realm, in the retail namespace', async () => {
    const { fetch, calls } = fakeFetch(
      json(200, {
        id: 9,
        wow_accounts: [
          {
            characters: [
              { id: 1, name: 'Thrall', level: 90, realm: { slug: 'terenas', name: 'Terenas' } },
              { id: 2, name: 'Jaina', level: 12, realm: { slug: 'area-52', name: 'Area 52' } },
            ],
          },
        ],
      }),
    );
    const result = await userCharacters({ region: 'us', flavor: 'retail', fetch }, 'tok');
    expect(calls[0]?.url).toContain('namespace=profile-us&');
    expect(result?.characters).toEqual([
      { name: 'Thrall', surname: '', realm: 'terenas', slug: 'thrall-terenas', level: 90 },
      { name: 'Jaina', surname: '', realm: 'area-52', slug: 'jaina-area-52', level: 12 },
    ]);
  });

  it('drops a character with neither a surname nor a realm (unslugged, so unmatchable)', async () => {
    const { fetch } = fakeFetch(
      json(200, {
        id: 1,
        wow_accounts: [{ characters: [{ id: 1, name: 'Nameless', level: 1 }] }],
      }),
    );
    const result = await userCharacters({ region: 'us', fetch }, 'tok');
    expect(result).toEqual({ bnetAccountId: 1, characters: [] });
  });

  it('keeps realm-only characters on retail alone, never on Forever', async () => {
    const { fetch } = fakeFetch(
      json(200, {
        id: 1,
        wow_accounts: [
          { characters: [{ id: 1, name: 'Vess', level: 20, realm: { slug: 'terenas' } }] },
        ],
      }),
    );
    const result = await userCharacters({ region: 'us', fetch }, 'tok');
    expect(result).toEqual({ bnetAccountId: 1, characters: [] });
  });

  it('answers null for no WoW profile at all (404)', async () => {
    const { fetch } = fakeFetch(json(404, {}));
    expect(await userCharacters({ region: 'us', fetch }, 'tok')).toBeNull();
  });

  it('throws on an unexpected shape', async () => {
    const { fetch } = fakeFetch(json(200, { nope: true }));
    await expect(userCharacters({ region: 'us', fetch }, 'tok')).rejects.toMatchObject({
      kind: 'shape',
    });
  });
});
