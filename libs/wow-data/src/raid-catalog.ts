// Raid difficulties and the shape of a flavor's raid catalog. Retail's catalog is generated from
// Blizzard's journal API (`retail-raids.generated.ts`, written by `pnpm raids:retail`); Forever's
// launch raids stay in the progress module's contract, where they always were.
import { z } from 'zod';

/** Retail's raid difficulties, easiest first. Forever raids have none. */
export const RAID_DIFFICULTIES = ['lfr', 'normal', 'heroic', 'mythic'] as const;
export type RaidDifficulty = (typeof RAID_DIFFICULTIES)[number];
export const raidDifficultySchema = z.enum(RAID_DIFFICULTIES);

/** How the game writes a difficulty ("Raid Finder", "Mythic"). */
export const DIFFICULTY_LABELS: Readonly<Record<RaidDifficulty, string>> = {
  lfr: 'Raid Finder',
  normal: 'Normal',
  heroic: 'Heroic',
  mythic: 'Mythic',
};

/** One letter for tight spots ("8/8 H"), as raiders write progress. */
export const DIFFICULTY_SHORT: Readonly<Record<RaidDifficulty, string>> = {
  lfr: 'LFR',
  normal: 'N',
  heroic: 'H',
  mythic: 'M',
};

/**
 * A raid's progress per difficulty as raiders write it, hardest first, leaving out the ones with
 * no kill yet: "3/8 M · 8/8 H". Empty when nothing is down (or the raid has no difficulties).
 */
export function difficultyTally(
  rows: readonly { difficulty: RaidDifficulty; killed: number; total: number }[],
): string {
  return [...rows]
    .filter((r) => r.killed > 0)
    .sort(
      (a, b) => RAID_DIFFICULTIES.indexOf(b.difficulty) - RAID_DIFFICULTIES.indexOf(a.difficulty),
    )
    .map((r) => `${r.killed}/${r.total} ${DIFFICULTY_SHORT[r.difficulty]}`)
    .join(' · ');
}

export function isRaidDifficulty(value: unknown): value is RaidDifficulty {
  return typeof value === 'string' && (RAID_DIFFICULTIES as readonly string[]).includes(value);
}

/** One boss in a generated catalog, in the journal's order. */
export interface CatalogBoss {
  /** Stable kebab-case slug; kills reference it, so a refresh keeps it (`buildRaidCatalog`'s `previous`). */
  id: string;
  name: string;
  /** 1-based position in the journal. */
  order: number;
  /** The journal encounter id (`journal-encounter`); null in a hand-seeded catalog. */
  journalEncounterId: number | null;
}

/** One raid in a generated catalog. */
export interface CatalogRaid {
  /** Stable kebab-case slug; kills and raid types reference it. */
  id: string;
  name: string;
  /** The journal instance id (`journal-instance`); null in a hand-seeded catalog. */
  journalInstanceId: number | null;
  /** The difficulties the journal lists for it, easiest first. */
  difficulties: RaidDifficulty[];
  bosses: CatalogBoss[];
}

/** A flavor's raids as the generator wrote them, with where they came from. */
export interface RaidCatalog {
  /** The journal expansion the raids belong to. */
  expansion: { id: number | null; name: string };
  /** `blizzard-journal` when the script wrote it; `hand-seeded` until it has been run. */
  source: 'blizzard-journal' | 'hand-seeded';
  /** ISO date-time of the fetch; null when hand-seeded. */
  generatedAt: string | null;
  /** True until the script has written it from Blizzard's API. */
  needsRefresh: boolean;
  raids: CatalogRaid[];
}

/** "March on Quel'Danas" → "march-on-queldanas": apostrophes dropped, the rest dashed. */
export function catalogSlug(name: string): string {
  return (
    name
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/['‘’`´]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      // The line above leaves single dashes, so one at each end is all there is to trim (and an
      // anchored `-+$` would backtrack on long runs).
      .replace(/^-/, '')
      .replace(/-$/, '')
  );
}
