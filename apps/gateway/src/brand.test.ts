// Guild identity from config (second-guild plan A3): the registered command, the endpoint's
// routing and replies, and /mcp's metadata use the deployment's names; Vintage's by default.
import {
  InteractionType,
  SIGNATURE_HEADER,
  signedMessage,
  TIMESTAMP_HEADER,
} from '@vintage/discord-kit';
import { brandFromEnv } from '@vintage/guild-kit';
import { beforeAll, describe, expect, it } from 'vitest';
import { RANDOM_COMMAND, type slashCommandFor, slashCommandsFor } from './commands';
import { createInteractionHandler } from './interactions';
import { protectedResourceMetadata } from './mcp-metadata';

const MWM = brandFromEnv({
  VINTAGE_GUILD_NAME: 'Mistakes Were Made',
  VINTAGE_BOT_NAME: 'Patch',
  VINTAGE_SLASH_COMMAND: 'mwm',
});

const toHex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const NOW = new Date('2026-12-09T19:30:00Z');
let publicKey: string;
let privateKey: CryptoKey;

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  publicKey = toHex(await crypto.subtle.exportKey('raw', pair.publicKey));
  privateKey = pair.privateKey;
});

async function command(name: string, sub: string) {
  const body = JSON.stringify({
    id: 'i1',
    application_id: 'app1',
    token: 'tok',
    type: InteractionType.APPLICATION_COMMAND,
    data: { name, options: [{ name: sub, type: 1 }] },
  });
  const timestamp = String(Math.floor(NOW.getTime() / 1000));
  const signature = toHex(
    await crypto.subtle.sign({ name: 'Ed25519' }, privateKey, signedMessage(timestamp, body)),
  );
  return new Request('https://gateway.test/discord/interactions', {
    method: 'POST',
    headers: { [SIGNATURE_HEADER]: signature, [TIMESTAMP_HEADER]: timestamp },
    body,
  });
}

const description = (cmd: ReturnType<typeof slashCommandFor>, name: string) =>
  cmd.options.find((o) => o.name === name)?.description;

describe('the slash command for a brand', () => {
  it('is Vintage’s /vintage by default', () => {
    expect(RANDOM_COMMAND.name).toBe('vintage');
    expect(RANDOM_COMMAND.description).toBe('Vintage guild tools');
    expect(description(RANDOM_COMMAND, 'ping')).toBe('Check that Random is answering');
    expect(description(RANDOM_COMMAND, 'apply')).toBe('Apply to raid with Vintage');
  });

  it('takes the name and the words from the brand', () => {
    const [mwm] = slashCommandsFor(MWM) as [ReturnType<typeof slashCommandFor>];
    expect(mwm.name).toBe('mwm');
    expect(mwm.description).toBe('Mistakes Were Made guild tools');
    expect(description(mwm, 'ping')).toBe('Check that Patch is answering');
    expect(description(mwm, 'ask')).toBe(
      'Ask Patch about raids, signups, the roster, polls, or recruiting',
    );
    expect(description(mwm, 'recruiting')).toBe('Show who Mistakes Were Made is recruiting');
    // The addon keeps its name (Vintage) in every guild.
    expect(JSON.stringify(mwm)).not.toMatch(/Random|Vintage(?! addon)/);
    // Same subcommands either way: only names and words change.
    expect(mwm.options.map((o) => o.name)).toEqual(RANDOM_COMMAND.options.map((o) => o.name));
  });
});

describe('the endpoint for a brand', () => {
  const mwm = () => createInteractionHandler({ publicKey, now: () => NOW, brand: MWM });

  it('answers the configured command and reports a mismatch on Vintage’s (#504)', async () => {
    const ping = await (await mwm()(await command('mwm', 'ping'))).json();
    expect(ping.data.content).toBe(`pong · <t:${NOW.getTime() / 1000}:F>`);
    const mismatchRes = await mwm()(await command('vintage', 'ping'));
    expect(mismatchRes.status).toBe(200);
    expect(await mismatchRes.json()).toMatchObject({
      type: 4,
      data: {
        content:
          'Patch is misconfigured: the gateway expects `/mwm`, not `/vintage`. Check `VINTAGE_SLASH_COMMAND` in Vercel and Convex, and re-register slash commands if you change it.',
        flags: 64,
      },
    });
  });

  it('names the configured bot in its own replies', async () => {
    const newer = await (await mwm()(await command('mwm', 'nope'))).json();
    expect(newer.data.content).toBe(
      "Patch can't do that yet. It may be mid-update; try again in a few minutes.",
    );
    const vintage = createInteractionHandler({ publicKey, now: () => NOW });
    expect((await (await vintage(await command('vintage', 'nope'))).json()).data.content).toBe(
      "Random can't do that yet. It may be mid-update; try again in a few minutes.",
    );
  });
});

describe('/mcp metadata for a brand', () => {
  it('names the guild', () => {
    expect(protectedResourceMetadata({}, 'https://x/api/auth').resource_name).toBe('Vintage');
    expect(
      protectedResourceMetadata({ VINTAGE_GUILD_NAME: 'Mistakes Were Made' }, 'https://x/api/auth')
        .resource_name,
    ).toBe('Mistakes Were Made');
  });
});
