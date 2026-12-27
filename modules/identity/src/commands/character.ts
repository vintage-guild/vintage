import { type Caller, error, success, tierAllows } from '@vintage/guild-kit';
import {
  classInFlavor,
  classRoles,
  cleanAlsoRoles,
  DEFAULT_GAME_FLAVOR,
  flavorData,
  type GameFlavor,
  normalizeCharacterName,
  type Role,
  realmSlug,
  roleFor,
  type WowClass,
} from '@vintage/wow-data';
import {
  characterNameSchema,
  classSchema,
  realmSchema,
  roleSchema,
} from '@vintage/wow-data/schemas';
import { z } from 'zod';
import type { Character } from '../contract';
import { command, type IdentityDeps } from '../store';
import { notSignedIn } from './member';

const notFound = () =>
  error('CHARACTER_NOT_FOUND', 'No such character, or it is not yours', {
    suggestion: 'Use character-list to see your characters',
    retryable: false,
  });

const badSpec = (wowClass: string, spec: string) =>
  error('INVALID_SPEC', `"${spec}" is not a ${wowClass} spec`, {
    suggestion: 'Pick one of the specs for that class',
    retryable: false,
  });

/** A class from the other game (a death knight in a WoW: Forever guild). */
const badClass = (wowClass: string, flavor: GameFlavor) =>
  error('INVALID_CLASS', `There are no ${wowClass} characters in this guild's game`, {
    suggestion: `Pick one of ${flavorData(flavor).classNames.join(', ')}`,
    retryable: false,
  });

const cantPlay = (wowClass: WowClass, rejected: Role[], flavor: GameFlavor) =>
  error('INVALID_ROLE', `A ${wowClass} can't play ${rejected.join(' or ')}`, {
    suggestion: `alsoRoles takes the roles a ${wowClass} can play: ${classRoles(wowClass, flavor).join(', ')}`,
    retryable: false,
  });

/** Other roles a character also plays: at most every role, cleaned by `cleanAlsoRoles`. */
const alsoRolesSchema = z.array(roleSchema).max(8);

const nameTaken = (name: string, realm: string | undefined) =>
  error('CHARACTER_EXISTS', `${realm ? `${name}-${realm}` : name} is already registered`, {
    suggestion: 'Ask an officer if someone else registered your character',
    retryable: false,
  });

/**
 * The same character: name, and on retail the realm too (Forever has none). A row without a
 * realm is on the guild's home realm, as armory's slugs and insights read it.
 */
const sameCharacter = (
  c: Character,
  name: string,
  realm: string | undefined,
  homeRealm: string | undefined,
) => c.name === name && (c.realm ?? homeRealm ?? null) === (realm ?? homeRealm ?? null);

/** The guild's home realm on retail; none on WoW: Forever. */
const homeRealmOf = (flavor: GameFlavor, guildRealm: string | undefined) =>
  flavor === 'retail' ? guildRealm : undefined;

const realmNotUsed = () =>
  error('INVALID_REALM', 'WoW: Forever has no realms', {
    suggestion: 'Leave out realm; a last name goes in the name ("Bloodfen Il")',
    retryable: false,
  });

const retailName = (name: string) =>
  error('INVALID_NAME', `"${name}" isn't a retail character name`, {
    suggestion: 'Give the name alone (one word) and its realm in realm',
    retryable: false,
  });

/**
 * The realm a character gets: retail takes the given one, else the guild's home realm; WoW:
 * Forever has none and refuses one. `undefined` (no realm) or the refusal.
 */
function realmOf(
  flavor: GameFlavor,
  given: string | undefined,
  guildRealm: string | undefined,
): { realm: string | undefined } | ReturnType<typeof realmNotUsed> {
  if (flavor !== 'retail') return given === undefined ? { realm: undefined } : realmNotUsed();
  return { realm: given !== undefined ? realmSlug(given) : guildRealm };
}

/**
 * The name and realm part of a character-update patch: empty when neither changes; otherwise
 * checked for a retail one-word name and against the guild's other characters.
 */
async function renamePatch(
  deps: IdentityDeps,
  guildId: string,
  flavor: GameFlavor,
  character: Character,
  givenName: string | undefined,
  realm: string | undefined,
): Promise<Pick<Partial<Character>, 'name' | 'realm'> | ReturnType<typeof nameTaken>> {
  const name = givenName === undefined ? character.name : normalizeCharacterName(givenName);
  const homeRealm = homeRealmOf(flavor, deps.guildRealm);
  const nameChanged = name !== character.name;
  const realmChanged = realm !== undefined && realm !== (character.realm ?? homeRealm);
  if (!nameChanged && !realmChanged) return {};
  if (nameChanged && flavor === 'retail' && name.includes(' ')) return retailName(name);
  const all = await deps.identity.listCharacters(guildId);
  const others = all.filter((c) => c.id !== character.id);
  if (others.some((c) => sameCharacter(c, name, realm, homeRealm))) return nameTaken(name, realm);
  return { ...(nameChanged ? { name } : {}), ...(realmChanged ? { realm } : {}) };
}

/**
 * The role to save: a picked role wins and is remembered as picked; otherwise a role picked
 * earlier is kept (unless `role` is null: back to guessing), and a guessed one follows the spec.
 */
function roleOf(
  flavor: GameFlavor,
  wowClass: WowClass,
  spec: string,
  role: Role | null | undefined,
  before?: Pick<Character, 'role' | 'rolePicked'>,
): { role: Role; rolePicked: boolean } | null {
  const guessed = roleFor(wowClass, spec, flavor);
  if (!guessed) return null;
  if (role) return { role, rolePicked: true };
  if (role === undefined && before?.rolePicked) return { role: before.role, rolePicked: true };
  return { role: guessed, rolePicked: false };
}

interface PlayEdit {
  class?: WowClass;
  spec?: string;
  role?: Role | null;
}

/**
 * Class, spec and role after an edit: {} when none of them changes, null when the spec isn't one
 * of the class's.
 */
function playPatch(
  flavor: GameFlavor,
  character: Character,
  input: PlayEdit,
): Partial<Character> | null {
  if (input.class === undefined && input.spec === undefined && input.role === undefined) return {};
  const wowClass = input.class ?? character.class;
  const spec = input.spec ?? character.spec;
  // A new class starts the role over: a picked role belonged to the old class.
  const before = wowClass === character.class ? character : undefined;
  const role = roleOf(flavor, wowClass, spec, input.role, before);
  return role ? { class: wowClass, spec, ...role } : null;
}

/**
 * `alsoRoles` after an edit: the given list cleaned for the final class and role; otherwise
 * cleared by a class change, or without the new main role. Roles the class can't play are
 * answered in `rejected`.
 */
function alsoRolesPatch(
  flavor: GameFlavor,
  character: Character,
  play: Partial<Character>,
  alsoRoles: Role[] | undefined,
): { patch: Partial<Character> } | { rejected: Role[]; wowClass: WowClass } {
  const wowClass = play.class ?? character.class;
  const role = play.role ?? character.role;
  if (alsoRoles !== undefined) {
    const cleaned = cleanAlsoRoles(wowClass, role, alsoRoles, flavor);
    if (cleaned.rejected.length > 0) return { rejected: cleaned.rejected, wowClass };
    return { patch: { alsoRoles: cleaned.alsoRoles } };
  }
  if (wowClass !== character.class) return { patch: { alsoRoles: [] } };
  if (character.alsoRoles.includes(role)) {
    return { patch: { alsoRoles: character.alsoRoles.filter((r) => r !== role) } };
  }
  return { patch: {} };
}

/** Make `character` the member's only main. */
async function makeOnlyMain(deps: IdentityDeps, guildId: string, character: Character) {
  const siblings = await deps.identity.listCharacters(guildId, { memberId: character.memberId });
  for (const c of siblings.filter((c) => c.isMain && c.id !== character.id)) {
    await deps.identity.updateCharacter(guildId, c.id, { isMain: false });
  }
}

/** Officers may edit anyone's characters; everyone else only their own. */
function canEdit(caller: Caller, character: Character): boolean {
  return character.memberId === caller.memberId || tierAllows(caller.tier, 'officer');
}

export const characterAdd = command({
  name: 'character-add',
  description:
    'Register one of your characters (main or alt). role is optional: leave it out to guess ' +
    'it from the spec, or pick one (a Fury warrior who tanks). alsoRoles lists other roles it can ' +
    'play (only roles its class can play; the main role is left out). realm is for retail guilds ' +
    'only (the guild’s home realm when left out); WoW: Forever has no realms.',
  tier: 'friend',
  mutation: true,
  input: z.object({
    name: characterNameSchema,
    class: classSchema,
    spec: z.string().min(1),
    role: roleSchema.optional(),
    alsoRoles: alsoRolesSchema.default([]),
    isMain: z.boolean().default(false),
    realm: realmSchema.optional(),
  }),
  handler: async (input, { caller, guildId, deps }) => {
    if (!caller.memberId) return notSignedIn();
    const flavor = deps.gameFlavor ?? DEFAULT_GAME_FLAVOR;
    if (!classInFlavor(input.class, flavor)) return badClass(input.class, flavor);
    const realmed = realmOf(flavor, input.realm, deps.guildRealm);
    if ('success' in realmed) return realmed;
    const { realm } = realmed;
    const role = roleOf(flavor, input.class, input.spec, input.role);
    if (!role) return badSpec(input.class, input.spec);
    const also = cleanAlsoRoles(input.class, role.role, input.alsoRoles, flavor);
    if (also.rejected.length > 0) return cantPlay(input.class, also.rejected, flavor);

    const name = normalizeCharacterName(input.name);
    if (flavor === 'retail' && name.includes(' ')) return retailName(name);
    const all = await deps.identity.listCharacters(guildId);
    const homeRealm = homeRealmOf(flavor, deps.guildRealm);
    if (all.some((c) => sameCharacter(c, name, realm, homeRealm))) return nameTaken(name, realm);
    const mine = all.filter((c) => c.memberId === caller.memberId);
    const isMain = input.isMain || mine.length === 0;
    if (isMain) {
      for (const c of mine.filter((c) => c.isMain)) {
        await deps.identity.updateCharacter(guildId, c.id, { isMain: false });
      }
    }
    const character = await deps.identity.insertCharacter({
      guildId,
      memberId: caller.memberId,
      name,
      class: input.class,
      spec: input.spec,
      ...role,
      alsoRoles: also.alsoRoles,
      isMain,
      ...(realm ? { realm } : {}),
    });
    return success(character, {
      reasoning: isMain ? `${name} is your main` : `${name} added as an alt`,
    });
  },
});

export const characterUpdate = command({
  name: 'character-update',
  description:
    'Edit a character: name, class, spec, role, alsoRoles, realm (retail guilds only), or make ' +
    'it your main. role null goes back to guessing it from the spec; a guessed role follows a ' +
    'spec change, a picked one stays. alsoRoles replaces the other roles it plays ([] clears ' +
    'them); a class change clears them and a new main role leaves them. A new class needs a ' +
    'spec of that class.',
  tier: 'friend',
  mutation: true,
  input: z.object({
    characterId: z.string().min(1),
    name: characterNameSchema.optional(),
    class: classSchema.optional(),
    spec: z.string().min(1).optional(),
    role: roleSchema.nullable().optional(),
    alsoRoles: alsoRolesSchema.optional(),
    isMain: z.literal(true).optional(),
    realm: realmSchema.optional(),
  }),
  handler: async (input, { caller, guildId, deps }) => {
    const { characterId, isMain } = input;
    const character = await deps.identity.getCharacter(guildId, characterId);
    if (!character || !canEdit(caller, character)) return notFound();

    const flavor = deps.gameFlavor ?? DEFAULT_GAME_FLAVOR;
    const realmed = realmOf(flavor, input.realm, character.realm ?? deps.guildRealm);
    if ('success' in realmed) return realmed;
    const { realm } = realmed;
    if (input.class !== undefined && !classInFlavor(input.class, flavor)) {
      return badClass(input.class, flavor);
    }
    const play = playPatch(flavor, character, input);
    if (!play) return badSpec(input.class ?? character.class, input.spec ?? character.spec);
    const also = alsoRolesPatch(flavor, character, play, input.alsoRoles);
    if ('rejected' in also) return cantPlay(also.wowClass, also.rejected, flavor);
    const renamed = await renamePatch(deps, guildId, flavor, character, input.name, realm);
    if ('success' in renamed) return renamed;
    const patch: Partial<Character> = { ...play, ...also.patch, ...renamed };
    if (isMain) {
      await makeOnlyMain(deps, guildId, character);
      patch.isMain = true;
    }
    return success(await deps.identity.updateCharacter(guildId, characterId, patch));
  },
});

export const characterRemove = command({
  name: 'character-remove',
  description: 'Remove a character. Shows a preview first; confirm to delete.',
  tier: 'friend',
  destructive: true,
  input: z.object({ characterId: z.string().min(1) }),
  handler: async ({ characterId }, { caller, guildId, deps, dryRun }) => {
    const character = await deps.identity.getCharacter(guildId, characterId);
    if (!character || !canEdit(caller, character)) return notFound();
    if (dryRun) {
      return success({ willRemove: character }, { reasoning: `Removes ${character.name}` });
    }
    await deps.identity.deleteCharacter(guildId, characterId);
    return success({ removed: character });
  },
});

export const characterList = command({
  name: 'character-list',
  description:
    'Characters for a member (yours by default), or the whole guild for recruits and up.',
  tier: 'friend',
  input: z.object({
    memberId: z.string().optional(),
    allGuild: z.boolean().default(false),
  }),
  handler: async ({ memberId, allGuild }, { caller, guildId, deps }) => {
    if (allGuild || (memberId && memberId !== caller.memberId)) {
      if (!tierAllows(caller.tier, 'recruit')) {
        return error('FORBIDDEN', 'Only recruits and up can see other members’ characters', {
          retryable: false,
        });
      }
      return success(await deps.identity.listCharacters(guildId, allGuild ? {} : { memberId }));
    }
    if (!caller.memberId) return notSignedIn();
    return success(await deps.identity.listCharacters(guildId, { memberId: caller.memberId }));
  },
});
