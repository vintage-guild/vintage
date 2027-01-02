# Vintage — Agent Context

> **Project:** guild platform for Vintage on WoW: Forever — raid coordinator, website, loot, addon.
> **Methodology:** Agent-First Development (AFD) — commands first, CLI/MCP validation, UI last.

Keep this file lean: it routes to the right place instead of explaining. Area knowledge
lives in skills and module `AGENTS.md` files.

## Start here

- **Orientation for an incoming session:** [INIT.md](INIT.md)
- **How it fits together (AFD, botcore, modules, surfaces):** [docs/architecture.md](docs/architecture.md)
- **Model and effort routing:** [docs/operations/model-routing.md](docs/operations/model-routing.md)
- **The plan (architecture, phases, open questions):** [PLAN.md](PLAN.md)
- **Local validation:** [docs/operations/local-validation.md](docs/operations/local-validation.md)
- **Production (deploys, rollback, backups, secrets):** [docs/operations/production.md](docs/operations/production.md)
- **Cloud sessions (claude.ai/code):** [docs/operations/cloud-sessions.md](docs/operations/cloud-sessions.md)
- **Feature docs:** [docs/features/README.md](docs/features/README.md)
- **End-to-end jobs (JTBD):** [docs/jtbd/README.md](docs/jtbd/README.md)

## Commands

| Task | Command |
|---|---|
| Install | `pnpm install` |
| Before a PR | `pnpm validate:final` |
| Everything | `pnpm check` |
| Tests (watch) | `pnpm test` |
| Regenerate command manifest | `pnpm manifest:write` |
| Local Convex backend (no account) | `pnpm --filter @vintage/api dev:local` |
| New module | `uv run --directory tooling/botcore vintagebot module-new <name>` |

## Invariants (CI enforces these)

1. **Commands are the product.** Every capability is a guild-kit command (`commandsFor<Deps>()`)
   with a Zod input, a minimum tier, and a `CommandResult`. Surfaces never hold logic.
2. **Layers point down:** `apps → modules → packages → libs` (`pnpm check:boundaries`).
3. **Modules own their data.** A module's tables live in its Convex component. Another module
   is reached only through its `/contract` export, never its internals or tables.
4. **Commands depend on ports, not Convex.** A module defines a store interface; `apps/api`
   adapts it to the component, tests use the memory store from `<module>/testing`.
5. **Names are kebab-case `<noun>-<verb>`** (`character-add`), per AFD.
6. **Destructive commands** set `destructive: true` and honor `ctx.dryRun`; guild-kit runs the
   preview → confirm-token flow. Never bypass it.
7. **`guildId` on every record.** Scope every query by the caller's guild.
8. **The manifest is the contract.** Changing a command updates `commands.manifest.json` in the
   same PR; an incompatible change needs the `breaking-contract` label.
9. **Fix foundations upstream.** AFD, botcore, Mechanic, FenCore, FenUI, Violet, FAST-AF are
   Bloodfen's projects: file there, link it, and keep any workaround small (PLAN §7.5).

## Skills

| Skill | Load when |
|---|---|
| `vintage-afd-commands` | Adding or changing a command, tier, or the confirm flow |
| `vintage-convex-modules` | Adding a module, a table, or a Convex component function |
| `vintage-discord` | Discord code, the bot, slash commands, role sync |
| `vintage-design-tokens` | Changing tokens or styling anything (website, embeds, addon theme) |
| `vintage-pr-workflow` | Committing, opening a PR, CI failures, CodeQL, merging |
| `vintage-review` | Reviewing a diff: the self-review before every PR, or someone else's PR |
| `vintage-maintain-docs` | Finishing any PR that changes behavior, structure, or setup |
| `vintage-jtbd` | A feature changes what a member can do; validating end to end; a live run |
| `vintage-addon` | The WoW addon (`addon/Vintage`): Lua, its specs and validator, libraries, the FenUI theme |
| `do-triage` | Triaging open backlog issues (labels, `fleet:candidate`, owner routing) |
| `do-run-fleet` | Claiming a `fleet:candidate` batch (≤3 issues/area) with a lease through PR |

## Commits and attribution

Credit whoever drives the commit:

- **Human-driven (with or without AI help):** the human is the author and signs off
  (`git commit -s`, [contributor agreement](CONTRIBUTOR_AGREEMENT.md)). Agents never add
  `Co-authored-by` trailers for themselves; GitHub counts those as authorship. Disclose AI help
  with a trailer like `Assisted-by: Claude Opus 5.5`.
- **Fully automated** (a bot account authors the commit, like Dependabot): bot attribution is
  fine; no sign-off needed.

CI rejects human commits that are unsigned or credit an AI co-author.

## Gate discipline

Every new or changed gate must be watched failing once. A check that cannot fail is worse
than no check.

## Decisions

| Date | Decision |
|---|---|
| 2026-10-25 | Command names follow AFD kebab-case (`member-me`), not dotted (`member.me`). |
| 2026-10-25 | Module components live in the module package (`modules/<m>/convex`); spike Q8 passed. |
| 2026-10-25 | TypeScript 6 (`tsc6`) for type-check, matching Lushly's tooling pin. |
| 2026-10-25 | Boundary checks are a dependency-free script (`scripts/check-boundaries.mjs`), not dependency-cruiser. |
| 2026-10-25 | FAST-AF is vendored as built output in `vendor/`, pinned to a commit, until it's on npm. Never edit it ([VENDORED.md](vendor/VENDORED.md)). |
| 2026-10-26 | Dungeons, battlegrounds and other events are raids-module events with a `kind`, not a separate system; Discord calls them `/random event` (#151). |
| 2026-10-26 | `apps/api` may import `@vintage/gateway/commands` (pure slash definitions: discord-kit and pure libs only) so help pages are built from what Discord registers; no other app-to-app imports. |
| 2026-10-27 | The addon targets WoW: Forever only (`## Interface: 16001`) and lives in `addon/Vintage`; `_dev_/Vintage` is a junction to it for Mechanic. |
| 2026-10-27 | Addon libraries are committed as synced from `_dev_/Libs` and shipped as is (no `.pkgmeta` externals); `addon/Vintage/Tools/validate.py` pins their versions. |
| 2026-10-27 | Addon actions are kebab-case and mirror the service commands (`session-get`, `raid-import`), not PLAN §3.6's dotted names. |
| 2026-10-27 | The addon (`addon/Vintage`) is GPL-3.0, since it ships GPL-3.0 FenUI and FenCore; the rest of the repo stays PolyForm Noncommercial. |
| 2026-10-30 | Standing by on the bench counts as full attendance (#222, #29): a recorded export credits everyone the leader confirmed stood by, as a `stoodBy` attendance row. |
| 2026-11-23 | Silence Vercel PR comments (`"github": { "silent": true }` in `apps/web/vercel.json` and `apps/gateway/vercel.json`) while keeping deployment status checks (#247). |
| 2026-12-07 | Loot council runs in the Vintage addon, behind a setting that is off until verified in a live raid; RCLootCouncil is a reference (LGPL-3.0), and Vintage imports its history for good ([loot-council](docs/features/active/loot-council/loot-council.plan.md)). |
| 2026-12-09 | Guild identity is env, not code: name, bot, slash command, zone, app emoji (`VINTAGE_*`, `VITE_*`; Vintage's when unset). Handlers read `ctx.brand`; manifest descriptions say "the guild" ([SETUP.md](SETUP.md#guild-identity)). |
| 2026-12-09 | Class ids have no hyphens (`deathknight`, `demonhunter`); `classSchema` is the union of both flavors; the deployment's flavor comes from `VINTAGE_GAME_FLAVOR`. |
| 2026-12-14 | Module events aren't stored until the bus has a subscriber (#261): `apps/api`'s sink drops them, while the sink ports and publishers stay. The `events` table and its rows stay until #261 decides their fate. |
| 2026-12-23 | Production Convex is backed up nightly to a private Vercel Blob store, encrypted so only the maintainer's offline key opens it, instead of paying for Convex Pro's 7-day backups ([Backups](docs/operations/production.md#backups)). |
