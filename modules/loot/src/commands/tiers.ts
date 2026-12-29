import { type CommandResult, error, success } from '@vintage/guild-kit';
import { placeBisWins } from '@vintage/loot-core';
import type { GearSlot } from '@vintage/loot-table';
import { z } from 'zod';
import type { BisSlotRaider, BisSlotUse, LootCharacter, LootTier, LootTierView } from '../contract';
import { bisLedger, rolledClass, type SlotUse, tierAt, withFirstTier } from '../domain/bis-ledger';
import { nameKey } from '../domain/gargul-export';
import { isNight, nightStart } from '../domain/night';
import { command, type LootDeps } from '../store';
import { loadItems } from './items';

/** A tier's awards are those made in [from, to); `to` is null for the newest. */
export interface TierWindow {
  from: number;
  to: number | null;
}

export async function loadTiers(deps: LootDeps, guildId: string): Promise<LootTier[]> {
  return withFirstTier(await deps.loot.listTiers(guildId));
}

/** One tier by id, or the one running at `at`; null when there is no such tier. */
export async function loadTier(deps: LootDeps, guildId: string, at: number, tierId?: string) {
  const tiers = await loadTiers(deps, guildId);
  const tier = tierId ? tiers.find((t) => t.id === tierId) : tierAt(tiers, at);
  if (!tier) return null;
  const next = tiers[tiers.indexOf(tier) + 1];
  const window: TierWindow = { from: tier.startsAt, to: next?.startsAt ?? null };
  return { tier, tiers, window };
}

export function tierNotFound(tierId: string | undefined): CommandResult<never> {
  return error('TIER_NOT_FOUND', `No raid tier "${tierId}"`, {
    suggestion: 'bis-slots-get lists the tiers',
    retryable: false,
  });
}

/** Newest first, as the pages list them. */
export function tierViews(tiers: readonly LootTier[], at: number): LootTierView[] {
  const running = tierAt(tiers, at);
  return tiers
    .map((tier) => ({
      ...tier,
      state:
        tier === running
          ? ('running' as const)
          : tier.startsAt > at
            ? ('upcoming' as const)
            : ('archived' as const),
    }))
    .reverse();
}

const placed = (uses: readonly SlotUse[]): Partial<Record<GearSlot, BisSlotUse>> =>
  Object.fromEntries(
    Object.entries(placeBisWins(uses)).map(([slot, { award }]) => [
      slot,
      { ref: award.ref, itemId: award.itemId, itemName: award.itemName, wonAt: award.awardedAt },
    ]),
  );

export const bisSlotsGet = command({
  name: 'bis-slots-get',
  description:
    'Which gear slots each raider has used by winning an item with a BIS roll in one raid tier: ' +
    'the item and when it was won. One win per slot, two rings, two trinkets, and a two-hander ' +
    'takes both hands. Lists raiders, OnO raiders, and flex raiders, by Discord or in-game rank, who won any ' +
    'loot in the tier, and apart from them, as `others`, recruits and anyone from outside the ' +
    'guild who did. Defaults to the tier running now; pass characterId for one character, with or without loot.',
  tier: 'raider',
  input: z.object({
    tierId: z.string().min(1).optional(),
    characterId: z.string().min(1).optional(),
  }),
  handler: async ({ tierId, characterId }, { guildId, deps, now }) => {
    const loaded = await loadTier(deps, guildId, now(), tierId);
    if (!loaded) return tierNotFound(tierId);
    const { from, to } = loaded.window;
    const [awards, characters, items] = await Promise.all([
      deps.loot.listGargulAwards(guildId, { from, ...(to === null ? {} : { to }) }),
      deps.lootPeople.listCharacters(guildId),
      loadItems(deps, guildId),
    ]);
    const { uses } = bisLedger(awards, items);
    const view = (c: Pick<LootCharacter, 'id' | 'name' | 'class'>): BisSlotRaider => ({
      characterId: c.id,
      name: c.name,
      class: c.class ?? rolledClass(awards, nameKey(c.name)),
      used: placed(uses.get(nameKey(c.name)) ?? []),
    });
    const listed = (people: readonly Pick<LootCharacter, 'id' | 'name' | 'class'>[]) =>
      people.map(view).sort((a, b) => a.name.localeCompare(b.name));
    // Everyone who won something, by `nameKey`, as Gargul spelled them.
    const winners = new Map(
      awards.flatMap((a) =>
        a.winner === null || a.removed ? [] : [[nameKey(a.winner), a.winner] as const],
      ),
    );
    const shown = listed(
      characters.filter((c) =>
        characterId ? c.id === characterId : c.raids && winners.has(nameKey(c.name)),
      ),
    );
    const byName = new Map(characters.map((c) => [nameKey(c.name), c]));
    const others = characterId
      ? []
      : listed(
          [...winners]
            .map(([key, name]) => byName.get(key) ?? { id: null, name, class: null, raids: false })
            .filter((c) => !c.raids),
        );
    return success(
      { tier: loaded.tier, tiers: tierViews(loaded.tiers, now()), raiders: shown, others },
      {
        reasoning: `${shown.length} raider${shown.length === 1 ? '' : 's'} in ${loaded.tier.name}`,
      },
    );
  },
});

const tierName = z.string().trim().min(1).max(60);
const firstNight = z.string().refine(isNight, 'a date, YYYY-MM-DD');

const nameTaken = (name: string) =>
  error('TIER_NAME_TAKEN', `There is already a tier called ${name}.`, {
    suggestion: 'Give the new tier another name',
    retryable: false,
  });

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export const lootTierStart = command({
  name: 'loot-tier-start',
  description:
    'Start a new raid tier from its first raid night. Everyone’s BIS slots start empty from that ' +
    'night on. The tier before it is archived with its awards, never cleared, and stays readable.',
  tier: 'officer',
  mutation: true,
  input: z.object({ name: tierName, startsOn: firstNight }),
  handler: async ({ name, startsOn }, { guildId, deps, brand }) => {
    const tiers = await loadTiers(deps, guildId);
    if (tiers.some((tier) => sameName(tier.name, name))) return nameTaken(name);
    const newest = tiers.at(-1);
    if (newest?.startsOn && startsOn <= newest.startsOn) {
      return error('TIER_TOO_EARLY', `${newest.name} starts on ${newest.startsOn}.`, {
        suggestion: 'Pick a later first raid',
        retryable: false,
      });
    }
    const startsAt = nightStart(startsOn, brand.defaultTimeZone);
    const tier = await deps.loot.insertTier(guildId, { name, startsOn, startsAt });
    return success(tier, { reasoning: `${name} starts ${startsOn}` });
  },
});

export const lootTierUpdate = command({
  name: 'loot-tier-update',
  description:
    'Rename a raid tier or correct its first raid night. Awards move to the tier their night now ' +
    'falls in. The first tier has no start date, only a name.',
  tier: 'officer',
  mutation: true,
  input: z.object({
    tierId: z.string().min(1),
    name: tierName,
    startsOn: firstNight.nullable(),
  }),
  handler: async ({ tierId, name, startsOn }, { guildId, deps, brand }) => {
    const tiers = await loadTiers(deps, guildId);
    const index = tiers.findIndex((tier) => tier.id === tierId);
    const tier = tiers[index];
    if (!tier) return tierNotFound(tierId);
    if (tiers.some((other) => other !== tier && sameName(other.name, name))) return nameTaken(name);
    if (tier.startsAt === 0) {
      const next = { name, startsOn: null, startsAt: 0 };
      const isSaved = (await deps.loot.listTiers(guildId)).some((t) => t.id === tierId);
      const first = isSaved
        ? await deps.loot.updateTier(guildId, { id: tierId, ...next })
        : await deps.loot.insertTier(guildId, next);
      return success(first, { reasoning: `Saved ${name}` });
    }
    const [before, after] = [tiers[index - 1]?.startsOn, tiers[index + 1]?.startsOn];
    if (!startsOn || (before && startsOn <= before) || (after && startsOn >= after)) {
      return error('TIER_OUT_OF_ORDER', 'That date is past another tier’s first raid.', {
        suggestion: 'Pick a date between the tiers before and after it',
        retryable: false,
      });
    }
    const startsAt = nightStart(startsOn, brand.defaultTimeZone);
    const saved = await deps.loot.updateTier(guildId, { id: tierId, name, startsOn, startsAt });
    return success(saved, { reasoning: `Saved ${name}` });
  },
});
