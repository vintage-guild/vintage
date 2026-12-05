// The signed OAuth `state` ties a Battle.net callback back to the member who started it
// (src/battlenet-oauth.ts), without a server-side session.
import { describe, expect, it } from 'vitest';
import {
  battleNetAuthEnv,
  battleNetRedirectUri,
  buildAuthorizeUrl,
  issueState,
  verifyState,
} from '../src/battlenet-oauth';

const SECRET = 'a-long-random-secret';
const NOW = Date.UTC(2026, 10, 30, 12);
const TEN_MIN = 10 * 60 * 1000;

describe('issueState / verifyState', () => {
  it('round-trips the member and guild it was issued for', async () => {
    const state = await issueState(SECRET, { memberId: 'm-1', guildId: 'g-1' }, NOW);
    expect(await verifyState(SECRET, state, NOW)).toEqual({ memberId: 'm-1', guildId: 'g-1' });
  });

  it('expires after the TTL', async () => {
    const state = await issueState(SECRET, { memberId: 'm-1', guildId: 'g-1' }, NOW);
    expect(await verifyState(SECRET, state, NOW + TEN_MIN - 1)).not.toBeNull();
    expect(await verifyState(SECRET, state, NOW + TEN_MIN + 1)).toBeNull();
  });

  it('rejects a state signed with another secret', async () => {
    const state = await issueState(SECRET, { memberId: 'm-1', guildId: 'g-1' }, NOW);
    expect(await verifyState('another-secret', state, NOW)).toBeNull();
  });

  it('rejects a tampered payload', async () => {
    const state = await issueState(SECRET, { memberId: 'm-1', guildId: 'g-1' }, NOW);
    const [payload, signature] = state.split('.');
    const tampered = await issueState(SECRET, { memberId: 'm-2', guildId: 'g-1' }, NOW);
    const [otherPayload] = tampered.split('.');
    expect(await verifyState(SECRET, `${otherPayload}.${signature}`, NOW)).toBeNull();
    expect(payload).not.toBe(otherPayload);
  });

  it('rejects garbage', async () => {
    expect(await verifyState(SECRET, 'not-a-state', NOW)).toBeNull();
    expect(await verifyState(SECRET, '', NOW)).toBeNull();
  });
});

describe('battleNetAuthEnv', () => {
  const CONFIGURED = {
    BLIZZARD_CLIENT_ID: 'client-1',
    VINTAGE_BNET_STATE_SECRET: SECRET,
    CONVEX_SITE_URL: 'https://dusty-sardine-902.convex.site',
  };

  it('returns the settings when everything is configured', () => {
    expect(battleNetAuthEnv(CONFIGURED)).toEqual({
      clientId: 'client-1',
      stateSecret: SECRET,
      convexSiteUrl: 'https://dusty-sardine-902.convex.site',
    });
  });

  it('names every missing setting instead of throwing', () => {
    expect(battleNetAuthEnv({})).toBe(
      'Battle.net sign-in isn’t configured yet (set BLIZZARD_CLIENT_ID, VINTAGE_BNET_STATE_SECRET, CONVEX_SITE_URL)',
    );
    expect(battleNetAuthEnv({ ...CONFIGURED, BLIZZARD_CLIENT_ID: undefined })).toContain(
      'BLIZZARD_CLIENT_ID',
    );
  });
});

describe('battleNetRedirectUri / buildAuthorizeUrl', () => {
  it('points the callback at this deployment’s own site URL', () => {
    expect(battleNetRedirectUri('https://dusty-sardine-902.convex.site/')).toBe(
      'https://dusty-sardine-902.convex.site/armory/battlenet/callback',
    );
  });

  it('builds a sign-in URL whose state verifies back to the same claims', async () => {
    const env = {
      clientId: 'client-1',
      stateSecret: SECRET,
      convexSiteUrl: 'https://dusty-sardine-902.convex.site',
    };
    const url = new URL(await buildAuthorizeUrl(env, { memberId: 'm-1', guildId: 'g-1' }, NOW));
    expect(url.origin + url.pathname).toBe('https://oauth.battle.net/authorize');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://dusty-sardine-902.convex.site/armory/battlenet/callback',
    );
    const state = url.searchParams.get('state')!;
    expect(await verifyState(SECRET, state, NOW)).toEqual({ memberId: 'm-1', guildId: 'g-1' });
  });
});
