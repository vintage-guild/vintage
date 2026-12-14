import {
  InteractionType,
  SIGNATURE_HEADER,
  signedMessage,
  TIMESTAMP_HEADER,
  verifyInteraction,
} from '@vintage/discord-kit';
import { beforeAll, describe, expect, it } from 'vitest';
import { createInteractionHandler } from './interactions';

const toHex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

const NOW = new Date('2026-11-04T19:30:00Z');
const ENDPOINT = 'https://gateway.test/api/discord/interactions';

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

async function signedRequest(payload: unknown, opts: { tamper?: boolean; rawBody?: string } = {}) {
  const body = opts.rawBody ?? JSON.stringify(payload);
  const timestamp = String(Math.floor(NOW.getTime() / 1000));
  const signature = toHex(
    await crypto.subtle.sign({ name: 'Ed25519' }, privateKey, signedMessage(timestamp, body)),
  );
  return new Request(ENDPOINT, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      [SIGNATURE_HEADER]: signature,
      [TIMESTAMP_HEADER]: timestamp,
    },
    // Tampering: send different bytes than were signed (still valid JSON).
    body: opts.tamper ? `${body} ` : body,
  });
}

const handler = () => createInteractionHandler({ publicKey, now: () => NOW });
const base = { id: 'i1', application_id: 'app1', token: 'tok' };

describe('interactions endpoint', () => {
  it('answers PING with PONG', async () => {
    const res = await handler()(await signedRequest({ ...base, type: InteractionType.PING }));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(await res.json()).toEqual({ type: 1 });
  });

  it('rejects a bad signature with 401', async () => {
    const res = await handler()(
      await signedRequest({ ...base, type: InteractionType.PING }, { tamper: true }),
    );
    expect(res.status).toBe(401);
  });

  it('rejects a correctly signed request replayed after the 5-minute window with 401', async () => {
    const request = await signedRequest({ ...base, type: InteractionType.PING });
    const later = new Date(NOW.getTime() + 6 * 60 * 1000);
    const res = await createInteractionHandler({ publicKey, now: () => later })(request);
    expect(res.status).toBe(401);
  });

  it('rejects missing signature headers with 401', async () => {
    const res = await handler()(new Request(ENDPOINT, { method: 'POST', body: '{"type":1}' }));
    expect(res.status).toBe(401);
  });

  it('answers /vintage ping with an immediate reply and a timestamp', async () => {
    const res = await handler()(
      await signedRequest({
        ...base,
        type: InteractionType.APPLICATION_COMMAND,
        data: { name: 'vintage', options: [{ name: 'ping', type: 1 }] },
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.type).toBe(4);
    expect(body.data.content).toBe(`pong · <t:${NOW.getTime() / 1000}:F>`);
    expect(body.data.flags).toBe(64);
  });

  it('tells the member privately when a /vintage subcommand is newer than this gateway', async () => {
    const newer = await signedRequest({
      ...base,
      type: InteractionType.APPLICATION_COMMAND,
      data: { name: 'vintage', options: [{ name: 'nope', type: 1 }] },
    });
    const res = await handler()(newer);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      type: 4,
      data: { content: expect.stringContaining("can't do that yet"), flags: 64 },
    });
  });

  it('answers a mismatched slash command name with a private configuration error without forwarding (#504)', async () => {
    const forwarded: unknown[] = [];
    const fakeFetch = (async () => {
      forwarded.push(1);
      return new Response('{}');
    }) as typeof fetch;
    const handle = createInteractionHandler({
      publicKey,
      now: () => NOW,
      convex: { siteUrl: 'https://x.convex.site', secret: 's', fetch: fakeFetch },
    });
    for (const received of ['mwm', 'random']) {
      const req = await signedRequest({
        ...base,
        type: InteractionType.APPLICATION_COMMAND,
        data: { name: received, options: [{ name: 'ping', type: 1 }] },
      });
      const res = await handle(req);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        type: 4,
        data: {
          content: expect.stringMatching(
            new RegExp(`gateway expects \`/vintage\`, not \`/${received}\`.*VINTAGE_SLASH_COMMAND`),
          ),
          flags: 64,
        },
      });
    }
    expect(forwarded).toEqual([]);
  });

  it('answers mismatched slash autocomplete with no suggestions without forwarding (#504)', async () => {
    const forwarded: unknown[] = [];
    const fakeFetch = (async () => {
      forwarded.push(1);
      return new Response('{}');
    }) as typeof fetch;
    const handle = createInteractionHandler({
      publicKey,
      now: () => NOW,
      convex: { siteUrl: 'https://x.convex.site', secret: 's', fetch: fakeFetch },
    });
    const req = await signedRequest({
      ...base,
      type: InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE,
      data: {
        name: 'mwm',
        options: [{ name: 'character', type: 2, options: [{ name: 'add', type: 1 }] }],
      },
    });
    const res = await handle(req);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ type: 8, data: { choices: [] } });
    expect(forwarded).toEqual([]);
  });

  it('returns 400 for unknown or malformed interactions (distinct from a command name mismatch)', async () => {
    for (const payload of [
      { ...base, type: 99 },
      { ...base, type: InteractionType.APPLICATION_COMMAND },
      { ...base, type: InteractionType.APPLICATION_COMMAND, data: { name: '   ' } },
      {
        ...base,
        type: InteractionType.APPLICATION_COMMAND,
        data: { name: 'Inspect user', type: 2 },
      },
      { ...base, type: InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE },
    ]) {
      const res = await handler()(await signedRequest(payload));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'unknown interaction' });
    }
    const badJson = await handler()(await signedRequest(null, { rawBody: '{not-json' }));
    expect(badJson.status).toBe(400);
  });

  it('returns 405 for non-POST and 500 for a malformed public key', async () => {
    expect((await handler()(new Request(ENDPOINT))).status).toBe(405);
    const broken = createInteractionHandler({ publicKey: 'not-a-key' });
    expect((await broken(await signedRequest({ ...base, type: 1 }))).status).toBe(500);
  });

  describe('signup buttons and modals', () => {
    const click = {
      ...base,
      type: InteractionType.MESSAGE_COMPONENT,
      guild_id: 'g1',
      data: { custom_id: 'signup:raid1:accepted', component_type: 2 },
    };
    const convexReply = { type: 4, data: { content: 'Aeryn: accepted', flags: 64 } };

    it('forwards to the Convex route with the shared secret, signature headers, and exact raw body (#263)', async () => {
      const calls: { url: string; init: RequestInit }[] = [];
      const fakeFetch = (async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return new Response(JSON.stringify(convexReply), { status: 200 });
      }) as typeof fetch;
      const handle = createInteractionHandler({
        publicKey,
        now: () => NOW,
        convex: { siteUrl: 'https://vintage.convex.site/', secret: 's3cret', fetch: fakeFetch },
      });
      // Non-canonical whitespace: re-serializing with JSON.stringify would invalidate the signature.
      const rawBody = `${JSON.stringify(click, null, 2)}\n`;
      const incoming = await signedRequest(click, { rawBody });
      const expectedSig = incoming.headers.get(SIGNATURE_HEADER);
      const expectedTs = incoming.headers.get(TIMESTAMP_HEADER);

      const res = await handle(incoming);
      expect(await res.json()).toEqual(convexReply);
      expect(calls[0]!.url).toBe('https://vintage.convex.site/gateway/interaction');
      const headers = calls[0]!.init.headers as Record<string, string>;
      expect(headers.authorization).toBe('Bearer s3cret');
      expect(headers[SIGNATURE_HEADER]).toBe(expectedSig);
      expect(headers[TIMESTAMP_HEADER]).toBe(expectedTs);
      expect(calls[0]!.init.body).toBe(rawBody);
      expect(
        await verifyInteraction(
          publicKey,
          {
            signature: headers[SIGNATURE_HEADER],
            timestamp: headers[TIMESTAMP_HEADER],
            body: calls[0]!.init.body as string,
          },
          { now: () => NOW },
        ),
      ).toBe(true);
    });

    it('answers privately when Convex is down or not configured', async () => {
      const down = (async () => new Response('boom', { status: 500 })) as typeof fetch;
      const handle = createInteractionHandler({
        publicKey,
        now: () => NOW,
        convex: { siteUrl: 'https://x.convex.site', secret: 's', fetch: down },
      });
      expect(await (await handle(await signedRequest(click))).json()).toMatchObject({
        type: 4,
        data: { flags: 64, content: expect.stringMatching(/could not reach/) },
      });
      expect(await (await handler()(await signedRequest(click))).json()).toMatchObject({
        data: { content: expect.stringMatching(/not set up/) },
      });
    });

    it('tells the member privately when Convex does not know the interaction yet', async () => {
      const notOurs = (async () => new Response('{}', { status: 404 })) as typeof fetch;
      const handle = createInteractionHandler({
        publicKey,
        now: () => NOW,
        convex: { siteUrl: 'https://x.convex.site', secret: 's', fetch: notOurs },
      });
      const res = await handle(await signedRequest(click));
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        data: { content: expect.stringContaining("can't do that yet"), flags: 64 },
      });
    });
  });

  describe('/vintage poll', () => {
    const pollCreate = {
      ...base,
      type: InteractionType.APPLICATION_COMMAND,
      guild_id: 'g1',
      data: {
        name: 'vintage',
        options: [
          {
            name: 'poll',
            type: 2,
            options: [
              {
                name: 'create',
                type: 1,
                options: [
                  { name: 'question', type: 3, value: 'Which night?' },
                  { name: 'options', type: 3, value: 'Tue; Thu' },
                ],
              },
            ],
          },
        ],
      },
    };

    it('forwards the poll group to Convex and returns its reply', async () => {
      const bodies: unknown[] = [];
      const fakeFetch = (async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(init.body as string));
        return new Response(JSON.stringify({ type: 4, data: { content: 'posted', flags: 64 } }));
      }) as typeof fetch;
      const handle = createInteractionHandler({
        publicKey,
        now: () => NOW,
        convex: { siteUrl: 'https://x.convex.site', secret: 's', fetch: fakeFetch },
      });
      const res = await handle(await signedRequest(pollCreate));
      expect(await res.json()).toMatchObject({ data: { content: 'posted' } });
      expect(bodies).toEqual([pollCreate]);
    });

    it('answers a stale /vintage raid privately instead of forwarding it (#151 renamed it)', async () => {
      const bodies: unknown[] = [];
      const fakeFetch = (async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(init.body as string));
        return new Response('{}');
      }) as typeof fetch;
      const handle = createInteractionHandler({
        publicKey,
        now: () => NOW,
        convex: { siteUrl: 'https://x.convex.site', secret: 's', fetch: fakeFetch },
      });
      const stale = {
        ...pollCreate,
        data: {
          name: 'vintage',
          options: [{ name: 'raid', type: 2, options: [{ name: 'create', type: 1 }] }],
        },
      };
      expect(await (await handle(await signedRequest(stale))).json()).toMatchObject({
        data: { content: expect.stringContaining("can't do that yet"), flags: 64 },
      });
      expect(bodies).toEqual([]);
    });

    it('forwards the event group to Convex', async () => {
      const raidCreate = {
        ...pollCreate,
        data: {
          name: 'vintage',
          options: [
            {
              name: 'event',
              type: 2,
              options: [
                {
                  name: 'create',
                  type: 1,
                  options: [{ name: 'start', type: 3, value: '2026-11-10 20:00' }],
                },
              ],
            },
          ],
        },
      };
      const bodies: unknown[] = [];
      const fakeFetch = (async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(init.body as string));
        return new Response(JSON.stringify({ type: 4, data: { content: 'made', flags: 64 } }));
      }) as typeof fetch;
      const handle = createInteractionHandler({
        publicKey,
        now: () => NOW,
        convex: { siteUrl: 'https://x.convex.site', secret: 's', fetch: fakeFetch },
      });
      const res = await handle(await signedRequest(raidCreate));
      expect(await res.json()).toMatchObject({ data: { content: 'made' } });
      expect(bodies).toEqual([raidCreate]);
    });

    it('forwards /vintage help to Convex, so the page fits the reader’s rank', async () => {
      const help = {
        ...base,
        type: InteractionType.APPLICATION_COMMAND,
        guild_id: 'g1',
        data: {
          name: 'vintage',
          options: [
            { name: 'help', type: 1, options: [{ name: 'topic', type: 3, value: 'polls' }] },
          ],
        },
      };
      const bodies: unknown[] = [];
      const fakeFetch = (async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(init.body as string));
        return new Response(JSON.stringify({ type: 4, data: { content: 'help', flags: 64 } }));
      }) as typeof fetch;
      const handle = createInteractionHandler({
        publicKey,
        now: () => NOW,
        convex: { siteUrl: 'https://x.convex.site', secret: 's', fetch: fakeFetch },
      });
      const res = await handle(await signedRequest(help));
      expect(await res.json()).toMatchObject({ data: { content: 'help' } });
      expect(bodies).toEqual([help]);
    });

    it('forwards /vintage ask to Convex and returns its deferred reply', async () => {
      const ask = {
        ...base,
        type: InteractionType.APPLICATION_COMMAND,
        guild_id: 'g1',
        data: {
          name: 'vintage',
          options: [
            {
              name: 'ask',
              type: 1,
              options: [{ name: 'question', type: 3, value: 'When is the next raid?' }],
            },
          ],
        },
      };
      const bodies: unknown[] = [];
      const fakeFetch = (async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(init.body as string));
        return new Response(JSON.stringify({ type: 5, data: { flags: 64 } }));
      }) as typeof fetch;
      const handle = createInteractionHandler({
        publicKey,
        now: () => NOW,
        convex: { siteUrl: 'https://x.convex.site', secret: 's', fetch: fakeFetch },
      });
      const res = await handle(await signedRequest(ask));
      expect(await res.json()).toEqual({ type: 5, data: { flags: 64 } });
      expect(bodies).toEqual([ask]);
    });

    it('keeps /vintage ping local', async () => {
      const calls: unknown[] = [];
      const fakeFetch = (async () => {
        calls.push(1);
        return new Response('{}');
      }) as typeof fetch;
      const ping = {
        ...base,
        type: InteractionType.APPLICATION_COMMAND,
        data: { name: 'vintage', options: [{ name: 'ping', type: 1 }] },
      };
      const handle = createInteractionHandler({
        publicKey,
        now: () => NOW,
        convex: { siteUrl: 'https://x.convex.site', secret: 's', fetch: fakeFetch },
      });
      await handle(await signedRequest(ping));
      expect(calls).toEqual([]);
    });
  });

  describe('/vintage character and its autocomplete (#149)', () => {
    const typing = (group = 'character') => ({
      ...base,
      type: InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE,
      guild_id: 'g1',
      data: {
        name: 'vintage',
        options: [
          {
            name: group,
            type: 2,
            options: [
              {
                name: 'add',
                type: 1,
                options: [
                  { name: 'class', type: 3, value: 'druid' },
                  { name: 'spec', type: 3, value: 'fe', focused: true },
                ],
              },
            ],
          },
        ],
      },
    });
    const suggestions = { type: 8, data: { choices: [{ name: 'Feral', value: 'feral' }] } };
    const withFetch = (fakeFetch: typeof fetch, autocompleteTimeoutMs?: number) =>
      createInteractionHandler({
        publicKey,
        now: () => NOW,
        convex: { siteUrl: 'https://x.convex.site', secret: 's', fetch: fakeFetch },
        ...(autocompleteTimeoutMs ? { autocompleteTimeoutMs } : {}),
      });

    it('forwards the character group and its autocomplete with signature headers and raw body', async () => {
      const calls: { body: string; headers: Record<string, string> }[] = [];
      const fakeFetch = (async (_url: string, init: RequestInit) => {
        calls.push({
          body: init.body as string,
          headers: init.headers as Record<string, string>,
        });
        return new Response(JSON.stringify(suggestions));
      }) as typeof fetch;
      const rawTyping = `${JSON.stringify(typing(), null, 2)} `;
      const res = await withFetch(fakeFetch)(await signedRequest(typing(), { rawBody: rawTyping }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(suggestions);
      expect(calls[0]!.body).toBe(rawTyping);
      expect(
        await verifyInteraction(
          publicKey,
          {
            signature: calls[0]!.headers[SIGNATURE_HEADER],
            timestamp: calls[0]!.headers[TIMESTAMP_HEADER],
            body: calls[0]!.body,
          },
          { now: () => NOW },
        ),
      ).toBe(true);

      const list = {
        ...base,
        type: InteractionType.APPLICATION_COMMAND,
        guild_id: 'g1',
        data: {
          name: 'vintage',
          options: [{ name: 'character', type: 2, options: [{ name: 'list', type: 1 }] }],
        },
      };
      await withFetch(fakeFetch)(await signedRequest(list));
      expect(calls.map((c) => JSON.parse(c.body))).toEqual([typing(), list]);
    });

    it('answers no suggestions when Convex is slow, down, unknown, or answers the wrong type', async () => {
      const slow = (async (_url: string, init: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          const timer = setTimeout(() => resolve(new Response(JSON.stringify(suggestions))), 1000);
          init.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new Error('aborted'));
          });
        })) as typeof fetch;
      const empty = { type: 8, data: { choices: [] } };
      expect(await (await withFetch(slow, 20)(await signedRequest(typing()))).json()).toEqual(
        empty,
      );
      for (const answer of [
        new Response('boom', { status: 500 }),
        new Response('{}', { status: 404 }),
        new Response(JSON.stringify({ type: 4, data: { content: 'hi' } })),
      ]) {
        const once = (async () => answer) as typeof fetch;
        expect(await (await withFetch(once)(await signedRequest(typing()))).json()).toEqual(empty);
      }
      expect(await (await handler()(await signedRequest(typing()))).json()).toEqual(empty);
    });

    it('does not forward autocomplete for other groups', async () => {
      const calls: unknown[] = [];
      const fakeFetch = (async () => {
        calls.push(1);
        return new Response(JSON.stringify(suggestions));
      }) as typeof fetch;
      const res = await withFetch(fakeFetch)(await signedRequest(typing('poll')));
      expect(await res.json()).toEqual({ type: 8, data: { choices: [] } });
      expect(calls).toEqual([]);
    });

    it('forwards /vintage recipe-finder commands and autocomplete to Convex (#491)', async () => {
      const calls: unknown[] = [];
      const recipeChoices = {
        type: 8,
        data: { choices: [{ name: 'Rugged Leather Pack', value: 'Rugged Leather Pack' }] },
      };
      const fakeFetch = (async (_url: string, init: RequestInit) => {
        const parsed = JSON.parse(init.body as string) as { type: number };
        calls.push(parsed);
        return new Response(
          JSON.stringify(
            parsed.type === InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE
              ? recipeChoices
              : { type: 4, data: { content: 'Recipe makers · Leatherworking' } },
          ),
        );
      }) as typeof fetch;

      const ac = {
        ...base,
        type: InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE,
        guild_id: 'g1',
        data: {
          name: 'vintage',
          options: [
            {
              name: 'recipe-finder',
              type: 1,
              options: [
                { name: 'profession', type: 3, value: 'Leatherworking' },
                { name: 'recipes', type: 3, value: 'rug', focused: true },
              ],
            },
          ],
        },
      };
      const submit = {
        ...base,
        type: InteractionType.APPLICATION_COMMAND,
        guild_id: 'g1',
        data: {
          name: 'vintage',
          options: [
            {
              name: 'recipe-finder',
              type: 1,
              options: [
                { name: 'profession', type: 3, value: 'Leatherworking' },
                { name: 'recipes', type: 3, value: 'Rugged Leather Pack' },
              ],
            },
          ],
        },
      };

      const acRes = await withFetch(fakeFetch)(await signedRequest(ac));
      expect(await acRes.json()).toEqual(recipeChoices);
      const submitRes = await withFetch(fakeFetch)(await signedRequest(submit));
      expect(await submitRes.json()).toEqual({
        type: 4,
        data: { content: 'Recipe makers · Leatherworking' },
      });
      expect(calls).toEqual([ac, submit]);
    });
  });
});
