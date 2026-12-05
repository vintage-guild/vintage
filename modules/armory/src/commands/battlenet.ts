// Battle.net sign-in (#353 follow-up): a member proves which Forever characters are theirs
// instead of just claiming a surname. `armory-battlenet-connect-start` hands back Battle.net's
// own sign-in link; the member leaves the site, signs in, and Blizzard redirects to apps/api's
// OAuth callback, which records the result here. No command ever talks to Blizzard directly.
import { error, success } from '@vintage/guild-kit';
import { z } from 'zod';
import { command } from '../store';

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
    'of your last sign-in. Null if you’ve never connected one.',
  tier: 'member',
  input: z.object({}),
  handler: async (_input, { caller, guildId, deps }) => {
    if (!caller.memberId) return success({ link: null });
    return success({ link: await deps.armoryBattleNet.getLink(guildId, caller.memberId) });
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
