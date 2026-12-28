// Payload schemas, version 1 (PLAN §3.5). Rules both sides rely on:
// - Every payload carries `v` (schema version) and `kind`.
// - Times are unix seconds (Lua's `time()`), not milliseconds.
// - Only strings, integers, booleans, arrays, and string-keyed objects. No null: Lua tables
//   can't hold nil, so an absent field is simply missing.
// - Every object has at least one required field: LibSerialize writes `{}` as an empty
//   array, so an object that could be empty would not round-trip.
// - Characters are referred to by `characterId` inside an import; the roster maps ids to names.
import { classSchema, roleSchema } from '@vintage/wow-data/schemas';
import { z } from 'zod';

/** Bump when a payload changes incompatibly; the addon and web refuse newer versions. */
export const BRIDGE_SCHEMA_VERSION = 1;

const unixSeconds = z.number().int().nonnegative();
const id = z.string().min(1).max(64);
const itemId = z.number().int().positive();
/** A character as the game shows it: `Name`, or `Name-Realm` for another realm. */
const unitName = z.string().min(2).max(48);
const raidGroup = z.number().int().min(1).max(8);

export const rosterEntrySchema = z.object({
  characterId: id,
  name: unitName,
  class: classSchema,
  spec: z.string().min(1).max(32).optional(),
  role: roleSchema,
});

/**
 * Why a bench character isn't on the roster: they answered Standby, they wait in the queue past
 * the raid size, or the leader or the comp benched them.
 */
export const BENCH_REASONS = ['standby', 'queued', 'benched'] as const;
export type BenchReason = (typeof BENCH_REASONS)[number];
/** The most bench entries an import carries. */
export const BENCH_MAX = 80;

/** Someone who could fill in: a roster entry for a character who isn't rostered, and why. */
export const benchEntrySchema = rosterEntrySchema.extend({ reason: z.enum(BENCH_REASONS) });

export const raidGroupSchema = z.object({
  group: raidGroup,
  characterIds: z.array(id).max(5),
});

export const lootSettingsSchema = z.object({
  /** The `LootMethod` id from `libs/loot-core` (softres, council, …). */
  methodId: z.string().min(1).max(32),
  methodVersion: z.number().int().positive(),
  configVersion: z.number().int().nonnegative(),
  /** The game's loot mode the addon sets with `SetLootMethod`. */
  mode: z.enum(['master', 'group']),
  /** Item quality from which the mode applies (2 uncommon … 5 legendary). */
  threshold: z.number().int().min(0).max(7).optional(),
});

export const rankedCandidateSchema = z.object({
  characterId: id,
  /** Human-readable reason from the loot method, shown in the loot popup. */
  reason: z.string().max(200),
});

export const itemCandidatesSchema = z.object({
  itemId,
  /** Best first. */
  ranked: z.array(rankedCandidateSchema).max(80),
});

export const raidInfoSchema = z.object({
  eventId: id,
  title: z.string().min(1).max(100),
  startsAt: unixSeconds,
});

/** The most raiders, wins each, and corrections the BIS part of an import carries. */
export const BIS_RAIDERS_MAX = 160;
export const BIS_WINS_MAX = 20;
export const BIS_CORRECTED_MAX = 500;

/**
 * Who has used which gear slots with a BIS win this raid tier, as the website has it. The addon
 * adds what Gargul has recorded since `tierStartsAt`. An award is told apart by item and time.
 */
export const bisSlotsSchema = z.object({
  tierStartsAt: unixSeconds,
  used: z
    .array(
      z.object({
        name: unitName,
        /** `slot` is one of libs/loot-table's worn slots (`hands`, `finger`, `two-hand`). */
        wins: z
          .array(z.object({ slot: z.string().min(1).max(16), itemId, at: unixSeconds }))
          .max(BIS_WINS_MAX),
      }),
    )
    .max(BIS_RAIDERS_MAX),
  /** Awards an officer corrected on the website, as Gargul has them: the addon skips those. */
  corrected: z.array(z.object({ itemId, at: unixSeconds })).max(BIS_CORRECTED_MAX),
});

const raidImportV1Object = z.object({
  v: z.literal(1),
  kind: z.literal('raid-import'),
  guildId: id,
  generatedAt: unixSeconds,
  raid: raidInfoSchema,
  roster: z.array(rosterEntrySchema).max(80),
  /** Optional, so imports from before the bench still decode. */
  bench: z.array(benchEntrySchema).max(BENCH_MAX).optional(),
  groups: z.array(raidGroupSchema).max(8),
  loot: lootSettingsSchema,
  candidates: z.array(itemCandidatesSchema).max(1000),
  /** Optional, so imports from before BIS slots still decode. Left out of the members' share. */
  bis: bisSlotsSchema.optional(),
});

/** What the reference checks read: an import, or a share (whose bench has no reasons). */
type ReferenceShape = Pick<
  z.output<typeof raidImportV1Object>,
  'roster' | 'groups' | 'candidates'
> & { bench?: { characterId: string }[] };

type Issue = (path: (string | number)[], message: string) => void;

/** Reports every value already seen earlier in the list. */
function checkUnique<T>(values: T[], path: (i: number) => (string | number)[], issue: Issue) {
  const seen = new Set<T>();
  values.forEach((v, i) => {
    if (seen.has(v)) issue(path(i), 'duplicate');
    seen.add(v);
  });
}

/**
 * Ids, groups, and items are unique; groups and candidates only name rostered characters;
 * no one sits in two groups; no one is both rostered and on the bench.
 */
function checkImportReferences(value: ReferenceShape, ctx: z.RefinementCtx): void {
  const issue: Issue = (path, message) => ctx.addIssue({ code: 'custom', path, message });
  const rostered = new Set(value.roster.map((r) => r.characterId));
  const onRoster = (cid: string, path: (string | number)[]) => {
    if (!rostered.has(cid)) issue(path, 'not on the roster');
  };

  checkUnique(
    value.roster.map((r) => r.characterId),
    (i) => ['roster', i, 'characterId'],
    issue,
  );
  const bench = value.bench ?? [];
  checkUnique(
    bench.map((b) => b.characterId),
    (i) => ['bench', i, 'characterId'],
    issue,
  );
  bench.forEach((b, i) => {
    if (rostered.has(b.characterId)) issue(['bench', i, 'characterId'], 'also on the roster');
  });
  checkUnique(
    value.groups.map((g) => g.group),
    (i) => ['groups', i, 'group'],
    issue,
  );
  const placed = value.groups.flatMap((g, gi) =>
    g.characterIds.map((cid, ci) => ({ cid, path: ['groups', gi, 'characterIds', ci] })),
  );
  for (const { cid, path } of placed) onRoster(cid, path);
  checkUnique(
    placed.map((p) => p.cid),
    (i) => placed[i]?.path ?? ['groups'],
    issue,
  );

  checkUnique(
    value.candidates.map((c) => c.itemId),
    (i) => ['candidates', i, 'itemId'],
    issue,
  );
  value.candidates.forEach((item, ii) => {
    const path = (ci: number) => ['candidates', ii, 'ranked', ci, 'characterId'];
    item.ranked.forEach((c, ci) => {
      onRoster(c.characterId, path(ci));
    });
    checkUnique(
      item.ranked.map((c) => c.characterId),
      path,
      issue,
    );
  });
}

/** Web → game: who is coming, how to arrange them, and how loot is run. */
export const raidImportV1Schema = raidImportV1Object.superRefine(checkImportReferences);

/**
 * Game → game: the members' view of an import, which an officer's addon shares with the guild
 * (docs/features/active/addon-for-members). The same raid, roster, groups, loot settings, and
 * candidates, with the bench but without its reasons, which stay with the officers. Never built
 * by hand: `raidShareFromImport` here and `Core/Share.lua` in the addon cut it from an import.
 */
export const raidShareV1Schema = z
  .object({
    v: z.literal(1),
    kind: z.literal('raid-share'),
    guildId: id,
    /** The import's, unchanged: the share's version in the sync. */
    generatedAt: unixSeconds,
    raid: raidInfoSchema,
    roster: z.array(rosterEntrySchema).max(80),
    bench: z.array(rosterEntrySchema).max(BENCH_MAX).optional(),
    groups: z.array(raidGroupSchema).max(8),
    loot: lootSettingsSchema,
    candidates: z.array(itemCandidatesSchema).max(1000),
  })
  .superRefine(checkImportReferences);

export const attendanceSnapshotSchema = z.object({
  at: unixSeconds,
  /** What prompted the snapshot: `start`, `end`, a boss name, or `manual`. */
  label: z.string().min(1).max(64).optional(),
  members: z
    .array(
      z.object({
        name: unitName,
        /**
         * The game's class token, lowercased (`warrior`). Left open: game data is not rejected
         * for a class `libs/wow-data` doesn't list yet.
         */
        class: z.string().min(1).max(32).optional(),
        group: raidGroup,
        online: z.boolean(),
      }),
    )
    .max(40),
});

export const lootReceivedSchema = z.object({
  itemId,
  looter: unitName,
  at: unixSeconds,
  count: z.number().int().positive().optional(),
  /** Encounter the item dropped from, when known. */
  source: z.string().min(1).max(100).optional(),
});

/** Item info the client revealed (`C_Item.GetItemInfo`); Forever hides undiscovered items. */
export const itemSeenSchema = z.object({
  itemId,
  name: z.string().min(1).max(100),
  quality: z.number().int().min(0).max(8),
  itemLevel: z.number().int().nonnegative().optional(),
  equipLoc: z.string().max(40).optional(),
  classId: z.number().int().nonnegative().optional(),
  subclassId: z.number().int().nonnegative().optional(),
  icon: z.number().int().nonnegative().optional(),
});

/**
 * A bench character the leader confirms stood by during the raid (from the import's bench). Who
 * came in instead is in the attendance, not here.
 */
export const standbyEntrySchema = z.object({
  characterId: id,
  name: unitName,
  reason: z.enum(BENCH_REASONS),
});

/** The most boss attempts an export carries. */
export const ENCOUNTERS_MAX = 200;

/**
 * One boss attempt, from the game's ENCOUNTER_START to ENCOUNTER_END: a kill or a wipe. The id is
 * the game's encounter id, left out when the game kept it secret.
 */
export const encounterAttemptSchema = z.object({
  encounterId: z.number().int().nonnegative().optional(),
  name: z.string().min(1).max(100),
  startedAt: unixSeconds,
  endedAt: unixSeconds,
  killed: z.boolean(),
  /** How many were in the group when it started. */
  size: z.number().int().min(1).max(40).optional(),
});

/** Where a loot council award came from: RCLootCouncil's history, or Vintage's own council. */
export const AWARD_SOURCES = ['rclc', 'vintage'] as const;
export type AwardSource = (typeof AWARD_SOURCES)[number];

/** The most awards an export carries. */
export const AWARDS_MAX = 1000;

/**
 * Who a loot council gave an item to, and why
 * (docs/features/active/loot-council). `verified` says the game also recorded the item dropping
 * in the raid: RCLootCouncil's history can be written by any client, and a traded item never
 * shows as a drop to its winner, so an unverified award is kept but marked.
 */
export const awardSchema = z.object({
  itemId,
  winner: unitName,
  at: unixSeconds,
  source: z.enum(AWARD_SOURCES),
  /** The source's own id for the award, so a re-recorded export doesn't double it. */
  ref: id,
  verified: z.boolean(),
  /** The winner's answer as the source shows it ("Mainspec/Need"). */
  response: z.string().min(1).max(64).optional(),
  /** The source's id for that answer; RCLootCouncil's are numbers or words such as `PL`. */
  responseId: z.string().min(1).max(32).optional(),
  /** Set when the master looter gave it for a reason (Disenchant, Bank) instead of an answer. */
  awardReason: z.boolean().optional(),
  votes: z.number().int().min(0).max(100).optional(),
  note: z.string().min(1).max(200).optional(),
  /** The boss it dropped from, as the source recorded it. */
  boss: z.string().min(1).max(100).optional(),
});

/** Game → web: what happened in the raid, plus item data seen along the way. */
export const raidExportV1Schema = z.object({
  v: z.literal(1),
  kind: z.literal('raid-export'),
  exportedAt: unixSeconds,
  addonVersion: z.string().min(1).max(32),
  exporter: unitName,
  /** Echoed from the import when the raid was imported, so the web can match the event. */
  guildId: id.optional(),
  eventId: id.optional(),
  attendance: z.array(attendanceSnapshotSchema).max(100),
  loot: z.array(lootReceivedSchema).max(1000),
  items: z.array(itemSeenSchema).max(5000),
  /** Optional, so exports from before the standby list still decode. */
  standby: z.array(standbyEntrySchema).max(BENCH_MAX).optional(),
  /** Optional, so exports from before boss attempts were recorded still decode. */
  encounters: z.array(encounterAttemptSchema).max(ENCOUNTERS_MAX).optional(),
  /** Optional, so exports from before loot council awards were carried still decode. */
  awards: z.array(awardSchema).max(AWARDS_MAX).optional(),
});

export type RaidImport = z.output<typeof raidImportV1Schema>;
export type RaidExport = z.output<typeof raidExportV1Schema>;
export type RaidShare = z.output<typeof raidShareV1Schema>;
export type BridgePayload = RaidImport | RaidExport | RaidShare;
export type BridgeKind = BridgePayload['kind'];

/** Schema per kind at the current version. Older versions get their own entries when v2 lands. */
export const PAYLOAD_SCHEMAS = {
  'raid-import': raidImportV1Schema,
  'raid-export': raidExportV1Schema,
  'raid-share': raidShareV1Schema,
} as const satisfies Record<BridgeKind, z.ZodType>;
