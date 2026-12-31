// A small client for Blizzard's WoW profile and game-data APIs, for WoW: Forever (the default) and
// retail. `fetch` is injected so it runs anywhere (Convex actions, scripts, tests) and tests never
// touch Blizzard. It takes a client-credentials token and keeps it until a minute before it
// expires (or a 401 says it's gone), sends the flavor's and region's namespace and locale, answers
// null for a 404, checks every body with Zod, and turns everything else into a ForeverApiError
// that says whether a retry could help.
//
// The two games find a character differently: Forever has no realms and a character is
// `{name}-{surname}`; retail finds it by realm and name. A `CharacterRef` carries either.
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
  iconMediaSchema,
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

/** The games this client reads: WoW: Forever and retail (matches `@vintage/wow-data`'s flavors). */
export const BLIZZARD_FLAVORS = ['forever', 'retail'] as const;
export type BlizzardFlavor = (typeof BLIZZARD_FLAVORS)[number];

export const OAUTH_TOKEN_URL = 'https://oauth.battle.net/token';
export const apiBase = (region: ForeverRegion) => `https://${region}.api.blizzard.com`;

/** Blizzard's namespaces for one game and region. Forever's carry `-forever`; retail's don't. */
export interface Namespaces {
  /** Character and guild data. */
  profile: string;
  /** Game data that doesn't change per character: professions and their recipe catalogs. */
  static: string;
  /** Game data that changes between patches: realms, auctions. Unused by Vintage so far. */
  dynamic: string;
}

export const namespaces = (
  region: ForeverRegion,
  flavor: BlizzardFlavor = 'forever',
): Namespaces => {
  const game = flavor === 'forever' ? '-forever' : '';
  return {
    profile: `profile${game}-${region}`,
    static: `static${game}-${region}`,
    dynamic: `dynamic${game}-${region}`,
  };
};
/** Character and guild data (`profile-forever-us`, retail `profile-us`). */
export const profileNamespace = (region: ForeverRegion, flavor: BlizzardFlavor = 'forever') =>
  namespaces(region, flavor).profile;
/** Professions and their recipe catalogs (`static-forever-us`, retail `static-us`). */
export const staticNamespace = (region: ForeverRegion, flavor: BlizzardFlavor = 'forever') =>
  namespaces(region, flavor).static;

export interface ForeverApiOptions {
  region: ForeverRegion;
  /** The game: `forever` (the default) or `retail`. Picks the namespaces. */
  flavor?: BlizzardFlavor;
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

/** A realm's slug, built like a guild's: `Area 52` → `area-52`, `Kel'Thuzad` → `kelthuzad`. */
export const realmSlug = guildSlug;

/**
 * How Blizzard finds one character. Forever: `name` and `surname` (no realms). Retail: `name` and
 * `realm`, the realm's slug (`terenas`). A ref with a realm is a realm character; its surname is
 * empty or left out.
 */
export interface CharacterRef {
  name: string;
  surname?: string;
  realm?: string | null;
}

/**
 * Vintage's key for a character, unique in a region: Forever's `{name}-{surname}`, retail's
 * `{name}-{realm}` (`thrall-terenas`), lowercased. Names are letters only, so a realm slug with
 * a hyphen (`area-52`) still reads back one way.
 */
export const characterRefSlug = (ref: CharacterRef) =>
  ref.realm ? characterSlug(ref.name, ref.realm) : characterSlug(ref.name, ref.surname ?? '');

/**
 * The character's public armory page (not an API call). Forever's format was checked live
 * 2026-11-19 (`https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/lornn-arcos`);
 * retail's is `…/en-us/character/us/{realm}/{name}`.
 */
export const armoryProfileUrl = (
  region: ForeverRegion,
  ref: CharacterRef,
  flavor: BlizzardFlavor = 'forever',
) =>
  flavor === 'retail' && ref.realm
    ? `https://worldofwarcraft.blizzard.com/en-us/character/${region}/${encodeURIComponent(realmSlug(ref.realm))}/${encodeURIComponent(ref.name.trim().toLocaleLowerCase('en-US'))}`
    : `https://worldofwarcraft.blizzard.com/en-us/forever/${region}/armory/character/${characterRefSlug(ref)}`;

/** One character Battle.net confirmed belongs to the signed-in account. */
export interface BattleNetCharacterRef {
  name: string;
  /** Forever's last name; empty for a realm character. */
  surname: string;
  /** Retail's realm slug (`terenas`); absent for a Forever character. */
  realm?: string;
  /** `characterRefSlug`: matches `ArmoryLink.slug` and `RosterEntry.slug`. */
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
 * `/profile/user/wow` in the flavor's profile namespace, with a user access token: every character
 * of that game on the signed-in Battle.net account, flattened across its WoW accounts. Null for a
 * 404 (no WoW profile at all). Forever characters come with a surname, retail ones with a realm
 * (kept only when `flavor` is retail); any other is left out, since it can't be found or matched.
 */
export async function userCharacters(
  options: { region: ForeverRegion; flavor?: BlizzardFlavor; fetch?: FetchLike },
  userAccessToken: string,
): Promise<UserCharactersResult | null> {
  const doFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const path = '/profile/user/wow';
  const query = new URLSearchParams({
    namespace: profileNamespace(options.region, options.flavor),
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
    .flatMap((c): BattleNetCharacterRef[] => {
      const level = c.level ?? null;
      if (c.surname) {
        return [
          { name: c.name, surname: c.surname, slug: characterSlug(c.name, c.surname), level },
        ];
      }
      const realm = c.realm?.slug;
      if (!realm || options.flavor !== 'retail') return [];
      const ref = { name: c.name, surname: '', realm };
      return [{ ...ref, slug: characterRefSlug(ref), level }];
    });
  return { bnetAccountId: parsed.data.id, characters };
}

export interface ForeverApi {
  readonly region: ForeverRegion;
  readonly flavor: BlizzardFlavor;
  characterProfile(ref: CharacterRef): Promise<CharacterProfile | null>;
  characterEquipment(ref: CharacterRef): Promise<CharacterEquipment | null>;
  characterMedia(ref: CharacterRef): Promise<CharacterMedia | null>;
  characterSpecializations(ref: CharacterRef): Promise<CharacterSpecializations | null>;
  characterProfessions(ref: CharacterRef): Promise<CharacterProfessions | null>;
  /** Forever: `/data/wow/guild/{slug}/roster`; with a realm (retail) `…/{realm}/{slug}/roster`. */
  guildRoster(slug: string, realm?: string | null): Promise<GuildRoster | null>;
  professionIndex(): Promise<ProfessionIndex | null>;
  profession(id: number): Promise<Profession | null>;
  professionSkillTier(professionId: number, tierId: number): Promise<ProfessionSkillTier | null>;
  recipe(id: number): Promise<Recipe | null>;
  item(id: number): Promise<Item | null>;
  /** The address of an item's icon; null when Blizzard has none. */
  itemIcon(id: number): Promise<string | null>;
  /** The address of a recipe's icon, for one that makes no item; null when Blizzard has none. */
  recipeIcon(id: number): Promise<string | null>;
}

const EXPIRY_MARGIN_MS = 60_000;

export function createForeverApi(options: ForeverApiOptions): ForeverApi {
  const { region, clientId, clientSecret } = options;
  const flavor = options.flavor ?? 'forever';
  const ns = namespaces(region, flavor);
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
    namespace = ns.profile,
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

  async function icon(path: string): Promise<string | null> {
    const media = await get(path, iconMediaSchema, ns.static);
    return media?.assets.find((asset) => asset.key === 'icon')?.value ?? null;
  }

  /** Forever: `/character/{name}-{surname}`; a realm character: `/character/{realm}/{name}`. */
  const character = (ref: CharacterRef, suffix = '') => {
    const key = ref.realm
      ? `${encodeURIComponent(realmSlug(ref.realm))}/${encodeURIComponent(ref.name.trim().toLocaleLowerCase('en-US'))}`
      : encodeURIComponent(characterRefSlug(ref));
    return `/profile/wow/character/${key}${suffix}`;
  };

  return {
    region,
    flavor,
    characterProfile: (ref) => get(character(ref), characterProfileSchema),
    characterEquipment: (ref) => get(character(ref, '/equipment'), characterEquipmentSchema),
    characterMedia: (ref) => get(character(ref, '/character-media'), characterMediaSchema),
    characterSpecializations: (ref) =>
      get(character(ref, '/specializations'), characterSpecializationsSchema),
    characterProfessions: (ref) => get(character(ref, '/professions'), characterProfessionsSchema),
    guildRoster: (slug, realm) => {
      const guild = realm
        ? `${encodeURIComponent(realmSlug(realm))}/${encodeURIComponent(slug)}`
        : encodeURIComponent(slug);
      return get(`/data/wow/guild/${guild}/roster`, guildRosterSchema);
    },
    professionIndex: () => get('/data/wow/profession/index', professionIndexSchema, ns.static),
    profession: (id) => get(`/data/wow/profession/${id}`, professionSchema, ns.static),
    professionSkillTier: (professionId, tierId) =>
      get(
        `/data/wow/profession/${professionId}/skill-tier/${tierId}`,
        professionSkillTierSchema,
        ns.static,
      ),
    recipe: (id) => get(`/data/wow/recipe/${id}`, recipeSchema, ns.static),
    item: (id) => get(`/data/wow/item/${id}`, itemSchema, ns.static),
    itemIcon: (id) => icon(`/data/wow/media/item/${id}`),
    recipeIcon: (id) => icon(`/data/wow/media/recipe/${id}`),
  };
}

/** A region from config text, or null when it isn't one Forever runs in. */
export const parseRegion = (value: string | undefined): ForeverRegion | null => {
  const region = value?.trim().toLowerCase();
  return FOREVER_REGIONS.find((r) => r === region) ?? null;
};
