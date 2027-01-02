# Setup

First-time setup for contributors. Agents entering an already set-up checkout should read
[INIT.md](INIT.md) instead.

## Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Node.js | 24 (see `.nvmrc`) | `nvm use` / `fnm use` picks it up |
| pnpm | 10 (see `packageManager` in `package.json`) | `corepack enable` installs the right version |
| uv | 0.10+ | Only for the botcore repo tooling in `tooling/botcore` |
| Git | any recent | Your commit email must be a verified email on your GitHub account |

## Clone and install

```bash
git clone https://github.com/vintage-guild/vintage.git
cd vintage
pnpm install          # also installs the lefthook git hooks
pnpm validate:final   # lint, boundaries, docs, manifest, types, tests
```

## Git identity and sign-off

Every commit must be signed off; that's how you accept the
[contributor agreement](CONTRIBUTOR_AGREEMENT.md).

```bash
git config user.email you@example.com   # a verified email on your GitHub account
git commit -s -m "feat(identity): add character-update"
```

Use an email that's verified on your GitHub account, or your commits won't link to your
profile. If an AI agent helped, add an `Assisted-by: <model>` trailer, never `Co-authored-by`.

Forgot to sign off? `git rebase --signoff origin/main`, then `git push --force-with-lease` on
your branch.

## Hooks

lefthook runs automatically:

- **pre-commit:** Biome on staged files (auto-fix), boundary check when packages change
- **commit-msg:** commitlint (Conventional Commits, allowed scopes, sign-off)
- **pre-push:** `pnpm validate:final`

## Claude Code cloud sessions

To run agents on claude.ai/code instead of your machine, set up a cloud environment once with
[docs/operations/cloud-sessions.md](docs/operations/cloud-sessions.md). The repo's SessionStart
hook does the rest in each session.

## Convex locally (no account needed)

```bash
pnpm --filter @vintage/api dev:local
cd apps/api
npx convex env set VINTAGE_CONFIRM_SECRET local-dev-secret
npx convex run commands:read '{"name":"member-list","input":{}}'
```

`dev:local` starts an anonymous local Convex backend, pushes functions, and regenerates
`convex/_generated` (commit those changes). Use `dev:local:watch` to keep it running.

The armory module reads Blizzard's WoW: Forever profile API with an app's client credentials:
create a client at https://develop.battle.net/access/clients, then set `BLIZZARD_CLIENT_ID`,
`BLIZZARD_CLIENT_SECRET`, and optionally `BLIZZARD_REGION` (`us`, the default, `eu`, `kr`, or
`tw`) in the Convex environment. Without them `armory-link` still saves links, and each fetch
records an error saying Vintage isn't connected yet.

The weekly recap reads the guild's public Warcraft Logs page. Create a client at
https://forever.warcraftlogs.com/api/clients (`www.warcraftlogs.com` for retail; leave "Public
Client" off, any redirect URL will do), then set `WARCRAFTLOGS_CLIENT_ID`,
`WARCRAFTLOGS_CLIENT_SECRET`, and `WARCRAFTLOGS_GUILD_ID` (the number in the guild page's
`/guild/id/…` address) in the Convex environment. Without them nothing is read, and the recap relies
on addon exports. `npx convex run raidLogs:sync` reads new reports now rather than at the next of its four daily checks.

One deployment plays one game. `VINTAGE_GAME_FLAVOR` in the Convex env picks it: `forever`
(WoW: Forever, the default when unset) or `retail`. It decides which classes and specs commands
accept and the Discord menus offer. Build the website with the same value in `VITE_GAME_FLAVOR`,
and register slash commands with it set (`apps/gateway/README.md`). An unknown value fails loudly:
the website build and slash-command registration stop. In Convex every module still loads, so the
HTTP routes, sign-in and ops alerts keep running, and whatever needs the game (running a command,
class menus, the coordinator's tick, armory syncs) fails with an error naming `VINTAGE_GAME_FLAVOR`.
A retail guild also sets `BLIZZARD_GUILD_REALM` (its home realm, "Area 52" or `area-52`): the
guild roster call needs it, and characters registered without a realm get it. Forever ignores it.

A retail deployment's raids and bosses come from `libs/wow-data/src/retail-raids.generated.ts`.
Refresh it from Blizzard's journal with `pnpm raids:retail` (the same `BLIZZARD_CLIENT_ID` and
`BLIZZARD_CLIENT_SECRET` in your shell, optional `BLIZZARD_REGION`; `--dry-run` prints instead of
writing) and commit the result. Kills reference the boss ids, which the script keeps stable.

"Connect Battle.net" on the characters page (verifying which armory links are actually the
member's) uses the same client in user sign-in mode (the `wow.profile` scope, authorization-code
grant, rather than the client-credentials grant above). On that same client's page, add this
deployment's callback to its redirect URIs: `<CONVEX_SITE_URL>/armory/battlenet/callback`. Then
set `VINTAGE_BNET_STATE_SECRET` (a random string, independent of `VINTAGE_CONFIRM_SECRET`) in the
Convex environment. Without it, `armory-battlenet-connect-start` reports that Battle.net sign-in
isn't configured yet, and nothing else about the armory is affected.

The hosted agent and the Decisions API need an OpenAI key in the Convex environment
(`npx convex env set OPENAI_API_KEY …`); without it `agent-ask` runs fail with a clear error and
Decisions consumers keep their non-AI behavior. Applications post to the channel officers set
with `application-config-set channelId` (it must be visible to officers only: posts carry
applicants’ answers); the weekly roster check is off until
`coordinator-config-set weeklyAssessment:true`. To ask as a member from the CLI, pass an identity
with their Discord id:

```bash
npx convex run commands:run '{"name":"agent-ask","input":{"question":"When is the next raid?"}}' --identity '{"subject":"x","discordId":"<member discord id>"}'
```

## Discord (only if you work on the bot)

The bot's settings live in the Discord Developer Portal under the **Random** application (the
bot keeps the Random raven avatar, and the slash command is `/vintage`, renamed from `/random`). To run
Discord code locally, put these in `apps/api/.env.local` (gitignored; never commit them):

```
DISCORD_APP_ID=        # General Information → Application ID (not secret)
DISCORD_PUBLIC_KEY=    # General Information → Public Key (not secret)
DISCORD_BOT_TOKEN=     # Bot → Reset Token (secret; ask an officer, never share in chat)
DISCORD_GUILD_ID=      # the Vintage server id (real roles and members; role sync)
DISCORD_DEV_GUILD_ID=  # the bot test server (register commands instantly, experiment safely)
```

The bot is invited with `bot` + `applications.commands` and only these permissions: View Channels,
Send Messages, Embed Links, Attach Files (the addon import string is a text file; without it the
bot posts what fits in a message), Read Message History, Add Reactions, and Mention Everyone (so
the coordinator can ping a rank role that isn't mentionable). It needs the **Server Members** intent
(Bot page in the portal) to list members for role sync. It belongs in two servers: the **Vintage**
server, and a **test server** for trying commands, buttons, and embeds without the guild seeing
half-built messages. Until the Vintage server is ready, the test server stands in for both.

The role-sync cron does nothing until `DISCORD_BOT_TOKEN` and `DISCORD_GUILD_ID` are set in the
Convex environment (`npx convex env set …` in `apps/api`). Optional `VINTAGE_ADMIN_ROLE_IDS`
(comma-separated Discord role ids, e.g. a dev role) and `VINTAGE_ADMIN_DISCORD_IDS`
(comma-separated Discord user ids) in the Convex environment grant `officer` tier to site
developers while keeping their real Discord guild rank displayed on the site. See the
`vintage-discord` skill for how the pieces fit.

### Deployments

| What | Where | Deploy |
|---|---|---|
| Convex production | project `jason-falk/vintage`, deployment `dusty-sardine-902` (`https://dusty-sardine-902.convex.cloud`, HTTP routes on `.convex.site`) | Automatic once `CONVEX_DEPLOY_KEY` is set: the `deploy-convex` CI job on every push to `main` after `ci-ok` passes. By hand: `npx convex deploy` in `apps/api` ([production runbook](docs/operations/production.md)) |
| Backups | private Vercel Blob store `vintage-backups` (`sfo1`), encrypted | Nightly by the `Backup` workflow, once its two secrets are set ([Backups](docs/operations/production.md#backups)) |
| Convex dev | `cautious-ant-152` (what `npx convex dev` in `apps/api` pushes to) | `npx convex dev` |
| Gateway | Vercel project `vintage-gateway` (root directory `apps/gateway`), `https://vintage-gateway.vercel.app` | Automatic: production on every push to `main`, a preview per PR. By hand: `npx --yes vercel deploy --prod --archive=tgz` from the repo root (the archive keeps the upload under Vercel's 15,000-file limit; see the gateway README) |
| Website | Vercel project `vintage-web` (root directory `apps/web`, Node 24, `apps/web/vercel.json`), `https://vintageguild.gg` (also `https://vintage-web-pi.vercel.app`) | Automatic: production on every push to `main`, a preview per PR. By hand, from the repo root: `VERCEL_ORG_ID=team_XXxAohn4xk9zQOEGH6WsJUSs VERCEL_PROJECT_ID=prj_OTILApEA5n4u7RnslTNgppvt26Zp npx --yes vercel deploy --prod --archive=tgz` (the ids pick the website project; without them the root's link deploys the gateway) |

Both Vercel projects are connected to `vintage-guild/vintage` through Vercel's GitHub app
(installed on the org, `vintage` only). Each builds only when a push changes its root directory
or a workspace package it depends on ("affected projects" is on), so a website change doesn't
redeploy the gateway. The website talks to Convex production and signs in through it, so its
origin must be production's `SITE_URL` or in `VINTAGE_TRUSTED_ORIGINS` (see Website sign-in).
PR previews get their own `*.vercel.app` addresses, which aren't trusted, so sign-in works only
on https://vintageguild.gg, https://vintage-web-pi.vercel.app, and http://localhost:5173.

The domain `vintageguild.gg` is registered at Porkbun (Bloodfen's account). Its DNS is two A records on the
bare domain (`216.150.1.1`, `216.150.16.1`) and a `www` CNAME to
`384cab4ceb2a9d79.vercel-dns-016.com`, the values Vercel gave for the `vintage-web` project; `www`
redirects to the bare domain (308) in Vercel. It is production's `SITE_URL`, and the `vercel.app`
address is in `VINTAGE_TRUSTED_ORIGINS`, so sign-in works on both; `www` never serves the app,
so it isn't trusted.

The website's Vercel project needs `VITE_CONVEX_URL` (`https://dusty-sardine-902.convex.cloud`)
for Production and Preview: the site has no built-in Convex address, so a Vercel build without it
fails (see the web README).

### Guild identity

One deployment serves one guild. The guild's name, its bot's name and slash command, its default
time zone, and its app emoji come from env, so another guild's copy of this code (a second guild,
like Mistakes Were Made) changes env and assets, not code. Unset, each is Vintage's:

| Variable | Where | Default | What |
|---|---|---|---|
| `VINTAGE_GUILD_NAME` | Convex, gateway | `Vintage` | The guild's name in Discord replies, help, the agent's prompt, application messages and DMs, and `/mcp`'s metadata |
| `VINTAGE_BOT_NAME` | Convex, gateway | `Random` | The bot's name in replies, help, and the agent's prompt |
| `VINTAGE_SLASH_COMMAND` | Convex, gateway, and when registering | `vintage` | The slash command (lowercase, up to 32 characters). The gateway answers it, Convex routes it, and help shows it. Set the same value everywhere, then register the commands again |
| `VINTAGE_DEFAULT_TIME_ZONE` | Convex | `America/Chicago` | The guild's clock until a schedule names a zone; `raid-night-poll`'s labels when no `timeZone` is given. Set the website's `VITE_DEFAULT_TIME_ZONE` to the same zone |
| `VINTAGE_APP_EMOJI` | Convex | Vintage's committed map | The app's own emoji as JSON (`{"class_druid":"<id>",…}`), printed by `node --env-file=apps/api/.env.local scripts/discord-emojis.mjs --json` with that bot's token. It replaces Vintage's map whole |

An invalid slash command, zone, or emoji JSON fails every command and endpoint, with an error
naming the variable. If the gateway and Convex disagree on `VINTAGE_SLASH_COMMAND` (or Discord
still has a different command registered), the bot answers privately with a configuration error
naming both. The website's own names (`VITE_GUILD_NAME`, `VITE_BOT_NAME`,
`VITE_SLASH_COMMAND`, `VITE_SITE_URL`, `VITE_BRAND_LOGO`, …) are build env in its Vercel project;
the web README lists them. Command descriptions (`commands.manifest.json`) say "the guild" and "the
bot", so they stay the same in every deployment.

Production runs the role-sync and coordinator crons; dev has no Discord env, so its crons do
nothing. Run `npx convex env list --prod` (in `apps/api`) to see which variables production has.
The local anonymous backend (`dev:local`) is still there for offline work.

### Signup buttons (gateway → Convex)

The buttons on signup posts need the gateway deployed (Vercel) and pointed at Convex:

1. Pick a long random secret. Set `VINTAGE_GATEWAY_SECRET` and `DISCORD_PUBLIC_KEY` in the Convex
   env (`npx convex env set …` in `apps/api`) and in Vercel. Convex re-verifies Discord's Ed25519
   signature over the raw body with `DISCORD_PUBLIC_KEY` in addition to the bearer secret (#263).
2. In Vercel also set `VINTAGE_CONVEX_SITE_URL` (the deployment's `https://<name>.convex.site`).
3. In the Developer Portal → General Information, set **Interactions Endpoint URL** to
   `https://<gateway>/discord/interactions` and save. Discord checks it with a signed PING.

Clicks from any server other than `DISCORD_GUILD_ID` get a private refusal.

### Polls in Discord

`/vintage poll create` uses the same gateway → Convex path, and the bot posts and edits poll
messages with `DISCORD_BOT_TOKEN` (no new permissions). After changing `apps/gateway/src/commands.ts`,
register the commands again (`pnpm --filter @vintage/gateway register-commands`). Optional:
set `VINTAGE_SITE_URL` in the Convex env so ranked polls link to the website (once #63 adds the page).

### Raids from Discord

`/vintage event create` and `/vintage event pick-night` (Raid Leader and up) run `raid-create` and
`raid-night-poll` through the same path, for a raid, dungeon, battleground, or other event
(`kind`, default raid). `instance` and `size` are optional options because kind `other` (a
levelling group anyone can join) may leave them out: no size means open, with no cap and no
queue. Every other kind still needs both, and the command says so. `size` is checked per kind
(raid 10/20/40, dungeon 5, battleground 10/15/40, other 1–40 or none); the optional `tanks`,
`healers` and `dps` set the comp, and any left out come from the kind's default (dps fills
what's left). Times are typed in the guild's clock. No new bot permissions.

`/vintage event check-export` (Raid Leader and up) runs `raid-export-check`: paste the addon's
export string (Discord takes up to 6,000 characters; a 40-player night is about 3,000) and get a
private summary matched to the raid. Its `event:` option autocompletes the last week's raids, so
the gateway forwards autocomplete for the `event` group too (`AUTOCOMPLETED_GROUPS`). Nothing is
recorded. The addon can't make an export in game yet (its Export tab is still to come); until
then, try it with a string from `libs/bridge-format/fixtures/lua-made.json`. Re-register the
commands after deploying.

`/vintage event create` with no name or no start opens the **New event** form instead
(`apps/api/src/discord-event-form.ts`): name, kind, where, date and time, and length, then **Set
up event** for a second form built for the kind (its sizes, and the tank, healer and DPS counts),
then a private preview with **Post event**, which runs `raid-create` like the options do. No
draft is stored: it rides in the preview's embed footer and is checked again on every click.
Every `create` option is optional now, so **re-register the commands** after deploying (the test
server first). Until then Discord still requires `name` and `start`, so the typed path works as
before and the form just can't be opened. No new bot permissions.

The group was `/vintage raid` until #151. After deploying Convex and the gateway, re-register the
commands (`pnpm --filter @vintage/gateway register-commands`), the test server first
(`DISCORD_DEV_GUILD_ID`). Until then a stale `/vintage raid` gets the private "can't do that yet".

### Characters from Discord

`/vintage character add|list|main|remove` (Member and up) run the `character-*` commands through
the same path (#149). `spec` and `name` are autocompleted: the gateway forwards Discord's
autocomplete interactions for this group to Convex, which answers from a query, and the gateway
gives up after 2 seconds with no suggestions (Discord's limit is 3). The signup picker and Switch
character gain **New character…**, a form with select menus (Discord's Label component) that
saves the character and signs up with it. No new bot permissions.

After merging: deploy Convex, then the gateway, then re-register the commands
(`pnpm --filter @vintage/gateway register-commands`), the test server first
(`DISCORD_DEV_GUILD_ID`). Until then `/vintage character` isn't offered, and a stale client gets
the private "can't do that yet".

### Help in Discord

`/vintage help` (an overview, or one `topic`) and `/vintage poll help` / `/vintage event help` answer
privately through the same path, fitted to the member's rank by `help-get`. The pages come from
`apps/gateway/src/commands.ts`, so after a command change: deploy Convex and the gateway, then
register the commands again, in the test server first. Topic pages link `VINTAGE_SITE_URL` when it
is set. No new bot permissions.

### Website sign-in (Discord)

Members sign in to the website with Discord only (#7). Better Auth runs inside Convex
(`apps/api/convex/auth.ts`); the website uses `@vintage/web-session`.

Sign-in has its **own Discord application, named Vintage** with the guild emblem, apart from
the bot's (Random). Discord's consent screen shows the application's name and icon, so members
sign in to Vintage, not to the bot; the bot keeps its name everywhere in Discord. The sign-in
application has no bot and needs only OAuth2. To turn it on:

1. Developer Portal → **New Application**, named Vintage, icon from `assets/brand`. On its
   OAuth2 page → **Redirects**: add
   `https://<deployment>.convex.site/api/auth/callback/discord` (production is
   `https://dusty-sardine-902.convex.site/api/auth/callback/discord`).
2. In the Convex env (`npx convex env set … --prod` in `apps/api`), set `DISCORD_CLIENT_ID` and
   `DISCORD_CLIENT_SECRET` (the Vintage application's OAuth2 page), `BETTER_AUTH_SECRET` (a long random string), and
   `SITE_URL` (the website origin; `http://localhost:5173` for local work). More origins, like
   preview deploys, go in `VINTAGE_TRUSTED_ORIGINS`, comma-separated. Production has
   `SITE_URL=https://vintageguild.gg` (Better Auth's primary site and default return target) and
   `VINTAGE_TRUSTED_ORIGINS=https://vintage-web-pi.vercel.app,http://localhost:5173`, so local sign-in
   works against production too.
3. Deploy (`npx convex deploy`). Changing only the env needs no deploy: Convex reads it at runtime.

Sign-in asks Discord only for `identify`; rank and tier come from the bot's view of the server,
synced the moment someone signs in (and every 15 minutes after). Someone not in the server can
sign in but stays public. The variables, all in the Convex env and never in the repo:

| Variable | What |
|---|---|
| `BETTER_AUTH_SECRET` | Signs sessions; rotating it signs everyone out |
| `DISCORD_CLIENT_ID` | The Vintage (sign-in) application's OAuth2 → Client ID (not secret) |
| `DISCORD_CLIENT_SECRET` | The Vintage (sign-in) application's OAuth2 → Client Secret |
| `SITE_URL` | The website origin sign-in returns to |
| `VINTAGE_TRUSTED_ORIGINS` | Optional: more website origins, comma-separated |
| `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID` | Already set for role sync; sign-in reads the member with them |
| `VINTAGE_MCP_URL` | Optional: the `/mcp` endpoint, the only resource OAuth tokens are issued for. Defaults to `https://vintage-gateway.vercel.app/mcp` |

### MCP clients (OAuth)

Better Auth also runs an OAuth 2.1 server for MCP clients like Claude and Codex (#9), using
`@better-auth/oauth-provider`:

1. A client registers itself at `/api/auth/oauth2/register`. Registration is open, as MCP expects,
   and rate-limited in the Better Auth component's `rateLimit` table (`storage: 'database'`, 5
   registrations per 60s window, distinct from the per-member `/mcp` call limit in `mcpRateLimits`).
   Enabling Better Auth's database rate limiter also activates rate limits on `/sign-in/social`
   (3 / 10s) and other `/api/auth/*` routes (`/convex/jwks` is excluded). Before relying on per-IP
   enforcement in production, verify on the hosted Convex deployment how ingress handles
   `x-forwarded-for` and tune `advanced.ipAddress` if needed (a verbatim single-IP client header
   would allow bucket rotation; an omitted or multi-hop header collapses callers into
   `no-trusted-ip`). Because anyone can register a client and start a sign-in, the server refuses
   any sign-in that carries an authorization (`additionalData` or `oauth_query`). It also never
   lets a sign-in callback redirect off the site, which is where the session's one-time token is
   added. Both guards are in `apps/api/src/oauth-server.ts`, with the attack they stop in
   `apps/api/tests/oauth-server.test.ts` and the cross-instance registration rate limit in
   `apps/api/tests/oauth-register-rate-limit.test.ts`.
2. The member signs in on the site's `/oauth/sign-in` page and approves on `/oauth/consent`.
3. The client gets a token that only works at `/mcp`. Scopes are `commands` and `offline_access`.
   Commands run with the member's own tier.

Metadata is at `<CONVEX_SITE_URL>/.well-known/oauth-authorization-server/api/auth` (issuer
`<CONVEX_SITE_URL>/api/auth`). Tokens are opaque.

The `/mcp` endpoint lives on the gateway (apps/gateway, AFD's stateless handler), because the handler
needs Node. The gateway serves the protected-resource metadata clients discover the sign-in from
(`/.well-known/oauth-protected-resource/mcp`, RFC 9728). For each request it forwards the
member's token to two Convex routes, with `VINTAGE_GATEWAY_SECRET` (`src/mcp-gateway.ts`):
`/gateway/mcp/tools` (the tools that member may use) and `/gateway/mcp/call` (one command run as
them; destructive commands still preview first and need the confirm token). `convex/mcp.ts`
resolves the token to the member (`src/mcp-caller.ts`).

The Better Auth component is **installed locally** (`apps/api/convex/betterAuth/`), because the
OAuth provider adds tables. After changing auth options that add tables (a new plugin, for
example), regenerate the schema and commit it:

```bash
pnpm --filter @vintage/api auth:schema
```

### Coordinator (raid posts and reminders)

The coordinator cron (every 5 minutes) does nothing until it knows where to post. Point it at
the channels once, as an officer or the system caller:

```bash
npx convex run commands:runAsSystem '{"name":"coordinator-config-set","input":{"signupChannelId":"<#raid-signups id>","opsChannelId":"<#vintage-ops id>"}}'
npx convex run coordinator:tick   # run one tick now instead of waiting
```

`coordinator-pause` / `coordinator-resume` stop and restart it; `coordinator-status` shows what
it did and what is due. DMs to non-responders are on by default (`dmReminders`); `dmRanks`
limits them to some ranks (`["officer"]` while testing, `null` for everyone). Reminders ping each
non-responder by name, as a reply to the signup post, and are deleted once a newer one goes out
or signups close. With `tentativeCheck` on (off by default; the quarters' Vintage
tab has the checkbox), members signed up as Tentative get a DM once the leads have the party draft,
with buttons that answer Going or Absent, or leave them Tentative.

**Opt-out attendance (a guild that doesn't take sign-ups).** `attendance` is `signup` by default
(Vintage). With `"attendance":"opt-out"`, every member of `expectedRanks` is in for each guild
raid the bot posts, on their main character, unless an absence covers it or they press **I'm
out**. Nobody is reminded or DMed, the digest has no "Not answered", and the raid post shows who's
in and who's out. Members without a main character aren't counted in; the digest names them.
Officers bench and seat on the Tonight board as usual
([opt-out-attendance](docs/features/active/opt-out-attendance/opt-out-attendance.plan.md)).
Switching back to `signup` clears the bot's counted-in signups from upcoming raids at the next tick.
To turn opt-out on, an officer picks **Opt-out** on the quarters' Bot tab, or:

```bash
npx convex run commands:runAsSystem '{"name":"coordinator-config-set","input":{"attendance":"opt-out"}}'
```

**Roster channel (optional).** An approved raid roster posts in the signup channel unless an
officer sets **Roster channel id** on the Bot tab (`rosterChannelId`), for example to
`#raid-discussion`. The bot needs View Channel, Send Messages, and Embed Links there. A roster
that is already up stays where it was posted.

**This week's raids post (optional, off by default).** With `weekPost` on (the Bot tab's
checkbox), the signup channel keeps one post listing the next 7 days of raids, edited in place.
When the bot posts a new signup card, it deletes the week post and posts it again below the card,
so it stays at the bottom. No pinning needed, and no Manage Messages permission: a bot can delete
its own messages. Its **My signups** button shows each member their own answers privately.

**Raids in the server's Events list (optional, off by default).** With `serverEvents` on, each
posted raid also gets a Discord server event at its instance, linking to the signup card; it moves
when the raid moves and is cancelled when the raid is cancelled. "Interested" on the event is not
a signup. It needs two human steps first, in the **test server** before the Vintage server:

1. Give the bot the **Create Events** permission: on its role (Server Settings → Roles → Random →
   Create Events), or re-invite it with permissions integer `17592186260544` (`216128` plus
   `1 << 44`).
2. Make sure `DISCORD_GUILD_ID` in the Convex environment is that server (the events are made
   there, and the link points into it).

Then turn it on:

```bash
npx convex run commands:runAsSystem '{"name":"coordinator-config-set","input":{"serverEvents":true}}'
```

Without the permission, the first attempt fails and the ops channel is told once, naming it.

### First role map (bootstrap)

`guild-roles-set` needs an officer, and nobody is an officer until the map exists. Someone with
deployment access runs it once as the system caller, preview first, then with the returned token:

```bash
cd apps/api
npx convex run commands:runAsSystem '{"name":"guild-roles-set","input":{"roles":{"<officer role id>":"officer","<raider role id>":"raider"}}}'
npx convex run commands:runAsSystem '{"name":"guild-roles-set","input":{"roles":{…same…}},"confirmToken":"<token>"}'
npx convex run roleSync:syncAllMembers
```

Role ids come from `GET /guilds/{id}/roles` with the bot token. After this, officers manage the
map with `guild-roles-set` like any other command.

## Design tokens

Token sources live in `libs/design-tokens/nodes/`. After changing one, run `pnpm tokens:build` and
commit the regenerated `generated/` files with it; a test fails if they're stale.

## Repo tooling (botcore)

```bash
uv run --directory tooling/botcore vintagebot module-new raids --maturity core
uv run --directory tooling/botcore vintagebot repo-check
```

## WoW addon (Phase 1+)

The addon lives in `addon/Vintage` and follows the Weekly addon layout. To develop against the
game, link it into your client's AddOns folder, for example on Windows:

```powershell
New-Item -ItemType Junction -Path "C:\Program Files (x86)\World of Warcraft\_forever_\Interface\AddOns\Vintage" -Target "<repo>\addon\Vintage"
```

## Troubleshooting

| Symptom | Fix |
|---|---|
| `ERR_PNPM_OUTDATED_LOCKFILE` in CI | Run `pnpm install` and commit `pnpm-lock.yaml` |
| commitlint: `signed-off-by` | Commit with `-s` |
| Convex warns about different filesystems (Windows) | Use `pnpm --filter @vintage/api dev:local`, which sets `CONVEX_TMPDIR` for you |
| `uv` fails downloading from PyPI (TLS handshake errors) | A network or proxy issue; retry, try `UV_NATIVE_TLS=1`, or rely on the `botcore` CI lane |
| `commands.manifest.json is stale` | `pnpm manifest:write` and commit it |
