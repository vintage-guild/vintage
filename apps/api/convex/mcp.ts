// The /mcp caller (#9): turns an OAuth bearer token into the member it runs as, and serves the
// gateway's two MCP routes (src/mcp-gateway.ts): the tools that member may use, and one command
// run as them. The /mcp endpoint itself is apps/gateway, on AFD's stateless handler.
import { type Caller, type Tier, toManifest } from '@vintage/guild-kit';
import { v } from 'convex/values';
import {
  type McpCallerResult,
  mcpCaller,
  type StoredAccessToken,
  type StoredClient,
  type StoredConsent,
} from '../src/mcp-caller';
import { callFor, type McpCall, type McpTools, toolsFor } from '../src/mcp-gateway';
import { checkMcpRateLimit, rateLimitSubject } from '../src/mcp-rate-limit';
import { components } from './_generated/api';
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from './_generated/server';
import { discordIdOfUser } from './auth';
import { GUILD_ID, registry, runCommandAs } from './commands';
import { identityStore } from './stores';

/** Resolve a bearer token against the OAuth provider's tables, then identity. */
const resolve = (ctx: QueryCtx, token: string | undefined): Promise<McpCallerResult> =>
  mcpCaller(GUILD_ID, token, {
    accessToken: async (hashed) =>
      (await ctx.runQuery(components.betterAuth.adapter.findOne, {
        model: 'oauthAccessToken',
        where: [{ field: 'token', value: hashed }],
      })) as StoredAccessToken | null,
    client: async (clientId) =>
      (await ctx.runQuery(components.betterAuth.adapter.findOne, {
        model: 'oauthClient',
        where: [{ field: 'clientId', value: clientId }],
      })) as StoredClient | null,
    consent: async (clientId, userId) =>
      (await ctx.runQuery(components.betterAuth.adapter.findOne, {
        model: 'oauthConsent',
        where: [
          { field: 'clientId', value: clientId },
          { field: 'userId', value: userId },
        ],
      })) as StoredConsent | null,
    discordIdOfUser: (userId) => discordIdOfUser(ctx, userId),
    memberByDiscordId: (discordId) => identityStore(ctx).getMemberByDiscordId(GUILD_ID, discordId),
    now: () => Date.now(),
  });

export const caller = internalQuery({
  args: { token: v.optional(v.string()) },
  handler: (ctx, { token }): Promise<McpCallerResult> => resolve(ctx, token),
});

// A warm isolate can reuse command metadata. MCP visibility depends only on tier
// (the surface is always mcp), never on the token or the member's identity.
// Keep JSON Schema keys such as $schema out of Convex's reserved field namespace.
let discoveryRegistry: ReturnType<typeof registry> | undefined;
const toolsByTier = new Map<Tier, string>();

function manifestJson(caller: Caller): string {
  const cached = toolsByTier.get(caller.tier);
  if (cached !== undefined) return cached;
  discoveryRegistry ??= registry();
  const json = JSON.stringify(toManifest(discoveryRegistry.visibleTo(caller)).commands);
  toolsByTier.set(caller.tier, json);
  return json;
}

/** The tools a token's member may use: their visible commands, as manifest entries. */
export const tools = internalQuery({
  args: { token: v.string() },
  handler: async (ctx, { token }): Promise<McpTools<string>> =>
    toolsFor(await resolve(ctx, token), manifestJson),
});

/** Consume one call from the caller's rolling window, or return RATE_LIMITED (#175). */
async function enforceRateLimit(
  ctx: MutationCtx,
  caller: { guildId: string; memberId?: string; discordId?: string },
) {
  const subject = rateLimitSubject(caller);
  const existing = await ctx.db
    .query('mcpRateLimits')
    .withIndex('by_guild_subject', (q) => q.eq('guildId', caller.guildId).eq('subject', subject))
    .unique();
  const check = checkMcpRateLimit(
    existing ? { windowStart: existing.windowStart, count: existing.count } : null,
    Date.now(),
  );
  if (!check.allowed) return check.result;
  if (existing) {
    await ctx.db.patch(existing._id, check.next);
  } else {
    await ctx.db.insert('mcpRateLimits', { guildId: caller.guildId, subject, ...check.next });
  }
  return null;
}

/**
 * One command as the token's member. The token and per-member rate limit are checked in the same
 * transaction that runs the command, so a revoked token or over-limit caller can't slip through.
 */
export const call = internalMutation({
  args: {
    token: v.string(),
    name: v.string(),
    input: v.any(),
    confirmToken: v.optional(v.string()),
  },
  handler: async (ctx, { token, name, input, confirmToken }): Promise<McpCall> =>
    callFor(
      await resolve(ctx, token),
      { name, input, ...(confirmToken ? { confirmToken } : {}) },
      (c, r) => runCommandAs(ctx, c, r.name, r.input, r.confirmToken),
      (c) => enforceRateLimit(ctx, c),
    ),
});
