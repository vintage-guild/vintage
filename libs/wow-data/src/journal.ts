// Reads Blizzard's Game Data journal API (static namespace) into a raid catalog. Pure: the
// script that fetches (`scripts/fetch-retail-raids.mjs`, `pnpm raids:retail`) hands the JSON in.
//
//   /data/wow/journal-expansion/index      → the expansions ("tiers")
//   /data/wow/journal-expansion/{id}       → an expansion's raids
//   /data/wow/journal-instance/{id}        → a raid's encounters and difficulties ("modes")
//   /data/wow/journal-encounter/{id}       → one boss
import { z } from 'zod';
import {
  type CatalogBoss,
  type CatalogRaid,
  catalogSlug,
  RAID_DIFFICULTIES,
  type RaidCatalog,
  type RaidDifficulty,
} from './raid-catalog';

const ref = z.object({ id: z.number().int(), name: z.string().min(1) });
export type JournalRef = z.infer<typeof ref>;

const expansionIndexSchema = z.object({ tiers: z.array(ref) });
const expansionSchema = z.object({
  id: z.number().int(),
  name: z.string().min(1),
  raids: z.array(ref).default([]),
});
const instanceSchema = z.object({
  id: z.number().int(),
  name: z.string().min(1),
  encounters: z.array(ref).default([]),
  modes: z
    .array(z.object({ mode: z.object({ type: z.string() }), players: z.number().optional() }))
    .default([]),
  category: z.object({ type: z.string() }).optional(),
});
const encounterSchema = z.object({ id: z.number().int(), name: z.string().min(1) });

/** The journal's own "Current Season" tier mixes expansions; it isn't one. */
const NOT_AN_EXPANSION = /current season/i;

/** The newest expansion in the journal's index: the highest id that is a real expansion. */
export function latestExpansion(index: unknown): JournalRef {
  const { tiers } = expansionIndexSchema.parse(index);
  const expansions = tiers.filter((t) => !NOT_AN_EXPANSION.test(t.name));
  const latest = expansions.reduce<JournalRef | null>(
    (best, t) => (!best || t.id > best.id ? t : best),
    null,
  );
  if (!latest) throw new Error('The journal lists no expansions');
  return latest;
}

/** An expansion's raids, in the journal's order. */
export function expansionRaids(expansion: unknown): {
  expansion: JournalRef;
  raids: JournalRef[];
} {
  const { id, name, raids } = expansionSchema.parse(expansion);
  return { expansion: { id, name }, raids };
}

/** The journal's mode types for our difficulties; legacy 10/25-player modes are left out. */
const MODE_DIFFICULTY: Readonly<Record<string, RaidDifficulty>> = {
  LFR: 'lfr',
  NORMAL: 'normal',
  HEROIC: 'heroic',
  MYTHIC: 'mythic',
};

export interface JournalInstance {
  id: number;
  name: string;
  /** Easiest first; modes the site doesn't know (story, legacy) are left out. */
  difficulties: RaidDifficulty[];
  encounters: JournalRef[];
  /** The journal files it under raids (not dungeons). */
  raid: boolean;
}

export function parseJournalInstance(json: unknown): JournalInstance {
  const doc = instanceSchema.parse(json);
  const found = new Set(
    doc.modes.map((m) => MODE_DIFFICULTY[m.mode.type]).filter((d) => d !== undefined),
  );
  return {
    id: doc.id,
    name: doc.name,
    difficulties: RAID_DIFFICULTIES.filter((d) => found.has(d)),
    encounters: doc.encounters,
    raid: (doc.category?.type ?? 'RAID') === 'RAID',
  };
}

export function parseJournalEncounter(json: unknown): JournalRef {
  return encounterSchema.parse(json);
}

/**
 * The journal files an expansion's world bosses as a raid named after the expansion (Midnight's
 * is instance 1312, "Midnight"). Nobody schedules a night for them, so the catalog leaves it out.
 */
function isWorldBosses(instance: JournalInstance, expansion: JournalRef): boolean {
  return instance.name.trim().toLowerCase() === expansion.name.trim().toLowerCase();
}

/**
 * Keeps ids stable across refreshes: a raid or boss the previous catalog already had (same
 * journal id) keeps its id even if Blizzard renamed it, since kills reference ids.
 */
function stableId(
  previous: ReadonlyMap<number, string>,
  journalId: number,
  name: string,
  taken: Set<string>,
): string {
  let id = previous.get(journalId) ?? catalogSlug(name);
  if (taken.has(id)) id = `${id}-${journalId}`;
  taken.add(id);
  return id;
}

/**
 * The catalog from what the script fetched: each raid instance with its bosses (encounters read
 * through `journal-encounter`, so the names are the journal's), ids kept from `previous`.
 */
export function buildRaidCatalog(input: {
  expansion: JournalRef;
  instances: readonly JournalInstance[];
  /** Every encounter the instances list, by journal encounter id. */
  encounters: ReadonlyMap<number, JournalRef>;
  generatedAt: string;
  previous?: RaidCatalog | null;
}): RaidCatalog {
  const prevRaids = new Map<number, string>();
  const prevBosses = new Map<number, string>();
  for (const raid of input.previous?.raids ?? []) {
    if (raid.journalInstanceId !== null) prevRaids.set(raid.journalInstanceId, raid.id);
    for (const boss of raid.bosses) {
      if (boss.journalEncounterId !== null) prevBosses.set(boss.journalEncounterId, boss.id);
    }
  }
  const raidIds = new Set<string>();
  const raids: CatalogRaid[] = input.instances
    .filter((i) => i.raid && !isWorldBosses(i, input.expansion))
    .map((instance) => {
      const bossIds = new Set<string>();
      const bosses: CatalogBoss[] = instance.encounters.map((ref, index) => {
        const name = input.encounters.get(ref.id)?.name ?? ref.name;
        return {
          id: stableId(prevBosses, ref.id, name, bossIds),
          name,
          order: index + 1,
          journalEncounterId: ref.id,
        };
      });
      return {
        id: stableId(prevRaids, instance.id, instance.name, raidIds),
        name: instance.name,
        journalInstanceId: instance.id,
        difficulties: instance.difficulties,
        bosses,
      };
    });
  return {
    expansion: { id: input.expansion.id, name: input.expansion.name },
    source: 'blizzard-journal',
    generatedAt: input.generatedAt,
    needsRefresh: false,
    raids,
  };
}

/** The generated TS module for a catalog: a header, then the data as JSON. */
export function renderRaidCatalogModule(catalog: RaidCatalog, exportName: string): string {
  return [
    '// Generated by `pnpm raids:retail` (scripts/fetch-retail-raids.mjs) from',
    "// Blizzard's journal API: journal-expansion, journal-instance and journal-encounter in the",
    '// static namespace. Do not edit by hand; run the script again to refresh it.',
    "import type { RaidCatalog } from './raid-catalog';",
    '',
    `export const ${exportName}: RaidCatalog = ${JSON.stringify(catalog, null, 2)};`,
    '',
  ].join('\n');
}
