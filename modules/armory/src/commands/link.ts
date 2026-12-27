import { characterRefSlug } from '@vintage/forever-api';
import { type Caller, type CommandResult, error, success } from '@vintage/guild-kit';
import { DEFAULT_GAME_FLAVOR, realmSlug } from '@vintage/wow-data';
import { realmSchema } from '@vintage/wow-data/schemas';
import { z } from 'zod';
import { ARMORY_REFRESH_COOLDOWN_MS, type ArmoryLink } from '../contract';
import type { ArmoryCharacter, ArmoryDeps } from '../store';
import { command } from '../store';
import { characterNotFound, editableCharacter, notLinked } from './shared';

/** A Forever last name: one word of 1–12 letters, as identity's character names allow. */
const surnameSchema = z
  .string()
  .trim()
  .regex(/^\p{L}{1,12}$/u, 'A surname is one word of up to 12 letters');

const lower = (s: string) => s.toLocaleLowerCase('en-US');
const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/**
 * The armory's first name and surname for a registered character: identity keeps "Bloodfen Il"
 * or just "Bloodfen". A registered last name is the surname; a given one must agree with it.
 */
export function armoryName(
  registered: string,
  surname: string | undefined,
): { first: string; surname: string } | 'needed' | 'mismatch' {
  const [first = registered, last] = registered.trim().split(/\s+/);
  if (last && surname && lower(last) !== lower(surname)) return 'mismatch';
  const chosen = last ?? surname;
  return chosen ? { first, surname: chosen } : 'needed';
}

const realmNotUsed = () =>
  error('ARMORY_REALM_NOT_USED', 'WoW: Forever has no realms', {
    suggestion: 'Leave out realm and give the surname instead',
    retryable: false,
  });

/**
 * Retail's ref for a registered character: its first name and realm. A given realm must agree
 * with the registered one; without either, the guild's home realm.
 */
function retailRef(
  character: ArmoryCharacter,
  given: { surname?: string | undefined; realm?: string | undefined },
  guildRealm: string | undefined,
): { name: string; surname: string; realm: string } | ReturnType<typeof error> {
  if (given.surname !== undefined) {
    return error('ARMORY_SURNAME_NOT_USED', 'Retail characters have no surname', {
      suggestion: 'Leave out surname; give the character’s realm instead (or none for the guild’s)',
      retryable: false,
    });
  }
  const realm = given.realm === undefined ? undefined : realmSlug(given.realm);
  if (realm && character.realm && realm !== character.realm) {
    return error('ARMORY_REALM_MISMATCH', `${character.name} is registered on another realm`, {
      suggestion: 'Leave out realm, or fix the character’s realm with character-update',
      retryable: false,
    });
  }
  const chosen = realm ?? character.realm ?? guildRealm;
  if (!chosen) {
    return error('ARMORY_REALM_NEEDED', `${character.name} has no realm to look up`, {
      suggestion: 'Give the realm, or set it on the character with character-update',
      retryable: false,
    });
  }
  const [first = character.name] = character.name.trim().split(/\s+/);
  return { name: first, surname: '', realm: chosen };
}

export const armoryLink = command({
  name: 'armory-link',
  description:
    'Link one of your registered characters to its armory entry. WoW: Forever has no realms: ' +
    'the armory finds a character by first name and surname, so a character registered with ' +
    'its last name ("Bloodfen Il") needs nothing more; otherwise give the surname. Retail ' +
    'guilds find it by name and realm: the character’s registered realm, else the guild’s, ' +
    'unless realm is given. The site fetches the armory right away and keeps the level, item ' +
    'level, gear, and portrait fresh after that; armory-get shows them. Linking again with ' +
    'another surname replaces the link. Officers can link anyone’s character. A link is what ' +
    'the member says, not proof of ownership.',
  tier: 'member',
  mutation: true,
  input: z.object({
    characterId: z.string().min(1),
    surname: surnameSchema.optional(),
    realm: realmSchema.optional(),
  }),
  handler: async ({ characterId, surname: given, realm }, { caller, guildId, deps, now }) => {
    const character = await editableCharacter(deps, guildId, caller, characterId);
    if (!character) return characterNotFound();
    if ((deps.gameFlavor ?? DEFAULT_GAME_FLAVOR) === 'retail') {
      const ref = retailRef(character, { surname: given, realm }, deps.guildRealm);
      if ('success' in ref) return ref;
      return saveArmoryLink(deps, guildId, caller, character, ref, now);
    }
    if (realm !== undefined) return realmNotUsed();
    const names = armoryName(character.name, given);
    if (names === 'needed') {
      return error('ARMORY_SURNAME_NEEDED', `${character.name} has no last name to look up`, {
        suggestion: 'Give the surname, or add it to the character’s name with character-update',
        retryable: false,
      });
    }
    if (names === 'mismatch') {
      return error('ARMORY_SURNAME_MISMATCH', `${character.name} has another last name`, {
        suggestion: 'Leave out the surname, or fix the character’s name with character-update',
        retryable: false,
      });
    }
    const ref = { name: names.first, surname: names.surname };
    return saveArmoryLink(deps, guildId, caller, character, ref, now);
  },
});

/**
 * Save `character`'s link as `{first}-{surname}` (retail `{first}-{realm}`) and fetch it (or let
 * the sweep, inside the refresh cooldown). Shared by `armory-link` and `armory-battlenet-add`;
 * the caller has already checked the caller may edit the character.
 */
export async function saveArmoryLink(
  deps: ArmoryDeps,
  guildId: string,
  caller: Caller,
  character: ArmoryCharacter,
  ref: { name: string; surname: string; realm?: string | undefined },
  now: () => number,
): Promise<CommandResult<ArmoryLink>> {
  const slug = characterRefSlug(ref);
  const taken = await deps.armory.getLinkBySlug(guildId, slug);
  if (taken && taken.characterId !== character.id) {
    return error('ARMORY_ALREADY_LINKED', `${slug} is linked to another character`, {
      suggestion:
        'Check the surname. If that armory character is yours, ask an officer to unlink the other one',
      retryable: false,
    });
  }
  const existing = await deps.armory.getLinkByCharacter(guildId, character.id);
  if (existing && existing.slug === slug) {
    return success(existing, {
      reasoning: `${character.name} is already linked as ${slug}; armory-refresh fetches again`,
    });
  }
  const at = now();
  // Switching surnames is not a way around the refresh cooldown: inside it, the new surname is
  // saved and the sweep fetches it once the cooldown is over.
  const wait = existing ? existing.requestedAt + ARMORY_REFRESH_COOLDOWN_MS - at : 0;
  const fresh = {
    name: ref.name,
    surname: ref.surname,
    ...(ref.realm ? { realm: ref.realm } : {}),
    slug,
    status: 'pending' as const,
    profile: null,
    equipment: [],
    avatarUrl: null,
    classMismatch: false,
    error: null,
    linkedBy: caller.memberId ?? caller.surface,
    linkedAt: at,
    requestedAt: wait > 0 ? existing!.requestedAt : at,
    checkedAt: null,
    fetchedAt: null,
  };
  const link = existing
    ? await deps.armory.updateLink(guildId, existing.id, fresh)
    : await deps.armory.insertLink({ guildId, characterId: character.id, ...fresh });
  if (wait > 0) {
    const minutes = Math.ceil(wait / 60_000);
    return success(link, {
      reasoning:
        `${character.name} linked as ${slug}; the armory was asked moments ago, so it's ` +
        `fetched within the hour (or armory-refresh in ${minutes} minute${minutes === 1 ? '' : 's'})`,
    });
  }
  await deps.armoryEffects.fetch(guildId, [link.id]);
  return success(link, {
    reasoning: `${character.name} linked as ${slug}; fetching the armory now`,
  });
}

export const armoryUnlink = command({
  name: 'armory-unlink',
  description:
    'Remove a character’s armory link and what the site kept from the armory. Your own ' +
    'characters, or anyone’s for officers. Shows a preview first; confirm to remove.',
  tier: 'member',
  destructive: true,
  input: z.object({ characterId: z.string().min(1) }),
  handler: async ({ characterId }, { caller, guildId, deps, dryRun }) => {
    const character = await editableCharacter(deps, guildId, caller, characterId);
    if (!character) return characterNotFound();
    const link = await deps.armory.getLinkByCharacter(guildId, characterId);
    if (!link) return notLinked(character.name);
    if (dryRun) {
      return success({ willUnlink: link }, { reasoning: `Unlinks ${link.slug}` });
    }
    await deps.armory.deleteLink(guildId, link.id);
    return success({ unlinked: link });
  },
});

export const armoryRefresh = command({
  name: 'armory-refresh',
  description:
    'Fetch a linked character from the armory again now, instead of waiting for the twice-daily ' +
    'refresh. Once every 10 minutes per character. The answer arrives in armory-get a few ' +
    'seconds later.',
  tier: 'member',
  mutation: true,
  input: z.object({ characterId: z.string().min(1) }),
  handler: async ({ characterId }, { caller, guildId, deps, now }) => {
    const character = await editableCharacter(deps, guildId, caller, characterId);
    if (!character) return characterNotFound();
    const link = await deps.armory.getLinkByCharacter(guildId, characterId);
    if (!link) return notLinked(character.name);
    const at = now();
    const wait = link.requestedAt + ARMORY_REFRESH_COOLDOWN_MS - at;
    if (wait > 0) {
      // Members read this on the website as is: the character's name and plain minutes.
      const since = Math.floor((at - link.requestedAt) / 60_000);
      const ago = since < 1 ? 'under a minute ago' : `${plural(since, 'minute')} ago`;
      return error(
        'ARMORY_REFRESH_TOO_SOON',
        `${character.name} was looked up on the armory ${ago}`,
        {
          suggestion: `Try again in ${plural(Math.ceil(wait / 60_000), 'minute')}`,
          retryable: true,
        },
      );
    }
    const updated = await deps.armory.updateLink(guildId, link.id, { requestedAt: at });
    await deps.armoryEffects.fetch(guildId, [link.id]);
    return success(updated, { reasoning: `Fetching ${link.slug} from the armory` });
  },
});
