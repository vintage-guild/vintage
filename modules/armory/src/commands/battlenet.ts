// Battle.net sign-in (#353 follow-up): a member proves which Forever characters are theirs
// instead of just claiming a surname. `armory-battlenet-connect-start` hands back Battle.net's
// own sign-in link; the member leaves the site, signs in, and Blizzard redirects to apps/api's
// OAuth callback, which holds the result (`armory-battlenet-hold`) until the member who started
// the sign-in claims it from the signed-in site (`armory-battlenet-claim`, #454). No command
// ever talks to Blizzard directly.
import { type Caller, error, success } from '@vintage/guild-kit';
import { DEFAULT_GAME_FLAVOR, type GameFlavor } from '@vintage/wow-data';
import { roleSchema } from '@vintage/wow-data/schemas';
import { z } from 'zod';
import {
  type BattleNetCharacter,
  type BattleNetCharacterView,
  type BattleNetLink,
  BNET_CLAIM_TTL_MS,
  BNET_REFUSAL_TTL_MS,
} from '../contract';
import { classFromArmory, matchBattleNetCharacters, specFromArmory } from '../domain/battlenet';
import { characterLabel } from '../domain/names';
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
    'and approve access. The site then marks any of your linked characters that match as ' +
    'verified, and lists any of your characters you haven’t registered yet.',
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
    'Your Battle.net sign-in, if you’ve connected one: the characters it confirmed as ' +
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
  const flavor = deps.gameFlavor ?? DEFAULT_GAME_FLAVOR;
  return {
    ...link,
    characters: matchBattleNetCharacters(link.characters, mine, links, flavor, deps.guildRealm),
  };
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
  const saved = await saveArmoryLink(deps, guildId, caller, character, refOf(confirmed), now);
  if (!saved.success) return saved;
  return success(
    { action: 'linked' as const, characterId: character.id, link: saved.data },
    { reasoning: `${character.name} linked as ${confirmed.slug}; fetching the armory now` },
  );
}

/** How a confirmed character is looked up: by surname on Forever, by realm on retail. */
const refOf = ({ name, surname, realm }: BattleNetCharacter) => ({
  name,
  surname,
  ...(realm ? { realm } : {}),
});

/** Blizzard's class (never given or guessed), and the given spec, else the talents'. */
function classAndSpec(
  input: AddInput,
  confirmed: BattleNetCharacter,
  fullName: string,
  flavor: GameFlavor,
) {
  const wowClass = classFromArmory(confirmed.className, flavor);
  if (!wowClass) return classUnknown(confirmed, fullName);
  const spec = input.spec ?? specFromArmory(wowClass, confirmed.activeSpec, flavor);
  if (!spec) return specNeeded(fullName);
  return { wowClass, spec };
}

/** Register through identity's character-add, then link. */
async function registerAndLink(ctx: AddContext, input: AddInput) {
  const { deps, guildId, caller, now, confirmed } = ctx;
  const fullName = characterLabel(confirmed);
  const details = classAndSpec(input, confirmed, fullName, deps.gameFlavor ?? DEFAULT_GAME_FLAVOR);
  if ('success' in details) return details;
  if (!deps.armoryCharacterAdd) {
    return error('ARMORY_BNET_ADD_UNAVAILABLE', 'Adding from Battle.net isn’t available here', {
      suggestion: 'Register it with character-add, then link it with armory-link',
      retryable: false,
    });
  }
  // Forever registers the full name ("Bloodfen Il"); retail the name, with its realm.
  const added = await deps.armoryCharacterAdd.add(caller, {
    name: confirmed.realm ? confirmed.name : fullName,
    ...(confirmed.realm ? { realm: confirmed.realm } : {}),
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
  const saved = await saveArmoryLink(deps, guildId, caller, added.character, refOf(confirmed), now);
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
    'Add one of the characters your Battle.net sign-in confirmed (by its slug from ' +
    'armory-battlenet-get): registers it under its full name (retail: its name and realm) and ' +
    'links its armory in one step. ' +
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
  realm: z.string().max(64).optional(),
  slug: z.string().max(100),
  level: z.number().int().min(0).max(200).nullable(),
  className: z.string().max(48).nullable().optional(),
  activeSpec: z.string().max(48).nullable().optional(),
});

const REFUSAL_HOURS = BNET_REFUSAL_TTL_MS / (60 * 60 * 1000);

const accountTaken = () =>
  error('ARMORY_BNET_ACCOUNT_TAKEN', 'This Battle.net account is connected to another member', {
    suggestion:
      `One Battle.net account verifies one member: within ${REFUSAL_HOURS} hours, ask an officer to ` +
      'find who holds it (armory-battlenet-holder-get) and release it from them ' +
      '(armory-battlenet-release), then connect again',
    retryable: false,
  });

/**
 * Save a member's sign-in, replacing theirs. One Battle.net account per member: one already on
 * someone else is refused (never moved), so a shared or second account can't verify two people.
 * `keepRefusal` (the member's own claim, #461) keeps a refusal's account id on the member for
 * `BNET_REFUSAL_TTL_MS`, so an officer can find who holds it; a saved sign-in forgets it.
 */
async function saveSignIn(
  deps: ArmoryDeps,
  guildId: string,
  memberId: string,
  found: { bnetAccountId: number; characters: BattleNetCharacter[] },
  linkedAt: number,
  { keepRefusal = false }: { keepRefusal?: boolean } = {},
) {
  const holders = await deps.armoryBattleNet.listLinksByAccount(guildId, found.bnetAccountId);
  if (holders.some((h) => h.memberId !== memberId)) {
    if (keepRefusal) {
      await deps.armoryBattleNet.putRefusal(
        {
          guildId,
          memberId,
          bnetAccountId: found.bnetAccountId,
          refusedAt: linkedAt,
          expiresAt: linkedAt + BNET_REFUSAL_TTL_MS,
        },
        linkedAt,
      );
    }
    return accountTaken();
  }
  await deps.armoryBattleNet.deleteRefusal(guildId, memberId);
  const link = await deps.armoryBattleNet.putLink({
    guildId,
    memberId,
    bnetAccountId: found.bnetAccountId,
    characters: found.characters,
    linkedAt,
  });
  return success(
    { recorded: true, link },
    { reasoning: `${found.characters.length} character(s) confirmed` },
  );
}

const foundSchema = {
  bnetAccountId: z.number().int(),
  characters: z.array(battleNetCharacterSchema).max(200),
};

export const armoryBattleNetRecord = command({
  name: 'armory-battlenet-record',
  description:
    'Record a member’s Battle.net sign-in directly (system only: seeding and repair; the OAuth ' +
    'callback holds its result for the member to claim instead). linked replaces the member’s ' +
    'whole character list, unless the account is already another member’s; error leaves any ' +
    'existing sign-in alone.',
  tier: 'officer',
  systemOnly: true,
  mutation: true,
  input: z.object({
    memberId: z.string().min(1),
    result: z.discriminatedUnion('status', [
      z.object({ status: z.literal('linked'), ...foundSchema }),
      z.object({ status: z.literal('error'), error: z.string().max(300) }),
    ]),
  }),
  handler: async ({ memberId, result }, { guildId, deps, now }) => {
    if (result.status === 'error') {
      return success({ recorded: false }, { reasoning: result.error });
    }
    return saveSignIn(deps, guildId, memberId, result, now());
  },
});

/** A claim id: random, URL-safe, and only ever in the redirect back to the site. */
const claimIdSchema = z
  .string()
  .min(16)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);

export const armoryBattleNetHold = command({
  name: 'armory-battlenet-hold',
  description:
    'Hold what one Battle.net sign-in found until the member who started it claims it from the ' +
    'signed-in site (armory-battlenet-claim), for 10 minutes. Run by the OAuth callback, which ' +
    'can’t see who is signed in, so it never records a sign-in itself (#454).',
  tier: 'officer',
  systemOnly: true,
  mutation: true,
  input: z.object({ memberId: z.string().min(1), claimId: claimIdSchema, ...foundSchema }),
  handler: async ({ memberId, claimId, bnetAccountId, characters }, { guildId, deps, now }) => {
    const at = now();
    const expiresAt = at + BNET_CLAIM_TTL_MS;
    await deps.armoryBattleNet.holdPending(
      { guildId, memberId, claimId, bnetAccountId, characters, expiresAt },
      at,
    );
    return success(
      { held: true, expiresAt },
      { reasoning: `${characters.length} character(s) held for the member to claim` },
    );
  },
});

const claimGone = () =>
  error('ARMORY_BNET_CLAIM_EXPIRED', 'That Battle.net sign-in expired or was already used', {
    suggestion: 'Connect Battle.net again (armory-battlenet-connect-start)',
    retryable: false,
  });

export const armoryBattleNetClaim = command({
  name: 'armory-battlenet-claim',
  description:
    'Finish a Battle.net sign-in: the site calls this with the claim id Blizzard’s redirect ' +
    'brought back. Only the member who started the sign-in can claim it, once, within 10 ' +
    'minutes; anyone else’s claim throws it away, so a connect link someone sends you can’t ' +
    'put your characters on their sign-in.',
  tier: 'member',
  mutation: true,
  input: z.object({ claimId: claimIdSchema }),
  handler: async ({ claimId }, { caller, guildId, deps, now }) => {
    if (!caller.memberId) return noMember();
    const held = await deps.armoryBattleNet.takePending(guildId, claimId);
    if (!held || held.expiresAt <= now()) return claimGone();
    if (held.memberId !== caller.memberId) {
      return error(
        'ARMORY_BNET_CLAIM_NOT_YOURS',
        'That Battle.net sign-in was started from someone else’s link, so nothing was saved',
        {
          suggestion:
            'Connect Battle.net from your own characters page; never use a sign-in link someone sends you',
          retryable: false,
        },
      );
    }
    return saveSignIn(deps, guildId, caller.memberId, held, now(), { keepRefusal: true });
  },
});

/** What an officer sees of a refusal: who holds the account now, never the account itself. */
interface HolderLookup {
  refusal: {
    memberId: string;
    refusedAt: number;
    expiresAt: number;
    holderMemberIds: string[];
  } | null;
}

export const armoryBattleNetHolderGet = command({
  name: 'armory-battlenet-holder-get',
  description:
    'Who holds the Battle.net account a member was last refused with (officer, read-only): ' +
    `their member id, for armory-battlenet-release. A refusal is kept ${REFUSAL_HOURS} hours, ` +
    'then deleted; null when there is none. holderMemberIds is empty once the account is free.',
  tier: 'officer',
  input: z.object({ memberId: z.string().min(1) }),
  handler: async ({ memberId }, { guildId, deps, now }) => {
    const refusal = await deps.armoryBattleNet.getRefusal(guildId, memberId, now());
    if (!refusal) {
      return success<HolderLookup>(
        { refusal: null },
        {
          reasoning: `No refused Battle.net sign-in for that member in the last ${REFUSAL_HOURS} hours`,
        },
      );
    }
    // The holder is read now, not stored: a release since the refusal shows as free.
    const holders = await deps.armoryBattleNet.listLinksByAccount(guildId, refusal.bnetAccountId);
    const holderMemberIds = holders.map((h) => h.memberId).filter((id) => id !== memberId);
    return success<HolderLookup>(
      {
        refusal: {
          memberId,
          refusedAt: refusal.refusedAt,
          expiresAt: refusal.expiresAt,
          holderMemberIds,
        },
      },
      {
        reasoning:
          holderMemberIds.length === 0
            ? 'Nobody holds that account now: the member can connect again'
            : 'Release it from the holder with armory-battlenet-release, after confirming with them',
      },
    );
  },
});

export const armoryBattleNetRelease = command({
  name: 'armory-battlenet-release',
  description:
    'Forget another member’s Battle.net sign-in (officer), so its account can verify someone ' +
    'else: one Battle.net account verifies one member. Their characters stay registered and ' +
    'linked; they just stop showing as verified.',
  tier: 'officer',
  destructive: true,
  input: z.object({ memberId: z.string().min(1) }),
  handler: async ({ memberId }, { guildId, deps, dryRun }) => {
    const link = await deps.armoryBattleNet.getLink(guildId, memberId);
    if (!link) {
      return error('ARMORY_BNET_NOT_LINKED', 'That member has no Battle.net sign-in', {
        suggestion: 'Check the member id',
        retryable: false,
      });
    }
    if (dryRun) {
      return success(
        { willForget: { memberId, characters: link.characters.length } },
        { reasoning: 'Forgets the member’s Battle.net sign-in' },
      );
    }
    await deps.armoryBattleNet.deleteLink(guildId, memberId);
    return success({ released: { memberId } });
  },
});
