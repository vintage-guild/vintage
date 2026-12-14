// Convex POST /gateway/interaction over convex-test (#504): verifies matching default and
// configured slash commands, explicit configuration errors when the forwarded slash command name
// disagrees with Convex's VINTAGE_SLASH_COMMAND, and 404 for genuinely unknown interactions.
import {
  ApplicationCommandOptionType,
  InteractionType,
  SIGNATURE_HEADER,
  signedMessage,
  TIMESTAMP_HEADER,
} from '@vintage/discord-kit';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createConvexBackend } from './harness';

const toHex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

const SECRET = 'convex-gateway-test-secret';
const DISCORD_GUILD = '600000000000000001';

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

const ENV_KEYS = [
  'VINTAGE_GATEWAY_SECRET',
  'DISCORD_PUBLIC_KEY',
  'DISCORD_GUILD_ID',
  'VINTAGE_CONFIRM_SECRET',
  'VINTAGE_GUILD_NAME',
  'VINTAGE_BOT_NAME',
  'VINTAGE_SLASH_COMMAND',
  'VINTAGE_DEFAULT_TIME_ZONE',
] as const;

let saved: Record<string, string | undefined> = {};

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env.VINTAGE_GATEWAY_SECRET = SECRET;
  process.env.DISCORD_PUBLIC_KEY = publicKey;
  process.env.DISCORD_GUILD_ID = DISCORD_GUILD;
  process.env.VINTAGE_CONFIRM_SECRET = 'confirm-test-secret';
  delete process.env.VINTAGE_GUILD_NAME;
  delete process.env.VINTAGE_BOT_NAME;
  delete process.env.VINTAGE_SLASH_COMMAND;
  delete process.env.VINTAGE_DEFAULT_TIME_ZONE;
});

afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

async function signedPost(payload: unknown) {
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = toHex(
    await crypto.subtle.sign({ name: 'Ed25519' }, privateKey, signedMessage(timestamp, body)),
  );
  return {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${SECRET}`,
      [SIGNATURE_HEADER]: signature,
      [TIMESTAMP_HEADER]: timestamp,
    },
    body,
  };
}

const slashHelp = (name: string, guildId = DISCORD_GUILD) => ({
  id: 'i1',
  application_id: 'app1',
  token: 'tok',
  version: 1,
  type: InteractionType.APPLICATION_COMMAND,
  guild_id: guildId,
  member: { user: { id: 'd-user', username: 'user' }, roles: [] },
  data: {
    id: 'c1',
    name,
    options: [{ name: 'help', type: ApplicationCommandOptionType.SUB_COMMAND }],
  },
});

describe('POST /gateway/interaction slash command alignment (#504)', () => {
  it('answers the matching default /vintage command', { timeout: 30_000 }, async () => {
    const t = await createConvexBackend();
    const res = await t.fetch('/gateway/interaction', await signedPost(slashHelp('vintage')));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      type: 4,
      data: {
        flags: 64,
        embeds: [{ title: 'Random help' }],
      },
    });
  });

  it('answers the matching configured /mwm command', { timeout: 30_000 }, async () => {
    process.env.VINTAGE_GUILD_NAME = 'Mistakes Were Made';
    process.env.VINTAGE_BOT_NAME = 'Patch';
    process.env.VINTAGE_SLASH_COMMAND = 'mwm';

    const t = await createConvexBackend();
    const res = await t.fetch('/gateway/interaction', await signedPost(slashHelp('mwm')));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      type: 4,
      data: {
        flags: 64,
        embeds: [{ title: 'Patch help' }],
      },
    });
  });

  it('returns an explicit config error instead of 404 when gateway sends /mwm to unset Convex', {
    timeout: 30_000,
  }, async () => {
    const t = await createConvexBackend();
    const res = await t.fetch('/gateway/interaction', await signedPost(slashHelp('mwm')));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      type: 4,
      data: {
        flags: 64,
        content:
          'Random is misconfigured: Convex expects `/vintage`, not `/mwm`. Check `VINTAGE_SLASH_COMMAND` in Convex and Vercel, and re-register slash commands if you change it.',
      },
    });
  });

  it('returns an explicit config error when gateway sends /vintage to /mwm Convex', {
    timeout: 30_000,
  }, async () => {
    process.env.VINTAGE_GUILD_NAME = 'Mistakes Were Made';
    process.env.VINTAGE_BOT_NAME = 'Patch';
    process.env.VINTAGE_SLASH_COMMAND = 'mwm';

    const t = await createConvexBackend();
    const res = await t.fetch('/gateway/interaction', await signedPost(slashHelp('vintage')));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      type: 4,
      data: {
        flags: 64,
        content:
          'Patch is misconfigured: Convex expects `/mwm`, not `/vintage`. Check `VINTAGE_SLASH_COMMAND` in Convex and Vercel, and re-register slash commands if you change it.',
      },
    });
  });

  it('refuses a mismatched slash command from a foreign guild without leaking config', {
    timeout: 30_000,
  }, async () => {
    const t = await createConvexBackend();
    const res = await t.fetch(
      '/gateway/interaction',
      await signedPost(slashHelp('mwm', '999999999999999999')),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      type: 4,
      data: {
        flags: 64,
        content: 'Random only runs commands in the Vintage guild server.',
      },
    });
  });

  it('returns empty autocomplete choices when a forwarded autocomplete name disagrees', {
    timeout: 30_000,
  }, async () => {
    const t = await createConvexBackend();
    const res = await t.fetch(
      '/gateway/interaction',
      await signedPost({
        id: 'i2',
        application_id: 'app1',
        token: 'tok',
        type: InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE,
        guild_id: DISCORD_GUILD,
        data: {
          name: 'mwm',
          options: [
            {
              name: 'character',
              type: ApplicationCommandOptionType.SUB_COMMAND_GROUP,
              options: [{ name: 'add', type: ApplicationCommandOptionType.SUB_COMMAND }],
            },
          ],
        },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ type: 8, data: { choices: [] } });
  });

  it('keeps 404 for unknown subcommands on the matching command and unknown component clicks', {
    timeout: 30_000,
  }, async () => {
    const t = await createConvexBackend();
    const unknownSub = await t.fetch(
      '/gateway/interaction',
      await signedPost({
        id: 'i3',
        application_id: 'app1',
        token: 'tok',
        type: InteractionType.APPLICATION_COMMAND,
        guild_id: DISCORD_GUILD,
        data: {
          name: 'vintage',
          options: [{ name: 'future', type: ApplicationCommandOptionType.SUB_COMMAND }],
        },
      }),
    );
    expect(unknownSub.status).toBe(404);
    expect(await unknownSub.json()).toEqual({ error: 'not a Vintage interaction' });

    const unknownClick = await t.fetch(
      '/gateway/interaction',
      await signedPost({
        id: 'i4',
        application_id: 'app1',
        token: 'tok',
        type: InteractionType.MESSAGE_COMPONENT,
        guild_id: DISCORD_GUILD,
        data: { custom_id: 'future:btn', component_type: 2 },
      }),
    );
    expect(unknownClick.status).toBe(404);
    expect(await unknownClick.json()).toEqual({ error: 'not a Vintage interaction' });

    const nameless = await t.fetch(
      '/gateway/interaction',
      await signedPost({
        id: 'i5',
        application_id: 'app1',
        token: 'tok',
        type: InteractionType.APPLICATION_COMMAND,
        guild_id: DISCORD_GUILD,
        data: {},
      }),
    );
    expect(nameless.status).toBe(404);
  });
});
