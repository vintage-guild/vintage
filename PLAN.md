# Vintage — Guild Platform Plan

> Status: **v3, re-baselined 2026-12-05 for the first raid; status updated 2026-12-16** (§8) · Created 2026-10-25 · Owner: Bloodfen · Stakeholder: Stridulent (GM)
>
> A guild platform for **Vintage** on WoW: Forever: an autonomous raid coordinator, guild website, loot system, and in-game addon — all on one typed command surface that people, Discord, and AI agents share.

---

## 1. Vision

Vintage runs its raids out of Discord, spreadsheets, and memory. This project replaces that with one system that:

- **Coordinates raids on its own.** Posts signups, reminds people, flags comp gaps, locks the roster, and hands the raid leader a one-click invite list.
- **Is the guild website.** Public pages for recruitment and progress; a member area for profiles, signups, wishlists, and loot; an officer area for configuration.
- **Uses Discord as identity.** Everyone signs in with Discord. Discord roles *are* the guild ranks — nothing is managed twice.
- **Bridges into the game.** An addon forms the raid, records attendance and loot, and shows loot priority when items drop.
- **Is agent-native.** Every capability is an [AFD](https://github.com/lushly-dev/afd) command reachable over MCP and CLI, so officers and contributors can manage the guild through agent harnesses (Claude, Codex, a hosted guild agent) with the same permissions they have on the website.
- **Grows by modules.** Guild members can contribute features without turning the codebase into a monolith.

Prior art exists (CoGM for guild management, Forever Loot Manager for in-game master-loot auctions, RCLootCouncil, ThatsMyBIS). None of them share one command surface across website, Discord, addon, and agents, and none run the raid calendar for you. That is the gap Vintage fills.

### Principles

1. **Commands are the product (AFD).** One typed command definition drives the web UI, Discord, MCP tools, CLI, and the hosted agent. Interfaces are thin.
2. **Deterministic rules, human-toned delivery.** Code decides schedules, reminders, comp scoring, and loot priority. The AI drafts friendly copy, answers questions, and calls commands — it never decides who gets loot.
3. **Discord is the source of truth for people and ranks.**
4. **Modules own their data.** No module reads another module's tables; they talk through commands and events.
5. **Pure logic lives in libs.** Most behavior is testable without Convex, Discord, or WoW.
6. **Swappable policies.** Loot methods and coordinator rules are configuration, chosen per raid — not baked in.
7. **Web standards first.** FAST-AF web components themed by Violet tokens; no heavyweight app framework.
8. **Improve the foundations.** AFD, botcore, Mechanic, FenCore, FenUI, Violet, and FAST-AF are Bloodfen's projects. Gaps get fixed upstream, not patched here (§7.5).

### Non-goals (for now)

- Replacing Warcraft Logs, boss mods, or WeakAuras.
- Live in-combat data streaming from the game (the addon syncs on reload/logout, or via copy/paste).
- Multi-guild SaaS. Every record carries a `guildId` so this stays possible, but it isn't a goal.
- Publishing our packages to npm. Everything is `workspace:*` in-repo; the CLI runs from the repo.

---

## 2. Key dates

| Date | Event | Implication |
|---|---|---|
| 2026-10-27 → 11-03 | Forever early name reservation | Lock in "Vintage" |
| **2026-11-04** | WoW: Forever launches (3 pm PST) | Foundation live; coordinator testable on dungeon/attunement runs; addon API spike against the live client |
| **2026-12-09** | Barrow Deeps, Hyjal Summit, Onyxia's Lair unlock | Coordinator + addon + loot must be raid-ready. **This is the real deadline.** The code is built; what's left is the raid-ready list in §8 |

Sources: [Icy Veins roadmap](https://www.icy-veins.com/wow-forever/roadmap), [wowforever.co](https://wowforever.co/release-date/).

---

## 3. Architecture

### 3.1 System overview

```mermaid
flowchart TB
    subgraph Surfaces["Surfaces (thin)"]
        WEB["Guild website<br/>apps/web · FAST-AF + Violet tokens"]
        DISC["Discord<br/>slash cmds · buttons · DMs"]
        HARNESS["Agent harnesses<br/>Claude · Codex · afd-cli"]
        ADDON["WoW addon<br/>import/export strings"]
    end

    subgraph Gateway["apps/gateway · Vercel functions (Node)"]
        GMCP["/mcp · afd-server, stateless"]
        GDISC["/discord/interactions"]
    end

    subgraph Core["apps/api · Convex"]
        REG["AFD command registry<br/>+ guild-kit policy (permission, guildId, dryRun/confirm)"]
        AUTH["Better Auth<br/>Discord provider · MCP OAuth · role sync"]
        AGENT["Hosted guild agent<br/>Convex action · OpenAI Agents API"]
        EVT["Events table + crons + scheduler"]
        subgraph Mods["Modules (Convex components)"]
            ID[identity]
            RAIDS[raids]
            COORD[coordinator]
            LOOT[loot + methods]
            WISH[wishlist]
            SITE[site]
        end
    end

    WEB -- "Convex client: commands + live queries" --> REG
    DISC --> GDISC
    HARNESS --> GMCP
    ADDON <-. "paste (later: companion)" .-> WEB
    GMCP --> REG
    GDISC --> REG
    AGENT --> REG
    REG --> Mods
    AUTH --> REG
    EVT --> Mods
    COORD -- "Discord REST: posts, edits, DMs" --> DISC
```

Three runtimes, each for a reason:

- **Convex** holds data, commands, crons, and the agent. The website talks to it directly (commands are Convex functions; live queries power the roster board).
- **Vercel functions** host the two endpoints that need a public HTTP surface: `/mcp` (`afd-server`'s stateless handler on the v2 SDK) and `/discord/interactions` (Ed25519 signature check, 3-second ack). Both call Convex. If Convex HTTP actions prove sufficient for both, the gateway can be folded into `apps/api` later.
- **Vercel static hosting** serves the website.

### 3.2 Stack

| Concern | Choice | Notes |
|---|---|---|
| Command framework | `@lushly-dev/afd-core`, `afd-server`, `afd-client`, `afd-cli`, `afd-testing`, `afd-adapters` **2.2** | Zod schemas drive validation, docs, CLI flags, Discord options. 2.2 adds the stateless Streamable HTTP handler and client transport (in progress in a separate AFD session) |
| MCP | `afd-server`'s stateless handler on `@modelcontextprotocol/server` **2.3** (2026-07-28 spec, per-request `createMcpHandler`) | See §3.7 |
| Data + backend | **Convex** (Starter plan to begin) | Realtime queries, TypeScript end to end, crons + scheduled functions, components for module isolation |
| Auth | **Better Auth 1.8** via `@convex-dev/better-auth`, Discord provider only, `@better-auth/mcp` plugin as the OAuth server for MCP clients | Roles synced from Discord; non-members see public pages only |
| Hosting | **Vercel** for the website + gateway | Hobby plan cannot deploy a private GitHub-org repo: one Pro seat or a public repo (Q10) |
| Discord bot | **HTTP interactions endpoint** (serverless) + REST calls from Convex actions | No always-on gateway process for MVP |
| Intelligence | **OpenAI Agents API** (hosted sessions) driven from Convex actions; tools come from the registry. **Decisions API** for bounded labels inside deterministic rules | `gpt-6.1-terra` (medium) for `/ask`, Terra (low) for short copy, `gpt-6-luna` behind Decisions, `gpt-6.1-sol` for comp/strategy (§3.10, [research note](docs/research/openai-agents-decisions.md)) |
| Web UI | **FAST-AF** (FAST Element v3 + AFD) with `violet-elements` primitives and its Router, Vite | `afd-adapters` renders `CommandResult`s; themed by Vintage tokens (§3.8, §3.9) |
| Design system | **AFD site** design language + **Violet** token engine (`afd-site → vintage → dark/parchment`) | Build-time export to CSS, TS, and a FenUI Lua theme; plain-DTCG fallback |
| Addon | **`Vintage`** on **FenCore, FenUI, MechanicLib**, LibSerialize + LibDeflate, Ace3 as needed | Weekly addon layout (§3.6); Forever uses the Mainline API family, so these Retail libraries carry over; published on CurseForge |
| Repo tooling | **botcore** (`lushly-botcore`) + `botcore-vintage` plugin | Same commands locally, in CI, and for contributors' agents |
| Monorepo | **pnpm workspaces + Turborepo** | `--affected` CI, remote cache |

### 3.3 Command surface

Every capability is an AFD command. A command definition carries:

- name (`raid.create`, `signup.set`, `loot.award`, …)
- input/output Zod schemas
- required permission tier (derived from Discord roles, §3.4)
- `mutates`, `dryRun` support, and a confirmation requirement for destructive commands
- a human-readable result summary and an agent-facing description

**Where commands run.** Each module defines its commands in `src/commands/`. `apps/api` registers them as Convex functions through `packages/guild-kit`, which resolves the caller (web session, MCP token, Discord interaction, or the hosted agent acting for a member), checks permission, injects `guildId`, and enforces `dryRun`/confirm. A command handler calls its own module's Convex component for data. When one module needs another, it calls the other module's command through its `contract` at this layer; components never call each other.

**Same identity everywhere.** An officer's agent over MCP can run `roster.lock`; a trial's agent can only manage its own signups and wishlist. MCP clients authenticate through Better Auth's OAuth flow and act as that user.

**Contract stability.** CI generates `commands.manifest.json` (names, schemas, permissions) and diffs it on every PR. Breaking changes require a `breaking-contract` label.

**MVP command namespaces**

| Namespace | Commands | Module |
|---|---|---|
| `member` | `me`, `list`, `prefs.set` | identity |
| `character` | `add`, `update`, `remove`, `list` | identity |
| `schedule` | `create`, `update`, `list` | raids |
| `raid` | `create`, `reschedule`, `cancel`, `get`, `list`, `export` (addon string) | raids |
| `signup` | `set`, `get`, `list` | raids |
| `roster` | `lock`, `unlock`, `bench`, `move`, `remove` | raids |
| `comp` | `suggest` | raids |
| `coordinator` | `status`, `pause`, `resume`, `run` (manual tick) | coordinator |
| `loot` | `drop.record`, `award`, `history`, `method.configure` | loot |
| `item` | `upsert` (from addon exports), `get`, `search` | loot |
| `wishlist` | `set`, `get`, `list` | wishlist |
| `site` | `page.publish`, `news.post` | site |
| `agent` | `ask`, `run-get`, `runs`, `cancel`, `confirm`, `decline`; officers: `status`, `pause`, `resume`, `config-set` | agent |
| `application` | `check`, `submit`, `get`, `withdraw`, `list`, `review`, `decline`, `onboard` (system), `config-get`, `config-set` | applications |
| `run` / `insights` | `run-import`, `run-delete`; `insights-runs`, `insights-get`, `insights-optin-set`, `insights-send` | insights |
| `recruiting` | `get` (public), `set` (officer) | site |

Destructive: `raid.cancel`, `roster.remove`, `loot.award`, `character.remove`, `site.page.publish`.

### 3.4 Identity and Discord roles

- **Sign-in:** Discord OAuth only (scopes: `identify`, `guilds.members.read`).
- **Discord role → guild rank → permission tier** (Q1, answered 2026-10-25 from the Vintage Discord). The role → rank map is officer-editable config keyed by Discord role id, stored in the identity component's `roleRanks` table and edited with `guild-roles-get` / `guild-roles-set`; rank → tier is fixed in code (`RANK_TIER` in the identity contract):

  | Discord role | Guild rank | Tier | Can |
  |---|---|---|---|
  | `@Officer` | officer | officer | everything: guild settings, loot policy and awards, roster, schedules, site pages, agent controls |
  | `@Raid Leader` | raid-leader | leader | run the night: roster moves, comp, schedules, coordinator controls; no loot policy or site admin |
  | `@Raider` | raider | raider | sign up, wishlist, standings and loot history; **first dibs** in coordinator priority |
  | `@OnO Raider` | ono-raider | raider | same permissions as Raider; seated after Raiders, before Recruits |
  | `@Flex Raider` | flex-raider | raider | same permissions as Raider; pulled in by availability and comp needs |
  | `@Recruit` | recruit | recruit | sign up, wishlist; under evaluation (~2 weeks) |
  | `@Member` | member | member | profile, characters, member pages; no raiding intent |
  | `@Friend` (Discord only) | friend | friend | add characters and sign up for raids open to them; not in the guild |
  | no rank role, or not in the server | — | public | public pages only |

  Rank and tier are separate: rank is guild standing (used for coordinator priority), tier is permission. Being in the Discord server alone grants nothing.

- **Sync:** on every sign-in (member object via `GET /users/@me/guilds/{id}/member`) and on a cron via the bot every 15 minutes (`GET /guilds/{id}/members`, which requires the Server Members privileged intent; a bot in under 100 servers can enable it in the developer portal without verification). The cron needs `DISCORD_BOT_TOKEN` and `DISCORD_GUILD_ID` in the Convex environment and is a no-op without them; members who left the server drop to `public`.
- **Characters:** members register mains/alts (name, class, spec, role), and can link each to its Forever armory entry by surname (the `armory` module; a claim, not proof). Battle.net sign-in confirms a link is actually theirs (`verified`).

### 3.5 Game ↔ web bridge

| Direction | MVP | Later |
|---|---|---|
| Web → game | Import string (LibSerialize + LibDeflate, versioned schema) pasted into the addon: roster, groups, loot method + precomputed candidate lists | Companion app writes a data file into the addon folder (Raider.IO pattern), loaded on `/reload` |
| Game → web | Export string from the addon: attendance snapshot, loot received, item data seen | Companion watches SavedVariables and uploads after logout/reload (Warcraft Logs uploader pattern) |

The string format lives in `libs/bridge-format` (TS encoder/decoder) and `addon/Vintage/Core` (Lua encoder/decoder), with **shared golden fixtures** tested on both sides in CI.

**Item data:** Forever hides new-item info until it's discovered on a server, so the addon captures item data it sees (via `C_Item.GetItemInfo` and tooltips) and uploads it with exports. The item database fills in from play.

### 3.6 The `Vintage` addon

One addon named **Vintage**, distributed on **CurseForge** so guild members install and update it through the CurseForge app. It follows the conventions of the existing Weekly addon (`_dev_/Weekly`), which already declares Forever (`16001`) with FenCore and FenUI embedded:

| Convention (from Weekly) | Applied to Vintage |
|---|---|
| `## Interface: 120100, 16001` in the TOC | `## Interface: 16001` alone: Forever is the only target (decided 2026-10-27) |
| **Core/** = pure Lua (`Actions/`, `Schemas/`), sandbox-testable | Raid builder logic, roster/groups solver, bridge-format codec, loot candidate display logic |
| **Bridge/** = WoW API adapter (`Context.lua` builds inputs, `Executor.lua` routes named actions to Core) | Action names are kebab-case and mirror service commands: `raid-import`, `raid-invite`, `raid-arrange`, `loot-capture`, `raid-export` (decided 2026-10-27) |
| `FenCoreCompat.lua`, `MechanicIntegration.lua` (optional MechanicLib registration) | Same; Mechanic dashboard, tests, perf blocks |
| `Libs/libs.json` (Mechanic library manifest) + `embeds.xml` | Libraries synced by Mechanic from `_dev_/Libs`, committed, and shipped as is; `Tools/validate.py` pins their versions (decided 2026-10-27) |
| `.pkgmeta` with `package-as`, `ignore`, and CurseForge `externals` | `package-as: Vintage`; dev-only folders and library docs ignored; no `externals`, since the libraries are committed |
| `Tools/validate.py` + `Tools/toolchain.json` (Lua 5.1, busted, luacheck) and a `quality.yml` workflow | Same validator, invoked from CI and from the botcore `addon.test` command |
| `Tests/` busted specs, `Locales/`, `Dev/` excluded from the package | Same |

**Forever API facts** (from the [1.60.1 API changes](https://warcraft.wiki.gg/wiki/Patch_1.60.1/API_changes) and Blizzard's developer Q&A):

- Forever (client 1.60.1, internal name Camelot) shares Mainline WoW's UI architecture and the vast majority of 12.1.5 APIs. It is **not** the Classic Era API. That is why Weekly, FenCore, FenUI, and MechanicLib run on it unchanged, and why Mechanic's Retail-generated API stubs should mostly cover it.
- Use the namespaced APIs: `C_Item.GetItemInfo`, `C_Spell.*`, `C_AddOns.GetAddOnMetadata`, `C_PartyInfo.InviteUnit`. Legacy globals like `GetItemInfo` are reported missing.
- Detect Forever with `WOW_PROJECT_ID == WOW_PROJECT_CAMELOT` (18) or the interface range, not by assuming Classic. Optional TOC gating: `## AllowLoadGameType: forever` (put it first).
- Midnight's secret-value restrictions are active (e.g. unit health is a secret value); trial accounts cannot send addon messages. Neither affects MVP, which uses paste strings rather than addon comms, and raid roster/loot APIs rather than unit stats.

Local development: `_dev_/Vintage` is a junction to the monorepo's `addon/Vintage`, so Mechanic finds it like the sibling addons; Mechanic's `addon.sync` links it into `_forever_/Interface/AddOns/Vintage` so `/reload` runs the checkout. The scaffold landed 2026-10-27 ([plan](docs/features/active/vintage-addon/vintage-addon.plan.md)).

Release: version in `Vintage.toc`, `X-Curse-Project-ID` in the TOC, tag `addon-vX.Y.Z` → `BigWigsMods/packager@v2` uploads to CurseForge with the `CF_API_TOKEN` secret, optionally Wago. The packager's `-t` needs a folder holding `.git`, so the workflow stages the addon's tracked files as a one-commit repository and points `-t` there ([plan](docs/features/active/vintage-addon/vintage-addon.plan.md) D11).

If the addon grows large, raid and loot features can later split into load-on-demand child addons shipped in the same CurseForge package. Start with one addon.

### 3.7 MCP surface: stateless from day one

**Target.** The **MCP 2026-07-28** spec ("MCP v2", [Cloudflare's summary](https://blog.cloudflare.com/mcp-v2)) makes the protocol stateless: no `initialize` handshake on the request path, no `Mcp-Session-Id`, `Mcp-Method`/`Mcp-Name` headers for routing and rate limiting, deterministic tool lists with `ttlMs`/`cacheScope` hints, and Multi Round-Trip Requests instead of elicitation streams. Sampling, Roots, Logging, and HTTP+SSE are deprecated. Vintage designs for that model, following a stateless MCP gateway pattern Bloodfen has used before.

**Implementation.** AFD 2.2 (in progress in a separate AFD session; this plan assumes it ships before Phase 0 wires `/mcp`) adds a stateless Streamable HTTP handler to `afd-server`, built on the official v2 SDK (`@modelcontextprotocol/server` 2.3, which implements 2026-07-28). It builds a fresh protocol object per request over AFD's shared registry and middleware, keeps nothing between requests, returns `{ fetch }` for web-standard runtimes (Vercel functions included), and takes `authInfo` from the host, so Better Auth's token check runs in front of it. `afd-client` gains the matching `StreamableHttpTransport`, and `afd-cli` connects with `--transport streamable`. The older `/sse` + `/message` path and sessions are not used. Never use the deprecated features.

- `/mcp` is `afd-server`'s stateless handler wrapping the Vintage registry; `guild-kit` supplies the permission policy and `CommandContext`.
- `apps/cli` is `afd-cli` pointed at `/mcp`.
- The hosted agent (§3.10) uses `afd-client`'s in-process Direct transport against the same registry.
- `guild-kit` keeps the transport behind one adapter. If AFD 2.2 slips, `/mcp` runs on the raw v2 SDK with the same registry and swaps back with a one-file change.

**Tool surface (AFD's meta-tools)**

Rather than one MCP tool per command (dozens of schemas loaded into every agent's context), Vintage uses AFD's grouped tool strategy and meta-tools, the same small-surface pattern botcore uses for its own MCP server:

| Tool | Does |
|---|---|
| `afd-discover` / `afd-detail` | Search and describe commands: names, schemas, examples, filtered to the caller's permissions |
| `afd-call` | Run a named command with input, through the same registry and policy as every other surface |
| `afd-batch` / `afd-pipe` | Several commands in one round trip (e.g. lock a roster, then export it) |

"Who am I and what's going on" is `member.me` and `coordinator.status` through `afd-call`. Frequent reads can be promoted to direct tools later through AFD's individual strategy if usage shows it's worth it. Tool lists are deterministically ordered and carry cache hints.

**Confirmation without sessions**

Destructive commands use a two-step flow that works on every client: a `dryRun` call returns a preview plus a short-lived signed `confirmToken`; the real call must present it. Where a client supports Multi Round-Trip Requests (`input_required`), the same confirmation is surfaced that way.

**Auth**

- Better Auth with the `@better-auth/mcp` plugin is the OAuth authorization server; members authenticate through Discord.
- Client registration order per the new spec: pre-registered clients (Claude, Codex, VS Code) → Client ID Metadata Documents (CIMD) → Dynamic Client Registration only as a deprecated fallback.
- Tokens are audience-bound to the canonical `/mcp` URI (RFC 8707 `resource`); the server advertises and returns `iss` (RFC 9207). Verify the plugin supports both in Phase 0; file upstream or wrap if not.
- `afd-call` enforces per-command permission exactly as the website does. Per-user rate limits, generous to start.

### 3.8 Design system: AFD site, reskinned for WoW

Start from the AFD site design system (`lushly-dev/afdsite`) rather than designing from scratch, then push it toward a WoW feel. Three projects split the work:

| Layer | Project | Role |
|---|---|---|
| Design language | **AFD site** (`lushly-dev/afdsite`) | The starting palette, type roles, spacing, motion, and voice |
| Token engine | **Violet** (`lushly-dev/violet`) | Holds the tokens as an inheritance tree and exports them at build time |
| Components | **FAST-AF** (`lushly-dev/fast-af`) | Web components styled only through token CSS variables (§3.9) |

**What we inherit (structure)**

| From the AFD site | Use in Vintage |
|---|---|
| `brief/design-system.json`: DTCG tokens (`$type` / `$value` / `$description`) | Seeds the `afd-site` base node in Violet |
| `site/styles.css`: primitive → semantic CSS custom properties (color, type scale, weights, leading, tracking, spacing) | Mapped onto Violet's `global` → `semantic` → `component` tiers; this file, not the JSON, is the reference where the two disagree |
| `brief/creative-brief.md`, `style-guide.md`, `motion-guidance.md`, `responsive-strategy.md` | Forked into `docs/design/` and rewritten for Vintage; they double as context for the UX reviewer agent |
| Self-hosted fonts, `font-display: swap`, preload the display face only | Keep |
| Motion is information, not decoration; snaps over fades | Keep; it suits a utility-first raid tool |
| Voice rule: diagnose, don't apologize | Keep: "Signups locked. Raid starts in 2h." not "Oops!" |

**What changes (skin)**

- **Palette:** the warm cream canvas becomes parchment; charcoal becomes dark leather/stone for app chrome. Dark is the default for the member app (people use it at night next to the game); parchment for long-form pages (news, strategy). Red/teal accents become Vintage guild colors (Q12).
- **WoW semantic tokens** the AFD system lacks, which the roster and loot UI need everywhere: item quality (poor → legendary), class colors (Blizzard's standard values), role colors (tank, healer, melee, ranged), signup status (accepted, tentative, bench, declined, no response).
- **Typography:** keep the role split (display / contrast serif / utility sans / mono) but move the display face toward a fantasy inscription. Friz Quadrata is licensed, so the web uses an open-licensed alternative; the addon keeps Friz via FenUI.
- **Ornament, sparingly:** frame borders, dividers, and icon treatment that echo WoW panels without turning the site into a theme park.

**Violet as the token engine**

```
afd-site                    base: AFD site palette, type roles, spacing, motion
└─ vintage                  WoW palette + fonts, guild colors, item quality, class, role, status tokens
   ├─ vintage-dark          member app default
   └─ vintage-parchment     long-form pages (news, strategy)
```

- **Build-time export only.** `libs/design-tokens` holds the node definitions in the repo; a build step runs the Violet CLI to export CSS custom properties (one file per theme node) and a TypeScript token map. The site never fetches tokens at runtime. Violet's runtime SDK is not used for MVP.
- **Theme switching** is CSS: exports are scoped under `[data-theme]`, and components only read `var(--…)` tokens.
- **Agents:** Violet's MCP server and inheritance tracer are useful for the UX reviewer agent and for anyone reskinning.
- **Fallback: plain DTCG.** If the Violet CLI can't export from in-repo files in CI (Q14), the same nodes live as plain DTCG JSON with explicit layering and a small script emits the same outputs. Token names and tiers follow Violet's model either way, so switching touches only the build script.

**One token source, three surfaces.** FenUI also uses tiered tokens (primitive → semantic → component). From the `vintage` nodes we generate CSS for the website, TypeScript constants for Discord embed colors, and a Lua theme table that overrides FenUI's semantic tokens in the addon, so guild colors, class colors, item quality, and signup states match on the website, in Discord, and in game. Violet has no Lua exporter today; a small script converts its JSON export until the upstream exporter ships (§7.5).

**Housekeeping found in the source:** the AFD site's `design-system.json` and `styles.css` have drifted (teal `#07bcbf` vs `#008085`; Fraunces/Inter vs Playfair Display/Darker Grotesque). Vintage forks from `styles.css` as shipped; the drift is an upstream fix.

### 3.9 Components: FAST-AF

**FAST-AF** (`lushly-dev/fast-af`) is an independently maintained FAST Element v3 runtime with AFD extensions. Per `main` as of 2026-10-11:

| FAST-AF piece | Status | Use in Vintage |
|---|---|---|
| `packages/element`: FAST Element 3.0.1 runtime + Router | Shipped | Component runtime and the SPA router for `apps/web` |
| **Definition Schema** | Shipped | Components describe their properties, events, slots, CSS properties, and commands at runtime and as a Custom Elements Manifest |
| **`@command`** | Shipped | Component actions are AFD commands returning `CommandResult`, with reactive availability. "Sign up", "bench", and "award" in the page are the same commands MCP, Discord, and the CLI run |
| `packages/violet-elements`: reusable primitives (buttons, fields, overlays/menus, tables/data grids, surfaces) | Scaffolded | The base for Vintage's primitives; missing primitives go upstream, not into Vintage |
| `packages/components`: Fluent UI WC fork | Legacy reference | Accessibility behavior patterns only |
| `plugins/fastbot-fast-af`: repo-local botcore plugin | Scaffolded | Precedent for `botcore-vintage` (§7.1) |

**Layering.** `violet-elements` explicitly excludes product components, domain composites, and app shells, which matches Vintage's split:

- **Primitives** come from `violet-elements`, themed by Vintage tokens.
- **Vintage composites** live in `packages/ui-kit`: roster board, signup card, comp summary, loot candidate list, item tooltip with quality color, class/role badges.
- **Pages and shell** live in `apps/web` and module `ui/` folders.

**Rules for `packages/ui-kit`:** read only token CSS variables; any data-changing action is a `@command` calling the matching server command; every component's schema is exported to the Custom Elements Manifest in CI; a missing primitive is filed upstream (`upstream:fast-af`) and stubbed locally with a link to the issue.

**Packaging gap:** FAST-AF isn't on npm. Until it is, Vintage vendors the built `fast-element`, `fast-router`, and `violet-elements` packages in `vendor/`, pinned to a FAST-AF commit (`vendor/VENDORED.md`). Vendored files are never edited: fixes go upstream and are re-synced with `scripts/vendor-fast-af.mjs`. When FAST-AF publishes, swap to npm and delete `vendor/` (§7.5).

### 3.10 Hosted guild agent

The agent is a member-facing assistant, not an autonomous actor. It runs where the data is and uses the same commands as everyone else.

- **Runtime:** the OpenAI **Agents API** holds the loop and a durable session per conversation (`environment: none`, no sandbox). `agent-ask` queues a run in the `agent` module and schedules a Convex action (`apps/api/convex/agent.ts`) that starts or resumes the session, answers each function call, and records the answer; `packages/agent-runtime` is the client, the turn loop, and the registry tools. It polls instead of using webhooks (one tool call answers in 9–12 s, #128). No separate service.
- **Tools:** three function tools, `afd-discover`, `afd-detail`, `afd-call`, run against the registry in a Convex mutation as the **asking member** (surface `agent`), so the agent can never do more than that member could. The agent never sees or calls `agent-*` commands.
- **Entry points:** Discord `/vintage ask` (acknowledge within 3 seconds, then follow up when the answer is ready), the officers' assistant panel in the quarters (page context, thread history, live progress, `agent-cancel`), and coordinator copywriting (`apps/api/convex/wording.ts`, a `wording` run: the agent drafts the friendly wording, and a deterministic template is the fallback if the call fails, the agent is paused, or the budget is exhausted).
- **Models:** `gpt-6.1-terra` at medium effort by default (`agent-config-set` changes it); Terra at low for short wording; `gpt-6-luna` only behind the Decisions API. Routing follows `docs/operations/model-routing.md`.
- **Guardrails:** the agent never runs a command that changes data. `afd-call` turns every mutation into a pending confirmation (destructive ones carry their real dryRun preview and token, never shown to the model), and only the member who asked can run it with `agent-confirm` (5 minutes for destructive, 30 otherwise). Every run, tool call, and confirmation is in the agent ledger (`agent-runs`). Caps count questions, not dollars, because the API reports no token usage: per member per day, per guild per month, plus a monthly Decisions cap. `agent-pause` is the officers' kill switch for the agent and Decisions alike.
- **Decisions:** `packages/decisions` asks bounded questions (predicate, choice, score) from Convex actions; consumers act only above a threshold picked from labeled examples and fall back to their non-AI behavior otherwise. Every call is a `decision` run in the same ledger. Today's consumers: the `/vintage ask` router, application labels, signup-note triage in the digest, and the insights DM gate.
- **Recruitment access:** every officer sees and acts on applications and the recruiting lines (`application-*` officer side, `recruiting-set`). A recruitment-only role is deferred (#136, Bloodfen 2026-10-27): if the GM wants the split, it becomes a **Recruiting** Discord role that narrows officer access (officer plus Recruiting together), mapped through `guild-roles-set`, not a new tier.
- **Raid insights** read Farsight Crawler's run summaries (`run-import`); per-raider findings are DM'd only to raiders who opted in, behind the Decisions gate. Crawler's raid support and `crawler-publish` are upstream (#138, Falkicon/Farsight#22).

### 3.11 Core entities

| Module | Entities (key fields) |
|---|---|
| identity | `Guild`; `Member` (discordId, roles, tier, prefs: dmOptOut, timezone); `Character` (memberId, name, class, spec, role, rolePicked, isMain; the main is the default character) |
| raids | `Schedule` (recurrence, lead times, reminder offsets, lockOffset, lootMethodId, configVersion); `RaidEvent` (scheduleId?, startsAt, status, lootMethodId, configVersion); `Signup` (eventId, characterId, status, note); `RosterSlot` (eventId, characterId, group, role) |
| coordinator | `CoordinatorAction` (eventId, rule, target, sentAt, discordMessageId) — the audit log behind "why did the bot ping me?" |
| loot | `Item` (itemId, name, quality, slot, source, discovered); `Drop` (eventId, itemId, boss, lootedBy); `Award` (dropId, characterId, methodId, methodVersion, configVersion, reason, awardedBy); `MethodState` (scope, methodId, state) |
| wishlist | `WishlistEntry` (characterId, itemId, rank, note) |
| site | `Page`, `Post` |
| agent | `AgentRun` (kind: ask, decision, wording; memberId, surface, prompt, tool calls, progress); sessions; confirmations; config (caps, model, paused) |
| applications | `Application` (discordId, characterName, spec, role, answers, labels, status, review post); config (channel, onboarding text, rolling limit) |
| insights | `Run` (imported Farsight summary); per-raider findings; opt-ins |
| core (`apps/api`) | `Event` (type, payload, emittedAt, processedAt): the cross-module bus, deferred; nothing is written to it (#261) |

Every record carries `guildId`.

---

## 4. Repo layout

GitHub: private org **[Vintage-Guild](https://github.com/Vintage-Guild)** (plain `Vintage` is taken), monorepo `vintage`. Whether the repo stays private interacts with Vercel's plan (Q10).

```
vintage/
├─ apps/                    thin shells: mount and compose, minimal logic
│  ├─ api/                  Convex: convex.config.ts composes module components;
│  │                        command registration via guild-kit, Better Auth, crons, events, agent actions
│  ├─ gateway/              Vercel functions: /mcp (afd-server stateless handler) · /discord/interactions · /health
│  ├─ web/                  guild website: public + member + officer areas
│  └─ cli/                  afd-cli configured for /mcp (`vintage …`)
├─ modules/                 features; each owns its data
│  ├─ identity/             members, characters, Discord role → tier sync
│  ├─ raids/                schedules, events, signups, roster, comp suggestions
│  ├─ coordinator/          autonomous loop: post, remind, digest, lock, announce
│  ├─ loot/                 item DB, drops, awards, history; hosts loot methods
│  │  └─ methods/           softres · council · prio · dkp · epgp · roll
│  ├─ wishlist/             per-character wishlists / BiS lists
│  ├─ site/                 officer-editable pages, news, recruiting lines
│  ├─ agent/                hosted guild agent: runs ledger, caps, sessions, confirmations (§3.10)
│  ├─ applications/         guild applications, Decisions labels, Discord review and onboarding
│  ├─ insights/             Farsight run imports, per-raider findings, opted-in DMs
│  ├─ armory/  polls/  progress/
│  └─ labs/<name>/          incubator; feature-flagged off in production
├─ libs/                    pure TS, platform-free, extractable
│  ├─ loot-core/            LootMethod contract + shared loot math
│  ├─ comp-solver/          raid composition scoring (roles, buffs, rank priority)
│  ├─ bridge-format/        game↔web string schema + golden fixtures
│  ├─ wow-data/             classes, specs, roles, buffs, raid/boss metadata
│  ├─ design-tokens/        Violet node defs (afd-site → vintage → themes) → CSS / TS / FenUI Lua
│  └─ discord-kit/          signature verification, embeds, components, timestamps
├─ vendor/                  built FAST-AF packages, pinned (VENDORED.md); never edited
├─ packages/                platform glue (knows Convex / AFD / Vercel / OpenAI / FAST-AF)
│  ├─ guild-kit/            AFD policy: caller resolution, permissions, guildId, Convex binding, dryRun/confirm
│  ├─ agent-runtime/        Agents API client, turn loop, registry tools (§3.10)
│  ├─ decisions/            Decisions API port, fake, thresholds (§3.10)
│  ├─ ui-kit/               Vintage composites on FAST-AF + violet-elements (§3.9)
│  ├─ testing/              fixtures, convex-test helpers
│  └─ config/               tsconfig + lint presets
├─ addon/
│  └─ Vintage/              the CurseForge addon (Weekly layout, §3.6)
│     ├─ Vintage.toc  embeds.xml  .pkgmeta  .luacheckrc
│     ├─ Core/              pure Lua: Actions/, Schemas/, bridge-format codec
│     ├─ Bridge/            Context.lua + Executor.lua (WoW API adapter)
│     ├─ UI/                FenUI views: raid builder, import/export, loot popup
│     ├─ Libs/              managed by Mechanic via libs.json
│     ├─ Locales/  Tests/  Tools/  Dev/
│     └─ MechanicIntegration.lua  FenCoreCompat.lua
├─ tooling/
│  └─ botcore/              botcore-vintage plugin: repo commands + skills
├─ scripts/                 ci-selection.mjs, run-final-validation.mjs, hooks/
├─ docs/
│  ├─ architecture.md
│  ├─ features/             proposed/ · active/ · completed/ (+ README index)
│  ├─ design/               (planned) creative brief, style guide, motion, responsive (forked from AFD site)
│  └─ operations/           local-validation.md, model-routing.md, cloud-sessions.md, production.md (runbook)
├─ .claude/                 skills/ (shared as .codex/skills), agents/, rules/, settings.json
├─ .github/                 workflows, area-ownership.json, CODEOWNERS, PR + issue forms
├─ AGENTS.md                routes agents to commands, boundaries, and skills
├─ INIT.md                  quick orientation for an incoming agent session
├─ botcore.toml             gates (file size, coverage, cycles) + skill seeding
├─ lefthook.yml  commitlint.config.mjs  coverage-ratchets.json
└─ PLAN.md                  this file
```

Later additions: `apps/companion/` (SavedVariables uploader).

### 4.1 What goes where

| Folder | Holds | Can depend on | Must not |
|---|---|---|---|
| `libs/` | Pure capability we own | Other `libs/`, Zod, `@lushly-dev/afd-core` (the shared result vocabulary) | Import Convex, Discord, OpenAI, Vercel, FAST-AF, or anything in `packages/`, `modules/`, `apps/` |
| `packages/` | Platform glue | `libs/`, platform SDKs | Import `modules/` or `apps/` |
| `modules/` | Features + their data | `libs/`, `packages/`, other modules' **`contract` only** | Read another module's tables or internals |
| `apps/` | Composition + transport | Anything below | Contain feature logic |
| `addon/Vintage/Libs/` | Upstream WoW libraries (FenCore, FenUI, Ace3, LibDeflate…) | — | Be edited in place (fix upstream, re-sync via Mechanic) |
| `addon/` | The Lua addon | Its `Libs/` | Re-implement loot methods in Lua (consume precomputed data); call WoW APIs outside `Bridge/` |

### 4.2 Module anatomy

```
modules/raids/
├─ module.json        name, owners, maturity (core | official | labs), dependsOn
├─ src/domain/        pure logic (or thin calls into libs/)
├─ src/commands/      AFD command definitions
├─ src/contract.ts    public surface: command types + emitted events
├─ convex/            Convex component: this module's tables + internal functions
├─ ui/                FAST-AF panels mounted by apps/web
├─ tests/
└─ AGENTS.md          module-specific conventions
```

`package.json` `exports` exposes only `./contract`, `./commands`, `./convex`, `./ui`. Deep imports fail at resolve time.

### 4.3 Boundary rules (enforced in CI)

1. **Dependencies point down:** `apps → modules → packages → libs`. No upward imports, no cycles.
2. **Modules interact via contracts:** call another module's commands, or subscribe to its events. Never import its internals or read its tables.
3. **Convex components isolate data.** Each module's tables live in its component. Components don't see auth; `apps/api` authenticates and authorizes, then calls components with an explicit member/guild context. *Fallback if local components prove awkward (Q8):* namespaced folders under `apps/api/convex/modules/` plus lint enforcement.
4. **Events for cross-module reactions.** `raids` emits `raid.completed`; `loot` and `wishlist` subscribe. `apps/api` owns the `Event` table and the scheduler fan-out. *Deferred (#261, 2026-12-14):* no subscriber exists yet, so `apps/api` drops published events instead of storing them; the ports and publishers stay, and the bus is built with its first subscriber.
5. **`guildId` on every record** from day one.
6. **pnpm strict mode:** no phantom dependencies.

Enforcement: `package.json` `exports`, dependency-cruiser rules, pnpm strict, and the `repo.check` botcore command.

---

## 5. Loot method contract

Loot is a module with **pluggable methods**, because the guild hasn't settled on a system and different raids may use different ones.

**Game mechanics.** Forever keeps **master loot**: `GiveMasterLoot` is documented for Forever 1.60.1, and three Forever addons (Forever Loot Manager, SimpleLootCouncil, WLC) are built on the raid leader as master looter. Confirm the handout flow on the live client at launch (Q6, low risk). The addon's hooks are `LOOT_OPENED` + `GetNumLootItems` for drops, `GetMasterLootCandidate` + `GiveMasterLoot(slot, candidate)` for the handout, `CHAT_MSG_LOOT` for the record, and `GetLootMethod`/`SetLootMethod` for the mode. If a raid runs group loot instead, the addon still records drops and the award is settled by trade.

### 5.1 Split of responsibility

- **`modules/loot` (host):** item database, drops, awards ledger, trade tracking, history, officer UI shell, method configuration per schedule/event.
- **Methods (`libs/loot-core` + `modules/loot/methods/`):** eligibility, candidate ranking, award validation, and their own standings. Pure code.

### 5.2 Interface (`libs/loot-core`)

```ts
export interface LootMethod<Config, State> {
  /** Stable id recorded on every award. */
  id: string                                   // 'softres' | 'council' | 'prio' | 'dkp' | 'epgp' | 'roll' | …
  version: number
  /** Drives validation, the officer config UI, and afd-detail. */
  configSchema: ZodType<Config>
  initialState(config: Config): State

  /** Who should get this item, best first, with a human-readable reason per candidate. */
  candidates(item: Item, ctx: MethodContext<Config, State>): RankedCandidate[]

  /** Reject awards the method doesn't allow (e.g. softres: must have reserved). */
  validateAward(award: AwardDraft, ctx: MethodContext<Config, State>): ValidationResult

  /** Pure state transition: DKP spend, EPGP GP, prio list pop, reserve consumed… */
  apply(award: Award, ctx: MethodContext<Config, State>): State

  /** Optional member-facing standings (DKP table, prio lists, EP/GP). */
  standings?(ctx: MethodContext<Config, State>): Standing[]

  /** Optional maintenance after a raid (decay, attendance EP). */
  onRaidCompleted?(raid: CompletedRaid, ctx: MethodContext<Config, State>): State
}

export interface MethodContext<Config, State> {
  config: Config
  state: State
  raid: RaidContext        // attendees, tiers, wishlists, recent awards
}
```

### 5.3 Rules

- **Methods are pure.** No I/O; the host loads context and persists state. Every method is unit-testable with fixtures and safe for a guildie to contribute.
- **Chosen per raid.** Schedules and events carry `{ lootMethodId, configVersion }`. Onyxia can run soft-reserve while Hyjal runs council.
- **Every award records** `methodId`, `methodVersion`, and `configVersion`, so history stays valid when the guild switches systems.
- **The addon is method-agnostic.** The raid import string carries the method id and precomputed candidate lists per expected item; the popup shows "Prio: Aeryn › Kol (wishlist #1)" without Lua implementations of each method.
- **Officers always decide.** Candidates are recommendations; `loot.award` is an officer command with `dryRun` and confirmation.

### 5.4 Candidate methods

| Method | MVP? | Notes |
|---|---|---|
| Soft-reserve | likely | Simple; good for early/pug-friendly raids like Onyxia |
| Loot council | likely | Uses wishlist, attendance, tier, recent loot as inputs |
| Prio lists (TMB-style) | later | Officer-curated per-item priority |
| DKP / EPGP | later | Needs attendance + decay; stateful |
| Open roll / MS>OS | later | Trivial baseline |

---

## 6. Autonomous raid coordinator

The GM's MVP requirement: the bot posts new raid signups and reminds people, acting as the raid coordinator.

### 6.1 Loop

```mermaid
sequenceDiagram
    participant Cron as Convex cron
    participant Coord as coordinator
    participant Discord
    participant Members
    participant Officers

    Cron->>Coord: daily: materialize events 7 days ahead from schedules
    Coord->>Discord: post signup message (#raid-signups) with buttons
    Members->>Discord: Accept / Tentative / Bench / Decline
    Discord->>Coord: interaction → signup.set (pick character + spec, ephemeral)
    Coord->>Discord: update message roster + comp summary
    Note over Coord: T-24h
    Coord->>Discord: ping @Raider listing only non-responders
    Coord->>Members: DM remaining non-responders (respects opt-out)
    Coord->>Officers: digest: "8/10 confirmed · need 1 healer · no Mark of the Wild"
    Note over Coord: T-2h
    Coord->>Discord: lock signups, post final roster
    Coord->>Officers: addon import string (invite + groups + loot method)
```

### 6.2 Design rules

- **Timings and rules are config**, per schedule: post lead time, reminder offsets, lock time, which roles are pinged, DM policy.
- **Deterministic triggers; AI only for wording.** The agent drafts friendly copy and targeted nudges ("we're short a resto shaman — your alt Kol is one"), within rate limits (e.g. max N DMs per member per week). A plain template is the fallback.
- **Member preferences:** DM opt-out, default character/spec, timezone, standing availability.
- **Officer overrides** via any surface: `raid.reschedule`, `raid.cancel`, `signup.set --for`, `roster.bench`, `coordinator.pause`.
- **Serverless Discord.** Button and slash-command interactions hit `/discord/interactions`, which verifies `X-Signature-Ed25519` + `X-Signature-Timestamp` against the raw body (401 on failure; Discord probes this with bad signatures and removes the URL if it fails), answers `PING` with `PONG`, and acknowledges within Discord's 3-second limit with a deferred response (type 5, or type 6 for button updates). A Convex action then does the work and edits the message through the interaction token, which stays valid for 15 minutes. Scheduled posts, edits, and DMs are REST calls from Convex scheduled functions.
- **Times are universal.** Every posted time uses Discord timestamp markup (`<t:…:F>`) so each member sees their local time; the website uses the member's timezone preference.
- **Idempotent and observable:** every coordinator action is logged (`CoordinatorAction`) with the triggering rule, so "why did the bot ping me?" has an answer and `/ask` can explain it. Failures post to an officer-only `#vintage-ops` channel.

---

## 7. Repo tooling, CI, and contributions

### 7.1 botcore from day one

A `botcore-vintage` plugin in `tooling/botcore/` provides repo commands, also available to agents over MCP (the FAST-AF repo's Fastbot plugin is the precedent):

| Command | Does |
|---|---|
| `module.new <name>` | Scaffold a module (manifest, contract, component, passing test, AGENTS.md, area-ownership entry) |
| `repo.check` | Boundary rules, cycles, deep imports, command manifest diff |
| `contract.diff` | Show MCP/CLI schema changes vs `main` |
| `addon.libs` | Sync addon libraries from `Libs/libs.json` via Mechanic |
| `addon.test` / `addon.package` | Run `addon/Vintage/Tools/validate.py` (luacheck, busted, TOC/manifest/locale checks); package via Mechanic release commands / BigWigs packager |
| `upstream.file <project>` | Draft an upstream issue (repro, versions, Vintage context) for a human to review before filing (§7.5) |
| `preview.status` | Vercel + Convex preview URLs for the current branch |

CI calls the same botcore commands, so local and CI results match. Contributors need `uv` alongside pnpm.

### 7.2 CI (GitHub Actions)

Modeled on Lushly's `ci.yml` (closest stack match: pnpm + turbo + Vercel + AFD + botcore), with its single-verdict `ci-ok` pattern.

**Shape:** `select` job → conditional lanes → one required check.

1. **`select`** runs `scripts/ci-selection.mjs` against the diff, decides which lanes are owed, and uploads that decision as an artifact.
2. **Lanes** run only when selected:

   | Lane | Selected when | Runs |
   |---|---|---|
   | TS | `apps/ modules/ packages/ libs/` change | `pnpm check:affected` → `turbo run lint type-check test build --affected` (turbo cache + `setup-node` pnpm cache). Libs have no platform deps, so their tests run without Convex or Discord |
   | Contract | any command/schema change | `repo.check` + `contract.diff`; breaking change needs the `breaking-contract` label |
   | Addon | `addon/**` or `libs/bridge-format/**` | `Tools/validate.py --lua lua5.1` (Weekly's `quality.yml` pattern), including the Lua side of the bridge golden fixtures |
   | Workflow contracts | `.github/**` `scripts/**` | Checks that the selection rules and gates still match the repo |

3. **`ci-ok`** runs with `if: always()`, depends on every lane, and is the **only required check**. A lane that was owed but skipped or cancelled fails it: a skipped obligation never counts as green.

**Other workflows**

- `full-validation.yml` (reusable): everything, regardless of diff. Runs when a PR gets the `ci:full-validation` label, on demand, and weekly.
- `release-addon.yml`: on an `addon-v*` tag, `BigWigsMods/packager@v2` builds a staged copy of `addon/Vintage` and uploads to CurseForge (`CF_API_TOKEN` secret); run by hand, it is a dry run.
- `dependency-audit.yml` (daily) and Dependabot with `dependabot-auto-merge.yml` for safe updates.
- `convex-preview-reaper.yml`: cleans up stale Convex preview deployments (Lushly's Neon-reaper idea, applied to Convex).
- Previews: Vercel's GitHub integration per PR, plus a Convex preview deployment wired to it.

**Local gates (same commands as CI)**

- `pnpm validate:final`: only what the diff touches; the pre-PR default.
- `pnpm check` (= `validate:full`): the full quality gate.
- `coverage-ratchets.json`: coverage floors that only move up.
- `lefthook.yml` (pre-commit, commit-msg, pre-push) + `commitlint`.
- **Gate discipline:** every new or changed gate must be watched failing once. A check that cannot fail is worse than no check.

### 7.3 Contribution model

- **Maturity tiers:** `labs` (feature-flagged off in prod) → `official` (promoted via a feature doc + PR) → `core` (identity, raids, coordinator, loot host).
- **Ownership:** `.github/area-ownership.json` maps areas (modules, libs, addon) to owners; CODEOWNERS is generated from it and is **notification-only**, with a test that keeps the two in sync. Contract-level safety comes from the `ci-ok` gates and the `breaking-contract` label, not from mandatory owner review that could stall a volunteer team.
- **Feature docs lifecycle:** `docs/features/{proposed,active,completed}/<feature>/` with `*.plan.md` / `*.spec.md`, plus a `README.md` index. Plans are updated **in the same PR** as the work. Decisions are recorded in the feature doc and summarized in AGENTS.md (Lushly convention; no separate ADR folder).
- **Versioning:** only the addon is released (version in `Vintage.toc`, `addon-vX.Y.Z` tag, CHANGELOG). Internal packages and the CLI are unversioned and run from the repo.
- **PR template:** What / Why / How / Testing / Checklist.

### 7.4 Agent-native repo setup

Vintage is meant to be built largely by agents (ours and contributors'), so it starts from Lushly's agent-native setup and Bloodfen's agent-native repo playbook.

**Instruction files**

- `AGENTS.md` **routes rather than explains**: commands, boundaries, where things live, which skill to load. Area-specific knowledge goes into skills, not AGENTS.md. Checked by `check:agent-docs`.
- `INIT.md`: quick orientation for an incoming agent session.
- Shared across harnesses: `.claude/skills/` is also exposed as `.codex/skills/`; Claude-only rules live in `.claude/rules/`.
- No generated CLAUDE.md that could shadow AGENTS.md (Lushly skips botcore's `do-documentation-update` for exactly this reason).

**Skills (two tiers)**

- botcore-seeded generic skills (`review-code`, `write-tests`, `manage-git`, …), refreshed with `botcore skill-seed --update`; unwanted ones listed under `[skills] skip` in `botcore.toml`.
- Project skills prefixed `vintage-*`: `vintage-afd-commands`, `vintage-convex-modules`, `vintage-loot-methods`, `vintage-discord`, `vintage-addon` (Weekly layout, FenUI, Mechanic), `vintage-maintain-docs`. Start with the two or three a phase needs.
- Naming: `verb-noun` for knowledge skills, `do-*` for action skills (user-invoked by default). Checked by `check:skills`.

**Agents** (`.claude/agents/`, read-only reviewers that report whether they could execute checks)

Start with `vintage-reviewer`, `vintage-security-auditor` (auth, Discord permissions, MCP), and `vintage-addon-reviewer` (Lua, WoW API, Forever compatibility). Add `vintage-afd-reviewer` (command contracts) and `vintage-ux-reviewer` (website + addon UI) when those areas have enough surface to review.

**Safety hooks** (`.claude/settings.json`)

Allow/deny lists (no force push, no reading `.env`), `PreToolUse` hooks for safe commands and doc-update checks, and a subagent model default.

**Workflow loops**

| Loop | Skills | Purpose |
|---|---|---|
| Session | `do-init-vintage` → `do-prepare-pr` → `do-end-session` | One contributor (human or agent) taking a change from start to PR |
| Backlog | `do-sweep` → `do-triage` → `do-run-fleet` | Find work, label and route it, then let agent fleets claim and complete it |
| Review | `vintage-review` lanes before the commit (2 passes; a third only for a blocker), then `do-address-pr-feedback` | Pre-PR self-review, then responding to reviewers ([plan](docs/features/active/pr-self-review/pr-self-review.plan.md)) |

- **Triage** picks up unassigned, unlabeled issues, applies type/priority/area labels, and either marks them `fleet:candidate` or assigns a human owner via `area-ownership.json`.
- **Fleet** claims issues with `fleet:in-progress` (plus a lease so stale claims expire), works up to ~3 issues in one area per PR, and supports local and cloud modes.
- **Labels:** `type:{bug,feature,chore}`, `priority:{p0,p1,p2}`, `area:<module>`, `fleet:{candidate,in-progress}`, `needs:{decision,approach,ux,repro,human}`, `ci:full-validation`, `breaking-contract`, `upstream:<project>`.
- **Issue forms:** `bug.yml`, `feature-task.yml`, `agent-task.yml` (Context / Goal / Non-goals / Acceptance criteria), `upstream.yml`.

**Model routing:** `docs/operations/model-routing.md`, adapted from the existing GPT routing guidance (Luna for bounded implementation, Sol as the default, Astra for UX/product judgment) plus Claude equivalents, so fleets pick explicit models and efforts per task.

### 7.5 Upstream feedback loop

AFD, botcore, Mechanic, FenCore, FenUI, MechanicLib, Violet, FAST-AF, and the AFD site are all Bloodfen's projects. Vintage is a real consumer of them, so it should improve them rather than work around them:

- **Fix upstream, not locally.** If a bug, blocker, or missing feature belongs in a foundation project, file it there and link it from the Vintage issue. Don't patch vendored copies or fork behavior inside Vintage.
- **Track it.** An `upstream` label with a sub-label per project (`upstream:afd`, `upstream:botcore`, `upstream:mechanic`, `upstream:fenui`, `upstream:fencore`, `upstream:violet`, `upstream:fast-af`). A temporary workaround is allowed only with a comment linking the upstream issue, and it is removed when the fix ships.
- **Agent-friendly.** `upstream.file <project>` drafts the issue for a human to review before filing.

**Known candidates**

| Project | Item | Status |
|---|---|---|
| AFD | Stateless Streamable HTTP in `afd-server`, `afd-client`, and `afd-cli` on the v2 SDK (§3.7) | In progress in a separate AFD session (2.2); Vintage consumes it |
| AFD site | `design-system.json` vs `styles.css` drift (§3.8) | Not needed: the drift is only in a local working copy; the published AFD site is consistent |
| Violet | Lua/FenUI exporter; CLI export from in-repo files without the API server (§3.8, Q14) | Filed: [lushly-dev/violet#30](https://github.com/lushly-dev/violet/issues/30) |
| FAST-AF | Publish `element` and `violet-elements` to npm (§3.9). Vendored in `vendor/` meanwhile | To file |
| FAST-AF | Ultraviolet stack naming (Ultra vs. Violet) and the broken VISION link | Filed: [lushly-dev/fast-af#165](https://github.com/lushly-dev/fast-af/issues/165) |
| FenUI | Per-frame theme colors: `RegisterTheme` exists, but token colors apply only through `SetGlobalTheme`, which restyles every FenUI addon (Q13). Also, every embedded copy resets `FenUI.Themes` and `FenUI.Tokens` when it loads, wiping themes other addons registered | To file. Vintage registers its themes at login, re-checks before opening a window, and never switches the global theme |
| Mechanic | Sandbox API stubs for Forever (Mainline family plus the 1.60.1 removals); release commands for a monorepo subdirectory (§3.6): the packager's `-t` alone fails there, since it needs `$topdir/.git`; Vintage stages a copy instead | To check in Phase 1–2 |

---

## 8. Phased MVP

> **Re-baselined 2026-12-05.** Live tracking is on GitHub: epic vintage-guild/vintage#2, phases #3, #4, #5, and the [project board](https://github.com/orgs/vintage-guild/projects/1).

### Where things stand (2026-12-16)

The raids opened on 2026-12-09, and the guild has been raiding them. Production's progress ledger has 14 boss kills: Barrow Deeps 5 of 5, Hyjal Summit 8, and Onyxia. None of them has loot attached, and every kill time is the same minute of the evening, so at least some were entered by hand in the kill log rather than recorded from an addon export. Whether any raid went through the full loop (the coordinator's signups and lock, the addon, the export with RCLootCouncil's awards (#496), the summary) isn't known yet: the owner wasn't in the raids, and the answers are with the GM. The open items below are now **confirm, then close**, not build.

Since 2026-12-05, about 50 more PRs landed. For this epic: RCLootCouncil awards carried in the export and recorded by the loot module (#492, #493, #496), the read-only raid calendar for members (#498), the weekly plan post and opt-out attendance (#503, #517, #521), and addon 0.1.0-beta.2 (#531). Beyond it, the codebase now also serves a second, retail guild behind settings ([second guild plan](docs/features/proposed/second-guild/second-guild.plan.md), #500).

**Questions for the GM** (each closes an issue once answered):

- Was any raid recorded from the addon's export, with attendance and RCLootCouncil's awards, and did the summary post? That is Phase 2's done-when.
- Did the coordinator run the raid nights: the week post, signups, the 24h reminder, a leader's approval and the lock (#241, #22)? That is Phase 1's done-when.
- In the live client, did the addon's invites, group arranging, and boss start/end events work (#21, #251)?

### Raid-ready by 2026-12-09 (as of 2026-12-16)

The minimum path to running the first raid through Vintage. Anything not on this list waits until after it.

**1. Finish Phase 0 (#3)**

- [ ] Verify `/mcp` from Claude as an officer: connect, sign in with Discord, list members (#9). The handler, OAuth, and CLI are live; only this check is left.
- [x] ~~Per-PR Convex previews (#11)~~ Moved to Later: production deploys on every push to `main`, and previews wait on a Convex plan decision.

**2. Production settings (officers, no code)**

- [x] Coordinator channels: `opsChannelId` and `leadsChannelId` set in production on 2026-12-06 (#165), alongside the role map, role sync, and signup channel.
- [x] Battle.net sign-in: the redirect URI and `VINTAGE_BNET_STATE_SECRET` (#423). Set and checked live on 2026-12-05, including the sign-in claim from #462.
- [ ] The guild profile, recruiting band, and Discord invite on vintageguild.gg (#341), and the applications channel and recruit role (#216). Not raid-blocking, but they're what a recruit sees on launch week.

**3. Live checks before the raid**

- [ ] The signup flow in live Discord, on desktop and phone: the week post, a signup, the 24h reminder, a leader's approval and the lock (#241, #22).
- [x] The addon installed from CurseForge on the Forever client (#25). Confirmed on 2026-12-06 (project 1790620, released by `release-addon.yml`).
- [ ] Addon screens checked in a client (#251). Retail works for the screens.

**4. Raid night (2026-12-09 onward)**

- [ ] The first raid end to end: the coordinator posts and locks it → the addon imports the roster, invites, and arranges groups → loot is decided by council in RCLootCouncil, the guild's published policy (#422), and the drops are recorded from the export → the export is pasted → the summary is posted (Phase 2's done-when).
- [ ] The live-client API checks in the first raid, since raids weren't open before it (#21): `C_PartyInfo.InviteUnit`, `SetRaidSubgroup`, the loot events, `ENCOUNTER_START`/`ENCOUNTER_END` ids, and the `GiveMasterLoot` handout (Q6, Q7). **Fallback:** invite by hand and keep the paste export; recording doesn't depend on any of these calls.
- [x] ~~Don't split a raid that records loot until #430 lands~~ Landed (#476): each sub-raid's export replaces only its own drops.

### Phase 0 — Foundation (→ 2026-11-04): done but one check

Everything shipped: the monorepo, CI gates and agent setup (#6), `guild-kit` on AFD 2.4 (#334), the `identity` module with role → tier sync (#7, #8, #42, #44), Discord sign-in and the MCP OAuth server (#176, #179, #186), design tokens (#12, #45), FAST-AF and `ui-kit` (#13), the website on https://vintageguild.gg, and the Discord application and interactions endpoint, live in the Vintage server (#10, #43). The spikes all resolved (Q8 passed; Q14 fell back to plain DTCG; Q10 chose a public repo on Vercel Hobby).

Open: the live `/mcp` check from Claude (#9). Per-PR Convex previews (#11) moved to Later.

**Done when:** a guildie signs in with Discord, sees the tier matching their Discord role, adds characters, and an officer's agent lists members over MCP from Claude or the CLI.

### Phase 1 — Raid coordinator (2026-11-04 → ~11-25): built, not yet run for real

Shipped: `raids` with schedules, events, signups, roster, and `comp-suggest` (#14, #15); the `coordinator` with posting, a week-of-raids post in the signup channel, a single 24h reminder, the 12h roster to the leads, a leader's approval before the lock, Tentative check-ins by DM, and ops errors (#16, #262, #380, #404, #405, #408); member prefs and the live roster board (#17), now a drag-and-drop board with comp and buffs (#409, #417); the hosted agent as `/vintage ask` and the officers' assistant panel, with signups by character, spec and role (#18, #167, #168, #240, epic #126); the triage and fleet loops (#20).

Beyond the original plan: raid types with the launch raids built in, converting and splitting an event (#418, #419, #424, #432), recurring events 90 days ahead with a calendar (#426, #433, #438, #439), back-to-back raids on one signup (#437), absences, and `/vintage schedule` in Discord (#344).

Open:

- [ ] Run it for a real week (#22): needs the GM and officers. This is the Phase 1 done-when.

The GM's visual review of the dark and parchment themes (#19) moved out of Phase 1 on 2026-12-05 (#466): the palette and display font shipped, and the review doesn't block the raid.

**Done when:** a week of raid nights is posted, reminded, and locked without an officer touching it, and officers receive a correct comp-gap digest. (Since #380, "locked" means locked after a leader approves the roster.)

### Phase 2 — In-game + loot (→ 2026-12-09): built, waiting on the first raid

Shipped: `libs/bridge-format` with shared fixtures (#23); the addon, with roster import, invites, group arranging, attendance, loot capture, the export string, and the `vintage-addon` skill (#24); the loot popup (#28); boss kills and wipes (#221); the standby list and standby credit (#222); the `loot` module with MS/OS as its first method (#26; the guild's published policy is loot council in RCLootCouncil, see Q5); wishlists feeding council candidates (#27); post-raid recording with a raid summary post (#29); and the CurseForge project and release workflow (`addon-v0.1.0-beta.1`, Nov 8; installed on Forever, #25, Dec 6).

Open: the live-client checks (#21), which wait for the first raid.

**Done when:** the end-to-end loop works for a real raid: coordinator → roster → addon forms raid → loot recorded under the chosen method → summary posted.

### After the first raid

The next work comes from what the first raids show. Already filed: the raid-types JTBD job (#418), boss requirements for the comp (#421), dungeon loot matching (#420), a raid calendar for members (#451), Battle.net follow-ups (#457, #458, #461), and the security hardening items (#175, #263, #264).

### Later

- Companion app (automatic SavedVariables sync both ways)
- More loot methods (prio lists, DKP, EPGP; MS>OS shipped in #26; council candidates from wishlists in #27)
- Boss strategy docs + content notes the agent can draw on
- Battle.net / Armory: shipped as the `armory` module (#269), Battle.net sign-in (#407), and Battle.net-first characters (#455, #456, #459, #460, #462), all live in production (#423). Remaining are the follow-ups (#457, #458, #461).
- Guild bank, crafting orders (recruitment pipeline shipped in #126/#134/#135; non-raid events shipped in #151)
- Per-PR Convex previews and the reaper (#11), once the Convex plan is decided
- Always-on Discord gateway worker if the bot needs to read channel chatter
- Fold `apps/gateway` into Convex HTTP actions if they prove sufficient

### Risks

| Risk | Mitigation |
|---|---|
| The first raid is the first live run of the whole loop | Live-check the Discord flows and the addon screens before Dec 9; each in-game step has a manual fallback (invite by hand, paste export) so recording never depends on an unverified API |
| Remaining work is human-only and sits with one maintainer and the GM | The raid-ready list above is short and ordered; anything not on it waits until after the first raid |
| Forever behavior unverifiable until raids open | Forever uses the Mainline API family and documents master loot; the loot module works with master or group loot; the checks in #21 run in the first raid |
| Reminder fatigue or Discord policy issues | One reminder at 24h, opt-out, channel pings first, DMs only for non-responders, officer kill switch |
| Agent cost runaway | Luna by default, per-member and global caps, template fallback, `agent-pause` |
| Volunteer contributors drift the architecture | Boundary checks in CI, `module.new`, AGENTS.md routing, notification-only owners, labs tier |

---

## 9. Open questions

Tracked in #30 until 2026-11-23, when the GM answered the rest; Q6 and Q7 moved to #21.

| # | Question | Owner | Blocks |
|---|---|---|---|
| 1 | ~~Discord role names and which tier each maps to~~ **Answered** (§3.4); role ids come from the bot | GM | — |
| 2 | ~~Raid nights/times and the channels the bot posts in~~ **Answered**: Tuesday + Wednesday, 8 to 11 pm `America/Chicago` (TJ, 2026-12-21; Monday + Wednesday from 2026-11-26; it was Wednesday + Thursday, 8 pm `America/New_York`); the signup channel is set, and ops and leads channels were set on 2026-12-06 (#165) | GM | — |
| 3 | ~~Reminder etiquette: are DMs OK, or channel pings only?~~ **Answered** (2026-10-25): DMs on by default at the last reminder; officers can turn them off (`coordinator-config-set dmReminders`), members can opt out | GM | — |
| 4 | ~~Who adds the bot, and is the Server Members intent OK?~~ **Answered**: Random is in the Vintage server with the intent; role sync runs on the real rank roles | GM | — |
| 5 | ~~Which loot system(s) to start with~~ **Answered** (2026-11-23): **mainspec over offspec (MS/OS)** first; soft-reserve and council stay candidates (#26). **Superseded** (2026-12-04): the guild's published policy is **loot council via RCLootCouncil** (the About page, from TJ, #422). Vintage records the drops either way. **Decided** (2026-12-07): council will run in the Vintage addon, behind a setting that is off until verified in a live raid; until then the guild uses RCLootCouncil and Vintage imports its awards, which it keeps doing for runs outside the guild ([loot-council](docs/features/active/loot-council/loot-council.plan.md)). **Superseded** (2026-12-28, TJ): the policy is BIS, mainspec, and offspec rolls in Gargul, with council for specific items ([gargul-loot](docs/features/active/gargul-loot/gargul-loot.plan.md)) | GM + officers | — |
| 6 | Confirm the master-loot handout flow on the live client (`GiveMasterLoot` is documented for Forever 1.60.1 and used by three Forever addons, so this is a check, not an unknown). **Waits for raids** to be released on Forever (#21) | Bloodfen | Phase 2 award flow |
| 7 | Do `C_PartyInfo.InviteUnit`, `SetRaidSubgroup`, and the loot events behave on Forever, and do Mechanic's sandbox stubs cover the 1.60.1 changes? **Waits for raids** (#21) | Bloodfen | Phase 2 addon |
| 8 | ~~Do Convex local components handle the module pattern cleanly?~~ **Passed** (2026-10-25) | Bloodfen, spike | — |
| 9 | ~~Exact GitHub org name~~ **Answered**: `vintage-guild` (2026-10-25) | GM + Bloodfen | — |
| 10 | ~~Hosting budget~~ **Answered** (2026-11-23): public repo on Vercel Hobby; Convex production is set up; the GM pays for OpenAI, under the `agent-config-set` caps | GM + Bloodfen | — |
| 11 | ~~Website domain~~ **Answered**: https://vintageguild.gg (SETUP.md → Deployments) | GM | — |
| 12 | ~~Guild colors, crest/logo, and how "WoW" the site should feel~~ **Answered**: the color emblem and the vintage-dark / vintage-parchment themes shipped | GM | — |
| 13 | ~~Does FenUI accept an external theme table that overrides its semantic tokens, or does that need an upstream hook?~~ **Answered** (2026-10-27): it accepts the table (`RegisterTheme`), but applies colors only globally; per-window colors need an upstream hook (§7.5) | Bloodfen | Vintage colors in the addon window |
| 14 | ~~Can the Violet CLI export without a running Violet server?~~ **No** (2026-10-25): plain DTCG in `libs/design-tokens` | Bloodfen, spike | — |
