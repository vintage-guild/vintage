import {
  InteractionType,
  SIGNATURE_HEADER,
  signedMessage,
  TIMESTAMP_HEADER,
} from '@vintage/discord-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { respond } from './vercel';

const toHex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

afterEach(() => vi.unstubAllEnvs());

describe('the Vercel entry', () => {
  it("answers /mcp's sign-in metadata without any Discord settings", async () => {
    vi.stubEnv('DISCORD_PUBLIC_KEY', '');
    vi.stubEnv('VINTAGE_CONVEX_SITE_URL', 'https://dusty-sardine-902.convex.site');
    const res = await respond(
      new Request('https://vintage-gateway.vercel.app/.well-known/oauth-protected-resource/mcp'),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).authorization_servers).toEqual([
      'https://dusty-sardine-902.convex.site/api/auth',
    ]);
  });

  it('still sends everything else to the Discord endpoint', async () => {
    vi.stubEnv('DISCORD_PUBLIC_KEY', '');
    const res = await respond(
      new Request('https://vintage-gateway.vercel.app/discord/interactions', { method: 'POST' }),
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'DISCORD_PUBLIC_KEY is not set' });
  });

  it('picks up changes to VINTAGE_SLASH_COMMAND and VINTAGE_BOT_NAME across requests', async () => {
    const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
      'sign',
      'verify',
    ])) as CryptoKeyPair;
    const publicKey = toHex(await crypto.subtle.exportKey('raw', pair.publicKey));
    const signPing = async (name: string) => {
      const body = JSON.stringify({
        id: 'i1',
        application_id: 'app1',
        token: 'tok',
        type: InteractionType.APPLICATION_COMMAND,
        data: { name, options: [{ name: 'ping', type: 1 }] },
      });
      const timestamp = String(Math.floor(Date.now() / 1000));
      const signature = toHex(
        await crypto.subtle.sign(
          { name: 'Ed25519' },
          pair.privateKey,
          signedMessage(timestamp, body),
        ),
      );
      return new Request('https://vintage-gateway.vercel.app/discord/interactions', {
        method: 'POST',
        headers: { [SIGNATURE_HEADER]: signature, [TIMESTAMP_HEADER]: timestamp },
        body,
      });
    };

    vi.stubEnv('DISCORD_PUBLIC_KEY', publicKey);
    vi.stubEnv('VINTAGE_SLASH_COMMAND', '');
    vi.stubEnv('VINTAGE_BOT_NAME', '');
    expect(await (await respond(await signPing('vintage'))).json()).toMatchObject({
      type: 4,
      data: { content: expect.stringMatching(/^pong · /) },
    });

    vi.stubEnv('VINTAGE_SLASH_COMMAND', 'mwm');
    vi.stubEnv('VINTAGE_BOT_NAME', 'Patch');
    expect(await (await respond(await signPing('mwm'))).json()).toMatchObject({
      type: 4,
      data: { content: expect.stringMatching(/^pong · /) },
    });
    expect(await (await respond(await signPing('vintage'))).json()).toMatchObject({
      type: 4,
      data: {
        content: expect.stringContaining('Patch is misconfigured: the gateway expects `/mwm`'),
        flags: 64,
      },
    });
  });
});
