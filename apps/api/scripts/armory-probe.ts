// Probe Blizzard's WoW profile API (WoW: Forever by default, or retail with `--retail` /
// `--flavor retail`): each endpoint's status and the shape of what it answers, then the armory
// module's own fetches of the same character and the guild roster (plus retail profession tier
// selection against both character and static endpoints), ending in a pass/fail check per piece
// (exit 1 if any fails). Prints public game data only, never the token or the secret.
//
// Forever (live):
//   BLIZZARD_CLIENT_ID=… BLIZZARD_CLIENT_SECRET=… pnpm --filter @vintage/api exec tsx \
//     scripts/armory-probe.ts <Name> <Surname> [region] [--raw]
// Retail (live):
//   BLIZZARD_CLIENT_ID=… BLIZZARD_CLIENT_SECRET=… pnpm --filter @vintage/api exec tsx \
//     scripts/armory-probe.ts --retail <Name> <Realm> [region] [--raw]
// Offline fixture mode (no credentials or external calls):
//   pnpm --filter @vintage/api exec tsx scripts/armory-probe.ts --retail --offline [Name Realm [region]] [--raw]
//   pnpm --filter @vintage/api exec tsx scripts/armory-probe.ts --offline [Name Surname [region]] [--raw]

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  fetchArmory,
  fetchCatalog,
  fetchRosterEntry,
  toRosterMembers,
} from '@vintage/armory/commands';
import type { RosterFetchResult } from '@vintage/armory/contract';
import {
  apiBase,
  armoryProfileUrl,
  type CharacterProfessions,
  type CharacterRef,
  characterSlug,
  createForeverApi,
  type FetchLike,
  type ForeverApi,
  type ForeverRegion,
  guildSlug,
  namespaces,
  OAUTH_TOKEN_URL,
  parseRegion,
  realmSlug,
} from '@vintage/forever-api';
import { type GameFlavor, parseGameFlavor } from '@vintage/wow-data';

export interface ProbeCheck {
  name: string;
  ok: boolean;
  note: string;
}

export interface ProbeConfig {
  flavor: GameFlavor;
  region: ForeverRegion;
  ref: CharacterRef;
  raw: boolean;
  offline: boolean;
  clientId: string;
  clientSecret: string;
  guildSlug?: string;
  guildRealm?: string;
}

export type ParseProbeArgsResult = { ok: true; config: ProbeConfig } | { ok: false; error: string };

export interface ProbeResult {
  ok: boolean;
  flavor: GameFlavor;
  region: ForeverRegion;
  offline: boolean;
  ref: CharacterRef;
  guild?: string;
  guildRealm?: string;
  checks: ProbeCheck[];
}

export interface ProbeIo {
  fetch?: FetchLike;
  log?: (line: string) => void;
}

const OFFLINE_CLIENT_ID = 'offline-fixture-id';
const OFFLINE_CLIENT_SECRET = 'offline-fixture-secret';
const OFFLINE_TOKEN = 'offline-fixture-token';

export const USAGE = [
  'Usage:',
  '  Forever (live):    BLIZZARD_CLIENT_ID=… BLIZZARD_CLIENT_SECRET=… armory-probe <Name> <Surname> [us|eu|kr|tw] [--raw]',
  '  Retail (live):     BLIZZARD_CLIENT_ID=… BLIZZARD_CLIENT_SECRET=… armory-probe --retail <Name> <Realm> [us|eu|kr|tw] [--raw]',
  '  Offline fixtures:  armory-probe [--retail] --offline [Name <Surname|Realm> [us|eu|kr|tw]] [--raw]',
].join('\n');

const CHARACTER_SUFFIXES = [
  '/equipment',
  '/character-media',
  '/specializations',
  '/statistics',
  '/encounters/raids',
  '/professions',
  '/status',
] as const;

/** Forever: `/profile/wow/character/{name}-{surname}`; retail: `/profile/wow/character/{realm}/{name}`. */
export function characterPath(ref: CharacterRef): string {
  const key = ref.realm
    ? `${encodeURIComponent(realmSlug(ref.realm))}/${encodeURIComponent(ref.name.trim().toLocaleLowerCase('en-US'))}`
    : encodeURIComponent(characterSlug(ref.name, ref.surname ?? ''));
  return `/profile/wow/character/${key}`;
}

/** Forever: `/data/wow/guild/{slug}/roster`; retail: `/data/wow/guild/{realm}/{slug}/roster`. */
export function guildRosterPath(guild: string, guildRealm?: string): string {
  const target = guildRealm
    ? `${encodeURIComponent(realmSlug(guildRealm))}/${encodeURIComponent(guild)}`
    : encodeURIComponent(guild);
  return `/data/wow/guild/${target}/roster`;
}

interface ScannedFlags {
  raw: boolean;
  offline: boolean;
  retailFlag: boolean;
  flavorArg?: string;
  guildArg?: string;
  guildRealmArg?: string;
  positionals: string[];
}

const VALUE_FLAGS = ['--flavor', '--guild', '--guild-realm'] as const;
type ValueFlag = (typeof VALUE_FLAGS)[number];

function matchValueFlag(arg: string): { flag: ValueFlag; inline?: string } | null {
  for (const flag of VALUE_FLAGS) {
    if (arg === flag) return { flag };
    if (arg.startsWith(`${flag}=`)) return { flag, inline: arg.slice(flag.length + 1) };
  }
  return null;
}

function assignValueFlag(flags: ScannedFlags, flag: ValueFlag, value: string): void {
  if (flag === '--flavor') flags.flavorArg = value;
  else if (flag === '--guild') flags.guildArg = value;
  else flags.guildRealmArg = value;
}

function applyFlag(
  flags: ScannedFlags,
  argv: readonly string[],
  index: number,
): { nextIndex: number } | { error: string } {
  const arg = argv[index]!;
  if (arg === '--raw') {
    flags.raw = true;
    return { nextIndex: index };
  }
  if (arg === '--offline' || arg === '--fixtures') {
    flags.offline = true;
    return { nextIndex: index };
  }
  if (arg === '--retail') {
    flags.retailFlag = true;
    return { nextIndex: index };
  }
  const matched = matchValueFlag(arg);
  if (!matched) return { error: `Unknown flag: ${arg}\n${USAGE}` };
  const nextIndex = matched.inline !== undefined ? index : index + 1;
  const value = matched.inline ?? argv[nextIndex];
  if (!value || value.startsWith('--')) return { error: `Missing value for ${matched.flag}` };
  assignValueFlag(flags, matched.flag, value);
  return { nextIndex };
}

function scanFlags(
  argv: readonly string[],
): { ok: true; flags: ScannedFlags } | { ok: false; error: string } {
  const flags: ScannedFlags = { raw: false, offline: false, retailFlag: false, positionals: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith('--')) {
      flags.positionals.push(arg);
      continue;
    }
    const applied = applyFlag(flags, argv, i);
    if ('error' in applied) return { ok: false, error: applied.error };
    i = applied.nextIndex;
  }
  return { ok: true, flags };
}

function resolveFlavor(
  flags: ScannedFlags,
  env: NodeJS.ProcessEnv,
): { ok: true; flavor: GameFlavor } | { ok: false; error: string } {
  try {
    if (flags.flavorArg !== undefined) {
      const flavor = parseGameFlavor(flags.flavorArg);
      if (flags.retailFlag && flavor !== 'retail') {
        return { ok: false, error: 'Conflicting flags: --retail and --flavor forever' };
      }
      return { ok: true, flavor };
    }
    if (flags.retailFlag) return { ok: true, flavor: 'retail' };
    if (env.VINTAGE_GAME_FLAVOR)
      return { ok: true, flavor: parseGameFlavor(env.VINTAGE_GAME_FLAVOR) };
    return { ok: true, flavor: 'forever' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

const OFFLINE_DEFAULTS: Record<GameFlavor, readonly [string, string]> = {
  forever: ['Judgement', 'Judy'],
  retail: ['Thrall', 'terenas'],
};

function buildCharacterRef(flavor: GameFlavor, name: string, second: string): CharacterRef | null {
  if (flavor !== 'retail') return { name, surname: second };
  const realm = realmSlug(second);
  return realm ? { name, surname: '', realm } : null;
}

function resolveCharacterRef(
  flavor: GameFlavor,
  flags: ScannedFlags,
  env: NodeJS.ProcessEnv,
): { ok: true; ref: CharacterRef; region: ForeverRegion } | { ok: false; error: string } {
  if (flags.positionals.length > 3) return { ok: false, error: USAGE };
  const defaults =
    flags.offline && flags.positionals.length === 0 ? OFFLINE_DEFAULTS[flavor] : null;
  const name = (defaults ? defaults[0] : flags.positionals[0])?.trim();
  const second = (defaults ? defaults[1] : flags.positionals[1])?.trim();
  const regionArg = (defaults ? undefined : flags.positionals[2]) ?? (env.BLIZZARD_REGION || 'us');

  const region = parseRegion(regionArg);
  if (!region) {
    return {
      ok: false,
      error: `Unknown region "${regionArg}" (expected us, eu, kr, or tw)\n${USAGE}`,
    };
  }
  if (!name || !second) return { ok: false, error: USAGE };
  const ref = buildCharacterRef(flavor, name, second);
  return ref ? { ok: true, region, ref } : { ok: false, error: USAGE };
}

function resolveGuildOverrides(
  flavor: GameFlavor,
  flags: ScannedFlags,
  env: NodeJS.ProcessEnv,
): { guildSlug?: string; guildRealm?: string } {
  const rawGuild = (flags.guildArg ?? env.BLIZZARD_GUILD_SLUG)?.trim();
  const parsedGuild = rawGuild ? guildSlug(rawGuild) : undefined;
  const rawGuildRealm =
    flavor === 'retail' ? (flags.guildRealmArg ?? env.BLIZZARD_GUILD_REALM)?.trim() : undefined;
  const parsedGuildRealm = rawGuildRealm ? realmSlug(rawGuildRealm) : undefined;
  return {
    ...(parsedGuild ? { guildSlug: parsedGuild } : {}),
    ...(parsedGuildRealm ? { guildRealm: parsedGuildRealm } : {}),
  };
}

/** Parse CLI arguments and environment into a validated probe configuration. */
export function parseProbeArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): ParseProbeArgsResult {
  const scanned = scanFlags(argv);
  if (!scanned.ok) return scanned;
  const { flags } = scanned;

  const resolvedFlavor = resolveFlavor(flags, env);
  if (!resolvedFlavor.ok) return resolvedFlavor;
  const { flavor } = resolvedFlavor;

  if (flavor !== 'retail' && flags.guildRealmArg) {
    return { ok: false, error: '--guild-realm is only valid in retail mode (--retail)' };
  }

  const target = resolveCharacterRef(flavor, flags, env);
  if (!target.ok) return target;

  const clientId = flags.offline ? OFFLINE_CLIENT_ID : env.BLIZZARD_CLIENT_ID;
  const clientSecret = flags.offline ? OFFLINE_CLIENT_SECRET : env.BLIZZARD_CLIENT_SECRET;
  if (!clientId || !clientSecret) return { ok: false, error: USAGE };

  return {
    ok: true,
    config: {
      flavor,
      region: target.region,
      ref: target.ref,
      raw: flags.raw,
      offline: flags.offline,
      clientId,
      clientSecret,
      ...resolveGuildOverrides(flavor, flags, env),
    },
  };
}

/** The shape of a JSON value: keys and types, arrays by their first element, values left out. */
export function shape(value: unknown, depth = 0): unknown {
  if (depth > 4) return '…';
  if (Array.isArray(value))
    return value.length ? [shape(value[0], depth + 1), `×${value.length}`] : [];
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => k !== '_links' && k !== 'key')
        .map(([k, v]) => [k, shape(v, depth + 1)]),
    );
  }
  return typeof value;
}

/**
 * Does `/professions` look like what `characterProfessionsSchema` and `toProfessions` read? The
 * schema defaults missing lists to [], so a different shape would parse as "no professions"
 * instead of failing: check the keys themselves.
 */
export function professionsShape(body: Record<string, unknown> | null): {
  ok: boolean;
  note: string;
} {
  if (!body) return { ok: false, note: 'no /professions body (see its status above)' };
  if (!('primaries' in body) && !('secondaries' in body)) {
    return { ok: false, note: `no primaries/secondaries; keys: ${Object.keys(body).join(', ')}` };
  }
  const entries = [body.primaries, body.secondaries].flatMap((list) =>
    Array.isArray(list) ? (list as Record<string, unknown>[]) : [],
  );
  if (entries.length === 0) {
    return { ok: true, note: 'lists present but empty: probe a character with professions' };
  }
  // Forever and retail keep skill points in `tiers[]`; a top-level value also reads.
  const points = (e: Record<string, unknown>) =>
    typeof e.skill_points === 'number' ||
    (Array.isArray(e.tiers) &&
      (e.tiers as Record<string, unknown>[]).some((t) => typeof t.skill_points === 'number'));
  const bad = entries.filter(
    (e) => typeof (e.profession as { name?: unknown } | undefined)?.name !== 'string' || !points(e),
  );
  if (bad.length > 0) {
    const keys = Object.keys(bad[0] ?? {}).join(', ');
    return {
      ok: false,
      note: `${bad.length} of ${entries.length} without profession.name or skill_points (top-level or in tiers[]); keys: ${keys}`,
    };
  }
  return { ok: true, note: `${entries.length} profession(s), each with a name and skill points` };
}

type ProfessionEntry = CharacterProfessions['primaries'][number];
type MappedProfession = { name: string; level: number; maxLevel: number | null };

function verifySingleProfessionTier(
  prof: ProfessionEntry,
  mapped: MappedProfession | undefined,
): { ok: true; summary: string; recipeIds: number[] } | { ok: false; note: string } {
  const name = prof.profession!.name!;
  const maxId = Math.max(...prof.tiers.map((t) => t.tier?.id ?? Number.NEGATIVE_INFINITY));
  if (prof.tiers.length > 1 && maxId === Number.NEGATIVE_INFINITY) {
    return {
      ok: false,
      note: `${name} has ${prof.tiers.length} tiers without tier.id (cannot select current expansion)`,
    };
  }
  const newestTiers =
    maxId === Number.NEGATIVE_INFINITY
      ? prof.tiers
      : prof.tiers.filter((t) => t.tier?.id === maxId);
  const best = newestTiers.reduce<(typeof prof.tiers)[number] | undefined>(
    (acc, t) => ((t.skill_points ?? 0) > (acc?.skill_points ?? -1) ? t : acc),
    undefined,
  );
  const expectedLevel = prof.skill_points ?? best?.skill_points ?? 0;
  const expectedMax = prof.max_skill_points ?? best?.max_skill_points ?? null;
  if (!mapped || mapped.level !== expectedLevel || mapped.maxLevel !== expectedMax) {
    return {
      ok: false,
      note: `${name} mapped ${mapped?.level ?? '?'}/${mapped?.maxLevel ?? '?'} instead of tier ${maxId} (${expectedLevel}/${expectedMax ?? '?'})`,
    };
  }
  const recipeIds = newestTiers.flatMap((tier) =>
    tier.known_recipes.filter((r) => Boolean(r.name)).map((r) => r.id),
  );
  const tierLabel = maxId === Number.NEGATIVE_INFINITY ? 'none' : String(maxId);
  return {
    ok: true,
    recipeIds,
    summary: `${name} tier ${tierLabel} (${expectedLevel}/${expectedMax ?? '?'}, ${newestTiers.length}/${prof.tiers.length})`,
  };
}

/**
 * Retail profession tier check: for every named profession on the character, verify that multi-tier
 * entries carry numeric `tier.id` values and that `fetchRosterEntry(..., 'retail')` picked the
 * highest `tier.id`'s skill points and known recipes rather than an older expansion tier.
 */
export function checkRetailProfessionTiers(
  parsed: CharacterProfessions,
  entry: RosterFetchResult,
): { ok: boolean; note: string } {
  if (entry.status !== 'found' || !entry.professions) {
    return { ok: false, note: 'roster entry missing professions' };
  }
  const tiered = [...parsed.primaries, ...parsed.secondaries].filter(
    (p) => p.profession?.name && p.tiers.length > 0,
  );
  if (tiered.length === 0) return { ok: true, note: 'no tiered professions on character' };

  const mappedByName = new Map(entry.professions.map((p) => [p.name, p]));
  const expectedRecipeIds = new Set<number>();
  const summaries: string[] = [];

  for (const prof of tiered) {
    const checked = verifySingleProfessionTier(prof, mappedByName.get(prof.profession!.name!));
    if (!checked.ok) return checked;
    for (const id of checked.recipeIds) expectedRecipeIds.add(id);
    summaries.push(checked.summary);
  }

  const actualRecipeIds = new Set((entry.recipes ?? []).map((r) => r.id));
  const extra = [...actualRecipeIds].filter((id) => !expectedRecipeIds.has(id));
  const missing = [...expectedRecipeIds].filter((id) => !actualRecipeIds.has(id));
  if (extra.length > 0 || missing.length > 0) {
    return {
      ok: false,
      note: `recipes diverged from highest tier (extra: [${extra.join(', ')}], missing: [${missing.join(', ')}])`,
    };
  }
  return {
    ok: true,
    note: `${summaries.join('; ')}; ${actualRecipeIds.size} current-tier recipe(s)`,
  };
}

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const realmLabel = (slug: string) =>
  slug
    .split('-')
    .map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : part))
    .join(' ');

interface FixtureRoutes {
  profile: Map<string, unknown>;
  static: Map<string, unknown>;
}

function buildRetailFixtures(options: {
  region: ForeverRegion;
  ref: CharacterRef;
  charBase: string;
  fixtureGuild: string;
  fixtureGuildRealm: string;
  rosterPath: string;
}): FixtureRoutes {
  const { region, ref, charBase, fixtureGuild, fixtureGuildRealm, rosterPath } = options;
  const charRealm = ref.realm!;
  const connectedRealm = fixtureGuildRealm === 'area-52' ? 'stormrage' : 'area-52';
  const profile = new Map<string, unknown>([
    [
      charBase,
      {
        id: 7001,
        name: ref.name,
        realm: { slug: charRealm, name: realmLabel(charRealm) },
        level: 90,
        character_class: { id: 7, name: 'Shaman' },
        race: { id: 2, name: 'Orc' },
        faction: { type: 'HORDE', name: 'Horde' },
        active_spec: { name: 'Enhancement' },
        guild: {
          name: realmLabel(fixtureGuild),
          slug: fixtureGuild,
          realm: { slug: fixtureGuildRealm, name: realmLabel(fixtureGuildRealm) },
        },
        equipped_item_level: 645,
        average_item_level: 648,
        last_login_timestamp: 1796860800000,
      },
    ],
    [
      `${charBase}/equipment`,
      {
        equipped_items: [
          {
            item: { id: 211001 },
            slot: { type: 'HEAD', name: 'Head' },
            quality: { type: 'EPIC', name: 'Epic' },
            name: 'Tempest-Woven Helm',
            level: { value: 652 },
          },
        ],
      },
    ],
    [
      `${charBase}/character-media`,
      {
        assets: [
          {
            key: 'avatar',
            value: `https://render.worldofwarcraft.com/${region}/character/${charRealm}/7001-avatar.jpg`,
          },
        ],
      },
    ],
    [
      `${charBase}/specializations`,
      { active_specialization: { id: 263, name: 'Enhancement' }, specialization_groups: [] },
    ],
    [`${charBase}/statistics`, { health: 6150000, power: 250000 }],
    [`${charBase}/encounters/raids`, { expansions: [] }],
    // Intentionally unsorted tiers where an older expansion has higher skill_points than the newest
    // tier id (2872), so falling back to Forever's behavior fails the tier-selection check.
    [
      `${charBase}/professions`,
      {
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
              {
                tier: { id: 2822, name: 'Dragon Isles Blacksmithing' },
                skill_points: 100,
                max_skill_points: 100,
                known_recipes: [{ id: 102, name: 'Primal Molten Breastplate' }],
              },
            ],
          },
        ],
        secondaries: [
          {
            profession: { id: 185, name: 'Cooking' },
            tiers: [
              {
                tier: { id: 2548, name: 'Classic Cooking' },
                skill_points: 300,
                max_skill_points: 300,
                known_recipes: [{ id: 201, name: 'Spice Bread' }],
              },
              {
                tier: { id: 2875, name: 'Khaz Algar Cooking' },
                skill_points: 50,
                max_skill_points: 100,
                known_recipes: [{ id: 202, name: 'Feast of the Divine Day' }],
              },
            ],
          },
        ],
      },
    ],
    [`${charBase}/status`, { id: 7001, is_valid: true }],
    [
      rosterPath,
      {
        guild: {
          name: realmLabel(fixtureGuild),
          slug: fixtureGuild,
          realm: { slug: fixtureGuildRealm, name: realmLabel(fixtureGuildRealm) },
        },
        members: [
          {
            character: {
              id: 7001,
              name: ref.name,
              realm: { slug: charRealm, name: realmLabel(charRealm) },
              level: 90,
              playable_class: { id: 7 },
              playable_race: { id: 2 },
            },
            rank: 0,
          },
          {
            character: {
              id: 7002,
              name: 'Garrosh',
              realm: { slug: fixtureGuildRealm, name: realmLabel(fixtureGuildRealm) },
              level: 90,
              playable_class: { id: 1 },
              playable_race: { id: 2 },
            },
            rank: 1,
          },
          {
            character: {
              id: 7003,
              name: 'Jaina',
              realm: { slug: connectedRealm, name: realmLabel(connectedRealm) },
              level: 90,
              playable_class: { id: 8 },
              playable_race: { id: 1 },
            },
            rank: 2,
          },
        ],
      },
    ],
  ]);

  const staticRoutes = new Map<string, unknown>([
    [
      '/data/wow/profession/index',
      {
        professions: [
          { id: 164, name: 'Blacksmithing' },
          { id: 185, name: 'Cooking' },
        ],
      },
    ],
    [
      '/data/wow/profession/164',
      {
        id: 164,
        name: 'Blacksmithing',
        type: { type: 'PRIMARY', name: 'Primary' },
        skill_tiers: [
          { id: 2477, name: 'Classic Blacksmithing' },
          { id: 2872, name: 'Khaz Algar Blacksmithing' },
          { id: 2822, name: 'Dragon Isles Blacksmithing' },
        ],
      },
    ],
    // Only the newest skill tier (2872) is served: requesting older tiers 404s.
    [
      '/data/wow/profession/164/skill-tier/2872',
      {
        id: 2872,
        name: 'Khaz Algar Blacksmithing',
        categories: [{ name: 'Armor', recipes: [{ id: 103, name: 'Everforged Breastplate' }] }],
      },
    ],
  ]);

  return { profile, static: staticRoutes };
}

function buildForeverFixtures(options: {
  region: ForeverRegion;
  ref: CharacterRef;
  charBase: string;
  fixtureGuild: string;
  rosterPath: string;
}): FixtureRoutes {
  const { region, ref, charBase, fixtureGuild, rosterPath } = options;
  const surname = ref.surname ?? '';
  const profile = new Map<string, unknown>([
    [
      charBase,
      {
        id: 3889172,
        name: ref.name,
        surname,
        ruleset: { type: 'NORMAL', name: 'Normal' },
        level: 60,
        character_class: { id: 2, name: 'Paladin' },
        race: { id: 1, name: 'Human' },
        faction: { type: 'ALLIANCE', name: 'Alliance' },
        guild: { name: realmLabel(fixtureGuild), slug: fixtureGuild },
        equipped_item_level: 66,
        average_item_level: 66,
        last_login_timestamp: 1762531200000,
      },
    ],
    [
      `${charBase}/equipment`,
      {
        equipped_items: [
          {
            item: { id: 16955 },
            slot: { type: 'HEAD', name: 'Head' },
            quality: { type: 'EPIC', name: 'Epic' },
            name: 'Judgement Crown',
            level: { value: 76 },
          },
        ],
      },
    ],
    [
      `${charBase}/character-media`,
      {
        assets: [
          {
            key: 'avatar',
            value: `https://render.worldofwarcraft.com/forever-${region}/character/3889172-avatar.jpg`,
          },
        ],
      },
    ],
    [
      `${charBase}/specializations`,
      {
        specialization_groups: [
          {
            is_active: true,
            specializations: [
              { specialization: { name: 'Protection' }, spent_points: 31 },
              { specialization: { name: 'Holy' }, spent_points: 20 },
            ],
          },
        ],
      },
    ],
    [`${charBase}/statistics`, { health: 4820, power: 4210 }],
    [`${charBase}/encounters/raids`, { expansions: [] }],
    [
      `${charBase}/professions`,
      {
        primaries: [
          {
            profession: { id: 164, name: 'Blacksmithing' },
            tiers: [
              {
                tier: { id: 2938, name: 'Blacksmithing' },
                skill_points: 150,
                max_skill_points: 225,
                known_recipes: [{ id: 1993, name: 'Green Iron Bracers' }],
              },
            ],
          },
        ],
        secondaries: [
          {
            profession: { id: 185, name: 'Cooking' },
            tiers: [{ skill_points: 50, max_skill_points: 75, known_recipes: [] }],
          },
        ],
      },
    ],
    [`${charBase}/status`, { id: 3889172, is_valid: true }],
    [
      rosterPath,
      {
        guild: { name: realmLabel(fixtureGuild), slug: fixtureGuild },
        members: [
          {
            character: {
              id: 3889172,
              name: ref.name,
              surname,
              level: 60,
              playable_class: { id: 2 },
              playable_race: { id: 1 },
            },
            rank: 0,
          },
          {
            character: {
              id: 3889173,
              name: 'Strattaca',
              surname: 'Windfury',
              level: 60,
              playable_class: { id: 7 },
              playable_race: { id: 6 },
            },
            rank: 2,
          },
        ],
      },
    ],
  ]);

  return { profile, static: new Map() };
}

function handleTokenRequest(init: RequestInit, headers: Headers): Response {
  if (init.method !== 'POST' || !headers.get('authorization')?.startsWith('Basic ')) {
    return jsonResponse(401, { error: 'invalid_client' });
  }
  if (init.body !== 'grant_type=client_credentials') {
    return jsonResponse(400, { error: 'unsupported_grant_type' });
  }
  return jsonResponse(200, {
    access_token: OFFLINE_TOKEN,
    token_type: 'bearer',
    expires_in: 86400,
  });
}

/**
 * Strict in-memory Blizzard API fixture fetch for offline probe runs and tests.
 * Validates OAuth, region host, namespace (`profile-forever-{r}` vs `profile-{r}` and `static-{r}`),
 * and flavor-specific paths (surname slug on Forever, realm paths on retail) so a namespace or path
 * regression fails the probe instead of passing accidentally.
 */
export function createFixtureFetch(options: {
  flavor: GameFlavor;
  region: ForeverRegion;
  ref: CharacterRef;
  guild?: string;
  guildRealm?: string;
}): FetchLike {
  const { flavor, region, ref } = options;
  const ns = namespaces(region, flavor);
  const origin = apiBase(region);
  const charBase = characterPath(ref);
  const fixtureGuild = options.guild ?? (flavor === 'retail' ? 'example-guild' : 'vintage');
  const fixtureGuildRealm =
    flavor === 'retail' ? (options.guildRealm ?? ref.realm ?? 'terenas') : undefined;
  const rosterPath = guildRosterPath(fixtureGuild, fixtureGuildRealm);
  const routes =
    flavor === 'retail'
      ? buildRetailFixtures({
          region,
          ref,
          charBase,
          fixtureGuild,
          fixtureGuildRealm: fixtureGuildRealm!,
          rosterPath,
        })
      : buildForeverFixtures({ region, ref, charBase, fixtureGuild, rosterPath });

  function lookupFixture(
    routes: FixtureRoutes,
    ns: ReturnType<typeof namespaces>,
    parsedUrl: URL,
  ): Response {
    const reqNs = parsedUrl.searchParams.get('namespace');
    const table =
      reqNs === ns.profile ? routes.profile : reqNs === ns.static ? routes.static : null;
    if (table?.has(parsedUrl.pathname)) {
      return jsonResponse(200, table.get(parsedUrl.pathname));
    }
    return jsonResponse(404, {
      code: 404,
      detail: `No fixture for ${parsedUrl.pathname} (namespace=${reqNs ?? 'none'})`,
    });
  }

  return async (url, init) => {
    const headers = new Headers(init.headers);
    if (url === OAUTH_TOKEN_URL) return handleTokenRequest(init, headers);
    if (headers.get('authorization') !== `Bearer ${OFFLINE_TOKEN}`) {
      return jsonResponse(401, { code: 401, detail: 'Unauthorized' });
    }
    const parsedUrl = new URL(url);
    if (parsedUrl.origin !== origin) {
      return jsonResponse(404, { code: 404, detail: `Unexpected origin ${parsedUrl.origin}` });
    }
    if (!parsedUrl.searchParams.get('locale')) {
      return jsonResponse(400, { code: 400, detail: 'Missing locale' });
    }
    return lookupFixture(routes, ns, parsedUrl);
  };
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

type ProbeFn = (
  bearer: string,
  path: string,
  namespace?: string,
) => Promise<Record<string, unknown> | null>;

async function checkRetailStaticProfessionTier(
  api: ForeverApi,
  probe: ProbeFn,
  bearer: string,
  staticNs: string,
  parsedProfessions: CharacterProfessions | null,
): Promise<ProbeCheck> {
  const sampleProf = [
    ...(parsedProfessions?.primaries ?? []),
    ...(parsedProfessions?.secondaries ?? []),
  ].find((p) => p.profession?.id !== undefined && p.profession?.name);

  if (!sampleProf?.profession?.name) {
    try {
      await probe(bearer, '/data/wow/profession/index', staticNs);
      const index = await api.professionIndex();
      return {
        name: 'static profession tier',
        ok: index !== null && index.professions.length > 0,
        note: index
          ? `${staticNs}: ${index.professions.length} profession(s) in index`
          : 'index not found',
      };
    } catch (err) {
      return { name: 'static profession tier', ok: false, note: message(err) };
    }
  }

  const { id: profId, name: profName } = sampleProf.profession;
  try {
    await probe(bearer, `/data/wow/profession/${profId}`, staticNs);
    const prof = await api.profession(profId);
    if (!prof || prof.skill_tiers.length === 0) {
      return {
        name: 'static profession tier',
        ok: false,
        note: `${profName} (${staticNs}) had no skill_tiers`,
      };
    }
    const newest = prof.skill_tiers.reduce((best, t) => (t.id > best.id ? t : best));
    await probe(bearer, `/data/wow/profession/${profId}/skill-tier/${newest.id}`, staticNs);
    const fetchedTierIds: number[] = [];
    const categories = await fetchCatalog(
      {
        profession: (id) => api.profession(id),
        professionSkillTier: (professionId, tierId) => {
          fetchedTierIds.push(tierId);
          return api.professionSkillTier(professionId, tierId);
        },
      },
      profId,
      profName,
      'retail',
    );
    const exactTier = fetchedTierIds.length === 1 && fetchedTierIds[0] === newest.id;
    return {
      name: 'static profession tier',
      ok: exactTier,
      note: exactTier
        ? `${profName} (${staticNs}): tier ${newest.id} (${newest.name ?? newest.id}) of ${prof.skill_tiers.length}, ${categories.length} category(ies)`
        : `expected only tier ${newest.id}, fetched [${fetchedTierIds.join(', ')}]`,
    };
  } catch (err) {
    return { name: 'static profession tier', ok: false, note: message(err) };
  }
}

function buildRosterEntryCheck(
  entry: RosterFetchResult,
  flavor: GameFlavor,
  region: ForeverRegion,
  ref: CharacterRef,
): ProbeCheck {
  if (entry.status !== 'found') {
    return { name: 'roster entry', ok: false, note: entry.error };
  }
  const count = entry.professions?.length ?? 'unknown';
  const summary = `${entry.activeSpec ?? 'no spec'} ${entry.className ?? ''}, ${count} profession(s)`;
  if (flavor !== 'retail') {
    return { name: 'roster entry', ok: true, note: summary };
  }
  const expectedUrl = armoryProfileUrl(region, ref, flavor);
  const urlOk = entry.profileUrl === expectedUrl;
  return {
    name: 'roster entry',
    ok: urlOk,
    note: urlOk
      ? `${summary}, ${entry.profileUrl}`
      : `unexpected profileUrl ${entry.profileUrl} (expected ${expectedUrl})`,
  };
}

async function checkGuildRoster(
  api: ForeverApi,
  flavor: GameFlavor,
  guild: string | undefined,
  guildRealm: string | undefined,
  log: (line: string) => void,
): Promise<ProbeCheck> {
  if (!guild) {
    return {
      name: 'guild roster',
      ok: false,
      note: 'no guild: set BLIZZARD_GUILD_SLUG or probe a guild member',
    };
  }
  if (flavor === 'retail' && !guildRealm) {
    return {
      name: 'guild roster',
      ok: false,
      note: 'no guild realm: set BLIZZARD_GUILD_REALM or probe a character with a realm',
    };
  }
  const label = guildRealm ? `${guildRealm}/${guild}` : guild;
  log(`\n### armory module: toRosterMembers(guildRoster("${label}"))`);
  try {
    const roster = await api.guildRoster(guild, guildRealm);
    if (!roster) return { name: 'guild roster', ok: false, note: `guild "${label}" not found` };
    const members = toRosterMembers(roster);
    const ranks = new Map<number, number>();
    for (const m of members) ranks.set(m.guildRank, (ranks.get(m.guildRank) ?? 0) + 1);
    log(JSON.stringify(members.slice(0, 5), null, 1));
    log(
      `ranks: ${[...ranks]
        .sort(([a], [b]) => a - b)
        .map(([r, n]) => `${r}×${n}`)
        .join(' ')}`,
    );
    if (flavor === 'retail') {
      const bad = members.filter((m) => !m.realm || !m.slug.endsWith(`-${m.realm}`)).length;
      const realms = [...new Set(members.map((m) => m.realm).filter(Boolean))];
      return {
        name: 'guild roster',
        ok: members.length > 0 && bad === 0,
        note: `${members.length} member(s) across ${realms.length} realm(s)${bad ? `, ${bad} without a realm (bad slugs)` : ''}`,
      };
    }
    const noSurname = members.filter((m) => !m.surname).length;
    return {
      name: 'guild roster',
      ok: members.length > 0 && noSurname === 0,
      note: `${members.length} member(s)${noSurname ? `, ${noSurname} without a surname (bad slugs)` : ''}`,
    };
  } catch (err) {
    return { name: 'guild roster', ok: false, note: message(err) };
  }
}

function resolveGuildTarget(
  config: ProbeConfig,
  profile: Record<string, unknown> | null,
): { guild?: string; guildRealm?: string } {
  const profileGuild = profile?.guild as
    | { slug?: string; name?: string; realm?: { slug?: string } }
    | undefined;
  const guild =
    config.guildSlug ??
    profileGuild?.slug ??
    (profileGuild?.name ? guildSlug(profileGuild.name) : undefined);
  const guildRealm =
    config.flavor === 'retail'
      ? (config.guildRealm ??
        (profileGuild?.realm?.slug ? realmSlug(profileGuild.realm.slug) : undefined) ??
        config.ref.realm ??
        undefined)
      : undefined;
  return { ...(guild ? { guild } : {}), ...(guildRealm ? { guildRealm } : {}) };
}

function checkProfessionLevels(entry: RosterFetchResult): ProbeCheck | null {
  if (entry.status !== 'found') return null;
  const list = entry.professions;
  if (!list)
    return { name: 'profession levels', ok: false, note: 'the /professions request failed' };
  if (list.length === 0) return null;
  const zero = list.filter((p) => p.level === 0).length;
  return {
    name: 'profession levels',
    ok: zero < list.length,
    note: list.map((p) => `${p.name} ${p.level}/${p.maxLevel ?? '?'}`).join(', '),
  };
}

async function requestProbeToken(
  doFetch: FetchLike,
  clientId: string,
  clientSecret: string,
): Promise<string> {
  const res = await doFetch(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: {
      authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) throw new Error(`token: ${res.status}`);
  return ((await res.json()) as { access_token: string }).access_token;
}

async function checkProfessionsSchema(
  api: ForeverApi,
  ref: CharacterRef,
): Promise<{ check: ProbeCheck; parsed: CharacterProfessions | null }> {
  try {
    const parsed = await api.characterProfessions(ref);
    const count = (parsed?.primaries.length ?? 0) + (parsed?.secondaries.length ?? 0);
    return {
      parsed,
      check: {
        name: 'professions schema',
        ok: parsed !== null,
        note: parsed ? `${count} parsed` : 'not found',
      },
    };
  } catch (err) {
    return { parsed: null, check: { name: 'professions schema', ok: false, note: message(err) } };
  }
}

async function probeCharacterEndpoints(
  probe: ProbeFn,
  bearer: string,
  ref: CharacterRef,
): Promise<{
  profile: Record<string, unknown> | null;
  professionsBody: Record<string, unknown> | null;
}> {
  const character = characterPath(ref);
  const profile = await probe(bearer, character);
  let professionsBody: Record<string, unknown> | null = null;
  for (const suffix of CHARACTER_SUFFIXES) {
    const body = await probe(bearer, `${character}${suffix}`);
    if (suffix === '/professions') professionsBody = body;
  }
  return { profile, professionsBody };
}

function resolveProbeFetch(config: ProbeConfig, io: ProbeIo): FetchLike {
  if (io.fetch) return io.fetch;
  if (!config.offline) return (url, init) => fetch(url, init);
  return createFixtureFetch({
    flavor: config.flavor,
    region: config.region,
    ref: config.ref,
    guild: config.guildSlug,
    guildRealm: config.guildRealm,
  });
}

function createProbeFn(
  region: ForeverRegion,
  defaultNs: string,
  raw: boolean,
  doFetch: FetchLike,
  log: (line: string) => void,
): ProbeFn {
  return async (bearer, path, namespace = defaultNs) => {
    const url = `${apiBase(region)}${path}?namespace=${namespace}&locale=en_US`;
    const res = await doFetch(url, { headers: { authorization: `Bearer ${bearer}` } });
    const body = await res.json().catch(() => null);
    log(`\n### ${res.status} ${path}  (${namespace})`);
    if (res.ok) log(JSON.stringify(raw ? body : shape(body), null, 1));
    return res.ok ? (body as Record<string, unknown>) : null;
  };
}

async function runRetailTierChecks(
  api: ForeverApi,
  probe: ProbeFn,
  bearer: string,
  staticNs: string,
  parsedProfessions: CharacterProfessions | null,
  entry: RosterFetchResult,
): Promise<ProbeCheck[]> {
  const charTierCheck: ProbeCheck = parsedProfessions
    ? { name: 'profession tier', ...checkRetailProfessionTiers(parsedProfessions, entry) }
    : { name: 'profession tier', ok: false, note: 'no parsed professions to check tier selection' };
  const staticTierCheck = await checkRetailStaticProfessionTier(
    api,
    probe,
    bearer,
    staticNs,
    parsedProfessions,
  );
  return [charTierCheck, staticTierCheck];
}

/** Execute the full armory probe for either WoW: Forever or retail. */
export async function runArmoryProbe(config: ProbeConfig, io: ProbeIo = {}): Promise<ProbeResult> {
  const { flavor, region, ref, raw, offline, clientId, clientSecret } = config;
  const ns = namespaces(region, flavor);
  const log = io.log ?? console.log;
  const doFetch = resolveProbeFetch(config, io);
  const probe = createProbeFn(region, ns.profile, raw, doFetch, log);

  const bearer = await requestProbeToken(doFetch, clientId, clientSecret);
  log(`token: ok (${region}, ${flavor}${offline ? ', offline fixtures' : ''})`);

  const { profile, professionsBody } = await probeCharacterEndpoints(probe, bearer, ref);
  const { guild, guildRealm } = resolveGuildTarget(config, profile);
  if (guild && (flavor !== 'retail' || guildRealm)) {
    await probe(bearer, guildRosterPath(guild, guildRealm));
  }

  const missingLabel =
    flavor === 'retail' ? `${ref.name}-${ref.realm}` : `${ref.name} ${ref.surname ?? ''}`.trim();
  const checks: ProbeCheck[] = [
    {
      name: 'profile',
      ok: profile !== null,
      note: profile ? 'found' : `${missingLabel} not found`,
    },
  ];

  const api = createForeverApi({ region, flavor, clientId, clientSecret, fetch: doFetch });
  log('\n### armory module: fetchArmory');
  log(JSON.stringify(await fetchArmory(api, ref), null, 1));

  checks.push({ name: 'professions shape', ...professionsShape(professionsBody) });
  const schemaResult = await checkProfessionsSchema(api, ref);
  checks.push(schemaResult.check);

  log('\n### armory module: fetchRosterEntry');
  const entry = await fetchRosterEntry(api, region, ref, flavor);
  log(JSON.stringify(entry, null, 1));

  const levelsCheck = checkProfessionLevels(entry);
  if (levelsCheck) checks.push(levelsCheck);

  if (flavor === 'retail') {
    checks.push(
      ...(await runRetailTierChecks(api, probe, bearer, ns.static, schemaResult.parsed, entry)),
    );
  }

  checks.push(buildRosterEntryCheck(entry, flavor, region, ref));
  checks.push(await checkGuildRoster(api, flavor, guild, guildRealm, log));

  log('\n### checks');
  for (const c of checks) log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}: ${c.note}`);
  return {
    ok: checks.every((c) => c.ok),
    flavor,
    region,
    offline,
    ref,
    ...(guild ? { guild } : {}),
    ...(guildRealm ? { guildRealm } : {}),
    checks,
  };
}

export async function main(
  argv: readonly string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
  io?: ProbeIo,
): Promise<number> {
  const parsed = parseProbeArgs(argv, env);
  if (!parsed.ok) {
    console.error(parsed.error);
    return 2;
  }
  const result = await runArmoryProbe(parsed.config, io);
  return result.ok ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
