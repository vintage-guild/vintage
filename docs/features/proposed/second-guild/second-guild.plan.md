# A second guild: Mistakes Were Made (retail) on the Vintage codebase

> Status: proposed (2026-12-09) · Owner: Bloodfen · Area: platform, armory, raids, addon
> Related: [armory](../../active/armory/armory.plan.md), [the Vintage addon](../../active/vintage-addon/vintage-addon.plan.md),
> PLAN §1 non-goals (multi-guild SaaS stays a non-goal: this is one deployment per guild)

**The ask.** Stand up a website, Discord bot and database for **Mistakes Were Made**, a
**retail** WoW guild, from the Vintage codebase, and keep pulling Vintage's improvements into it.

**Done when:**

1. `mistakes-were-made-guild/mistakes-were-made` exists. It is a copy of Vintage with its history
   and an `upstream` remote, and its own changes are branding, env, and ops docs.
2. Guild identity (name, bot name, slash command, site URL, emoji, time zone) comes from config,
   not literals, so neither repo edits the other's copy.
3. A `forever | retail` game flavor, set per deployment, drives classes and specs, realms, the
   Battle.net client, raid catalog and sizes, and the addon's loot mode. Vintage keeps working
   unchanged with `forever`.
4. MWM runs on its own Convex deployment, Vercel projects, Discord app and Battle.net client.

## Decisions (2026-12-09)

| Decision | Why |
|---|---|
| Org `mistakes-were-made-guild`, public repo | `mistakes-were-made` is taken; matches `vintage-guild`. Public keeps free Actions and CodeQL |
| A copy with an `upstream` remote, not a GitHub fork | A fork of a public repo can't go private, and `gh`/PRs default to the parent |
| Retail support is a flavor seam **in Vintage**, not fork-only code | Armory, wow-data and the addon change in both guilds; fork-only edits there would conflict on every merge |
| Keep the `@vintage/*` scope, element tags, theme ids, `!VIN:` prefix | Internal names; renaming them in the fork makes every upstream merge conflict |
| One deployment per guild; flavor and identity come from env | `GUILD_ID` already works this way (`apps/api/convex/commands.ts:57`); no per-guild flavor storage needed |
| Class ids without hyphens (`deathknight`, `demonhunter`) | The addon lowercases the game's class token (`Bridge/Context.lua:81`); Wowhead's `classicon_*` names match |
| Command descriptions use neutral wording ("the guild"), not config | Descriptions are in `commands.manifest.json`, which must stay static |

## Mistakes Were Made at a glance (from the armory and the guild's own posts, 2026-12-09)

| | |
|---|---|
| Armory | US, realm **Terenas**, Horde, ~82 members, max level 90, founded 2026 (`worldofwarcraft.blizzard.com/en-us/guild/us/terenas/mistakes-were-made`) |
| Goal | Mythic progression, aiming for Cutting Edge each season; a long-term community |
| Raid nights | Friday and Sunday, Mythic only. Optional Saturday alt runs (Heroic, open to friends) |
| Roster | Mythic 20 with **active rotation**: whoever is benched watches the stream, ready to swap in. Trials join through recruitment |
| Attendance | **Opt-out, not sign-ups.** Everyone is expected at every raid and posts out by date in an absence forum. Raid-Helper-style sign-ups were dropped on purpose |
| Ranks | Guild Master, an officer rank ("Operations" in Discord), raiders, trials, socials. Everyone is in the `@MWM` Discord role |
| Practices | Post-raid Warcraft Logs reviews (shared privately), per-boss strategy threads, an anonymous feedback form, a weekly plan post |
| Deadline | Next season starts around **February 2027**. Launch before then, so S3 progression runs on the site |

What this means for the plan:

- Retail raid and boss names are new since this plan was written, so B4 loads the raid catalog
  from Blizzard's journal API (`journal-instance`, `journal-encounter`) instead of hand-typing it.
- Vintage's coordinator is built around sign-ups (posts, T-72h pings, non-responder DMs). Run
  as is, it would nag MWM's raiders every week. Workstream D adds an opt-out mode.
- The bench and Standby already exist, and standing by counts as full attendance (AGENTS.md,
  2026-10-30). That fits MWM's rotation as is.

## Rules for the MWM repo

- Change only brand assets (`assets/brand` asks forks to use their own), env, ops docs, and
  guild data. Anything else goes to Vintage first, then `git merge upstream/main`.
- `deploy-convex` skips without `CONVEX_DEPLOY_KEY`, so CI is safe before setup.
  `release-addon.yml` stays disabled until MWM ships an addon.

## Work

Vintage PRs land A and B; C happens in the MWM repo and the service consoles. MWM can launch
the calendar, absences and Discord after **A, B1, D and C**. Battle.net and the armory wait for
**B2–B3**, and the addon comes last.

**Timing:** Vintage's first raids open tonight (2026-12-09). Seam PRs merge after the raid,
and B3 starts with a production backup (docs/operations/production.md).

### A. Guild identity config (Vintage)

| # | Change | Notes |
|---|---|---|
| A1 | Server guild config next to `GUILD_ID`: `VINTAGE_GUILD_NAME`, `VINTAGE_BOT_NAME`, `VINTAGE_SLASH_COMMAND`, default time zone | ~110 literals in Discord replies (`apps/api/src/discord-*.ts`), help, the agent prompt (`modules/agent/src/domain/instructions.ts:8`), and the applications embeds. `SLASH_COMMAND` is at `apps/api/src/discord-common.ts:17`. Fixes the bot being called both "Vintage" and "Random" |
| A2 | Web identity from build env: `VITE_GUILD_NAME`, `VITE_SITE_URL`, logo path | `index.html` title and OG tags through `vite.config.ts`'s `transformIndexHtml`, the router title, and ui-kit copy. Remove the `dusty-sardine-902` fallback (`apps/web/src/connect.ts:13`) and the CSP pin in `apps/web/vercel.json` (allow `*.convex.cloud` and `*.convex.site`) |
| A3 | Gateway: slash command name and MCP defaults from env at registration | `apps/gateway/src/commands.ts:609`, `mcp-metadata.ts:19,43`, `apps/cli/src/args.ts:5` |
| A4 | App emoji ids as data, not a committed file | `modules/coordinator/src/domain/emoji-ids.ts` belongs to one Discord application |
| A5 | Starter copy and defaults read from config | `modules/site/src/contract.ts` `STARTER_*` (the hero title is already officer-set: `guild-profile-set headline`, the Guild tab's Title fields); time zone defaults in `raids/src/domain/clock.ts:7` and `coordinator/src/commands/raid-night.ts:70` |

### B. Game flavor seam (Vintage)

| # | Change | Size |
|---|---|---|
| B1 | `libs/wow-data` flavor registry: `GameFlavor`, `flavorData(flavor)` with classes, specs and roles, spec icons, professions, max level, Wowhead path, and spells. `classSchema` becomes the union of both flavors so the manifest stays static; handlers check the active flavor. `VINTAGE_GAME_FLAVOR` is read in Convex and exposed to the web. This item also covers the 4 class colors in the tokens, `scripts/discord-emojis.json`, widening the `wowClass` unions in `applications` and `site`, the gateway's `CLASS_CHOICES` (`commands.ts:308`), `coordinator/src/domain/assessment.ts:23`, and the web's `CLASS_ORDER` (`apps/web/src/pages/roster.ts:47`) | M |
| B2 | Blizzard client by `{flavor, region}`: namespaces (`profile-{r}`, `static-{r}`, `dynamic-{r}`), a `CharacterRef` with a realm or a surname, realm paths for characters and guilds, the armory URL, `BLIZZARD_GUILD_REALM`, a current-expansion profession tier filter (`modules/armory/src/domain/catalog.ts:21`, `roster.ts:65`), and keeping realm characters at sign-in (`libs/forever-api/src/client.ts:216` drops them today) | L |
| B3 | Data migrations: an optional `realm` on identity `characters` (index `[guildId, name, realm]`). In armory, `links`, `rosterEntries` and `battleNetLinks` get realm alongside `surname` (widen → backfill → narrow), plus realm-aware slugs, matching in `insights`, and realm inputs in the ui-kit armory, Battle.net and character forms | L |
| B4 | Raids and progress: a per-flavor raid catalog with difficulties, `raidId` widened to a string, an optional `difficulty` on kills and events, a `mythic-plus` event kind with a keystone level, flex sizes 10–30 and Mythic 20 (`libs/comp-solver/src/types.ts:5`), and `characterRealm` on signup and attendance snapshots | M |
| B5 | comp-solver: a retail buff and debuff catalog, plus default role targets per difficulty | M |
| B6 | Addon: `Context:Flavor()` from `WOW_PROJECT_ID`, a `Vintage_Mainline.toc` (`Tools/retail_toc.py` renders one), class colors and icons from the game's globals, `difficultyID` recorded, a `personal` loot mode with master-loot actions off on retail, and retail tier tokens. The new loot mode is a bridge-format version bump, released together with the site | M |

**B1 status (2026-12-09):** 🚧 built and tested, not merged or deployed. `flavorData(flavor)` in
`libs/wow-data`; `deps.gameFlavor` from `VINTAGE_GAME_FLAVOR` (Convex), `VITE_GAME_FLAVOR` (web,
build time), and `commandsFor(flavor)` at slash-command registration. Buff spells are per
flavor since B5.

**B2–B3 status (2026-12-09):** ✅ merged (#510). The Blizzard client
takes a flavor (retail namespaces `profile-{r}`/`static-{r}`/`dynamic-{r}`, realm paths, the
retail armory URL) and a `CharacterRef` with a surname or a realm; `BLIZZARD_GUILD_REALM` reaches
modules as `deps.guildRealm`; retail professions keep the newest skill tier; Battle.net sign-in
keeps realm characters. Identity characters and armory links, roster entries and Battle.net
characters carry an optional `realm`; slugs, insights owner matching and the ui-kit forms are
realm-aware (realm fields show on retail only). Every schema change is an added optional field,
so Forever rows need no backfill and there is nothing to narrow yet. Not checked live against
retail. Follow-up #513 added storing the profile's reported realm on armory links, keying retail
insights findings by realm, filling signup `characterRealm`, and Discord `character` realm
options.

**B4 status (2026-12-09):** 🚧 built and tested, not merged or deployed. Raids come from
`raidsFor(flavor)` (progress contract): Forever's launch raids unchanged, retail's from
`RETAIL_RAID_CATALOG` in `libs/wow-data`, written by `pnpm raids:retail` from Blizzard's journal.
The catalog was hand-seeded at first; on 2026-12-10 it was fetched live with MWM's Battle.net
client (#512): Midnight's seven raids in the journal's Current Season, with their bosses. The
journal's world-boss instance (named after the expansion) is left out. The same client
confirmed the retail guild roster (`us/terenas`) and character, spec and profession fetches. Run
`pnpm raids:retail` again when patch 12.2 (Season 3, The Worldcore; on the PTR in December 2026)
goes live, since the journal adds a raid only once it ships. `raidId` is a string; kills, events and schedules take an optional
`difficulty`, the ledger tallies first kills per difficulty, `mythic-plus` events (retail only)
take a `keystoneLevel`, retail raids allow 10–30 players (Mythic 20), and signups and attendance
rows take `characterRealm` (attendance fills it from `Name-Realm`, else the signup; signups fill
it from identity characters since #513). The
officers' progress desk picks a difficulty; the web and Discord event/schedule forms pick retail
raid difficulty and Mythic+ keystone level, retail slash commands expose `mythic-plus`,
`difficulty`, and `keystone`, and `raid-night-poll` supports `mythic-plus`, `difficulty`, and
`keystoneLevel` via additive optional fields on `raidNights` (#514; built and tested, not deployed
or re-registered live).

**B5 status (2026-12-09):** 🚧 built and tested, not merged or deployed. wow-data holds
`RETAIL_RAID_BUFFS` and retail's spell tooltips (`RETAIL_SPELLS`, from Wowhead's retail tooltip
API by `fetch-wowhead-spells.mjs --retail`; every id checked to answer with its name). The
catalog: Arcane Intellect, Power Word: Fortitude, Battle Shout, Mark of the Wild, Skyfury and
Blessing of the Bronze; the debuffs Mystic Touch, Chaos Brand and Hunter's Mark; Bloodlust
(shaman, mage, evoker) and a battle res (druid, death knight, warlock, paladin). The six buffs,
Bloodlust and the battle res steer the comp; the debuffs are shown. Default targets: Mythic 20
is 2 tanks, 4 healers, 14 dps; flex raids take 2 tanks and a healer per 5 players, at least 2,
so every size from 10 to 30 has a default. Retail has no party priorities, so groups go by role.
The flavor reaches comp-solver as an argument: `deps.gameFlavor` in raids and site, the
coordinator's `TickEvent.flavor` (stamped at load), `GAME_FLAVOR` in apps/api and the web.
Forever's targets, buffs and posts are unchanged (pinned by tests). Left out as unsure: a
hunter's Primal Rage (needs the right pet), Devotion Aura's retail reach, Atrophic Poison, and
Healthstones. #507's wording fixes are in the same change. #518 fixed the last hand-written
class names (the raise-need reply, the application post and the recruiting post). The ui-kit
elements and Discord lines name a class through `titleCase`, which uses `classLabel`, and
tests pin "Death Knight" there.

### D. Opt-out attendance (Vintage, a guild setting in data)

A coordinator setting `attendance: 'signup' | 'opt-out'`, saved with `coordinator-config-set`
(Vintage stays on `signup`). In `opt-out` mode:

| # | Change |
|---|---|
| D1 | Members of the expected ranks count as **in** for every raid unless an absence or an answer says otherwise. The roster, comp gaps and the invite list read from that |
| D2 | No sign-up post buttons, T-72h pings, non-responder DMs or "Not answered" digest. The raid post becomes the night's plan plus who's out |
| D3 | Absences (the existing feature) become the main input, including a single date ("out Friday"). They replace MWM's absence forum |
| D4 | Officers set the night's 20 and the bench (the existing Standby and bench). Attendance credits the bench as today |
| D5 | Weekly plan post: the officers' plan text plus who's out, posted on a set day (MWM posts on Wednesdays) |

**D5 status (2026-12-10):** 🚧 built and tested (#517 merged), not run live. `coordinator-plan-set`
(officer) saves a week's plan, `coordinator-plan-preview` (leader) shows the post without
sending it, and `coordinator-config-set` gains `planPost` (off by default, so Vintage sees no
change), `planPostDay`, `planPostTime`, `planPostTimeZone`, and `planPostChannelId`. The tick
posts once per week at that time and edits the post as the plan or absences change. MWM sets
`planPost: true, planPostDay: "wed"`. On the site, the quarters' Bot tab sets attendance and
the plan post, and its Weekly plan section writes this or next week's plan and shows who's out
(#516; [opt-out-attendance](../../active/opt-out-attendance/opt-out-attendance.plan.md),
decision 11).

### C. MWM deployment (MWM repo and consoles)

| # | Step | Who |
|---|---|---|
| C1 | Create the org `mistakes-were-made-guild`; create the repo, push Vintage's history, add `upstream` | Org: Jason (GitHub has no API for it). Repo: agent |
| C2 | Discord application and bot (separate from Random): token, public key, interactions URL, OAuth redirect, invite to the server; set ranks with `guild-roles-set` | Jason in the Developer Portal; agent for the rest |
| C3 | Convex project and production deployment; env from the table below; `CONVEX_DEPLOY_KEY` in the repo's `production` environment | Jason signs in; agent configures |
| C4 | Vercel projects for `apps/web` and `apps/gateway` from the new repo | Agent (Vercel connector), Jason approves |
| C5 | Battle.net API client with MWM's redirect URIs | Jason |
| C6 | Domain: none for now. Launch on the Vercel URLs. Someone in MWM may buy one later; then add it to Vercel, the Discord and Battle.net redirect URIs, and `VINTAGE_SITE_URL`/`SITE_URL` | Later |
| C7 | Brand assets: logo, emblem, icons, OG image, bot avatar | Jason (art) |
| C8 | Seed data: guild profile (the hero title, facts and intro too), recruiting copy, coordinator channels, raid schedule | Officers, through commands |

**Env for MWM (Convex):** `VINTAGE_GUILD_ID`, `VINTAGE_GAME_FLAVOR=retail`, the A1 identity
vars, `VINTAGE_CONFIRM_SECRET`, `VINTAGE_BNET_STATE_SECRET`, `VINTAGE_GATEWAY_SECRET`,
`VINTAGE_SITE_URL`/`SITE_URL`, `VINTAGE_TRUSTED_ORIGINS`, `VINTAGE_MCP_URL`,
`BETTER_AUTH_SECRET`, `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN`,
`DISCORD_GUILD_ID`, `DISCORD_PUBLIC_KEY`, `VINTAGE_ADMIN_DISCORD_IDS`, `BLIZZARD_CLIENT_ID`,
`BLIZZARD_CLIENT_SECRET`, `BLIZZARD_REGION`, `BLIZZARD_GUILD_SLUG`, `BLIZZARD_GUILD_REALM`,
`OPENAI_API_KEY`. The gateway and web vars are in `apps/gateway/.env.example` and A2.

## Open questions

1. ~~Region, realm, guild slug, raid nights~~: US, Terenas, `mistakes-were-made`, Friday and
   Sunday (answered 2026-12-09). Members' characters may be on other realms; B3 handles that.
2. Raid times: a placeholder of Friday and Sunday, 7–10 pm Pacific (`America/Los_Angeles`),
   until MWM confirms. These are data, set with commands, not code.
3. ~~Bot name and avatar~~: **Patch** (the bandaged skull), slash command `/mwm`. The avatar
   comes from the guild's skull emblem. No domain for now: launch on the Vercel URLs.
4. How does MWM hand out loot today (RCLootCouncil, personal loot)? Does it want the addon at
   launch, or later after B6?
5. Should MWM's leadership (not the tech side) see this plan before work starts? D changes how
   their raid nights run.
6. Warcraft Logs: should the post-raid log reviews come into the site (`insights`) later?
