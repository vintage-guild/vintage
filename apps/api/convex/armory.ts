// Armory fetches outside the command's transaction: armory-link, armory-refresh, and the sweep
// schedule `refresh` with link ids (ArmoryEffects in stores.ts); it asks Blizzard's Forever
// profile API about each character and hands what it found to `armory-record`. The guild
// roster works the same way, but `rosterSync` first asks Blizzard's guild roster endpoint for
// the current membership, then enriches a stale batch (RosterEffects in stores.ts), handing
// both to `armory-guild-roster-record`. Without BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET
// every fetch records an error saying so. BLIZZARD_REGION picks the region (us, eu, kr, tw;
// default us). BLIZZARD_GUILD_SLUG picks the guild for the roster sync (default vintage); a
// retail guild (VINTAGE_GAME_FLAVOR=retail) also needs its realm, BLIZZARD_GUILD_REALM.
//   npx convex run armory:refresh '{"linkIds":["…"]}'
//   npx convex run armory:sweep
//   npx convex run armory:rosterSync '{"guildId":"vintage"}'
//   npx convex run armory:catalogSweep           (the recipe catalog; the cron runs it daily)

import {
  catalogProfessions,
  chunkBySize,
  fetchArmory,
  fetchCatalog,
  fetchRecipeDetail,
  fetchRosterEntry,
  type RecipeDetailFetch,
  serializedBytes,
  toRosterMembers,
} from '@vintage/armory/commands';
import {
  type ArmoryFetchResult,
  RECIPE_DETAIL_BATCH,
  RECIPE_DETAIL_SYNC_LIMIT,
  ROSTER_RECORD_BYTES,
  ROSTER_STALE_MS,
  ROSTER_SYNC_BATCH,
  type RosterFetchResult,
} from '@vintage/armory/contract';
import { createForeverApi, type ForeverApi, parseRegion } from '@vintage/forever-api';
import { v } from 'convex/values';
import { brand } from '../src/brand';
import { gameFlavor, guildRealm } from '../src/game-flavor';
import { internal } from './_generated/api';
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
} from './_generated/server';
import { GUILD_ID, runSystemCommand } from './commands';
import { armoryStore, catalogStore, rosterStore } from './stores';

/** The links to fetch, as name and surname (retail: realm); ids that are gone are left out. */
export const load = internalQuery({
  args: { linkIds: v.array(v.string()) },
  handler: async (ctx, { linkIds }) => {
    const store = armoryStore(ctx);
    const links = await Promise.all(linkIds.map((id) => store.getLink(GUILD_ID, id)));
    return links.flatMap((l) =>
      l
        ? [
            {
              id: l.id,
              slug: l.slug,
              name: l.name,
              surname: l.surname,
              ...(l.realm ? { realm: l.realm } : {}),
            },
          ]
        : [],
    );
  },
});

/** Write one fetch's result through `armory-record` (system only). */
export const record = internalMutation({
  args: { linkId: v.string(), slug: v.string(), result: v.any() },
  handler: (ctx, args) => runSystemCommand(ctx, 'armory-record', args),
});

/** The cron's entry point: `armory-sweep` schedules fetches for stale links. */
export const sweep = internalMutation({
  args: {},
  handler: (ctx) => runSystemCommand(ctx, 'armory-sweep', {}),
});

let client: { key: string; api: ForeverApi } | null = null;

/** One client per deployment config, so its token is reused across fetches in this isolate. */
export function armoryClient(): ForeverApi | string {
  const clientId = process.env.BLIZZARD_CLIENT_ID;
  const clientSecret = process.env.BLIZZARD_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return `${brand().guildName} isn’t connected to Blizzard’s API yet (BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET)`;
  }
  const region = parseRegion(process.env.BLIZZARD_REGION ?? 'us');
  if (!region) return `BLIZZARD_REGION must be us, eu, kr, or tw`;
  const key = `${gameFlavor()}:${region}:${clientId}`;
  if (client?.key !== key) {
    client = {
      key,
      api: createForeverApi({ region, flavor: gameFlavor(), clientId, clientSecret }),
    };
  }
  return client.api;
}

export const refresh = internalAction({
  args: { linkIds: v.array(v.string()) },
  handler: async (ctx, { linkIds }): Promise<Record<string, ArmoryFetchResult['status']>> => {
    const links = await ctx.runQuery(internal.armory.load, { linkIds });
    const api = armoryClient();
    const outcome: Record<string, ArmoryFetchResult['status']> = {};
    // One character at a time: 25 per sweep stays far inside Blizzard's 100 requests a second.
    for (const link of links) {
      const result: ArmoryFetchResult =
        typeof api === 'string' ? { status: 'error', error: api } : await fetchArmory(api, link);
      const recorded = await ctx.runMutation(internal.armory.record, {
        linkId: link.id,
        slug: link.slug,
        result,
      });
      // A refused record (a field past its bound) leaves the link as it was; say so, or the
      // sweep would retry it every 12 hours without anyone knowing why.
      if (!recorded.success) {
        console.error(`armory ${link.slug}: record refused: ${recorded.error?.code}`);
      }
      outcome[link.slug] = recorded.success ? result.status : 'error';
    }
    return outcome;
  },
});

/** The guild-roster entries' Blizzard id and last check, for staleness. */
export const rosterStatus = internalQuery({
  args: { guildId: v.string() },
  handler: async (ctx, { guildId }) =>
    (await rosterStore(ctx).listEntries(guildId)).map((e) => ({
      blizzardId: e.blizzardId,
      checkedAt: e.checkedAt,
    })),
});

/** Write one roster sync's results through `armory-guild-roster-record` (system only). */
export const rosterRecord = internalMutation({
  args: {
    members: v.array(v.any()),
    enriched: v.array(v.object({ slug: v.string(), result: v.any() })),
  },
  handler: (ctx, args) => runSystemCommand(ctx, 'armory-guild-roster-record', args),
});

/** Write one profession's catalog through `armory-catalog-record` (system only). */
export const catalogRecord = internalMutation({
  args: { profession: v.string(), professionId: v.number(), categories: v.any() },
  handler: (ctx, args) => runSystemCommand(ctx, 'armory-catalog-record', args),
});

/**
 * Recipes that already have details, so the sync only asks Blizzard about new ones. A row from
 * before icons were kept doesn't count, so it is fetched again once.
 */
export const recipeDetailIds = internalQuery({
  args: {},
  handler: async (ctx) =>
    (await catalogStore(ctx).listRecipeItems(GUILD_ID))
      .filter((r) => r.iconUrl !== undefined)
      .map((r) => r.recipeId),
});

/** Write a batch of recipe details through `armory-recipe-detail-record` (system only). */
export const recipeDetailRecord = internalMutation({
  args: { details: v.array(v.any()) },
  handler: (ctx, args) => runSystemCommand(ctx, 'armory-recipe-detail-record', args),
});

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Recipes asked about at once while fetching details: three requests each. */
const DETAIL_CONCURRENCY = 6;
/** Shortest time between those waves: 72 requests a second, under Blizzard's limit of 100. */
const DETAIL_WAVE_MIN_MS = 250;

/**
 * Fetch these recipes' details in paced waves, then once more for any that failed: the roster sync
 * can use up Blizzard's rate limit at the same time. One that fails twice is left out.
 */
export async function fetchRecipeDetails(
  api: ForeverApi,
  recipeIds: readonly number[],
  { fetchOne = fetchRecipeDetail, waveMs = DETAIL_WAVE_MIN_MS } = {},
): Promise<RecipeDetailFetch[]> {
  const fetched: RecipeDetailFetch[] = [];
  let todo = recipeIds;
  for (let attempt = 0; attempt < 2 && todo.length > 0; attempt++) {
    const failed: number[] = [];
    for (let i = 0; i < todo.length; i += DETAIL_CONCURRENCY) {
      const wave = todo.slice(i, i + DETAIL_CONCURRENCY);
      const [results] = await Promise.all([
        Promise.allSettled(wave.map((id) => fetchOne(api, id))),
        wait(waveMs),
      ]);
      for (const [n, id] of wave.entries()) {
        const result = results[n];
        if (result?.status === 'fulfilled') fetched.push(result.value);
        else failed.push(id);
      }
    }
    todo = failed;
  }
  if (todo.length) console.error(`armory catalog sync: ${todo.length} recipe(s) failed twice`);
  return fetched;
}

/**
 * Fetch details (the recipe, then its crafted item and icon) for catalog recipes that have none, up to
 * `RECIPE_DETAIL_SYNC_LIMIT` per run, and record them in batches. A recipe that fails is retried
 * the next day. Answers how many were recorded.
 */
async function syncRecipeDetails(
  ctx: ActionCtx,
  api: ForeverApi,
  recipeIds: number[],
): Promise<number> {
  const have = new Set(await ctx.runQuery(internal.armory.recipeDetailIds, {}));
  const todo = [...new Set(recipeIds)]
    .filter((id) => !have.has(id))
    .slice(0, RECIPE_DETAIL_SYNC_LIMIT);
  const fetched = await fetchRecipeDetails(api, todo);
  let recorded = 0;
  for (let i = 0; i < fetched.length; i += RECIPE_DETAIL_BATCH) {
    const details = fetched.slice(i, i + RECIPE_DETAIL_BATCH);
    const result = await ctx.runMutation(internal.armory.recipeDetailRecord, { details });
    if (!result.success) {
      console.error(`armory catalog sync: details refused: ${result.error?.message}`);
      continue;
    }
    const data = result.data as {
      recorded: number;
      refused: { recipeId: unknown; issue: string }[];
    };
    recorded += data.recorded;
    for (const r of data.refused) {
      console.error(`armory catalog sync: recipe ${String(r.recipeId)} refused: ${r.issue}`);
    }
  }
  return recorded;
}

/** The cron's entry point: `armory-catalog-sync` schedules `catalogSync`. */
export const catalogSweep = internalMutation({
  args: {},
  handler: (ctx) => runSystemCommand(ctx, 'armory-catalog-sync', {}),
});

/**
 * Read every profession's recipe catalog from Blizzard's game data and record it, one profession
 * per call so a big one (Blacksmithing: 507 recipes) never shares an argument with the rest.
 * Gathering skills (their "recipes" are abilities) and Blizzard's "Test Profession" are skipped. A
 * profession that fails keeps its last catalog.
 */
export const catalogSync = internalAction({
  args: { guildId: v.string() },
  handler: async (ctx) => {
    const api = armoryClient();
    if (typeof api === 'string') {
      console.error(`armory catalog sync: ${api}`);
      return;
    }
    const index = await api.professionIndex();
    if (!index) {
      console.error('armory catalog sync: no profession index');
      return;
    }
    let recorded = 0;
    const recipeIds: number[] = [];
    for (const { id, name } of catalogProfessions(index)) {
      try {
        const categories = await fetchCatalog(api, id, name, gameFlavor());
        if (categories.length === 0) continue;
        const result = await ctx.runMutation(internal.armory.catalogRecord, {
          profession: name,
          professionId: id,
          categories,
        });
        if (result.success) recorded++;
        else console.error(`armory catalog sync: ${name}: record refused: ${result.error?.code}`);
        recipeIds.push(...categories.flatMap((c) => c.recipes.map((r) => r.id)));
      } catch (err) {
        console.error(`armory catalog sync: ${name}: ${messageOf(err)}`);
      }
    }
    console.log(`armory catalog sync: ${recorded} profession(s) recorded`);
    const detailed = await syncRecipeDetails(ctx, api, recipeIds);
    console.log(`armory catalog sync: ${detailed} recipe detail(s) recorded`);
  },
});

/** Characters fetched at once while enriching a guild roster batch. */
const ROSTER_CONCURRENCY = 4;

/**
 * Minimum duration of a wave before starting the next. Each wave makes up to 16 HTTP requests
 * (4 profiles + 12 sub-requests); spacing waves by at least 250 ms keeps steady-state throughput
 * at 64 req/s (<= 80 req/s worst-case jitter), well under Blizzard's 100 req/s limit even when
 * Blizzard answers in under 80 ms.
 */
const ROSTER_WAVE_MIN_MS = 250;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Enrich a batch of roster members `ROSTER_CONCURRENCY` at a time (at most 12 sub-requests in
 * flight), preserving `batch` order and isolating any failed character into its own error result.
 */
export async function enrichRosterBatch(
  api: ForeverApi,
  batch: ReturnType<typeof toRosterMembers>,
  flavor: ReturnType<typeof gameFlavor>,
  fetchEntry: typeof fetchRosterEntry = fetchRosterEntry,
): Promise<{ slug: string; result: RosterFetchResult }[]> {
  const enriched: { slug: string; result: RosterFetchResult }[] = [];
  for (let i = 0; i < batch.length; i += ROSTER_CONCURRENCY) {
    const wave = batch.slice(i, i + ROSTER_CONCURRENCY);
    const hasNextWave = i + ROSTER_CONCURRENCY < batch.length;
    const [results] = await Promise.all([
      Promise.allSettled(
        wave.map(async (m) => ({
          slug: m.slug,
          result: await fetchEntry(api, api.region, m, flavor),
        })),
      ),
      hasNextWave ? wait(ROSTER_WAVE_MIN_MS) : Promise.resolve(),
    ]);
    for (const [index, settled] of results.entries()) {
      const member = wave[index];
      if (!member) continue;
      enriched.push(
        settled.status === 'fulfilled'
          ? settled.value
          : { slug: member.slug, result: { status: 'error', error: messageOf(settled.reason) } },
      );
    }
  }
  return enriched;
}

/** The cron's entry point: `armory-guild-roster-sync` schedules this action. */
export const rosterSweep = internalMutation({
  args: {},
  handler: (ctx) => runSystemCommand(ctx, 'armory-guild-roster-sync', {}),
});

export const rosterSync = internalAction({
  args: { guildId: v.string() },
  handler: async (ctx, { guildId }) => {
    const api = armoryClient();
    if (typeof api === 'string') {
      console.error(`armory roster sync: ${api}`);
      return;
    }
    const slug = process.env.BLIZZARD_GUILD_SLUG ?? 'vintage';
    // Retail guilds live on a realm; Forever's have none.
    if (gameFlavor() === 'retail' && !guildRealm()) {
      console.error('armory roster sync: a retail guild needs BLIZZARD_GUILD_REALM');
      return;
    }
    const roster = await api.guildRoster(slug, guildRealm());
    if (!roster) {
      console.error(`armory roster sync: guild "${slug}" not found`);
      return;
    }
    const members = toRosterMembers(roster);
    if (members.length === 0) {
      // armory-guild-roster-record refuses this too; skip the fetches.
      console.error(`armory roster sync: guild "${slug}" answered no members`);
      return;
    }

    const known = await ctx.runQuery(internal.armory.rosterStatus, { guildId });
    // By Blizzard's id, so a rename isn't mistaken for a new, never-checked character.
    const checkedAt = new Map(known.map((e) => [e.blizzardId, e.checkedAt]));
    const at = Date.now();
    const last = (m: (typeof members)[number]) => checkedAt.get(m.blizzardId) ?? null;
    const due = members
      .filter((m) => {
        const t = last(m);
        return t === null || t <= at - ROSTER_STALE_MS;
      })
      .sort((a, b) => (last(a) ?? -1) - (last(b) ?? -1));
    const batch = due.slice(0, ROSTER_SYNC_BATCH);

    const enriched = await enrichRosterBatch(api, batch, gameFlavor());

    // Every call carries the full member list (reconciling it again is a no-op), so splitting
    // the enrichments by size never drops anyone from the roster.
    for (const chunk of chunkBySize(enriched, ROSTER_RECORD_BYTES - serializedBytes(members))) {
      const recorded = await ctx.runMutation(internal.armory.rosterRecord, {
        members,
        enriched: chunk,
      });
      if (!recorded.success) {
        console.error(`armory roster sync: record refused: ${recorded.error?.code}`);
        return;
      }
    }
  },
});
