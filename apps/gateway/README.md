# @vintage/gateway

Vercel functions for the public HTTP surfaces in front of Convex (PLAN §3.1):
`POST /api/discord/interactions` (also reachable as `/discord/interactions`) and
`/api/mcp` (reachable as `/mcp` and `/.well-known/oauth-protected-resource(/mcp)?`), and
`/api/recap` (reachable as `/recaps/*`).

## Environment

Set these in Vercel (and in `.env.local` for local runs). Never commit real values. Discord
settings come from the Discord Developer Portal → your application.

| Variable | Where | Used by |
|---|---|---|
| `DISCORD_PUBLIC_KEY` | General Information → Public Key (hex) | Interactions endpoint (signature check) |
| `DISCORD_APP_ID` | General Information → Application ID | `scripts/register-commands.ts` |
| `DISCORD_BOT_TOKEN` | Bot → Token | `scripts/register-commands.ts`, `scripts/set-bot-profile.ts` |
| `DISCORD_GUILD_ID` | Optional: a guild id | Register commands to one guild (instant) instead of globally |
| `VINTAGE_CONVEX_SITE_URL` | The Convex deployment's HTTP actions URL (`https://<name>.convex.site`) | Forwarding signup buttons, modals, and `/mcp` calls; the issuer in `/mcp`'s sign-in metadata (`<that origin>/api/auth`) |
| `VINTAGE_MCP_URL` | Optional: the `/mcp` URL, if not `https://vintage-gateway.vercel.app/mcp` | Protected-resource metadata, `/mcp`'s 401 challenge, and `allowedHosts` |
| `VINTAGE_MCP_ALLOWED_ORIGINS` | Optional: comma-separated browser origins | CORS `Access-Control-Allow-Origin` on `/mcp` (CLI/Claude/Codex need none) |
| `VINTAGE_GATEWAY_SECRET` | Any long random string; the same value in the Convex env | Authenticates gateway forwards to Convex |
| `VINTAGE_SLASH_COMMAND` | Optional: the slash command, if not `vintage`; the same value in the Convex env | The command `scripts/register-commands.ts` registers and the endpoint answers |
| `VINTAGE_BOT_NAME` | Optional: the bot's name, if not `Random` | The endpoint's own replies and the registered descriptions |
| `VINTAGE_GUILD_NAME` | Optional: the guild's name, if not `Vintage` | The registered descriptions, `/mcp`'s metadata and instructions |
| `VINTAGE_SITE_URL` | Optional: the website, if not `https://vintageguild.gg` | Raid recap link cards |
| `VINTAGE_GAME_FLAVOR` | Optional: `forever` (default) or `retail`, the same as the Convex env | `scripts/register-commands.ts`: the classes `character add` and `apply` offer (`commandsFor`) |

## MCP endpoint and sign-in metadata

`/.well-known/oauth-protected-resource` (and `/.well-known/oauth-protected-resource/mcp`) answers
RFC 9728 metadata naming `/mcp` as the resource and Better Auth on Convex as its authorization
server (`src/mcp-metadata.ts`). It needs no Discord settings or bearer token.

`/mcp` (`src/vercel-mcp.ts` → `src/mcp.ts`) is a stateless AFD 2.4 `createMcpHandler`
(`toolStrategy: 'lazy'`, exposing `afd-discover`, `afd-detail`, `afd-call`, `afd-batch`, and
`afd-pipe`):

- An unauthenticated or invalid request gets `mcpChallenge()`, a 401 whose `WWW-Authenticate`
  header points at the RFC 9728 metadata so MCP clients find the OAuth flow.
- Valid Bearer tokens are forwarded to Convex `POST /gateway/mcp/tools` and `/gateway/mcp/call`
  with `VINTAGE_GATEWAY_SECRET`. Each request builds a fresh handler over only the commands
  Convex reports for that caller's tier, then calls `dispose()` in `finally`.
- Destructive commands advertise an optional `confirmToken` input: the first call returns a
  preview plus `confirmToken`, and the second call passes `confirmToken` to execute.
- Convex 5xx bodies are never forwarded to MCP clients.

## Raid recap link cards

The website sends link-preview crawlers asking for `/recaps/<post day>`, and anyone asking for
`/recaps/<post day>/card.png`, here (`apps/web/vercel.json`). `src/recap-link.ts` answers the page's
preview tags and the picture, from the week's totals at Convex `GET /gateway/recap-card`.
`src/recap-picture.ts` draws it as an SVG, and resvg turns that into a PNG. resvg can't read WebP, so
`assets/recap` has JPEG copies of the site's raid art. A new raid needs one there and in
`src/vercel-recap.ts`.

## Signup buttons

Clicks on the coordinator's signup posts (`signup:…`), the character picker (`signup-pick:…`), the
reason form (`signup-note:…`), the reply's Switch character, Change spec and Role menus
(`signup-char:…`, `signup-spec:…`, `signup-role:…`), the New character form (`signup-new:…`) and
the character remove confirm (`char-rm:…`) are verified here, then forwarded to Convex at
`POST /gateway/interaction` with `Authorization: Bearer $VINTAGE_GATEWAY_SECRET`, forwarding the
exact raw body plus `X-Signature-Ed25519` and `X-Signature-Timestamp` so Convex re-verifies
Discord's signature with `DISCORD_PUBLIC_KEY` (#263). Convex runs the
flow (`apps/api/src/discord-signups.ts`) and returns the response this endpoint sends back to
Discord. Without the two variables, members get a private "not set up yet" reply.

The New event form (`/vintage event create` with no name or start) works the same way: its modals,
buttons, and preview selects all use `evform:…` custom ids (`evform:new`, `evform:kind:<kind>`,
`evform:next`, `evform:edit`, `evform:edit-kind`, `evform:access`, `evform:hours`,
`evform:difficulty` on retail raids, `evform:post`, `evform:cancel`) and are forwarded like any
other click; Convex runs them in `apps/api/src/discord-event-form.ts`. Every `create` option is
optional so the bare command is valid, which means re-registering the commands after it deploys.

## Build and deploy

Vercel builds each TypeScript function file on its own, which can't resolve our workspace packages
at runtime. So the project builds itself with the [Build Output API](https://vercel.com/docs/build-output-api):
`pnpm run build:vercel` (`scripts/build-vercel.mjs`) bundles `src/vercel.ts` with esbuild into one
module under `.vercel/output`, routing `/discord/interactions` to it. `vercel.json` sets that as the
build command; the Vercel project's root directory is `apps/gateway`.

Deployed as Vercel project `vintage-gateway` (team "Jason Falk's projects"):
`https://vintage-gateway.vercel.app/discord/interactions`. Production deploys on every push to
`main`. To deploy by hand, run this from the repo root (linked with
`vercel link --project vintage-gateway`):

```bash
npx --yes vercel deploy --prod --archive=tgz
```

`--archive=tgz` uploads the source as one archive. Without it the CLI sends every file in the repo
root separately, and Vercel refuses more than 15,000: on 2026-10-26 the upload was 15,799 files.
`--yes` lets npx install the CLI without asking. Its "failed to fetch dist-tags from npm" warning is
the CLI's own update check hitting a blocked registry; it doesn't affect the deploy.

Deployment Protection (Vercel Authentication) covers preview deploys only. To check that the
production URL reaches our endpoint and not Vercel's login, send an unsigned request: the answer
should be `401` with `{"error":"invalid request signature"}`.

## Register slash commands

```bash
pnpm --filter @vintage/gateway register-commands
```

The script reads `DISCORD_APP_ID`, `DISCORD_BOT_TOKEN`, and optionally `DISCORD_GUILD_ID` from the
environment. It upserts each command by name and leaves others alone. After renaming or removing a
command, add `--prune` to delete what the code no longer defines, in the same scope (the guild, or
global). From `apps/gateway`, with the token from `apps/api/.env.local`:

```bash
DISCORD_GUILD_ID=<server id> node --env-file=../api/.env.local --import tsx scripts/register-commands.ts --prune
```

### Autocomplete

Options with `autocomplete: true` make Discord send `APPLICATION_COMMAND_AUTOCOMPLETE` (type 4)
while the member types. For groups and subcommands in `AUTOCOMPLETED_GROUPS` (`/vintage character`,
`/vintage event check-export`, `/vintage schedule`, `/vintage absence remove`, `/vintage recipe-finder`)
the endpoint forwards it to Convex's `/gateway/interaction` like any other interaction (Convex runs it
as a query) and returns its type 8 answer. It waits at most `AUTOCOMPLETE_TIMEOUT_MS` (2 seconds);
when Convex is slow, down, not deployed yet, or answers anything but type 8, it answers with no
suggestions, and the member types the value themselves. Autocomplete for any other `/vintage`
group gets no suggestions without a call. Suggestions are only hints: the command checks what's
sent.

### Help pages follow the definitions

`/vintage help` and each group's `help` subcommand are forwarded to Convex, which builds the page
from `RANDOM_COMMAND` (exported as `@vintage/gateway/commands`) and the examples in
`apps/api/src/help-topics.ts`. When you add or change a subcommand, add it to a topic there with an
example: `apps/api/tests/help.test.ts` fails until you do, and when an example no longer fits the
options. A new subcommand group also needs its own `help` subcommand (`GROUP_HELP`), and a new
topic needs a choice on `/vintage help`.

## Bot name and avatar

The bot is **Random**, the raven the site calls Random Raven in its News section. Its avatar is the
animated head crop in `assets/brand/random-avatar.gif`. The application in the Developer Portal is
named Random too, with the raven as its icon (set by hand in General Information), and the slash
command is `/vintage` (renamed from `/random`). The app id, token, and OAuth client are
unchanged. To change the bot's name or avatar:

```bash
node --env-file=../api/.env.local --import tsx scripts/set-bot-profile.ts --username Random --avatar ../../assets/brand/random-avatar.gif
```

Run it from `apps/gateway`. Discord takes PNG, JPEG, or GIF, not WebP, so export other art to one
of those first (an image editor, a browser canvas, or Windows' imaging codecs). Discord allows about two username
changes an hour, and `--username ""` leaves the name alone. With `DISCORD_GUILD_ID` set, the script
also reports the bot's nickname in that server, because a nickname overrides the username there.
