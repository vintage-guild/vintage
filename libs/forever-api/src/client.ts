// A small client for the WoW: Forever profile API. `fetch` is injected so it runs anywhere
// (Convex actions, scripts, tests) and tests never touch Blizzard. It takes a client-credentials
// token and keeps it until a minute before it expires (or a 401 says it's gone), sends the
// region's namespace and locale, answers null for a 404, checks every body with Zod, and turns
// everything else into a ForeverApiError that says whether a retry could help.
import type { z } from 'zod';
import {
  type CharacterEquipment,
  type CharacterMedia,
  type CharacterProfessions,
  type CharacterProfile,
  type CharacterSpecializations,
  characterEquipmentSchema,
  characterMediaSchema,
  characterProfessionsSchema,
  characterProfileSchema,
  characterSpecializationsSchema,
  type GuildRoster,
  guildRosterSchema,
  type Item,
  itemSchema,
  type Profession,
  type ProfessionIndex,
  type ProfessionSkillTier,
  professionIndexSchema,
  professionSchema,
  professionSkillTierSchema,
  type Recipe,
  recipeSchema,
  tokenSchema,
  userWowProfileSchema,
} from './schemas';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** Battle.net regions with Forever (CN runs its own API and isn't covered). */
export const FOREVER_REGIONS = ['us', 'eu', 'kr', 'tw'] as const;
export type ForeverRegion = (typeof FOREVER_REGIONS)[number];

const LOCALES: Record<ForeverRegion, string> = {
  us: 'en_US',
  eu: 'en_GB',
  kr: 'ko_KR',
  tw: 'zh_TW',
};

export const OAUTH_TOKEN_URL = 'https://oauth.battle.net/token';
export const apiBase = (region: ForeverRegion) => `https://${region}.api.blizzard.com`;
/** Character and guild data. Forever has no realms, so this is the only profile namespace. */
export const profileNamespace = (region: ForeverRegion) => `profile-forever-${region}`;
/** Game data that doesn't change per character: professions and their recipe catalogs. */
export const staticNamespace = (region: ForeverRegion) => `static-forever-${region}`;

export interface ForeverApiOptions {
  region: ForeverRegion;
  clientId: string;
  clientSecret: string;
  fetch?: FetchLike;
  /** Epoch ms, for token expiry. Default `Date.now`. */
  now?: () => number;
}

export type ForeverApiErrorKind = 'http' | 'network' | 'shape' | 'auth';

export class ForeverApiError extends Error {
  constructor(
    readonly kind: ForeverApiErrorKind,
    readonly path: string,
    readonly status: number | null,
    message: string,
  ) {
    super(message);
    this.name = 'ForeverApiError';
  }

  /** A 429, a 5xx, or a dropped connection may work later; a bad shape or a 4xx won't. */
  get retryable(): boolean {
    if (this.kind === 'network') return true;
    return this.status !== null && (this.status === 429 || this.status >= 500);
  }
}

/**
 * Forever's character slug: `{name}-{surname}`, lowercased (`judgement-judy`). Name and surname
 * together are unique in a region; the name alone isn't.
 */
export const characterSlug = (name: string, surname: string) =>
  `${name.trim()}-${surname.trim()}`.toLocaleLowerCase('en-US');

/** A guild's slug the way Blizzard builds them: lowercase, spaces to hyphens, no apostrophes. */
export const guildSlug = (name: string) =>
  name.trim().toLocaleLowerCase('en-US').replace(/['’]/g, '').replace(/\s+/g, '-');

/**
 * The character's public armory page (not an API call): confirmed format, checked live
 * 2026-11-19 (`https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/lornn-arcos`).
 */
export const armoryProfileUrl = (region: ForeverRegion, name: string, surname: string) =>
  `https://worldofwarcraft.blizzard.com/en-us/forever/${region}/armory/character/${characterSlug(name, surname)}`;

/** One Forever character Battle.net confirmed belongs to the signed-in account. */
export interface BattleNetCharacterRef {
  name: string;
  surname: string;
  /** `{name}-{surname}`, lowercased: matches `ArmoryLink.slug` and `RosterEntry.slug`. */
  slug: string;
  level: number | null;
}

export interface UserCharactersResult {
  /** Battle.net's account id (not a WoW account id): stable across sign-ins. */
  bnetAccountId: number;
  characters: BattleNetCharacterRef[];
}

/**
 * Battle.net's sign-in page for the `wow.profile` scope (not a network call): the member signs
 * in and approves there, then Blizzard redirects to `redirectUri` with `code` and this `state`.
 */
export const userAuthorizeUrl = (options: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string => {
  const url = new URL('https://oauth.battle.net/authorize');
  url.search = new URLSearchParams({
    client_id: options.clientId,
    redirect_uri: options.redirectUri,
    response_type: 'code',
    scope: 'wow.profile',
    state: options.state,
  }).toString();
  return url.toString();
};

/**
 * Trades the authorize page's one-time code for a user access token (not cached: used once).
 * `redirectUri` must match what the authorize request sent.
 */
export async function exchangeUserCode(
  options: { clientId: string; clientSecret: string; fetch?: FetchLike },
  code: string,
  redirectUri: string,
): Promise<string> {
  const doFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const path = '/token';
  let res: Response;
  try {
    res = await doFetch(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: {
        authorization: `Basic ${btoa(`${options.clientId}:${options.clientSecret}`)}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
      }).toString(),
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new ForeverApiError('network', path, null, `Blizzard user token exchange: ${reason}`);
  }
  if (!res.ok) {
    const kind = res.status === 401 || res.status === 400 ? 'auth' : 'http';
    throw new ForeverApiError(
      kind,
      path,
      res.status,
      `Blizzard user token exchange: ${res.status}`,
    );
  }
  const parsed = tokenSchema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) {
    throw new ForeverApiError('shape', path, res.status, 'Blizzard token response had no token');
  }
  return parsed.data.access_token;
}

/**
 * `/profile/user/wow`, Forever namespace only, with a user access token: every Forever character
 * on the signed-in Battle.net account, flattened across its WoW accounts. Null for a 404 (no
 * WoW profile at all); a character with no surname is left out, since Forever always gives one
 * and it can't be matched to anything without it.
 */
export async function userCharacters(
  options: { region: ForeverRegion; fetch?: FetchLike },
  userAccessToken: string,
): Promise<UserCharactersResult | null> {
  const doFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const path = '/profile/user/wow';
  const query = new URLSearchParams({
    namespace: profileNamespace(options.region),
    locale: LOCALES[options.region],
  });
  const url = `${apiBase(options.region)}${path}?${query}`;
  let res: Response;
  try {
    res = await doFetch(url, { headers: { authorization: `Bearer ${userAccessToken}` } });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new ForeverApiError('network', path, null, `Blizzard ${path}: ${reason}`);
  }
  if (res.status === 404) return null;
  if (!res.ok) {
    const kind = res.status === 401 || res.status === 403 ? 'auth' : 'http';
    throw new ForeverApiError(kind, path, res.status, `Blizzard ${path}: ${res.status}`);
  }
  const parsed = userWowProfileSchema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) {
    throw new ForeverApiError('shape', path, res.status, `Blizzard ${path}: unexpected response`);
  }
  const characters = parsed.data.wow_accounts
    .flatMap((account) => account.characters)
    .filter((c): c is typeof c & { surname: string } => !!c.surname)
    .map((c) => ({
      name: c.name,
      surname: c.surname,
      slug: characterSlug(c.name, c.surname),
      level: c.level ?? null,
    }));
  return { bnetAccountId: parsed.data.id, characters };
}

export interface ForeverApi {
  readonly region: ForeverRegion;
  characterProfile(name: string, surname: string): Promise<CharacterProfile | null>;
  characterEquipment(name: string, surname: string): Promise<CharacterEquipment | null>;
  characterMedia(name: string, surname: string): Promise<CharacterMedia | null>;
  characterSpecializations(name: string, surname: string): Promise<CharacterSpecializations | null>;
  characterProfessions(name: string, surname: string): Promise<CharacterProfessions | null>;
  guildRoster(slug: string): Promise<GuildRoster | null>;
  professionIndex(): Promise<ProfessionIndex | null>;
  profession(id: number): Promise<Profession | null>;
  professionSkillTier(professionId: number, tierId: number): Promise<ProfessionSkillTier | null>;
  recipe(id: number): Promise<Recipe | null>;
  item(id: number): Promise<Item | null>;
}

const EXPIRY_MARGIN_MS = 60_000;

export function createForeverApi(options: ForeverApiOptions): ForeverApi {
  const { region, clientId, clientSecret } = options;
  const doFetch: FetchLike = options.fetch ?? ((url, init) => fetch(url, init));
  const now = options.now ?? Date.now;
  let token: { value: string; expiresAt: number } | null = null;

  async function send(url: string, init: RequestInit, path: string): Promise<Response> {
    try {
      return await doFetch(url, init);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new ForeverApiError('network', path, null, `Blizzard ${path}: ${reason}`);
    }
  }

  /** One token request at a time: parallel reads on a fresh client share it. */
  let pending: Promise<string> | null = null;

  async function accessToken(): Promise<string> {
    if (token && token.expiresAt > now()) return token.value;
    pending ??= requestToken().finally(() => {
      pending = null;
    });
    return pending;
  }

  async function requestToken(): Promise<string> {
    const path = '/token';
    const res = await send(
      OAUTH_TOKEN_URL,
      {
        method: 'POST',
        headers: {
          authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: 'grant_type=client_credentials',
      },
      path,
    );
    if (!res.ok) {
      const kind = res.status === 401 || res.status === 400 ? 'auth' : 'http';
      throw new ForeverApiError(kind, path, res.status, `Blizzard token request: ${res.status}`);
    }
    const parsed = tokenSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) {
      throw new ForeverApiError('shape', path, res.status, 'Blizzard token response had no token');
    }
    const { access_token, expires_in } = parsed.data;
    token = { value: access_token, expiresAt: now() + expires_in * 1000 - EXPIRY_MARGIN_MS };
    return access_token;
  }

  async function get<S extends z.ZodType>(
    path: string,
    schema: S,
    namespace = profileNamespace(region),
  ): Promise<z.infer<S> | null> {
    const query = new URLSearchParams({ namespace, locale: LOCALES[region] });
    const url = `${apiBase(region)}${path}?${query}`;
    const call = async () =>
      send(url, { headers: { authorization: `Bearer ${await accessToken()}` } }, path);
    let res = await call();
    if (res.status === 401) {
      // A token Blizzard revoked early: take a new one, once.
      token = null;
      res = await call();
    }
    if (res.status === 404) return null;
    if (!res.ok) {
      const kind = res.status === 401 || res.status === 403 ? 'auth' : 'http';
      throw new ForeverApiError(kind, path, res.status, `Blizzard ${path}: ${res.status}`);
    }
    const parsed = schema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const where = issue?.path.join('.') || 'body';
      throw new ForeverApiError(
        'shape',
        path,
        res.status,
        `Blizzard ${path}: unexpected response at ${where}`,
      );
    }
    return parsed.data;
  }

  const character = (name: string, surname: string, suffix = '') =>
    `/profile/wow/character/${encodeURIComponent(characterSlug(name, surname))}${suffix}`;

  return {
    region,
    characterProfile: (name, surname) => get(character(name, surname), characterProfileSchema),
    characterEquipment: (name, surname) =>
      get(character(name, surname, '/equipment'), characterEquipmentSchema),
    characterMedia: (name, surname) =>
      get(character(name, surname, '/character-media'), characterMediaSchema),
    characterSpecializations: (name, surname) =>
      get(character(name, surname, '/specializations'), characterSpecializationsSchema),
    characterProfessions: (name, surname) =>
      get(character(name, surname, '/professions'), characterProfessionsSchema),
    guildRoster: (slug) =>
      get(`/data/wow/guild/${encodeURIComponent(slug)}/roster`, guildRosterSchema),
    professionIndex: () =>
      get('/data/wow/profession/index', professionIndexSchema, staticNamespace(region)),
    profession: (id) =>
      get(`/data/wow/profession/${id}`, professionSchema, staticNamespace(region)),
    professionSkillTier: (professionId, tierId) =>
      get(
        `/data/wow/profession/${professionId}/skill-tier/${tierId}`,
        professionSkillTierSchema,
        staticNamespace(region),
      ),
    recipe: (id) => get(`/data/wow/recipe/${id}`, recipeSchema, staticNamespace(region)),
    item: (id) => get(`/data/wow/item/${id}`, itemSchema, staticNamespace(region)),
  };
}

/** A region from config text, or null when it isn't one Forever runs in. */
export const parseRegion = (value: string | undefined): ForeverRegion | null => {
  const region = value?.trim().toLowerCase();
  return FOREVER_REGIONS.find((r) => r === region) ?? null;
};
