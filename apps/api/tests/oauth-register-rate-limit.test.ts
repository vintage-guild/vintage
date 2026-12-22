// OAuth 2.1 dynamic client registration (`/oauth2/register`) rate limiting (#175).
//
// Proves that Better Auth's registration limit (5 / 60s) is configured for database storage and
// enforced across isolated local Better Auth instances backed by a shared fake store, using a
// controlled clock — and keeps it distinct from the per-member `/mcp` call limit
// (`apps/api/src/mcp-rate-limit.ts`, `mcpRateLimits`, 60 / 60s).
//
// Still requires a hosted Convex check (no production requests are made here):
// 1. Deploy the updated Better Auth schema (`rateLimit` table) to Convex.
// 2. Inspect which client IP header(s) Convex's hosted HTTP ingress delivers to `httpAction`
//    (`x-forwarded-for`, etc.), and whether client-supplied `x-forwarded-for` is stripped,
//    overwritten, appended to, or forwarded verbatim (a verbatim single-IP header would let a
//    caller rotate buckets unless `advanced.ipAddress` is tuned to the trusted edge header).
// 3. Confirm `/sign-in/social` (Better Auth's default 3 / 10s rule) does not collapse all guild
//    members into the `no-trusted-ip` fallback bucket during raid-night sign-in bursts if Convex
//    omits or multi-hops `x-forwarded-for`.

import { crossDomain } from '@convex-dev/better-auth/plugins';
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { getAuthTables } from 'better-auth/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuthOptions } from '../convex/auth';
import { tables as betterAuthTables } from '../convex/betterAuth/schema';
import { checkMcpRateLimit, DEFAULT_MCP_RATE_LIMIT, rateLimitSubject } from '../src/mcp-rate-limit';
import {
  OAUTH_REGISTER_RATE_LIMIT,
  oauthBeforeHook,
  oauthPlugins,
  oauthServerOptions,
} from '../src/oauth-server';

const SITE = 'https://site.test';
const AUTH = 'https://auth.test';
const BASE = `${AUTH}/api/auth`;
const MCP = 'https://gateway.test/mcp';
const ENV = { SITE_URL: SITE, VINTAGE_MCP_URL: MCP, CONVEX_SITE_URL: AUTH };
const T0 = 1_800_000_000_000;

interface SharedFakeStore {
  user: Record<string, unknown>[];
  session: Record<string, unknown>[];
  account: Record<string, unknown>[];
  verification: Record<string, unknown>[];
  oauthClient: Record<string, unknown>[];
  oauthResource: Record<string, unknown>[];
  oauthClientResource: Record<string, unknown>[];
  oauthAccessToken: Record<string, unknown>[];
  oauthRefreshToken: Record<string, unknown>[];
  oauthConsent: Record<string, unknown>[];
  oauthClientAssertion: Record<string, unknown>[];
  rateLimit: Record<string, unknown>[];
  [key: string]: Record<string, unknown>[];
}

function createSharedStore(): SharedFakeStore {
  return {
    user: [],
    session: [],
    account: [],
    verification: [],
    oauthClient: [],
    oauthResource: [],
    oauthClientResource: [],
    oauthAccessToken: [],
    oauthRefreshToken: [],
    oauthConsent: [],
    oauthClientAssertion: [],
    rateLimit: [],
  };
}

/**
 * Build one isolated local Better Auth instance over `store` using the same OAuth plugins, guards,
 * and `rateLimit` configuration that `convex/auth.ts` builds for Convex.
 */
function makeLocalAuthInstance(store: SharedFakeStore) {
  const options = oauthServerOptions(ENV);
  // biome-ignore lint/suspicious/noExplicitAny: options-only inspection needs no Convex ctx.
  const convexOpts = createAuthOptions({} as any);
  return betterAuth({
    baseURL: AUTH,
    secret: 'test-secret-test-secret-test-secret-32',
    trustedOrigins: options.siteOrigins,
    database: memoryAdapter(store),
    rateLimit: convexOpts.rateLimit,
    hooks: { before: oauthBeforeHook(options) },
    plugins: [...oauthPlugins(options), crossDomain({ siteUrl: SITE })],
  });
}

function registerClient(
  auth: { handler: (request: Request) => Promise<Response> },
  name: string,
  forwardedFor?: string,
) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (forwardedFor !== undefined) headers['x-forwarded-for'] = forwardedFor;
  return auth.handler(
    new Request(`${BASE}/oauth2/register`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        client_name: name,
        redirect_uris: ['http://127.0.0.1:33418/callback'],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      }),
    }),
  );
}

describe('OAuth /oauth2/register rate limit (#175)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('enables database-backed rate limiting in convex/auth.ts and registers the rateLimit table', () => {
    // biome-ignore lint/suspicious/noExplicitAny: options-only inspection needs no Convex ctx.
    const opts = createAuthOptions({} as any);
    expect(opts.rateLimit).toMatchObject({
      enabled: true,
      storage: 'database',
      customRules: {
        '/convex/jwks': false,
      },
    });

    const tables = getAuthTables(opts);
    expect(tables).toHaveProperty('rateLimit');
    expect(betterAuthTables).toHaveProperty('rateLimit');

    const oauthPlugin = opts.plugins?.find((p) => p.id === 'oauth-provider');
    const registerRule =
      oauthPlugin && 'rateLimit' in oauthPlugin
        ? oauthPlugin.rateLimit?.find((rule) => rule.pathMatcher('/oauth2/register'))
        : undefined;
    expect(registerRule).toMatchObject(OAUTH_REGISTER_RATE_LIMIT);
  });

  it('enforces the 5 / 60s registration cap across isolated local instances sharing one store', async () => {
    const store = createSharedStore();
    const instanceA = makeLocalAuthInstance(store);
    const instanceB = makeLocalAuthInstance(store);
    const ip = '203.0.113.10';

    // Alternate 5 registrations across two separate local app instances.
    for (let i = 0; i < 5; i++) {
      vi.setSystemTime(T0 + i * 1_000);
      const target = i % 2 === 0 ? instanceA : instanceB;
      const res = await registerClient(target, `Client ${i + 1}`, ip);
      expect(res.status, `registration ${i + 1}`).toBe(201);
    }
    expect(store.oauthClient).toHaveLength(5);
    expect(store.rateLimit).toEqual([
      expect.objectContaining({
        key: `${ip}|/oauth2/register`,
        count: 5,
        lastRequest: T0 + 4_000,
      }),
    ]);

    // 6th registration on instanceB is rejected with 429 and creates no new oauthClient row.
    vi.setSystemTime(T0 + 5_000);
    const sixth = await registerClient(instanceB, 'Client 6', ip);
    expect(sixth.status).toBe(429);
    expect(sixth.headers.get('x-retry-after')).toBe('59');
    expect(store.oauthClient).toHaveLength(5);

    // 1ms before the 60s window expires (measured from the last allowed request at T0 + 4s).
    vi.setSystemTime(T0 + 63_999);
    const stillBlocked = await registerClient(instanceA, 'Client 7', ip);
    expect(stillBlocked.status).toBe(429);
    expect(stillBlocked.headers.get('x-retry-after')).toBe('1');
    expect(store.oauthClient).toHaveLength(5);

    // Once the window elapses (T0 + 64s), a brand-new instance can register again.
    vi.setSystemTime(T0 + 64_000);
    const instanceC = makeLocalAuthInstance(store);
    const afterWindow = await registerClient(instanceC, 'Client After Window', ip);
    expect(afterWindow.status).toBe(201);
    expect(store.oauthClient).toHaveLength(6);
    expect(store.rateLimit).toEqual([
      expect.objectContaining({
        key: `${ip}|/oauth2/register`,
        count: 1,
        lastRequest: T0 + 64_000,
      }),
    ]);
  });

  it('reads and writes the shared store across isolate boundaries (unlike default memory storage)', async () => {
    // Seed a rate-limit row written by a simulated separate isolate for an IP that has never
    // sent a request to this process (so Better Auth's module-scoped memory Map cannot contain it).
    const remoteIp = '203.0.113.25';
    const seededRow = {
      id: 'rl-from-remote-isolate',
      key: `${remoteIp}|/oauth2/register`,
      count: 5,
      lastRequest: T0,
    };

    // Production config (`storage: 'database'`) enforces the seeded counter immediately.
    const dbStore = createSharedStore();
    dbStore.rateLimit.push({ ...seededRow });
    const dbInstance = makeLocalAuthInstance(dbStore);
    vi.setSystemTime(T0 + 1_000);
    const blocked = await registerClient(dbInstance, 'Cross-Isolate Client', remoteIp);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('x-retry-after')).toBe('59');
    expect(dbStore.oauthClient).toHaveLength(0);

    // Control: Better Auth's default `storage: 'memory'` (even with `enabled: true`) ignores the
    // shared store and lets the registration through, proving the check cannot pass via memory.
    const memoryStore = createSharedStore();
    memoryStore.rateLimit.push({ ...seededRow });
    const options = oauthServerOptions(ENV);
    const memoryInstance = betterAuth({
      baseURL: AUTH,
      secret: 'test-secret-test-secret-test-secret-32',
      trustedOrigins: options.siteOrigins,
      database: memoryAdapter(memoryStore),
      rateLimit: { enabled: true, storage: 'memory' },
      hooks: { before: oauthBeforeHook(options) },
      plugins: [...oauthPlugins(options), crossDomain({ siteUrl: SITE })],
    });
    const memoryRes = await registerClient(memoryInstance, 'Memory-Bypass Client', remoteIp);
    expect(memoryRes.status).toBe(201);
    expect(memoryStore.oauthClient).toHaveLength(1);

    // Once the 60s window from the remote isolate's last request elapses, dbInstance allows again.
    vi.setSystemTime(T0 + 60_000);
    const recovered = await registerClient(dbInstance, 'Recovered Client', remoteIp);
    expect(recovered.status).toBe(201);
    expect(dbStore.oauthClient).toHaveLength(1);
    expect(dbStore.rateLimit).toEqual([
      expect.objectContaining({
        key: `${remoteIp}|/oauth2/register`,
        count: 1,
        lastRequest: T0 + 60_000,
      }),
    ]);
  });

  it('isolates distinct single IPs and collapses spoofed multi-hop x-forwarded-for chains', async () => {
    const store = createSharedStore();
    const instanceA = makeLocalAuthInstance(store);
    const instanceB = makeLocalAuthInstance(store);

    for (let i = 0; i < 5; i++) {
      expect((await registerClient(instanceA, `IP1-${i}`, '203.0.113.30')).status).toBe(201);
    }
    expect((await registerClient(instanceB, 'IP1-blocked', '203.0.113.30')).status).toBe(429);

    // Another single client IP has its own bucket.
    expect((await registerClient(instanceB, 'IP2-ok', '203.0.113.31')).status).toBe(201);

    // Multi-hop chains (e.g., attacker rotating a spoofed left-most IP ahead of a proxy that
    // appends the real IP) are not trusted as distinct IPs and collapse into the fallback bucket
    // (`127.0.0.1|/oauth2/register` under `NODE_ENV=test`; `no-trusted-ip|/oauth2/register` when
    // `NODE_ENV` is unset). Vary the rightmost hop on the 6th call too so this cannot pass by
    // accidentally keying on the rightmost IP.
    for (let i = 0; i < 5; i++) {
      const spoofedChain = `198.51.100.${i + 1}, 203.0.113.50`;
      expect((await registerClient(instanceA, `Chain-${i}`, spoofedChain)).status).toBe(201);
    }
    const sixthChain = await registerClient(
      instanceB,
      'Chain-blocked',
      '198.51.100.99, 203.0.113.51',
    );
    expect(sixthChain.status).toBe(429);
    expect(store.rateLimit).toContainEqual(
      expect.objectContaining({
        key: '127.0.0.1|/oauth2/register',
        count: 5,
      }),
    );
  });

  it('remains distinct from the per-member /mcp call rate limit (mcpRateLimits)', async () => {
    const store = createSharedStore();
    const auth = makeLocalAuthInstance(store);
    const ip = '203.0.113.40';

    // Exhaust the unauthenticated /oauth2/register limit (5 / 60s, HTTP 429).
    for (let i = 0; i < 5; i++) {
      expect((await registerClient(auth, `Reg-${i}`, ip)).status).toBe(201);
    }
    expect((await registerClient(auth, 'Reg-blocked', ip)).status).toBe(429);

    // The authenticated per-member /mcp call limit uses its own config (60 / 60s), key space
    // (`member:<id>`), and AFD `RATE_LIMITED` result shape, completely unaffected by registration.
    const subject = rateLimitSubject({ memberId: 'm-raider-1', discordId: 'd-raider-1' });
    expect(subject).toBe('member:m-raider-1');
    expect(DEFAULT_MCP_RATE_LIMIT).toEqual({ maxCalls: 60, windowMs: 60_000 });

    let mcpBucket: { windowStart: number; count: number } | null = null;
    for (let i = 0; i < DEFAULT_MCP_RATE_LIMIT.maxCalls; i++) {
      const check = checkMcpRateLimit(mcpBucket, T0 + i * 100);
      expect(check.allowed).toBe(true);
      if (check.allowed) mcpBucket = check.next;
    }
    const overMcpLimit = checkMcpRateLimit(mcpBucket, T0 + 6_000);
    expect(overMcpLimit.allowed).toBe(false);
    if (!overMcpLimit.allowed) {
      expect(overMcpLimit.result).toMatchObject({
        success: false,
        error: { code: 'RATE_LIMITED', retryable: true },
      });
    }

    // Conversely, exhausting a member's /mcp call limit does not throttle /oauth2/register for
    // another IP (separate store, separate window, separate HTTP status vs AFD CommandResult).
    expect((await registerClient(auth, 'Other-IP-Reg', '203.0.113.41')).status).toBe(201);
  });
});
