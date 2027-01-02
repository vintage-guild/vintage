# Architecture

> Audience: contributors and their agents. Read this once to understand how Vintage fits
> together and which foundation projects it builds on. Durable rules live in
> [AGENTS.md](../AGENTS.md); the full plan and its reasoning live in [PLAN.md](../PLAN.md).

## Status legend

This document describes the target architecture. Each part is marked:

- ✅ **built**: exists on `main` and is tested
- 🚧 **in progress**: partly built or being built now
- 📋 **planned**: designed in PLAN.md, not started

## The idea in one paragraph

Every capability in Vintage is a **command**: a typed operation with a Zod input schema, a
minimum permission tier, and a structured result. Commands live in **modules** that own their
own data. One **registry** runs every command the same way no matter who asks: the website, a
Discord button, an agent over MCP, the CLI, or the hosted guild agent. Surfaces are thin; they
translate a request into a registry call and render the result. This is
**Agent-First Development (AFD)**: commands first, validated from the CLI/MCP, UI last.

## System overview

```mermaid
flowchart TB
    subgraph Surfaces
        WEB["Website 🚧<br/>apps/web · FAST-AF"]
        DISCORD["Discord 🚧<br/>buttons · slash commands"]
        MCP["Agent harnesses 🚧<br/>Claude · Codex · afd-cli"]
        AGENT["Hosted guild agent 🚧<br/>OpenAI Agents API"]
        ADDON["WoW addon 🚧<br/>import/export strings"]
    end

    subgraph Gateway["apps/gateway · Vercel 🚧"]
        GMCP["/mcp (stateless)"]
        GDISC["/discord/interactions"]
    end

    subgraph API["apps/api · Convex ✅"]
        REG["guild-kit registry ✅<br/>caller · tier · validation · confirm"]
        subgraph Modules
            ID["identity ✅"]
            RAIDS["raids ✅"]
            COORD["coordinator 🚧"]
            POLLS["polls 🚧"]
            LOOT["loot 🚧"]
        end
    end

    WEB -- "commands.read / commands.run" --> REG
    DISCORD --> GDISC --> REG
    MCP --> GMCP --> REG
    AGENT --> REG
    ADDON <-. "paste strings" .-> WEB
    REG --> Modules
```

## Foundation projects

Vintage builds on a set of projects maintained by Bloodfen (Falkicon). They are dependencies,
not copies: when one has a bug or a gap, file it upstream (see [Upstream](#upstream-feedback)).

| Project | What it is | Where Vintage uses it | Status |
|---|---|---|---|
| [AFD](https://github.com/lushly-dev/afd) | Agent-First Development framework: command definitions, `CommandResult`, MCP server/client/CLI, testing helpers | `guild-kit` builds on `@lushly-dev/afd-core` 2.4; `/mcp` (`apps/gateway`) uses `afd-server`'s stateless `createMcpHandler` (`toolStrategy: 'lazy'`); `apps/cli` wraps `afd-cli` (`--transport streamable-http`) | ✅ core · 🚧 MCP |
| [botcore](https://github.com/lushly-dev/botcore) | Shared repo tooling for agents: commands, skills, plugins, one MCP server | `tooling/botcore` plugin + `vintagebot` CLI (`module-new`, `repo-check`); `botcore.toml` gates and skill seeding | ✅ |
| [FAST-AF](https://github.com/lushly-dev/fast-af) | FAST Element v3 runtime with AFD extensions: Definition Schema, `@command`, router, `violet-elements` primitives | Website components in `packages/ui-kit` (with `@command` actions and a Custom Elements Manifest) and the `apps/web` shell on the router. Not on npm yet, so the built packages are vendored in `vendor/`, pinned to a commit ([VENDORED.md](../vendor/VENDORED.md)) | ✅ vendored · 🚧 used |
| [Violet](https://github.com/lushly-dev/violet) | Design-token engine: inheritance tree of token nodes, build-time export | Not used yet: its CLI can't export from in-repo files in CI (spike Q14, upstream [lushly-dev/violet#30](https://github.com/lushly-dev/violet/issues/30)). `libs/design-tokens` keeps Violet's node model in plain DTCG so switching later only swaps the build script | 📋 |
| AFD site design system | Brand language (palette, type roles, motion, voice) for the AFD site | The `afd-site` base node in `libs/design-tokens`, reskinned by the `vintage` node | ✅ |
| [Mechanic](https://github.com/Falkicon/Mechanic) | WoW addon dev hub: diagnostics, library sync, sandbox tests, release commands | Addon library management (`addon/Vintage/Libs/libs.json`), lint and offline tests, live diagnostics on the Forever client | 🚧 libraries synced; MCP checks not yet run on the addon |
| FenCore · FenUI · MechanicLib | WoW addon libraries: pure logic domains, themeable widgets with design tokens, Mechanic integration | The `Vintage` addon's results and secret-value checks (FenCore), its raid window (FenUI), and Mechanic tests. `pnpm tokens:build` writes the FenUI theme into the addon; FenUI applies theme colors only globally, so Vintage registers its themes without switching to them (PLAN Q13) | 🚧 embedded in the addon scaffold |

Outside that set, the main platforms are **Convex** (database, functions, crons), **Vercel**
(website and gateway hosting), **Better Auth** (Discord sign-in, MCP OAuth), **Discord**
(identity and the bot), and **WoW: Forever** (client 1.60.x, the Mainline API family).

## Core concepts

| Term | Meaning |
|---|---|
| **Command** | A named operation (`character-add`) with a Zod input, a minimum tier, and a handler returning `CommandResult`. Kebab-case `<noun>-<verb>`, per AFD. Defined with `commandsFor<Deps>()` from `guild-kit` |
| **Registry** | The single execution path in `guild-kit`: lookup → tier check → input validation → (dryRun → confirm token for destructive commands) → handler. Every surface uses it |
| **Guild rank** | Standing in the guild, from Discord roles: Officer, Raid Leader, Raider, OnO (One Night Only) Raider, Flex Raider, Recruit, Member, Friend. The coordinator uses it for priority |
| **Tier** | Permission level derived from rank: `public < member < recruit < raider < leader < officer`. Friends and unranked accounts are `public`. Written only by `member-sync` |
| **Caller** | Who is calling, resolved by the host before a command runs: surface, guild, tier, member id |
| **Module** | A workspace package under `modules/` that owns one feature area and its data |
| **Contract** | `src/contract.ts`: a module's public types, command names, and events. The only file other modules may import |
| **Store port** | An interface (e.g. `IdentityStore`) that commands depend on. `apps/api` adapts it to Convex; tests use an in-memory store |
| **Component** | A module's Convex component (`modules/<m>/convex`): its tables and internal functions, invisible to other modules |
| **Confirm token** | A short-lived HMAC token bound to a command, its exact input, and the caller. Destructive commands return a preview plus a token; the real call must present it |
| **Manifest** | `commands.manifest.json`: every command's name, tier, and schemas. CI diffs it; breaking changes need a label |
| **Event** | A cross-module notification (`raid-completed`) on the core event table, fanned out by the scheduler |

## How a command runs

```mermaid
sequenceDiagram
    participant S as Surface (web, Discord, MCP, agent)
    participant H as Host (apps/api, apps/gateway)
    participant R as guild-kit registry
    participant C as Module command
    participant D as Store port → Convex component

    S->>H: request (name, input, credentials)
    H->>H: resolve caller (session / OAuth token / interaction)
    H->>R: execute({ name, input, caller }, deps)
    R->>R: tier allowed? input valid?
    alt destructive and no confirm token
        R->>C: handler(input, { dryRun: true })
        C-->>R: preview
        R-->>S: preview + confirmToken (5 min)
    else
        R->>C: handler(input, { dryRun: false })
        C->>D: read / write through the port
        C-->>R: CommandResult
        R-->>S: CommandResult
    end
```

Unknown commands and commands above the caller's tier get the same `COMMAND_NOT_FOUND`
answer, so surfaces never reveal what a caller can't run. So do `systemOnly` commands
(`member-sync`) for every caller but the system one, whatever its tier.

## Layers and boundaries

```
apps/      composition and transport (Convex app, Vercel gateway, website, CLI)
modules/   features with their own data (identity, raids, coordinator, polls, loot, …)
packages/  platform glue (guild-kit, agent, ui-kit, testing, config)
libs/      pure, platform-free logic (wow-data, comp-solver, bridge-format, …)
```

Current packages:

| Package | Layer | What it is | Status |
|---|---|---|---|
| `libs/wow-data` | lib | Classes, specs, raid roles, per game flavor (`forever`, `retail`); raid difficulties and retail's raid catalog from Blizzard's journal (`pnpm raids:retail`); buff spell tooltips per flavor and retail's raid buff catalog (`RETAIL_RAID_BUFFS`) | ✅ (retail catalog fetched from the journal 2026-12-10) |
| `libs/features` | lib | Feature flags the site, the gateway, and apps/api read (`featureOn`); `polls` is off | ✅ |
| `libs/comp-solver` | lib | Raid-comp scoring: selected roster, bench, and gaps with reasons, from signups, group size, and a role/buff template (`solveComp`); the event-kind rules (sizes and default comps for raids, dungeons, Mythic+, battlegrounds, other; retail's flex 10–30 and Mythic 20); per flavor: retail's raid buffs and debuffs, default role targets by size and difficulty, and party priorities | ✅ built and tested; used by `comp-suggest` in raids |
| `libs/discord-kit` | lib | Interaction signature verification, response/embed/component builders, timestamps, rate-limit-aware REST client | ✅ |
| `libs/forever-api` | lib | Blizzard's WoW: Forever profile API: client-credentials token, character profile, equipment, media, guild roster, items and their icons; the user sign-in grant (`wow.profile` scope) for `/profile/user/wow`; Zod-checked responses, 404 as null, `ForeverApiError` with `retryable` | 🚧 built and tested; checked live against Blizzard US (2026-11-07) |
| `libs/design-tokens` | lib | DTCG token nodes and exporters: CSS themes, TS map (`discordColor`), FenUI Lua theme | ✅ |
| `libs/bridge-format` | lib | Game ↔ web paste strings: import/export Zod schemas, LibSerialize + LibDeflate compatible codec, golden fixtures | ✅ TS side and the addon's Lua side (`addon/Vintage/Core/BridgeFormat`) built; each decodes the other's golden fixtures in CI |
| `libs/loot-core` | lib | Pure, platform-free `LootMethod` contract, registry, Mainspec over Offspec (`msos`), and Loot Council (`council`) methods (#26, #27); one BIS win per slot (`bisConflict`), twinned in the addon's `Core/BisSlots.lua` | ✅ built and tested; used by `modules/loot` |
| `libs/loot-table` | lib | Curated dungeon/raid loot data (instance, boss, slot, quality, item id) and its search index, written by `scripts/write-loot-table.mjs` from Blizzard's Forever item API and Wowhead's Forever tooltips (#420); gear slots and reading a Wowhead gear planner link; Forever's tier tokens and the slot each fills, twinned in the addon's `Core/Tokens.lua` | ✅ built and tested; a snapshot of gear: `modules/loot` looks up what the loot log has and it doesn't |
| `packages/guild-kit` | package | Commands, tiers, registry, confirm tokens, manifest; the time-zone rule server and website share (`/zoned`) | ✅ |
| `packages/testing` | package | Test callers, clock, registry helpers | ✅ |
| `packages/ui-kit` | package | Web composites on FAST-AF + violet-elements: sticky site header with section context, hero and figures, class/role badges, character form (`@command` → `character-add`), the armory card (`vintage-armory-card`: portrait, level, item level, gear, link/refresh/unlink, a Verified or Unverified badge), a character's raid setup (`vintage-raid-setup`: main, raid spec, roles, Edit details, Remove), Battle.net sign-in (`vintage-battlenet-connect`: connect/disconnect, and Link or Add for characters not registered yet), signup and sign-in cards, the boss ledger, theme switch, the officers' assistant panel (`vintage-agent-panel`, on Violet's conversation elements) and answer markdown built from text (`vintage-markdown`); a `CommandClient` port (implemented over Convex in `web-session`); Violet → Vintage token bridge; Custom Elements Manifest | ✅ |
| `packages/agent-runtime` | package | The hosted agent's runtime: an OpenAI Agents API client over fetch, the turn loop that answers function calls (retries transient errors, never returns a stale turn), and the `afd-discover` / `afd-detail` / `afd-call` registry tools that turn every mutation into a pending confirmation; progress from the session's event stream (`events`, `onProgress`) and stopping a turn (`isCancelled`); a scripted fake runtime with a scripted stream | 🚧 built and tested; checked live against the Agents API on the local backend; the event stream's shapes from a live probe |
| `packages/decisions` | package | Bounded questions (predicate, choice, score) over the OpenAI Decisions API, threshold readers, threshold picking from labeled examples, a ledger guard, and a scripted fake | 🚧 built and tested; used by the `/ask` router and the digest note triage |
| `packages/web-session` | package | The website's connection: Discord sign-in (Better Auth cross-domain client), the signed-in `WebSession` (`member-me` plus the Discord avatar), and a `CommandClient` over Convex `commands:read`/`run` plus live `watch` subscriptions (`ConvexClient.onUpdate`) | ✅ built, tested, and wired into `apps/web` |
| `modules/identity` | module | Members, characters, guild ranks, role → rank map, role sync planner | ✅ |
| `modules/coordinator` | module | The raid coordinator loop on a 5-minute cron: signup posts, reminders (pings + optional DMs), officer digest, lock, final roster, addon import string, the raid summary once an export is recorded (#221); raid-night polls whose winning time becomes a raid (#64); opt-out attendance and the weekly plan post (second-guild plan D); `CoordinatorAction` log | 🚧 built, tested, and run live on the test server, with signup buttons through the gateway |
| `modules/raids` | module | Schedules (DST-safe recurrence), raid events, signups, roster groups, `comp-suggest`, `raid-export-check` (an addon export matched to its raid, read-only: the site's Tonight tab, `/vintage event check-export`, and `/mcp`), `raid-export-record` (officers: attendance kept, drops and loot council awards handed to loot, first kills to progress's `kill-record`, the raid completed) and `attendance-list`; emits `signup-changed`, `raid-completed`, and `raid-recorded` | ✅ built and tested; driven by the coordinator (`schedule-materialize`, `raid-create`) |
| `modules/loot` | module | The loot host (PLAN §5): drops from `raid-export-record` (`loot-list`), pluggable loot methods via `libs/loot-core` (`loot-methods-list`, `loot-method-configure`), candidate ranking (`loot-candidates`, reading wishlist interest through `@vintage/wishlist/contract`), destructive officer awards (`loot-award`), and history (`loot-history`, with the loot council awards a raid export brings in from RCLootCouncil); Gargul's exports with officers' corrections, BIS slots, and raid tiers (`gargul-*`, `bis-slots-get`, `loot-log-get`, `loot-tier-*`; [gargul-loot](features/active/gargul-loot/gargul-loot.plan.md)); `drops`, `methodConfigs`, `awards`, `importedAwards`, `gargulAwards`, and `tiers` tables (#26, #27, #29) | ✅ built and tested; `msos` and `council` methods active |
| `modules/logs` | module | The guild's Warcraft Logs reports: boss fights and who was in them (`log-report-list`, and `log-report-record` for the sync four times a day in `raidLogs.ts`), read by the weekly recap for raids without an addon export; `reports`, `firstKills`, and `parses` tables ([weekly-recap](features/active/weekly-recap/weekly-recap.plan.md)) | ✅ built and tested against the live Forever API with the memory store |
| `modules/wishlist` | module | Per-character ranked wishlists (`wishlist-set`, `wishlist-get`, `wishlist-list`) exposed to `loot` via `WishlistReader` in `/contract`, and best-in-slot lists (`gear-set`, `gear-get`, `gear-link-read`), edited on the website's `/gear`; `entries` and `gearLists` tables (#27) | ✅ built and tested |
| `modules/polls` | module | Polls, ballots, and surveys (v2, #65) shared by Discord, the website (`/polls`, `/surveys`), and MCP: contract, store port, memory store, pure tally (single, multi, instant-runoff ranked) + survey CSV export, Discord invite embeds & non-responder nudges | ✅ commands, surveys, and Convex component built and tested, registered in apps/api, `poll-sweep` cron every 5 minutes |
| `modules/progress` | module | Raid progression: the launch raids and their bosses as data, `findBoss` (a game encounter to a boss, by name until the encounter ids are known), `kill-record` (leader; the same kill twice is one entry), `progress-get` (member) with first kills, next target, and the latest kill's loot; `kills` component | ✅ built and tested; shown on the home page; Convex component not yet pushed to a deployment |
| `modules/agent` | module | The hosted guild agent's data and commands: `agent-ask` (with page context), `agent-run-get`, `agent-runs` (by thread), `agent-cancel`, `agent-confirm` / `agent-decline`, and the officers' `agent-status` / `agent-pause` / `agent-resume` / `agent-config-set`; caps, the run ledger with live progress, sessions, confirmations, stored tool results | 🚧 built and tested; checked live on the local backend (#129); Discord `/vintage ask` live in the test server; the side panel's backend built and tested (#167); the panel docked in the officers' quarters (#168); both checked live on production (J33, 2026-10-27) |
| `modules/applications` | module | Guild applications: `application-check` and `application-submit` (public, need a Discord account and, on the site, membership of the Vintage Discord; a rolling guild limit with one officer alert per window), `application-get` / `application-withdraw` (own), `application-form-get` (the questions, which officers edit with `application-form-set`), and the officers' `application-list` / `application-review` / `application-decline` / `application-config-*`; Decisions labels; Discord: Apply buttons on the `/vintage recruiting` post (and `/vintage apply`), the review post with Accept / Ask more / Decline, the officer's private "give this role" reply, the onboarding DM once role sync promotes them (`application-onboard`, system only), reply DMs | 🚧 built and tested; labeling checked live on the local backend; Discord live (#187), its production settings and the live job left (#216). Website: `/apply` (the form and your application's status) and the quarters' Applications tab, built and tested in happy-dom; not checked in a visible browser |
| `modules/insights` | module | Raid insights from Farsight Crawler run summaries: `run-import` (raider; the `farsight.run` v1 envelope, a pinned copy of Farsight's schema), `run-delete` (officer, destructive; removes a run and its findings, refusing sent runs unless `allowSent`), per-raider findings with evidence, `insights-get` (your own; officers everyone's), `insights-optin-set`, and the officers' `insights-send` (one gated, worded DM per opted-in raider) | 🚧 labs: built and tested; import and the gate checked live on the local backend; DMs not sent live (no bot token locally); raid-shaped summaries wait on Falkicon/Farsight#22 |
| `modules/site` | module | The website's editable copy: the recruiting band (`recruiting-get` / `recruiting-set`) and the guild profile, the hero's title, facts and intro, the About page, the Discord invite, and the contact email (`guild-profile-get` / `guild-profile-set`), and the guild's accent colors over the site's themes (`guild-theme-get` / `guild-theme-set`); reads are public, writes officer; `recruiting`, `profile`, and `theme` tables, one row each per guild | 🚧 built and tested; the home band and the quarters' Recruiting tab use it; checked on the local backend, not yet pushed to the production deployment |
| `modules/armory` | module | Registered characters linked to their Forever armory entries by surname (`armory-link`, `armory-unlink`, `armory-refresh`, `armory-get`, `armory-list`); Battle.net sign-in to confirm a link (`armory-battlenet-connect-start`, `armory-battlenet-get`, `armory-battlenet-claim`, `armory-battlenet-add`, `armory-battlenet-disconnect`, the officers' `armory-battlenet-release` and read-only `armory-battlenet-holder-get`); the system-only `armory-sweep` (hourly cron), `armory-record` (the `armory:refresh` action's results), and `armory-battlenet-hold` (the OAuth callback's result, held for the member to claim); `links`, `battleNetLinks`, and `battleNetRefusals` components | 🚧 labs: built and tested; J49 run live on the local backend against Blizzard US (2026-11-07); the characters page's Armory and Battle.net sign-in sections (built and tested in happy-dom and the dev fixtures); not deployed; no Discord surface |
| `apps/api` | app | Convex: composes components, command surface, crons; Discord sign-in for the website (Better Auth 1.7, installed locally in `convex/betterAuth`, `/api/auth`, with database-backed rate limiting in `betterAuth.rateLimit` for `/oauth2/register` and auth routes), and OAuth 2.1 for MCP clients (`@better-auth/oauth-provider`; `mcp:caller` resolves a token to the member; `/gateway/mcp/tools` and `/call` with per-member rate limiting in `mcpRateLimits`), with the caller resolved from the token's Discord id and a member sync on each sign-in | ✅ sign-in live on https://vintageguild.gg; on a hosted deployment missing its env, sign-in fails with an error instead of falling back (`src/auth-env.ts`). MCP OAuth, `/oauth2/register` DB rate limiting, and `/gateway/mcp/*` routes built and tested locally; Better Auth 1.7 schema (`rateLimit` table), `mcpRateLimits`, and hosted IP-header verification not yet deployed |
| `apps/gateway` | app | Vercel functions: `/mcp` (stateless AFD 2.4 `createMcpHandler` with `toolStrategy: 'lazy'`, `src/vercel-mcp.ts`) and its RFC 9728 sign-in metadata (`/.well-known/oauth-protected-resource`), plus `/discord/interactions` (signature check, PING, `/vintage ping`; signup buttons and modals forwarded to Convex, `src/vercel.ts`) | 🚧 `/discord/interactions` and sign-in metadata deployed on Vercel (`vintage-gateway`); `/mcp` handler built and tested, not yet deployed |
| `apps/cli` | app | Thin CLI wrapper (`@vintage/cli`) around `@lushly-dev/afd-cli` 2.4 pointing `connect`, `call`, and `shell` at `/mcp` over `--transport streamable-http` | 🚧 built and tested, not yet verified against a live `/mcp` deploy |
| `apps/web` | app | The website: Vite SPA on the FAST-AF router; the home page (hero, raids, progression, recruiting, roster, news with the coordinator log and polls) plus about, profile, and characters pages; a sticky header that follows the page's sections; `data-theme` switching; self-hosted fonts. In dev, an in-memory guild behind the real registry (including a coordinator tick against a fake Discord) seeds the pages through commands. The home page composes by the session's tier (visitor, member, officer) with a dev `?as=` switch (fixture personas, or `live` for the real server); Discord sign-in through `@vintage/web-session`, with Sign in in the header and Sign out in the member menu; `/oauth/sign-in` and `/oauth/consent` for MCP clients connecting (#9); deployed on Vercel at https://vintageguild.gg on every push to `main` | 🚧 |
| `vendor/*` | vendored | Built FAST-AF: `@lushly-dev/fast-element`, `@microsoft/fast-router`, `@lushly-dev/violet-elements`. Never edited; re-synced by script | ✅ used by `ui-kit` and `web` |

Dependencies only point down: `apps → modules → packages → libs`. Modules reach each other only
through `/contract`. Libs never import Convex, Discord, OpenAI, Vercel, or FAST-AF (including violet-elements). These rules
are enforced by `pnpm check:boundaries`; the full table is in PLAN.md §4.1.

## Data

- **Each module owns its tables** in its own Convex component (`modules/<m>/convex/schema.ts`).
  `apps/api/convex/convex.config.ts` composes the components. ✅ (every module)
- **App-level tables** in `apps/api/convex/schema.ts`: `events` (the cross-module bus).
  ✅ schema · 📋 bus, deferred (#261): modules still publish through their sink ports, but
  `apps/api`'s sink stores nothing until a subscriber needs it. Reactions run through the
  scheduler instead. The table and its existing rows stay until #261 decides what happens to
  them. The Discord role → rank map belongs to identity (`roleRanks`). ✅
- **Crons** in `apps/api/convex/crons.ts`: role sync every 15 minutes keeps ranks and tiers in
  step with Discord roles. ✅ (runs in production). The poll sweep
  every 5 minutes opens due drafts and closes due polls. ✅ The agent sweep every hour deletes
  Agents API sessions idle for an hour and expires unconfirmed changes. 🚧 The armory sweep every
  hour asks Blizzard again about linked characters not checked in 12 hours. 🚧
- **Every record carries `guildId`**, even though Vintage is single-guild today.
- **Codegen** (`convex/_generated`) is committed. Regenerate with
  `pnpm --filter @vintage/api dev:local`, which runs an anonymous local backend (no account).

## Surfaces

| Surface | How it works | Status |
|---|---|---|
| Website | FAST-AF components calling `commands.read` (live queries) and `commands.run` (mutations) through ui-kit's `CommandClient`; themed by design tokens. Shell, pages, and components built; Discord sign-in and the Convex client are wired; deployed on Vercel as `vintage-web` | 🚧 |
| Discord | Serverless: interactions hit `/discord/interactions` in `apps/gateway` (Ed25519-verified, 3s deferred ack); posts, DMs, and member lists are REST calls through `libs/discord-kit`. The Discord app and its bot are named Random (the raven); the endpoint is deployed on Vercel (`vintage-gateway`) and live in the test server. `/vintage ask` is forwarded to Convex like `/vintage poll` (live in the test server). `/vintage help` and each group's `help` answer privately from `help-get`, built from the slash command definitions for the reader's tier (#155; built and tested, not deployed) | 🚧 |
| MCP | `/mcp` (`apps/gateway`, `src/mcp.ts`) on AFD 2.4's stateless `createMcpHandler` (MCP 2026-07-28 + 2025 fallback); AFD meta-tools (`afd-discover`, `afd-detail`, `afd-call`, `afd-batch`, `afd-pipe`) filtered per caller tier; confirm-token flow for destructive commands; Better Auth 1.7 OAuth + per-member rate limit in Convex | 🚧 built and tested; not yet deployed or verified live from Claude |
| CLI | `apps/cli` (`@vintage/cli`): `afd-cli --transport streamable-http` pointed at `/mcp` | 🚧 built and tested; not yet verified live |
| Hosted agent | OpenAI Agents API sessions driven from a Convex action; three registry tools run as the asking member; changes only through `agent-confirm` (PLAN §3.10). Reachable through `agent-ask` from any surface. Discord: `/vintage ask` answers privately by editing the deferred reply, with Confirm and Drop buttons per prepared change (`apps/api/src/discord-agent.ts`). A Decisions router answers off-topic and officer-only questions without a turn | 🚧 |
| WoW addon | `addon/Vintage` for WoW: Forever, to ship on CurseForge (Weekly layout: pure `Core/`, WoW-facing `Bridge/`, FenUI `View/`, kebab-case Executor actions); exchanges versioned strings with the website (`libs/bridge-format`) | 🚧 scaffold built and tested on a fake client: raid window, slash commands, saved session, settings, Mechanic tests. Not yet run in the game; importing, invites, attendance, loot, and export are the next PRs |

## Repo tooling and gates

| Gate | Command | Catches |
|---|---|---|
| Lint / format | `pnpm lint` | Biome rules, import order, complexity |
| Boundaries | `pnpm check:boundaries` | Upward deps, cross-module internals, escaping imports, cycles, `module.json` `dependsOn` out of sync with `package.json` |
| Agent docs | `pnpm check:agent-docs` | AGENTS.md budget, broken links, missing skills or module docs |
| Conflict markers | `pnpm check:conflict-markers` | a tracked file (outside `vendor/`) still holds `<<<<<<<`, `=======`, or `>>>>>>>` lines |
| Vendor | `pnpm check:vendor` | `vendor/` pin and VENDORED.md disagree, missing LICENSE, tests or maps copied in |
| Manifest | `pnpm check:manifest` | Stale `commands.manifest.json` |
| Lockfile | part of `validate:final` | Stale `pnpm-lock.yaml` |
| Types and tests | `pnpm type-check`, `pnpm test:run` | TypeScript 6 (`tsc6`), Vitest |
| Build | `pnpm build` | `apps/web` Vite build; ui-kit Custom Elements Manifest missing an element or `@command` |
| Gate self-tests | `pnpm check:scripts` | The CI selection, boundaries, contract-break, conflict-marker, lockfile, vendor, DCO, and PR-title logic |

CI runs a `select` job that decides which lanes a change needs (TS, contract, addon, botcore,
workflow contracts), then a single required check, **`ci-ok`**, that fails if any owed lane
didn't pass. `select` also verifies PR commit sign-offs and the PR title. Locally,
`pnpm validate:final` runs the same gates; the pre-push hook runs it for you. On a push to `main`,
once `ci-ok` passes, `deploy-convex` deploys `apps/api` to production Convex
([docs/operations/production.md](operations/production.md)).

botcore's `vintagebot` exposes repo commands to people, CI, and agents:
`vintagebot module-new <name>` scaffolds a module that already passes every gate and adds it
to area-ownership, CODEOWNERS, commitlint scopes, and the issue-form Area dropdowns.

## Agent-native workflow

- **AGENTS.md** routes agents to commands, invariants, and skills; it stays short on purpose.
- **Skills** in `.claude/skills/` (shared with Codex): botcore-seeded generic skills plus
  `vintage-*` project skills, loaded on demand.
- **Self-review:** every PR is reviewed before its commit with the `vintage-review` skill: claims
  first, lanes by changed path, fixes in the PR, two passes (a third only for a merge blocker),
  recorded in the PR's Review section. Read-only reviewer agents in `.claude/agents/` (general,
  security, addon) take lanes that need a fresh context; all share one report contract.
- **Issues** follow the `agent-task` form (context, goal, non-goals, acceptance criteria);
  `fleet:candidate` marks work bounded enough for an agent.
- **Attribution:** the human driving a change authors and signs off its commits; AI help is
  disclosed with `Assisted-by:`, never `Co-authored-by:` (see AGENTS.md).
- **Model routing:** [operations/model-routing.md](operations/model-routing.md).

## Upstream feedback

When the bug or gap belongs to a foundation project, file it there, link it from a Vintage
issue labeled `upstream:<project>`, and keep any local workaround small and commented with the
link. Known items are tracked in PLAN.md §7.5.

## Where to go next

| You want to… | Read |
|---|---|
| Set up your machine | [SETUP.md](../SETUP.md) |
| Add or change a command | `.claude/skills/vintage-afd-commands` |
| Add a module or table | `.claude/skills/vintage-convex-modules` |
| Understand the why behind a decision | [PLAN.md](../PLAN.md) and `docs/features/` |
| Pick up work | The [Vintage MVP project](https://github.com/orgs/vintage-guild/projects/1) |
