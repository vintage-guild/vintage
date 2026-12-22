import { type CommandResult, error, success, tierAllows } from '@vintage/guild-kit';
import {
  findGearItem,
  fitsGearSlot,
  GEAR_SLOT_LABELS,
  GEAR_SLOTS,
  type GearPlannerProblem,
  type GearSlot,
  readGearPlannerLink,
} from '@vintage/loot-table';
import { z } from 'zod';
import type { GearPick } from '../contract';
import { command, type WishlistCharacterInfo, type WishlistDeps } from '../store';

const characterId = z.string().min(1);

const characterNotFound = (id: string) =>
  error('CHARACTER_NOT_FOUND', `No character found with id "${id}"`, {
    suggestion: 'Check your characters with character-list',
    retryable: false,
  });

const inSlotOrder = (a: { slot: GearSlot }, b: { slot: GearSlot }) =>
  GEAR_SLOTS.indexOf(a.slot) - GEAR_SLOTS.indexOf(b.slot);

const isTwoHander = (itemId: number | undefined) =>
  itemId !== undefined && findGearItem(itemId)?.slot === 'two-hand';

/** Why a list can't be saved, or null. Items the table doesn't know can go anywhere (#420). */
function problemWith(picks: readonly GearPick[]): CommandResult<never> | null {
  const bySlot = new Map(picks.map((pick) => [pick.slot, pick]));
  if (bySlot.size < picks.length) {
    return error('DUPLICATE_SLOT', 'A slot appears more than once', {
      suggestion: 'Give each slot one item',
      retryable: false,
    });
  }
  for (const pick of picks) {
    const item = findGearItem(pick.itemId);
    if (item?.isToken) {
      return error('TIER_TOKEN', `${item.itemName} is a tier token`, {
        suggestion: 'Pick the set piece it turns into',
        retryable: false,
      });
    }
    if (item && !fitsGearSlot(pick.slot, item.slot)) {
      return error('WRONG_SLOT', `${item.itemName} doesn’t go in ${GEAR_SLOT_LABELS[pick.slot]}`, {
        suggestion: `It is a ${item.slot} item`,
        retryable: false,
      });
    }
  }
  if (isTwoHander(bySlot.get('main-hand')?.itemId) && bySlot.has('off-hand')) {
    return error('TWO_HANDER', 'A two-hander leaves no room for an off hand', {
      suggestion: 'Leave out the off hand, or pick a one-handed weapon',
      retryable: false,
    });
  }
  return null;
}

async function viewOf(character: WishlistCharacterInfo, guildId: string, deps: WishlistDeps) {
  const list = await deps.wishlist.getGearList(guildId, character.id);
  return {
    characterId: character.id,
    characterName: character.name,
    memberId: character.memberId,
    class: character.class,
    picks: list?.picks ?? [],
    updatedAt: list?.updatedAt ?? null,
  };
}

export const gearSet = command({
  name: 'gear-set',
  description:
    'Save a character’s whole best-in-slot list: one item per slot (an empty array clears it). ' +
    'Slots left out end up empty. Recruits and up may edit their own characters; officers any. ' +
    'An item the item table doesn’t know is kept, with no known drop location.',
  tier: 'recruit',
  mutation: true,
  input: z.object({
    characterId,
    picks: z
      .array(
        z.object({
          slot: z.enum(GEAR_SLOTS),
          itemId: z.number().int().positive(),
          itemName: z.string().trim().min(1).max(160).nullable().optional(),
        }),
      )
      .max(GEAR_SLOTS.length),
  }),
  handler: async (input, { caller, guildId, deps, now }) => {
    const character = await deps.wishlistCharacters.getCharacter(guildId, input.characterId);
    const mayEdit =
      tierAllows(caller.tier, 'officer') || (character && caller.memberId === character.memberId);
    if (!character || !mayEdit) return characterNotFound(input.characterId);

    const picks: GearPick[] = input.picks
      .map(({ slot, itemId, itemName }) => ({
        slot,
        itemId,
        itemName: findGearItem(itemId)?.itemName ?? itemName ?? null,
      }))
      .sort(inSlotOrder);
    const problem = problemWith(picks);
    if (problem) return problem;

    await deps.wishlist.putGearList({
      guildId,
      characterId: character.id,
      memberId: character.memberId,
      picks,
      updatedAt: now(),
      updatedBy: caller.memberId ?? caller.discordId ?? 'system',
    });
    return success(await viewOf(character, guildId, deps), {
      reasoning: `${picks.length} of ${GEAR_SLOTS.length} slots picked for ${character.name}`,
    });
  },
});

export const gearGet = command({
  name: 'gear-get',
  description: 'Read a character’s best-in-slot list, slot by slot.',
  tier: 'member',
  input: z.object({ characterId }),
  handler: async (input, { guildId, deps }) => {
    const character = await deps.wishlistCharacters.getCharacter(guildId, input.characterId);
    if (!character) return characterNotFound(input.characterId);
    const view = await viewOf(character, guildId, deps);
    return success(view, {
      reasoning: `${view.picks.length} of ${GEAR_SLOTS.length} slots picked for ${character.name}`,
    });
  },
});

/** What the Gear page says about a link it can't use. */
const LINK_PROBLEMS: Record<GearPlannerProblem, string> = {
  'guide-page': 'Press “Open in Gear Planner” on that guide and copy the link from there.',
  'not-a-link': 'Paste a link from Wowhead’s gear planner.',
  'other-game': 'That set isn’t from WoW: Forever.',
  empty: 'That set has no items in it.',
  version: 'Wowhead changed its link format. Pick items by hand for now.',
  broken: 'That link is cut off. Copy it again.',
};

export const gearLinkRead = command({
  name: 'gear-link-read',
  description:
    'Read a Wowhead WoW: Forever gear planner link into picks for a character, without saving ' +
    'them: pass the picks to gear-set to replace the list. The set is in the link itself, so ' +
    'nothing is fetched. Refuses a set made for another class.',
  tier: 'recruit',
  input: z.object({ characterId, link: z.string().trim().min(1).max(4000) }),
  handler: async (input, { guildId, deps }) => {
    const character = await deps.wishlistCharacters.getCharacter(guildId, input.characterId);
    if (!character) return characterNotFound(input.characterId);
    const read = readGearPlannerLink(input.link);
    if (!read.ok) {
      return error('LINK_NOT_READ', LINK_PROBLEMS[read.problem], {
        suggestion: 'Copy the address of a set in Wowhead’s WoW: Forever gear planner',
        retryable: false,
      });
    }
    if (read.class !== character.class) {
      return error(
        'OTHER_CLASS',
        `That set is for a ${read.class} and ${character.name} is a ${character.class}.`,
        { suggestion: 'Use a set for the character’s own class', retryable: false },
      );
    }
    const twoHander = isTwoHander(read.items.find((item) => item.slot === 'main-hand')?.itemId);
    const picks: GearPick[] = read.items
      .filter((item) => !(twoHander && item.slot === 'off-hand'))
      .map((item) => ({ ...item, itemName: findGearItem(item.itemId)?.itemName ?? null }))
      .sort(inSlotOrder);
    return success(
      { characterId: character.id, picks },
      { reasoning: `${picks.length} items in the set; nothing is saved yet` },
    );
  },
});
