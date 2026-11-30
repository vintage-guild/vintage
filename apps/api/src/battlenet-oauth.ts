// Battle.net OAuth (wow.profile scope) for the characters page's "Connect Battle.net"
// (armory.plan.md, modules/armory/src/commands/battlenet.ts). A real browser redirect, so unlike
// every other armory fetch it can't run as a scheduled action off a command: the member leaves
// the site, signs in and approves at Blizzard, and Blizzard calls back here directly
// (convex/battlenet.ts registers the route in convex/http.ts).
//
// The authorize request's `state` is a short-lived HMAC ticket binding the member and guild, not
// a server-side session: the callback decodes it to know who to record the result for. It's its
// own secret (VINTAGE_BNET_STATE_SECRET), not guild-kit's confirm-token one (VINTAGE_CONFIRM_SECRET):
// a different purpose (OAuth CSRF across a redirect to a third party, not confirming a
// destructive command), so a change to one never widens the other.
import { BNET_STATE_TTL_MS } from '@vintage/armory/contract';
import { userAuthorizeUrl } from '@vintage/forever-api';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes: ArrayBuffer | Uint8Array): string {
  const array = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (const b of array) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64UrlBytes(text: string): Uint8Array<ArrayBuffer> | undefined {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return undefined;
  const padded = text
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(text.length / 4) * 4, '=');
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return undefined;
  }
}

async function importHmacKey(secret: string, usage: 'sign' | 'verify'): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage],
  );
}

async function hmac(secret: string, payload: string): Promise<string> {
  const key = await importHmacKey(secret, 'sign');
  return toBase64Url(await crypto.subtle.sign('HMAC', key, encoder.encode(payload)));
}

async function verifyHmac(secret: string, payload: string, signature: string): Promise<boolean> {
  const sig = fromBase64UrlBytes(signature);
  if (sig?.length !== 32 || toBase64Url(sig) !== signature) return false;
  const key = await importHmacKey(secret, 'verify');
  return crypto.subtle.verify('HMAC', key, sig, encoder.encode(payload));
}

export interface BattleNetStateClaims {
  memberId: string;
  guildId: string;
}

export async function issueState(
  secret: string,
  claims: BattleNetStateClaims,
  now: number,
): Promise<string> {
  const payload = toBase64Url(
    encoder.encode(JSON.stringify({ ...claims, expiresAt: now + BNET_STATE_TTL_MS })),
  );
  return `${payload}.${await hmac(secret, payload)}`;
}

/** The claims a valid, unexpired state carries, or null (bad signature, malformed, expired). */
export async function verifyState(
  secret: string,
  state: string,
  now: number,
): Promise<BattleNetStateClaims | null> {
  const parts = state.split('.');
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  if (!payload || !signature || !(await verifyHmac(secret, payload, signature))) return null;
  const bytes = fromBase64UrlBytes(payload);
  if (!bytes) return null;
  let claims: Partial<BattleNetStateClaims & { expiresAt: number }>;
  try {
    claims = JSON.parse(decoder.decode(bytes));
  } catch {
    return null;
  }
  if (typeof claims.expiresAt !== 'number' || claims.expiresAt < now) return null;
  if (!claims.memberId || !claims.guildId) return null;
  return { memberId: claims.memberId, guildId: claims.guildId };
}

export const BNET_CALLBACK_PATH = '/armory/battlenet/callback';

export const battleNetRedirectUri = (convexSiteUrl: string) =>
  `${convexSiteUrl.replace(/\/$/, '')}${BNET_CALLBACK_PATH}`;

export interface BattleNetAuthEnv {
  clientId: string;
  stateSecret: string;
  convexSiteUrl: string;
}

type Env = Record<string, string | undefined>;

/** Every Battle.net sign-in setting, or what's missing (a friendly error, never a throw). */
export function battleNetAuthEnv(env: Env): BattleNetAuthEnv | string {
  const clientId = env.BLIZZARD_CLIENT_ID;
  const stateSecret = env.VINTAGE_BNET_STATE_SECRET;
  const convexSiteUrl = env.CONVEX_SITE_URL;
  const missing = [
    !clientId && 'BLIZZARD_CLIENT_ID',
    !stateSecret && 'VINTAGE_BNET_STATE_SECRET',
    !convexSiteUrl && 'CONVEX_SITE_URL',
  ].filter((name): name is string => !!name);
  if (missing.length > 0) {
    return `Battle.net sign-in isn’t configured yet (set ${missing.join(', ')})`;
  }
  return { clientId: clientId!, stateSecret: stateSecret!, convexSiteUrl: convexSiteUrl! };
}

/** Battle.net's sign-in URL for this member, with a fresh signed state. */
export async function buildAuthorizeUrl(
  env: BattleNetAuthEnv,
  claims: BattleNetStateClaims,
  now: number,
): Promise<string> {
  return userAuthorizeUrl({
    clientId: env.clientId,
    redirectUri: battleNetRedirectUri(env.convexSiteUrl),
    state: await issueState(env.stateSecret, claims, now),
  });
}
