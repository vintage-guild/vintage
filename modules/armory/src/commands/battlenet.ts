// Battle.net sign-in (#353 follow-up): a member proves which Forever characters are theirs
// instead of just claiming a surname. `armory-battlenet-connect-start` hands back Battle.net's
// own sign-in link; the member leaves the site, signs in, and Blizzard redirects to apps/api's
// OAuth callback, which records the result here. No command ever talks to Blizzard directly.
import { type Caller, error, success } from '@vintage/guild-kit';
import { roleSchema } from '@vintage/wow-data';
import { z } from 'zod';
import type { BattleNetCharacter, BattleNetCharacterView, BattleNetLink } from '../contract';
import { classFromArmory, matchBattleNetCharacters, specFromArmory } from '../domain/battlenet';
import { type ArmoryDeps, command } from '../store';
import { saveArmoryLink } from './link';

const noMember = () =>
  error('ARMORY_BNET_NO_MEMBER', 'Battle.net sign-in needs a specific member', {
    suggestion: 'Sign in to the website as yourself and try again',
    retryable: false,
  });

export const armoryBattleNetConnectStart = command({
  name: 'armory-battlenet-connect-start',
  description:
    'Battle.net’s own sign-in link (wow.profile scope), good for 10 minutes: open it, sign in, ' +
    'and approve access. Vintage then marks any of your linked characters that match as ' +
    'verified, and lists any of your Forever characters you haven’t registered yet.',
  tier: 'member',
  input: z.object({}),
  handler: async (_input, { caller, guildId, deps }) => {
    if (!caller.memberId) return noMember();
    const result = await deps.armoryBattleNetAuth.authorizeUrl(guildId, caller.memberId);
    if (!result.ok) {
      return error('ARMORY_BNET_NOT_CONFIGURED', result.error, {
        suggestion: 'Ask an officer to set up Battle.net sign-in',
        retryable: false,
      });
    }
    return success(
      { authorizeUrl: result.url },
      { reasoning: 'Battle.net sign-in link issued, valid for 10 minutes' },
    );
  },
});

export const armoryBattleNetGet = command({
  name: 'armory-battlenet-get',
  description:
    'Your Battle.net sign-in, if you’ve connected one: the Forever characters it confirmed as ' +
    'of your last sign-in, each with its class and talent spec when Blizzard gave them, the ' +
    'registered character it is (characterId, or null), and for one that isn’t registered, a ' +
    'first-name-only character of yours it would link to (linkTo). Null if you’ve never ' +
    'connected one.',
  tier: 'member',
  input: z.object({}),
  handler: async (_input, { caller, guildId, deps }) => {
    if (!caller.memberId) return success({ link: null });
    const link = await deps.armoryBattleNet.getLink(guildId, caller.memberId);
    return success({ link: link && (await withMatches(deps, guildId, caller.memberId, link)) });
  },
});

type BattleNetLinkView = Omit<BattleNetLink, 'characters'> & {
  characters: BattleNetCharacterView[];
};

async function withMatches(
  deps: ArmoryDeps,
  guildId: string,
  memberId: string,
  link: BattleNetLink,
): Promise<BattleNetLinkView> {
  const [characters, links] = await Promise.all([
    deps.armoryCharacters.listCharacters(guildId),
    deps.armory.listLinks(guildId),
  ]);
  const mine = characters.filter((c) => c.memberId === memberId);
  return { ...link, characters: matchBattleNetCharacters(link.characters, mine, links) };
}

const specNeeded = (fullName: string) =>
  error('ARMORY_BNET_DETAILS_NEEDED', `Pick a spec for ${fullName}`, {
    suggestion: 'Give spec (the spec you raid as); its talents didn’t say',
    retryable: false,
  });

/**
 * No class from Blizzard: a sign-in from before class was read, or a character the armory
 * doesn't list yet (it starts at about level 10, after a logout). Adding from Battle.net never
 * guesses a class; adding by hand (character-add) still can.
 */
const classUnknown = (confirmed: BattleNetCharacter, fullName: string) =>
  error('ARMORY_BNET_CLASS_UNKNOWN', `Battle.net hasn’t said what class ${fullName} is`, {
    suggestion:
      confirmed.className === undefined
        ? 'Connect Battle.net again (armory-battlenet-connect-start) so its class is read'
        : 'Blizzard’s armory lists a character from about level 10, after a logout: add it then, or add it by hand (character-add)',
    retryable: false,
  });

const addInput = z.object({
  slug: z.string().min(1).max(100),
  spec: z.string().min(1).max(48).optional(),
  role: roleSchema.optional(),
  isMain: z.boolean().default(false),
});
type AddInput = z.infer<typeof addInput>;

interface AddContext {
  deps: ArmoryDeps;
  guildId: string;
  caller: Caller;
  now: () => number;
  link: BattleNetLink;
  confirmed: BattleNetCharacter;
}

/** Already linked: the caller's own is done; someone else's needs an officer. */
async function alreadyLinked({ deps, guildId, caller, confirmed }: AddContext) {
  const taken = await deps.armory.getLinkBySlug(guildId, confirmed.slug);
  if (!taken) return null;
  const owner = await deps.armoryCharacters.getCharacter(guildId, taken.characterId);
  if (owner && owner.memberId === caller.memberId) {
    return success(
      { action: 'already' as const, characterId: owner.id, link: taken },
      { reasoning: `${owner.name} is already registered and linked as ${confirmed.slug}` },
    );
  }
  return error('ARMORY_ALREADY_LINKED', `${confirmed.slug} is linked to someone else’s character`, {
    suggestion:
      'Battle.net confirms it’s yours: ask an officer to unlink the other one (armory-unlink), then add it again',
    retryable: false,
  });
}

/** Registered but unlinked (full name, or first name only): link it instead of adding one. */
async function linkExisting(ctx: AddContext) {
  const { deps, guildId, caller, now, link, confirmed } = ctx;
  const view = (await withMatches(deps, guildId, caller.memberId!, link)).characters.find(
    (c) => c.slug === confirmed.slug,
  );
  const existingId = view?.characterId ?? view?.linkTo?.characterId;
  const character = existingId && (await deps.armoryCharacters.getCharacter(guildId, existingId));
  if (!character) return null;
  const saved = await saveArmoryLink(
    deps,
    guildId,
    caller,
    character,
    confirmed.name,
    confirmed.surname,
    now,
  );
  if (!saved.success) return saved;
  return success(
    { action: 'linked' as const, characterId: character.id, link: saved.data },
    { reasoning: `${character.name} linked as ${confirmed.slug}; fetching the armory now` },
  );
}

/** Blizzard's class (never given or guessed), and the given spec, else the talents'. */
function classAndSpec(input: AddInput, confirmed: BattleNetCharacter, fullName: string) {
  const wowClass = classFromArmory(confirmed.className);
  if (!wowClass) return classUnknown(confirmed, fullName);
  const spec = input.spec ?? specFromArmory(wowClass, confirmed.activeSpec);
  if (!spec) return specNeeded(fullName);
  return { wowClass, spec };
}

/** Register through identity's character-add, then link. */
async function registerAndLink(ctx: AddContext, input: AddInput) {
  const { deps, guildId, caller, now, confirmed } = ctx;
  const fullName = `${confirmed.name} ${confirmed.surname}`;
  const details = classAndSpec(input, confirmed, fullName);
  if ('success' in details) return details;
  if (!deps.armoryCharacterAdd) {
    return error('ARMORY_BNET_ADD_UNAVAILABLE', 'Adding from Battle.net isn’t available here', {
      suggestion: 'Register it with character-add, then link it with armory-link',
      retryable: false,
    });
  }
  const added = await deps.armoryCharacterAdd.add(caller, {
    name: fullName,
    class: details.wowClass,
    spec: details.spec,
    ...(input.role ? { role: input.role } : {}),
    isMain: input.isMain,
  });
  if (!added.ok) {
    return error(added.code, added.message, {
      ...(added.suggestion ? { suggestion: added.suggestion } : {}),
      retryable: false,
    });
  }
  const saved = await saveArmoryLink(
    deps,
    guildId,
    caller,
    added.character,
    confirmed.name,
    confirmed.surname,
    now,
  );
  if (!saved.success) return saved;
  return success(
    { action: 'added' as const, characterId: added.character.id, link: saved.data },
    {
      reasoning: `${added.character.name} added as ${details.spec} and linked; fetching the armory now`,
    },
  );
}

export const armoryBattleNetAdd = command({
  name: 'armory-battlenet-add',
  description:
    'Add one of the Forever characters your Battle.net sign-in confirmed (by its slug from ' +
    'armory-battlenet-get): registers it under its full name and links its armory in one step. ' +
    'If you already have it under its first name only, with no armory link, that character is ' +
    'linked instead of adding another. The class is Blizzard’s, read at sign-in: one it hasn’t ' +
    'given (an older sign-in, or a character under about level 10) can’t be added this way. ' +
    'spec defaults to your talents’; give spec when you raid as another one, and role for a ' +
    'role other than the spec’s.',
  tier: 'member',
  mutation: true,
  input: addInput,
  handler: async (input, { caller, guildId, deps, now }) => {
    if (!caller.memberId) return noMember();
    const link = await deps.armoryBattleNet.getLink(guildId, caller.memberId);
    const confirmed = link?.characters.find((c) => c.slug === input.slug);
    if (!link || !confirmed) {
      return error(
        'ARMORY_BNET_NOT_CONFIRMED',
        `Battle.net hasn’t confirmed ${input.slug} as yours`,
        {
          suggestion:
            'Use a slug from armory-battlenet-get; for a new character, connect Battle.net again (armory-battlenet-connect-start)',
          retryable: false,
        },
      );
    }
    const ctx: AddContext = { deps, guildId, caller, now, link, confirmed };
    return (
      (await alreadyLinked(ctx)) ?? (await linkExisting(ctx)) ?? (await registerAndLink(ctx, input))
    );
  },
});

export const armoryBattleNetDisconnect = command({
  name: 'armory-battlenet-disconnect',
  description:
    'Forget your Battle.net sign-in. Your characters stay registered and linked; they just stop ' +
    'showing as verified until you connect again.',
  tier: 'member',
  destructive: true,
  input: z.object({}),
  handler: async (_input, { caller, guildId, deps, dryRun }) => {
    if (!caller.memberId) return noMember();
    const link = await deps.armoryBattleNet.getLink(guildId, caller.memberId);
    if (!link) {
      return error('ARMORY_BNET_NOT_LINKED', 'No Battle.net sign-in to forget', {
        suggestion: 'armory-battlenet-connect-start to connect one',
        retryable: false,
      });
    }
    if (dryRun) {
      return success({ willForget: link }, { reasoning: 'Forgets the Battle.net sign-in' });
    }
    await deps.armoryBattleNet.deleteLink(guildId, caller.memberId);
    return success({ forgotten: link });
  },
});

const battleNetCharacterSchema = z.object({
  name: z.string().max(48),
  surname: z.string().max(48),
  slug: z.string().max(100),
  level: z.number().int().min(0).max(200).nullable(),
  className: z.string().max(48).nullable().optional(),
  activeSpec: z.string().max(48).nullable().optional(),
});

export const armoryBattleNetRecord = command({
  name: 'armory-battlenet-record',
  description:
    'Record what one Battle.net sign-in found for a member. Run by the OAuth callback. linked ' +
    'replaces the member’s whole character list; error leaves any existing sign-in alone.',
  tier: 'officer',
  systemOnly: true,
  mutation: true,
  input: z.object({
    memberId: z.string().min(1),
    result: z.discriminatedUnion('status', [
      z.object({
        status: z.literal('linked'),
        bnetAccountId: z.number().int(),
        characters: z.array(battleNetCharacterSchema).max(200),
      }),
      z.object({ status: z.literal('error'), error: z.string().max(300) }),
    ]),
  }),
  handler: async ({ memberId, result }, { guildId, deps, now }) => {
    if (result.status === 'error') {
      return success({ recorded: false }, { reasoning: result.error });
    }
    const link = await deps.armoryBattleNet.putLink({
      guildId,
      memberId,
      bnetAccountId: result.bnetAccountId,
      characters: result.characters,
      linkedAt: now(),
    });
    return success(
      { recorded: true, link },
      { reasoning: `${result.characters.length} character(s) confirmed` },
    );
  },
});
