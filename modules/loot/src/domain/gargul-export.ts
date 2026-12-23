// Reads Gargul's "Detailed (JSON)" export: every award with every roll. The rules come from
// Gargul's own source and a real export (2026-12-22):
// - The range says what a roll was for: 1-101 is BIS, 1-100 mainspec, 1-99 offspec. The label is
//   whatever each master looter typed in their settings.
// - `winningRollType` is missing on awards someone else made and stale after an award is given to
//   another raider, so the winner's own rolls decide; it only settles which of several won.
// - `|de|` (`||de||` before the game escapes it) is an item that was disenchanted.
import { findGearItem } from '@vintage/loot-table';
import { z } from 'zod';
import type { GargulAwardFacts, GargulRoll, RollType } from '../contract';

const rollSchema = z.object({
  player: z.string().min(1).max(100),
  class: z.string().max(40).optional(),
  amount: z.number().int(),
  min: z.number().int(),
  max: z.number().int(),
  classification: z.union([z.string(), z.number()]).optional(),
  time: z.number().int().nonnegative().optional(),
});

const awardSchema = z.object({
  checksum: z.union([z.string().min(1).max(100), z.number()]).transform(String),
  itemID: z.number().int().positive(),
  itemGUID: z.string().min(1).max(100).optional(),
  itemLink: z.string().max(400).optional(),
  awardedTo: z.string().min(1).max(100),
  awardedBy: z.string().max(100).optional(),
  timestamp: z.number().int().positive(),
  winningRollType: z.union([z.string(), z.number()]).nullish(),
  OS: z.boolean().optional(),
  // Lua writes an empty list as an empty object.
  Rolls: z
    .union([z.array(rollSchema), z.record(z.string(), rollSchema).transform(Object.values)])
    .optional(),
});
type ExportedAward = z.output<typeof awardSchema>;

/** The most awards one export may hold: a whole tier is a few hundred. */
export const MAX_EXPORTED_AWARDS = 2000;
/** More rolls than a full raid rolling twice; the rest are left out. */
const MAX_ROLLS = 100;

export interface ReadGargulAward {
  ref: string;
  itemGuid: string | null;
  awardedAt: number;
  awardedBy: string | null;
  facts: GargulAwardFacts;
  rolls: GargulRoll[];
}

export type GargulExportRead =
  | { ok: true; awards: ReadGargulAward[] }
  | { ok: false; problem: 'not-json' | 'wrong-format' | 'too-many' };

/** One spelling per person: lower case, and "First-Last" as "First Last". */
export const nameKey = (name: string): string => name.trim().toLowerCase().replaceAll('-', ' ');

const RANGES: Readonly<Record<number, RollType>> = { 101: 'bis', 100: 'ms', 99: 'os' };

const rollType = (min: number, max: number): RollType | null =>
  min === 1 ? (RANGES[max] ?? null) : null;

const isDisenchanted = (winner: string) => /^\|{1,2}de\|{1,2}$/i.test(winner.trim());

/** "[Parallax]", with or without the game's color and link codes, to "Parallax". */
const linkName = (link: string | undefined): string | null =>
  /\[([^\]]+)\]/.exec(link ?? '')?.[1]?.trim() || null;

/** What the winner won with, or null when the export can't say. */
function wonWith(award: ExportedAward): RollType | null {
  const winner = nameKey(award.awardedTo);
  const own = (award.Rolls ?? []).filter((roll) => nameKey(roll.player) === winner);
  const types = new Set(own.map((r) => rollType(r.min, r.max)).filter((t) => t !== null));
  if (types.size === 1) return [...types][0] ?? null;
  if (types.size === 0) return award.OS ? 'os' : null;
  const named = own.find(
    (roll) => award.winningRollType != null && roll.classification === award.winningRollType,
  );
  return named ? rollType(named.min, named.max) : null;
}

function readAward(award: ExportedAward): ReadGargulAward {
  const disenchanted = isDisenchanted(award.awardedTo);
  return {
    ref: award.checksum,
    itemGuid: award.itemGUID ?? null,
    awardedAt: award.timestamp * 1000,
    awardedBy: award.awardedBy?.trim() || null,
    facts: {
      itemId: award.itemID,
      itemName: findGearItem(award.itemID)?.itemName ?? linkName(award.itemLink),
      winner: disenchanted ? null : award.awardedTo.trim(),
      rollType: disenchanted ? null : wonWith(award),
    },
    rolls: (award.Rolls ?? []).slice(0, MAX_ROLLS).map((roll) => ({
      player: roll.player.trim(),
      class: roll.class?.toLowerCase().replace(/[^a-z]/g, '') || null,
      amount: roll.amount,
      type: rollType(roll.min, roll.max),
      at: roll.time ? roll.time * 1000 : null,
    })),
  };
}

export function readGargulExport(text: string): GargulExportRead {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.trim());
  } catch {
    return { ok: false, problem: 'not-json' };
  }
  const list = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' && parsed !== null
      ? Object.values(parsed)
      : [];
  if (list.length > MAX_EXPORTED_AWARDS) return { ok: false, problem: 'too-many' };
  const awards = z.array(awardSchema).min(1).safeParse(list);
  if (!awards.success) return { ok: false, problem: 'wrong-format' };
  // The same award twice in one paste (two exports run together): the later one stands.
  const byRef = new Map(awards.data.map((award) => [award.checksum, readAward(award)]));
  return { ok: true, awards: [...byRef.values()] };
}
