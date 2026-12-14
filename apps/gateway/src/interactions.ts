// The Discord interactions endpoint as a web-standard handler (Request → Response), so the same
// code runs on Vercel functions and in tests. Verify first, over the raw body: Discord probes the
// URL with bad signatures and drops it unless those get a 401 (PLAN §6.2).
//
// Button clicks, modal submits, and the `/vintage` groups in FORWARDED_GROUPS are forwarded to
// Convex, which runs them through the command registry (apps/api convex/http.ts → discord.ts).
// Autocomplete for `/vintage character` (#149) goes the same way under a short timeout, and any
// trouble answers with no suggestions: Discord wants type 8 within 3 seconds, and an empty list
// just means the member types the value themselves (the command still checks it).
// `/vintage ping` answers locally. A `/vintage` command or click that this gateway or Convex doesn't
// know yet (say, registered before a deploy reached both) gets a private "can't do that yet"
// instead of a timeout. A slash command whose name doesn't match this deployment's
// VINTAGE_SLASH_COMMAND gets a private configuration error instead of a 400 timeout (#504).
import {
  autocompleteResult,
  discordTimestamp,
  type Interaction,
  type InteractionResponse,
  InteractionResponseType,
  InteractionType,
  importPublicKey,
  pong,
  reply,
  SIGNATURE_HEADER,
  subcommandPath,
  TIMESTAMP_HEADER,
  verifyInteraction,
} from '@vintage/discord-kit';
import { DEFAULT_BRAND } from '@vintage/guild-kit';
import { AUTOCOMPLETED_GROUPS, FORWARDED_GROUPS, type SlashBrand } from './commands';

/** Where verified component and modal interactions go: the Convex HTTP route and its secret. */
export interface ConvexForward {
  /** The deployment's HTTP actions URL, e.g. https://<name>.convex.site. */
  siteUrl: string;
  secret: string;
  fetch?: typeof fetch;
}

export interface InteractionHandlerOptions {
  /** The application's public key (hex), from the Discord Developer Portal. */
  publicKey: string;
  /** Forward buttons, modals, and `/vintage poll` here. Without it they get a "not set up yet" reply. */
  convex?: ConvexForward;
  now?: () => Date;
  /** How long autocomplete waits for Convex before answering with no suggestions. */
  autocompleteTimeoutMs?: number;
  /** The slash command to answer and the bot's name in replies; Vintage's when omitted. */
  brand?: SlashBrand;
}

/** Under Discord's 3 seconds, with room for the gateway's own work and the trip back. */
export const AUTOCOMPLETE_TIMEOUT_MS = 2000;

const NO_SUGGESTIONS = autocompleteResult([]);

/** Strip characters that could break backtick formatting in an ephemeral config reply. */
const safeCommandName = (name: string) => name.replace(/[`\r\n]/g, '').slice(0, 32) || '?';

/** The replies that name the bot, for one deployment. */
function repliesFor(botName: string) {
  return {
    trouble: reply(`${botName} could not reach its backend. Please try again in a minute.`, {
      ephemeral: true,
    }),
    notYet: reply(
      `${botName} can't do that yet. It may be mid-update; try again in a few minutes.`,
      {
        ephemeral: true,
      },
    ),
    notSetUp: reply(`This part of ${botName} is not set up in Discord yet.`, { ephemeral: true }),
    wrongCommand: (received: string, expected: string) =>
      reply(
        `${botName} is misconfigured: the gateway expects \`/${expected}\`, not \`/${safeCommandName(received)}\`. Check \`VINTAGE_SLASH_COMMAND\` in Vercel and Convex, and re-register slash commands if you change it.`,
        { ephemeral: true },
      ),
  };
}

type Replies = ReturnType<typeof repliesFor>;

/** The verified raw request forwarded verbatim so Convex can re-verify Discord's signature (#263). */
interface SignedRawInteraction {
  body: string;
  signature: string;
  timestamp: string;
}

const post = (convex: ConvexForward, raw: SignedRawInteraction, signal?: AbortSignal) =>
  (convex.fetch ?? fetch)(`${convex.siteUrl.replace(/\/$/, '')}/gateway/interaction`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${convex.secret}`,
      [SIGNATURE_HEADER]: raw.signature,
      [TIMESTAMP_HEADER]: raw.timestamp,
    },
    body: raw.body,
    ...(signal ? { signal } : {}),
  });

/** Send a verified component or modal interaction to Convex and return its response. */
async function forward(
  convex: ConvexForward | undefined,
  raw: SignedRawInteraction,
  replies: Replies,
) {
  if (!convex) return replies.notSetUp;
  try {
    const res = await post(convex, raw);
    if (res.status === 404) return replies.notYet;
    if (!res.ok) return replies.trouble;
    return (await res.json()) as InteractionResponse;
  } catch {
    return replies.trouble;
  }
}

/**
 * Ask Convex for autocomplete suggestions, giving up after `timeoutMs`. Anything but a type 8
 * answer in time (down, slow, not deployed yet, or a wrong shape) becomes no suggestions.
 */
async function forwardAutocomplete(
  convex: ConvexForward | undefined,
  raw: SignedRawInteraction,
  timeoutMs: number,
): Promise<InteractionResponse> {
  if (!convex) return NO_SUGGESTIONS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await post(convex, raw, controller.signal);
    if (!res.ok) return NO_SUGGESTIONS;
    const body = (await res.json()) as InteractionResponse;
    return body?.type === InteractionResponseType.APPLICATION_COMMAND_AUTOCOMPLETE_RESULT
      ? body
      : NO_SUGGESTIONS;
  } catch {
    return NO_SUGGESTIONS;
  } finally {
    clearTimeout(timer);
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const problem = (status: number, error: string) => json({ error }, status);

function parse(body: string): Interaction | undefined {
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === 'object' && value !== null && 'type' in value
      ? (value as Interaction)
      : undefined;
  } catch {
    return undefined;
  }
}

/** The slash command name on a CHAT_INPUT interaction (data.type 1 or omitted), or undefined. */
function slashCommandName(interaction: Interaction): string | undefined {
  if (interaction.data?.type !== undefined && interaction.data.type !== 1) return undefined;
  const name = interaction.data?.name;
  return typeof name === 'string' && name.trim() ? name : undefined;
}

function routeAutocomplete(
  interaction: Interaction,
  raw: SignedRawInteraction,
  convex: ConvexForward | undefined,
  autocompleteTimeoutMs: number,
  slashCommand: string,
): Promise<InteractionResponse> | InteractionResponse | undefined {
  const name = slashCommandName(interaction);
  if (!name) return undefined;
  if (name !== slashCommand) return NO_SUGGESTIONS;
  const [group] = subcommandPath(interaction);
  return group && AUTOCOMPLETED_GROUPS.has(group)
    ? forwardAutocomplete(convex, raw, autocompleteTimeoutMs)
    : NO_SUGGESTIONS;
}

function routeCommand(
  interaction: Interaction,
  raw: SignedRawInteraction,
  now: Date,
  convex: ConvexForward | undefined,
  slashCommand: string,
  replies: Replies,
): Promise<InteractionResponse> | InteractionResponse | undefined {
  const name = slashCommandName(interaction);
  if (!name) return undefined;
  if (name !== slashCommand) return replies.wrongCommand(name, slashCommand);
  const [sub] = subcommandPath(interaction);
  if (sub === 'ping') return reply(`pong · ${discordTimestamp(now)}`, { ephemeral: true });
  if (sub && FORWARDED_GROUPS.has(sub)) return forward(convex, raw, replies);
  return replies.notYet;
}

async function route(
  interaction: Interaction,
  raw: SignedRawInteraction,
  now: Date,
  convex: ConvexForward | undefined,
  autocompleteTimeoutMs: number,
  slashCommand: string,
  replies: Replies,
): Promise<InteractionResponse | undefined> {
  if (interaction.type === InteractionType.PING) return pong();
  if (interaction.type === InteractionType.APPLICATION_COMMAND_AUTOCOMPLETE) {
    return routeAutocomplete(interaction, raw, convex, autocompleteTimeoutMs, slashCommand);
  }
  if (
    interaction.type === InteractionType.MESSAGE_COMPONENT ||
    interaction.type === InteractionType.MODAL_SUBMIT
  ) {
    return forward(convex, raw, replies);
  }
  if (interaction.type === InteractionType.APPLICATION_COMMAND) {
    return routeCommand(interaction, raw, now, convex, slashCommand, replies);
  }
  return undefined;
}

export function createInteractionHandler({
  publicKey,
  convex,
  now = () => new Date(),
  autocompleteTimeoutMs = AUTOCOMPLETE_TIMEOUT_MS,
  brand = DEFAULT_BRAND,
}: InteractionHandlerOptions) {
  const replies = repliesFor(brand.botName);
  // Import once per instance. A malformed key is a deployment error: answer 500, don't crash.
  const keyPromise = importPublicKey(publicKey).catch(() => undefined);

  return async function handle(request: Request): Promise<Response> {
    if (request.method !== 'POST') return problem(405, 'method not allowed');
    const key = await keyPromise;
    if (!key) return problem(500, 'interactions endpoint is misconfigured');
    const body = await request.text();
    const signature = request.headers.get(SIGNATURE_HEADER);
    const timestamp = request.headers.get(TIMESTAMP_HEADER);
    const valid = await verifyInteraction(key, { signature, timestamp, body }, { now });
    if (!valid || !signature || !timestamp) return problem(401, 'invalid request signature');

    const interaction = parse(body);
    const raw: SignedRawInteraction = { body, signature, timestamp };
    const response =
      interaction &&
      (await route(
        interaction,
        raw,
        now(),
        convex,
        autocompleteTimeoutMs,
        brand.slashCommand,
        replies,
      ));
    return response ? json(response) : problem(400, 'unknown interaction');
  };
}
