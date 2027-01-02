// Convex HTTP routes: Better Auth's sign-in endpoints under /api/auth (#7), and the gateway's
// interaction route, which checks both the shared bearer secret and Discord's Ed25519 signature
// (#263). The public Discord endpoint (PING, slash routing) stays in apps/gateway.
import { oauthProviderAuthServerMetadata } from '@better-auth/oauth-provider';
import { httpRouter } from 'convex/server';
import { BNET_CALLBACK_PATH } from '../src/battlenet-oauth';
import { brand } from '../src/brand';
import {
  isAutocomplete,
  json,
  refuseUnlessGateway,
  slashCommandMismatchResponse,
  verifyGatewayInteraction,
} from '../src/gateway-auth';
import { createMcpGatewayRoutes } from '../src/mcp-gateway';
import { internal } from './_generated/api';
import { httpAction } from './_generated/server';
import { authComponent, createAuth, siteOrigins } from './auth';
import { callback as battleNetCallback } from './battlenet';

const http = httpRouter();

// Lazy: Better Auth is built on the first /api/auth request, not at load. A hosted deployment
// missing its sign-in env (src/auth-env.ts) then fails sign-in only, never this whole router.
authComponent.registerRoutesLazy(http, createAuth, {
  cors: { allowedOrigins: siteOrigins() },
  trustedOrigins: siteOrigins(),
});

/**
 * OAuth authorization server metadata (RFC 8414) for MCP clients (#9). The issuer is Better
 * Auth's base URL (`<site>/api/auth`), so clients look here, with the issuer path after the
 * well-known name.
 */
http.route({
  path: '/.well-known/oauth-authorization-server/api/auth',
  method: 'GET',
  handler: httpAction(async (ctx, request) =>
    oauthProviderAuthServerMetadata(createAuth(ctx))(request),
  ),
});

/**
 * POST /gateway/interaction: a verified Discord interaction from the gateway. Answers with the
 * interaction response for the gateway to return to Discord, a private configuration error when a
 * slash command's name disagrees with Convex's `VINTAGE_SLASH_COMMAND` (#504), or 404 when it
 * isn't one Vintage handles (signups, polls). Autocomplete runs as a query, the rest as a mutation.
 */
http.route({
  path: '/gateway/interaction',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    const verified = await verifyGatewayInteraction(request, {
      secret: process.env.VINTAGE_GATEWAY_SECRET,
      publicKey: process.env.DISCORD_PUBLIC_KEY,
    });
    if (verified instanceof Response) return verified;
    const { interaction } = verified;
    const mismatch = slashCommandMismatchResponse(interaction, {
      brand: brand(),
      discordGuildId: process.env.DISCORD_GUILD_ID,
    });
    if (mismatch) return json(mismatch);
    // Autocomplete only reads (a query); everything else may change data (a mutation).
    const response = isAutocomplete(interaction)
      ? await ctx.runQuery(internal.discord.autocomplete, { interaction })
      : await ctx.runMutation(internal.discord.interaction, { interaction });
    return response ? json(response) : json({ error: 'not a Vintage interaction' }, 404);
  }),
});

/**
 * The /mcp endpoint's two calls (#9, src/mcp-gateway.ts), from the gateway with its secret and the
 * member's OAuth token: the tools that member may use, and one command run as them.
 */
const mcpRoutes = (ctx: Parameters<Parameters<typeof httpAction>[0]>[0]) =>
  createMcpGatewayRoutes({
    secret: process.env.VINTAGE_GATEWAY_SECRET,
    tools: async (token) => {
      const result = await ctx.runQuery(internal.mcp.tools, { token });
      return 'refused' in result
        ? result
        : { caller: result.caller, tools: JSON.parse(result.tools) };
    },
    call: (token, request) => ctx.runMutation(internal.mcp.call, { token, ...request }),
  });

http.route({
  path: '/gateway/mcp/tools',
  method: 'POST',
  handler: httpAction(async (ctx, request) => mcpRoutes(ctx).tools(request)),
});

http.route({
  path: '/gateway/mcp/call',
  method: 'POST',
  handler: httpAction(async (ctx, request) => mcpRoutes(ctx).call(request)),
});

/** GET /gateway/recap-card?week=YYYY-MM-DD: a raid recap's totals, for the picture the gateway draws. */
http.route({
  path: '/gateway/recap-card',
  method: 'GET',
  handler: httpAction(async (ctx, request) => {
    const refused = refuseUnlessGateway(request, process.env.VINTAGE_GATEWAY_SECRET);
    if (refused) return refused;
    const week = new URL(request.url).searchParams.get('week') ?? '';
    const card = /^\d{4}-\d{2}-\d{2}$/.test(week)
      ? await ctx.runQuery(internal.coordinator.recapCardFor, { week, now: Date.now() })
      : null;
    return card ? json(card) : json({ error: 'no recap for that week' }, 404);
  }),
});

/**
 * Battle.net's redirect back after a member signs in to "Connect Battle.net" on the characters
 * page (src/battlenet-oauth.ts, convex/battlenet.ts). A real browser GET, not a gateway call.
 */
http.route({
  path: BNET_CALLBACK_PATH,
  method: 'GET',
  handler: battleNetCallback,
});

export default http;
