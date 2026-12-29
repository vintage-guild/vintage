// System-only commands: the cron's sweep, and recording what a fetch found. Both take trusted
// data the host read itself, so no member may run them (guild-kit's systemOnly).
import { characterRefSlug } from '@vintage/forever-api';
import { success } from '@vintage/guild-kit';
import { realmSlug } from '@vintage/wow-data';
import { realmSchema } from '@vintage/wow-data/schemas';
import { z } from 'zod';
import {
  ARMORY_REFRESH_COOLDOWN_MS,
  ARMORY_STALE_MS,
  ARMORY_SWEEP_BATCH,
  type ArmoryLink,
} from '../contract';
import { classDiffers, MAX_EQUIPPED, MAX_ERROR } from '../domain/fetch';
import { type ArmoryDeps, command } from '../store';

export const armorySweep = command({
  name: 'armory-sweep',
  description:
    'Ask the armory again about the links checked longest ago (none in the last 12 hours, ' +
    'oldest first, 25 per run), and drop links whose character was removed. Run by the cron.',
  tier: 'officer',
  systemOnly: true,
  mutation: true,
  input: z.object({}),
  handler: async (_input, { guildId, deps, now }) => {
    const at = now();
    const characters = new Set(
      (await deps.armoryCharacters.listCharacters(guildId)).map((c) => c.id),
    );
    const due: ArmoryLink[] = [];
    let removed = 0;
    for (const link of await deps.armory.listLinks(guildId)) {
      if (!characters.has(link.characterId)) {
        await deps.armory.deleteLink(guildId, link.id);
        removed++;
        continue;
      }
      const inFlight = link.requestedAt > at - ARMORY_REFRESH_COOLDOWN_MS;
      const stale = link.checkedAt === null || link.checkedAt <= at - ARMORY_STALE_MS;
      if (stale && !inFlight) due.push(link);
    }
    // Never-checked links first, then the oldest checks; ties go to the one asked for longest
    // ago, so a batch whose fetches keep failing can't starve the rest.
    due.sort((a, b) => (a.checkedAt ?? -1) - (b.checkedAt ?? -1) || a.requestedAt - b.requestedAt);
    const batch = due.slice(0, ARMORY_SWEEP_BATCH);
    for (const link of batch) {
      await deps.armory.updateLink(guildId, link.id, { requestedAt: at });
    }
    if (batch.length > 0) {
      await deps.armoryEffects.fetch(
        guildId,
        batch.map((l) => l.id),
      );
    }
    return success(
      { requested: batch.length, waiting: due.length - batch.length, removed },
      { reasoning: `${batch.length} asked for, ${removed} orphaned links removed` },
    );
  },
});

const text = (max: number) => z.string().max(max);
const nullableText = (max: number) => text(max).nullable();
const nullableNumber = z.number().finite().nullable();

const profileSchema = z.object({
  blizzardId: z.number().int(),
  name: text(48),
  surname: text(48),
  realm: realmSchema.optional(),
  level: z.number().int().min(0).max(200),
  className: nullableText(48),
  raceName: nullableText(48),
  faction: nullableText(24),
  guildName: nullableText(64),
  guildSlug: nullableText(96),
  activeSpec: nullableText(48).optional(),
  equippedItemLevel: nullableNumber,
  averageItemLevel: nullableNumber,
  lastLoginAt: nullableNumber,
});

const itemSchema = z.object({
  slot: text(32),
  itemId: z.number().int(),
  name: nullableText(120),
  quality: nullableText(24),
  itemLevel: nullableNumber,
});

const resultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('found'),
    profile: profileSchema,
    equipment: z.array(itemSchema).max(MAX_EQUIPPED).optional(),
    avatarUrl: z
      .url({ protocol: /^https$/ })
      .max(500)
      .nullable()
      .optional(),
  }),
  z.object({ status: z.literal('not-found') }),
  z.object({ status: z.literal('error'), error: text(MAX_ERROR) }),
]);

type FoundResult = Extract<z.infer<typeof resultSchema>, { status: 'found' }>;

/**
 * Updates a retail link's realm and slug to the profile's reported realm unless another link
 * already owns that slug. Forever links (carrying a surname) never take a realm.
 */
async function reportedRealmPatch(
  deps: ArmoryDeps,
  guildId: string,
  link: ArmoryLink,
  reportedRealm: string | undefined,
): Promise<Pick<Partial<ArmoryLink>, 'realm' | 'slug'>> {
  if (!reportedRealm || reportedRealm === link.realm) return {};
  const nextSlug = characterRefSlug({ name: link.name, surname: '', realm: reportedRealm });
  const taken = await deps.armory.getLinkBySlug(guildId, nextSlug);
  return !taken || taken.id === link.id ? { realm: reportedRealm, slug: nextSlug } : {};
}

async function foundPatch(
  deps: ArmoryDeps,
  guildId: string,
  link: ArmoryLink,
  result: FoundResult,
  at: number,
): Promise<Partial<ArmoryLink>> {
  const character = await deps.armoryCharacters.getCharacter(guildId, link.characterId);
  const {
    realm: rawProfileRealm,
    activeSpec = link.profile?.activeSpec ?? null,
    ...profileRest
  } = result.profile;
  const reportedRealm = !link.surname && rawProfileRealm ? realmSlug(rawProfileRealm) : undefined;
  const profile = {
    ...profileRest,
    activeSpec,
    ...(reportedRealm ? { realm: reportedRealm } : {}),
  };
  const realmPatch = await reportedRealmPatch(deps, guildId, link, reportedRealm);
  return {
    ...realmPatch,
    status: 'found',
    profile,
    ...(result.equipment === undefined ? {} : { equipment: result.equipment }),
    ...(result.avatarUrl === undefined ? {} : { avatarUrl: result.avatarUrl }),
    classMismatch: character ? classDiffers(character.class, result.profile.className) : false,
    error: null,
    checkedAt: at,
    fetchedAt: at,
  };
}

export const armoryRecord = command({
  name: 'armory-record',
  description:
    'Record what one armory fetch found for a link. Run by the fetch job; a fetch for a ' +
    'surname that has since changed (another slug) is ignored. A found profile updates gear, ' +
    'portrait, and spec only when supplied. Errors and missing profiles keep the last data.',
  tier: 'officer',
  systemOnly: true,
  mutation: true,
  input: z.object({ linkId: z.string().min(1), slug: z.string().min(1), result: resultSchema }),
  handler: async ({ linkId, slug, result }, { guildId, deps, now }) => {
    const link = await deps.armory.getLink(guildId, linkId);
    if (!link || link.slug !== slug) {
      return success(
        { recorded: false, link },
        { reasoning: link ? 'The link changed since the fetch began' : 'The link was removed' },
      );
    }
    const at = now();
    const patch: Partial<ArmoryLink> =
      result.status === 'found'
        ? await foundPatch(deps, guildId, link, result, at)
        : result.status === 'not-found'
          ? { status: 'not-found', error: null, checkedAt: at }
          : { status: 'error', error: result.error, checkedAt: at };
    const updated = await deps.armory.updateLink(guildId, linkId, patch);
    return success({ recorded: true, link: updated }, { reasoning: `${slug}: ${result.status}` });
  },
});
