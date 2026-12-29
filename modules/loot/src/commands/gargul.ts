import { type CommandResult, error, success, tierAllows } from '@vintage/guild-kit';
import { findGearItem } from '@vintage/loot-table';
import { z } from 'zod';
import {
  type AwardIssue,
  type GargulAward,
  type GargulAwardChange,
  type GargulAwardFacts,
  type GargulAwardView,
  type LootCharacter,
  ROLL_TYPES,
  type RollType,
} from '../contract';
import {
  type BisLedger,
  bisLedger,
  type LootItems,
  slotOfItem,
  tierAt,
} from '../domain/bis-ledger';
import { possibleDuplicates, retriedAwards } from '../domain/duplicates';
import {
  MAX_EXPORTED_AWARDS,
  nameKey,
  type ReadGargulAward,
  readGargulExport,
} from '../domain/gargul-export';
import { isNight, nightOf, nightStart } from '../domain/night';
import { command, type LootDeps } from '../store';
import { itemsOf, loadItems, lookUpItems } from './items';
import { loadTier, loadTiers, type TierWindow, tierNotFound, tierViews } from './tiers';

/** The same cap as a pasted raid export. A full night is around 40,000 characters. */
const MAX_EXPORT_LENGTH = 1_000_000;
const HOUR_MS = 3_600_000;

const EXPORT_PROBLEMS = {
  'not-json': 'That isn’t a complete Gargul export. Copy it again and paste all of it.',
  'wrong-format': 'That isn’t a Detailed (JSON) export. Pick that format in Gargul and copy again.',
  'too-many': `That export has more than ${MAX_EXPORTED_AWARDS} awards.`,
} as const;

const factsOf = ({ itemId, itemName, winner, rollType }: GargulAwardFacts): GargulAwardFacts => ({
  itemId,
  itemName,
  winner,
  rollType,
});

const sameFacts = (a: GargulAwardFacts, b: GargulAwardFacts) =>
  a.itemId === b.itemId && a.winner === b.winner && a.rollType === b.rollType;

/** Whether an officer's correction stands: removed, or no longer what the export says. */
export const isCorrected = (award: GargulAward) =>
  award.removed || !award.exported || !sameFacts(award, award.exported);

const AUTO_DUPLICATE_REASON = 'Duplicate with the same rolls.';

/**
 * A retried trade that an earlier import removed on its own, never touched by an officer.
 * Identified from its single auto-removal entry so existing rows work without a schema change;
 * an officer manually removing an untouched award with this exact reason matches the same shape
 * (the addon still receives it via `isCorrected`).
 */
const isAutoRemovedDuplicate = (award: GargulAward) =>
  award.removed &&
  award.exported !== null &&
  award.changes.length === 1 &&
  award.changes[0]?.action === 'removed' &&
  award.changes[0]?.reason === AUTO_DUPLICATE_REASON;

/** The award after an import: what the export says now, under any correction an officer made. */
function imported(
  read: ReadGargulAward,
  before: GargulAward | undefined,
  guildId: string,
  at: number,
): GargulAward {
  const itemGuid = read.itemGuid ?? before?.itemGuid;
  if (!before) {
    return {
      guildId,
      ref: read.ref,
      ...(itemGuid ? { itemGuid } : {}),
      awardedAt: read.awardedAt,
      awardedBy: read.awardedBy,
      ...read.facts,
      exported: read.facts,
      rolls: read.rolls,
      removed: false,
      changes: [],
      recordedAt: at,
    };
  }
  // Another raider's copy can hold fewer rolls than the one already here; it never loses any.
  const fuller = read.rolls.length >= before.rolls.length;
  const exported = fuller || !before.exported ? read.facts : before.exported;
  return {
    ...before,
    ...(itemGuid ? { itemGuid } : {}),
    ...(isCorrected(before)
      ? {}
      : {
          ...exported,
          itemName:
            exported.itemName ?? (before.itemId === exported.itemId ? before.itemName : null),
        }),
    exported,
    rolls: fuller ? read.rolls : before.rolls,
  };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const gargulImport = command({
  name: 'gargul-import',
  description:
    'Record the awards in a Gargul loot export, with every roll. Takes Gargul’s "Detailed (JSON)" ' +
    'format only: the others leave out who rolled what. Pasting an export again updates the same ' +
    'awards instead of adding them twice, and an award an officer corrected or removed stays as ' +
    'they left it. An award Gargul repeated when a trade was retried (same item, winner, and ' +
    'rolls) is removed as a duplicate, and gargul-award-restore brings it back.',
  tier: 'officer',
  mutation: true,
  input: z.object({ exportString: z.string().min(1).max(MAX_EXPORT_LENGTH) }),
  handler: async ({ exportString }, { caller, guildId, deps, now, brand }) => {
    const read = readGargulExport(exportString);
    if (!read.ok) {
      return error('GARGUL_EXPORT_NOT_READ', EXPORT_PROBLEMS[read.problem], {
        suggestion: 'In Gargul, export loot with the format set to Detailed (JSON)',
        retryable: false,
      });
    }
    const known = new Map(
      (
        await deps.loot.getGargulAwards(
          guildId,
          read.awards.map((award) => award.ref),
        )
      ).map((award) => [award.ref, award]),
    );
    const recorded = read.awards.map((award) =>
      imported(award, known.get(award.ref), guildId, now()),
    );
    const retried = retriedAwards(recorded);
    const awards = recorded.map((award) =>
      retried.has(award.ref)
        ? withChange(
            award,
            {
              at: now(),
              by: caller.memberId ?? 'system',
              action: 'removed',
              reason: AUTO_DUPLICATE_REASON,
            },
            null,
          )
        : award,
    );
    await deps.loot.saveGargulAwards(guildId, awards);
    await lookUpItems(deps, guildId, awards);
    const duplicates = retried.size;
    const added = awards.filter(({ ref }) => !known.has(ref) && !retried.has(ref)).length;
    const corrected = [...known.values()].filter(
      (award) => isCorrected(award) && !isAutoRemovedDuplicate(award),
    ).length;
    const nights = [
      ...new Set(awards.map((award) => nightOf(award.awardedAt, brand.defaultTimeZone))),
    ].sort();
    return success(
      { added, updated: known.size, corrected, duplicates, nights },
      {
        reasoning: [
          added ? `${plural(added, 'award')} added` : 'No new awards',
          known.size ? `${known.size} already here` : '',
          duplicates ? `${plural(duplicates, 'duplicate')} removed` : '',
          corrected ? `${plural(corrected, 'correction')} kept` : '',
        ]
          .filter(Boolean)
          .join(', '),
      },
    );
  },
});

function issueOf(
  award: GargulAward,
  ledger: BisLedger,
  duplicates: ReadonlySet<string>,
  items: LootItems,
): AwardIssue | null {
  if (award.removed || award.winner === null) return null;
  const used = ledger.repeats.get(award.ref);
  if (used) {
    return {
      kind: 'repeat',
      wins: used.map(({ award: won }) => ({
        ref: won.ref,
        itemId: won.itemId,
        itemName: won.itemName,
      })),
    };
  }
  // Once an officer has looked and saved, a missing roll or slot is settled.
  const last = award.changes.at(-1)?.action;
  if (last && last !== 'restored') return null;
  if (duplicates.has(award.ref)) return { kind: 'duplicate' };
  if (award.rollType === null) {
    const winner = nameKey(award.winner);
    const rolled = award.rolls.some((roll) => roll.type && nameKey(roll.player) === winner);
    return { kind: rolled ? 'several-rolls' : 'no-roll' };
  }
  if (award.rollType === 'bis' && slotOfItem(award.itemId, items) === null) {
    return { kind: 'unknown-slot' };
  }
  return null;
}

function viewAward(
  award: GargulAward,
  ledger: BisLedger,
  duplicates: ReadonlySet<string>,
  people: { byName: Map<string, LootCharacter>; memberNames: Map<string, string> },
  items: LootItems,
  zone: string,
): GargulAwardView {
  const { guildId: _g, recordedAt: _r, itemGuid: _i, ...rest } = award;
  const winner = award.winner === null ? null : nameKey(award.winner);
  const own = award.rolls.filter((roll) => nameKey(roll.player) === winner);
  const character = winner === null ? undefined : people.byName.get(winner);
  return {
    ...rest,
    night: nightOf(award.awardedAt, zone),
    slot: slotOfItem(award.itemId, items),
    characterId: character?.id ?? null,
    winnerClass: character?.class ?? own.find((roll) => roll.class)?.class ?? null,
    // A second roll of the same type doesn't count, so the first is the winner's.
    roll: own.find((roll) => roll.type !== null && roll.type === award.rollType)?.amount ?? null,
    issue: issueOf(award, ledger, duplicates, items),
    changes: award.changes.map((change) => ({
      ...change,
      byName: people.memberNames.get(change.by) ?? null,
    })),
  };
}

/** An award as raiders see it: the outcome and the rolls, without the officers' corrections. */
const forRaiders = (view: GargulAwardView): GargulAwardView => ({
  ...view,
  exported: null,
  changes: [],
  issue: null,
});

export const listInTier = (deps: LootDeps, guildId: string, { from, to }: TierWindow) =>
  deps.loot.listGargulAwards(guildId, { from, ...(to === null ? {} : { to }) });

/** The raids of a night by name, for the nights that have awards. */
export async function nightNames(
  deps: LootDeps,
  guildId: string,
  nights: readonly string[],
  zone: string,
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const [first, last] = [nights[0], nights.at(-1)];
  if (!first || !last) return names;
  const raids = await deps.lootRaids.listRaids(guildId, {
    from: nightStart(first, zone),
    to: nightStart(last, zone) + 24 * HOUR_MS,
  });
  for (const raid of raids) {
    const night = nightOf(raid.startsAt, zone);
    const before = names.get(night);
    names.set(night, before ? `${before}, ${raid.name}` : raid.name);
  }
  return names;
}

export const gargulList = command({
  name: 'gargul-list',
  description:
    'One raid tier’s awards from Gargul, with every roll, who won, what they won with, each ' +
    'officer’s corrections, and what needs a look: a BIS win for a slot the raider had already ' +
    'used (it isn’t counted), a possible duplicate, or a winner with no roll recorded. ' +
    '`items` has what was looked up about items the item table doesn’t have. Raiders get the ' +
    'awards and rolls only, without removed awards, corrections, or what needs a look. Defaults ' +
    'to the tier running now.',
  tier: 'raider',
  input: z.object({ tierId: z.string().min(1).optional() }),
  handler: async ({ tierId }, { guildId, deps, now, brand, caller }) => {
    const officer = tierAllows(caller.tier, 'officer');
    const zone = brand.defaultTimeZone;
    const loaded = await loadTier(deps, guildId, now(), tierId);
    if (!loaded) return tierNotFound(tierId);
    const [awards, characters, items] = await Promise.all([
      listInTier(deps, guildId, loaded.window),
      deps.lootPeople.listCharacters(guildId),
      loadItems(deps, guildId),
    ]);
    const ledger = bisLedger(awards, items);
    const people = {
      byName: new Map(characters.map((c) => [nameKey(c.name), c])),
      memberNames: new Map(
        characters.flatMap((c) =>
          c.memberId && c.memberName ? [[c.memberId, c.memberName] as const] : [],
        ),
      ),
    };
    const duplicates = possibleDuplicates(awards, (award) => nightOf(award.awardedAt, zone));
    const all = awards.map((award) => viewAward(award, ledger, duplicates, people, items, zone));
    const views = officer ? all : all.filter((view) => !view.removed).map(forRaiders);
    const nights = [...new Set(views.map((view) => view.night))].sort();
    const names = await nightNames(deps, guildId, nights, zone);
    const issues = views.filter((view) => view.issue).length;
    return success(
      {
        tier: loaded.tier,
        tiers: tierViews(loaded.tiers, now()),
        nights: nights.map((night) => ({ night, name: names.get(night) ?? null })).reverse(),
        awards: views,
        items: itemsOf(views, items),
        raiders: characters
          .filter((character) => character.raids)
          .map(({ name, class: cls }) => ({ name, class: cls }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      },
      {
        reasoning: `${plural(views.length, 'award')} in ${loaded.tier.name}${issues ? `, ${issues} to look at` : ''}`,
      },
    );
  },
});

const reason = z.string().trim().min(3).max(240);
const correctable = {
  itemId: z.number().int().positive(),
  /** For an item the table doesn't know. */
  itemName: z.string().trim().min(1).max(160).nullable().optional(),
  /** Null for disenchanted. */
  winner: z.string().trim().min(2).max(48).nullable(),
  rollType: z.enum(ROLL_TYPES).nullable(),
  reason,
};

function factsFrom(
  input: { itemId: number; itemName?: string | null; winner: string | null } & {
    rollType: RollType | null;
  },
  before: GargulAwardFacts | null,
): GargulAwardFacts {
  const keptName = before?.itemId === input.itemId ? before.itemName : null;
  return {
    itemId: input.itemId,
    itemName: findGearItem(input.itemId)?.itemName ?? input.itemName ?? keptName,
    winner: input.winner,
    rollType: input.winner === null ? null : input.rollType,
  };
}

/**
 * Refuses a correction that would leave anyone with two BIS wins for a slot: this award's winner,
 * or a raider whose later win would stop counting.
 */
async function repeatFrom(
  deps: LootDeps,
  guildId: string,
  next: GargulAward,
): Promise<CommandResult<never> | null> {
  const tiers = await loadTiers(deps, guildId);
  const tier = tierAt(tiers, next.awardedAt);
  const after = tiers[tiers.indexOf(tier) + 1];
  const [awards, items] = await Promise.all([
    listInTier(deps, guildId, { from: tier.startsAt, to: after?.startsAt ?? null }),
    loadItems(deps, guildId),
  ]);
  const old = bisLedger(awards, items).repeats;
  const { repeats } = bisLedger([...awards.filter((award) => award.ref !== next.ref), next], items);
  const broken = repeats.has(next.ref)
    ? next.ref
    : [...repeats.keys()].find((ref) => !old.has(ref));
  const used = broken && repeats.get(broken);
  if (!used) return null;
  const loser = broken === next.ref ? next : awards.find((award) => award.ref === broken);
  const names = used.map(({ award }) => award.itemName ?? `item ${award.itemId}`).join(' and ');
  return error(
    'BIS_SLOT_USED',
    broken === next.ref
      ? `${loser?.winner} already used BIS for that slot on ${names}.`
      : `${loser?.winner} later won ${loser?.itemName ?? `item ${loser?.itemId}`} with BIS for the same slot.`,
    { suggestion: 'Change the winner or the roll type', retryable: false },
  );
}

const awardNotFound = (ref: string) =>
  error('AWARD_NOT_FOUND', `No Gargul award "${ref}"`, {
    suggestion: 'List awards with gargul-list',
    retryable: false,
  });

const saved = (award: GargulAward, reasoning: string) => success({ ref: award.ref }, { reasoning });

const itemLabel = (facts: GargulAwardFacts) => facts.itemName ?? `Item ${facts.itemId}`;

export const gargulAwardAdd = command({
  name: 'gargul-award-add',
  description:
    'Add an award that Gargul’s export is missing, on a raid night, with a reason. Refused when ' +
    'it would give a raider a second BIS win for a gear slot.',
  tier: 'officer',
  mutation: true,
  input: z.object({
    night: z.string().refine(isNight, 'a date, YYYY-MM-DD'),
    ...correctable,
  }),
  handler: async (input, { caller, guildId, deps, now, brand }) => {
    const start = nightStart(input.night, brand.defaultTimeZone);
    const night = await deps.loot.listGargulAwards(guildId, {
      from: start,
      to: start + 24 * HOUR_MS,
    });
    // After the night's other awards, so it counts after them; 9 in the evening when there are none.
    const last = night.at(-1);
    const awardedAt = last ? last.awardedAt + 1000 : start + 15 * HOUR_MS;
    const facts = factsFrom(input, null);
    const award: GargulAward = {
      ...facts,
      guildId,
      ref: `added:${now()}:${input.itemId}:${nameKey(input.winner ?? '')}`,
      awardedAt,
      awardedBy: null,
      exported: null,
      rolls: [],
      removed: false,
      changes: [
        {
          at: now(),
          by: caller.memberId ?? 'system',
          action: 'added',
          reason: input.reason,
          before: null,
          after: facts,
        },
      ],
      recordedAt: now(),
    };
    const refused = await repeatFrom(deps, guildId, award);
    if (refused) return refused;
    await deps.loot.saveGargulAwards(guildId, [award]);
    await lookUpItems(deps, guildId, [award]);
    return saved(award, `Added ${itemLabel(facts)}`);
  },
});

const withChange = (
  award: GargulAward,
  change: Omit<GargulAwardChange, 'before' | 'after'>,
  facts: GargulAwardFacts | null,
): GargulAward => ({
  ...award,
  ...(facts ?? {}),
  removed: facts === null,
  changes: [
    ...award.changes,
    { ...change, before: award.removed ? null : factsOf(award), after: facts },
  ],
});

export const gargulAwardEdit = command({
  name: 'gargul-award-edit',
  description:
    'Correct a Gargul award: the item, who won it (null for disenchanted), or what they won with, ' +
    'with a reason. The correction stays when the raid is imported again. Refused when it would ' +
    'give a raider a second BIS win for a gear slot.',
  tier: 'officer',
  mutation: true,
  input: z.object({ ref: z.string().min(1), ...correctable }),
  handler: async (input, { caller, guildId, deps, now }) => {
    const [award] = await deps.loot.getGargulAwards(guildId, [input.ref]);
    if (!award || award.removed) return awardNotFound(input.ref);
    const facts = factsFrom(input, award);
    // Saving an award as it is settles one that needed a look: no roll, and that's right.
    const next = withChange(
      award,
      {
        at: now(),
        by: caller.memberId ?? 'system',
        action: 'edited',
        reason: input.reason,
      },
      facts,
    );
    const refused = await repeatFrom(deps, guildId, next);
    if (refused) return refused;
    await deps.loot.saveGargulAwards(guildId, [next]);
    await lookUpItems(deps, guildId, [next]);
    return saved(next, `Saved ${itemLabel(facts)}`);
  },
});

export const gargulAwardRemove = command({
  name: 'gargul-award-remove',
  description:
    'Take a Gargul award out of the count, with a reason. It stays listed as removed, a new ' +
    'import doesn’t bring it back, and gargul-award-restore undoes it.',
  tier: 'officer',
  mutation: true,
  input: z.object({ ref: z.string().min(1), reason }),
  handler: async (input, { caller, guildId, deps, now }) => {
    const [award] = await deps.loot.getGargulAwards(guildId, [input.ref]);
    if (!award || award.removed) return awardNotFound(input.ref);
    const next = withChange(
      award,
      { at: now(), by: caller.memberId ?? 'system', action: 'removed', reason: input.reason },
      null,
    );
    await deps.loot.saveGargulAwards(guildId, [next]);
    return saved(next, `Removed ${itemLabel(award)}`);
  },
});

export const gargulAwardRestore = command({
  name: 'gargul-award-restore',
  description:
    'Undo corrections to a Gargul award: a removed one comes back as it was, and an edited one ' +
    'goes back to what the export says. The history stays.',
  tier: 'officer',
  mutation: true,
  input: z.object({ ref: z.string().min(1) }),
  handler: async ({ ref }, { caller, guildId, deps, now }) => {
    const [award] = await deps.loot.getGargulAwards(guildId, [ref]);
    if (!award) return awardNotFound(ref);
    const facts = award.removed ? factsOf(award) : award.exported;
    if (!facts || (!award.removed && sameFacts(facts, award))) {
      return error('NOTHING_TO_RESTORE', 'That award already matches the export.', {
        suggestion: 'Correct it with gargul-award-edit, or take it out with gargul-award-remove',
        retryable: false,
      });
    }
    const next = withChange(
      award,
      { at: now(), by: caller.memberId ?? 'system', action: 'restored', reason: '' },
      facts,
    );
    // Bringing back a removed award must not make a repeat either. An edited one may: the export
    // said so before the edit, and it shows as needing a look again.
    const refused = award.removed ? await repeatFrom(deps, guildId, next) : null;
    if (refused) return refused;
    await deps.loot.saveGargulAwards(guildId, [next]);
    return saved(next, `Restored ${itemLabel(facts)}`);
  },
});
