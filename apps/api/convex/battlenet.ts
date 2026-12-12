// Battle.net OAuth callback for the characters page's "Connect Battle.net" (src/battlenet-oauth.ts,
// modules/armory/src/commands/battlenet.ts, docs/features/active/armory/armory.plan.md). A real
// browser redirect, so unlike every other armory fetch it can't run as a scheduled action off a
// command: Blizzard calls back here directly once the member signs in and approves access.
// Registered at /armory/battlenet/callback in convex/http.ts.
//
// The callback can't see who is signed in to the site (the session is a bearer token in the
// site's own storage, not a cookie here), so it never records a sign-in: it holds what it found
// under a random, single-use claim id and redirects to `/characters?bnet=<claimId>`, where the
// signed-in page claims it (`armory-battlenet-claim`) and the server checks the claimant started
// it. That's what binds the OAuth `state` to the member's own session (#454, RFC 6749 §10.12).
import { readBattleNetDetails } from '@vintage/armory/commands';
import {
  createForeverApi,
  exchangeUserCode,
  parseRegion,
  userCharacters,
} from '@vintage/forever-api';
import { v } from 'convex/values';
import { battleNetAuthEnv, battleNetRedirectUri, verifyState } from '../src/battlenet-oauth';
import { gameFlavor } from '../src/game-flavor';
import { components, internal } from './_generated/api';
import { httpAction, internalMutation, internalQuery } from './_generated/server';
import { runSystemCommand } from './commands';

/** Hold one sign-in's result for its member to claim, through `armory-battlenet-hold`. */
export const hold = internalMutation({
  args: {
    memberId: v.string(),
    claimId: v.string(),
    bnetAccountId: v.number(),
    characters: v.any(),
  },
  handler: (ctx, args) => runSystemCommand(ctx, 'armory-battlenet-hold', args),
});

/** The member's current sign-in, so a repeat within minutes reuses its Blizzard reads. */
export const previous = internalQuery({
  args: { guildId: v.string(), memberId: v.string() },
  handler: (ctx, args) => ctx.runQuery(components.armory.battlenet.get, args),
});

function redirect(url: string): Response {
  return new Response(null, { status: 302, headers: { Location: url } });
}

/** Back to the characters page: `error`, or the claim id the signed-in page finishes with. */
function charactersUrl(bnet: string): string {
  const base = (process.env.SITE_URL || 'http://localhost:5173').replace(/\/$/, '');
  return `${base}/characters?bnet=${encodeURIComponent(bnet)}`;
}

/** 128 random bits, URL-safe: unguessable, and only ever in this one redirect. */
function newClaimId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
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

  // Denied, or not set up: nothing to hold. (An error was never recorded anyway.)
  if (!code || deniedReason) return redirect(charactersUrl('error'));
  const clientSecret = process.env.BLIZZARD_CLIENT_SECRET;
  const region = parseRegion(process.env.BLIZZARD_REGION ?? 'us');
  if (!clientSecret || !region) return redirect(charactersUrl('error'));

  try {
    const token = await exchangeUserCode(
      { clientId: env.clientId, clientSecret },
      code,
      battleNetRedirectUri(env.convexSiteUrl),
    );
    const profile = await userCharacters({ region, flavor: gameFlavor() }, token);
    if (!profile) return redirect(charactersUrl('error'));
    // Class and talent spec for each, with the app's own credentials, so adding one from the
    // characters page needs no Blizzard call (armory-battlenet-add). Never throws.
    const characters = await readBattleNetDetails(
      createForeverApi({ region, flavor: gameFlavor(), clientId: env.clientId, clientSecret }),
      profile.characters,
      await ctx.runQuery(internal.battlenet.previous, {
        guildId: claims.guildId,
        memberId: claims.memberId,
      }),
    );
    const claimId = newClaimId();
    const held = await ctx.runMutation(internal.battlenet.hold, {
      memberId: claims.memberId,
      claimId,
      bnetAccountId: profile.bnetAccountId,
      characters,
    });
    if (!(held as { success?: boolean }).success) {
      console.error('battlenet callback: hold refused', JSON.stringify(held));
      return redirect(charactersUrl('error'));
    }
    return redirect(charactersUrl(claimId));
  } catch (err) {
    console.error(`battlenet callback: ${err instanceof Error ? err.message : String(err)}`);
    return redirect(charactersUrl('error'));
  }
});
