// Battle.net OAuth callback for the characters page's "Connect Battle.net" (src/battlenet-oauth.ts,
// modules/armory/src/commands/battlenet.ts, docs/features/active/armory/armory.plan.md). A real
// browser redirect, so unlike every other armory fetch it can't run as a scheduled action off a
// command: Blizzard calls back here directly once the member signs in and approves access.
// Registered at /armory/battlenet/callback in convex/http.ts.
import { readBattleNetDetails } from '@vintage/armory/commands';
import {
  createForeverApi,
  exchangeUserCode,
  parseRegion,
  userCharacters,
} from '@vintage/forever-api';
import { v } from 'convex/values';
import { battleNetAuthEnv, battleNetRedirectUri, verifyState } from '../src/battlenet-oauth';
import { components, internal } from './_generated/api';
import { httpAction, internalMutation, internalQuery } from './_generated/server';
import { runSystemCommand } from './commands';

/** Write one sign-in's result through `armory-battlenet-record` (system only). */
export const record = internalMutation({
  args: { memberId: v.string(), result: v.any() },
  handler: (ctx, args) => runSystemCommand(ctx, 'armory-battlenet-record', args),
});

/** The member's current sign-in, so a repeat within minutes reuses its Blizzard reads. */
export const previous = internalQuery({
  args: { guildId: v.string(), memberId: v.string() },
  handler: (ctx, args) => ctx.runQuery(components.armory.battlenet.get, args),
});

function redirect(url: string): Response {
  return new Response(null, { status: 302, headers: { Location: url } });
}

function charactersUrl(status: 'ok' | 'error'): string {
  const base = (process.env.SITE_URL || 'http://localhost:5173').replace(/\/$/, '');
  return `${base}/characters?bnet=${status}`;
}

export const callback = httpAction(async (ctx, request) => {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const deniedReason = url.searchParams.get('error');

  const env = battleNetAuthEnv(process.env);
  if (typeof env === 'string') return redirect(charactersUrl('error'));

  const claims = state ? await verifyState(env.stateSecret, state, Date.now()) : null;
  if (!claims) return redirect(charactersUrl('error'));

  if (!code || deniedReason) {
    await ctx.runMutation(internal.battlenet.record, {
      memberId: claims.memberId,
      result: { status: 'error', error: deniedReason ?? 'No authorization code from Battle.net' },
    });
    return redirect(charactersUrl('error'));
  }

  const clientSecret = process.env.BLIZZARD_CLIENT_SECRET;
  const region = parseRegion(process.env.BLIZZARD_REGION ?? 'us');
  if (!clientSecret || !region) {
    await ctx.runMutation(internal.battlenet.record, {
      memberId: claims.memberId,
      result: { status: 'error', error: 'Vintage isn’t connected to Blizzard’s API yet' },
    });
    return redirect(charactersUrl('error'));
  }

  try {
    const token = await exchangeUserCode(
      { clientId: env.clientId, clientSecret },
      code,
      battleNetRedirectUri(env.convexSiteUrl),
    );
    const profile = await userCharacters({ region }, token);
    // Class and talent spec for each, with the app's own credentials, so adding one from the
    // characters page needs no Blizzard call (armory-battlenet-add). Never throws.
    const characters = profile
      ? await readBattleNetDetails(
          createForeverApi({ region, clientId: env.clientId, clientSecret }),
          profile.characters,
          await ctx.runQuery(internal.battlenet.previous, {
            guildId: claims.guildId,
            memberId: claims.memberId,
          }),
        )
      : [];
    await ctx.runMutation(internal.battlenet.record, {
      memberId: claims.memberId,
      result: profile
        ? { status: 'linked', bnetAccountId: profile.bnetAccountId, characters }
        : { status: 'error', error: 'Battle.net has no WoW profile for this account' },
    });
    return redirect(charactersUrl('ok'));
  } catch (err) {
    await ctx.runMutation(internal.battlenet.record, {
      memberId: claims.memberId,
      result: { status: 'error', error: err instanceof Error ? err.message : String(err) },
    });
    return redirect(charactersUrl('error'));
  }
});
