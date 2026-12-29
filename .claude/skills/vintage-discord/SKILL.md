---
name: vintage-discord
description: Work on anything Discord in Vintage — libs/discord-kit (signature verification, responses, embeds, components, timestamps, REST client), the apps/gateway interactions endpoint, slash-command registration, the bot's settings and permissions (the app and bot are named Random), and role sync. Load before touching Discord code or the bot.
---

# Discord in Vintage

Discord is identity (ranks come from roles) and a surface (signups, reminders, `/vintage`
commands). Everything runs serverless: no always-on gateway process.

## Where things are

| Piece | Path | Notes |
|---|---|---|
| Toolkit | `libs/discord-kit` | Pure lib: no `node:` imports, Web APIs only. Read its `src/index.ts` exports |
| Interactions endpoint | `apps/gateway/src/interactions.ts`, `api/discord/interactions.ts` | Web-standard `Request → Response`, deployed as a Vercel function |
| Slash commands | `apps/gateway/src/commands.ts`, `scripts/register-commands.ts` | `pnpm --filter @vintage/gateway register-commands` |
| Bot name and avatar | `apps/gateway/scripts/set-bot-profile.ts`, `assets/brand/random-avatar.gif` | The app and bot are **Random** (animated raven avatar; app icon set in the Portal); the slash command is `/vintage` (it was `/random` from 2026-10-26 until #314 on 2026-11-21). PNG/JPEG/GIF only, about 2 renames an hour. See the gateway README. These are Vintage's defaults: replies, help, and registration read `VINTAGE_BOT_NAME`, `VINTAGE_SLASH_COMMAND`, and `VINTAGE_GUILD_NAME` (`apps/api/src/brand.ts`, `slashCommandFor` in the gateway, `ctx.brand` in commands), so never hard-code "Random", "Vintage", or `/vintage` in a reply (SETUP.md → Guild identity) |
| Role sync | `modules/identity/src/domain/role-sync.ts` (planner), `apps/api/src/discord-directory.ts`, `apps/api/convex/roleSync.ts`, `crons.ts` | Every 15 minutes; no-op until the bot is configured |
| Role → rank map | identity `roleRanks` table; commands `guild-roles-get` (leader) / `guild-roles-set` (officer, destructive) | Keyed by Discord role **id**, never name |

## Rules

- **Verify before parsing.** The endpoint checks `X-Signature-Ed25519` over timestamp + raw body
  first and answers 401 on failure. Discord probes with bad signatures and removes the URL if it
  ever accepts one. Never parse or route an unverified body. A signed timestamp more than 5
  minutes from now (either way) also fails, so a captured request can't be replayed; tests pass
  `now` to `verifyInteraction` / `createInteractionHandler` and sign with that clock.
- **Answer within 3 seconds.** Anything slower returns a deferred response (type 5, or 6 for
  component updates) and finishes through the interaction token (valid 15 minutes).
- **Help follows the definitions.** `/vintage help` and `/vintage <group> help` render in Convex
  (`src/help.ts`, `help-get`) from `RANDOM_COMMAND` plus `src/help-topics.ts`, fitted to the
  reader's tier. A new subcommand needs a topic entry and an example, a new group a `help`
  subcommand; `tests/help.test.ts` fails otherwise. Help runs before the group flows in
  `convex/discord.ts`.
- **Commands, not logic, in the endpoint.** Interactions translate to guild-kit commands through
  the registry; the endpoint never holds business rules. `/vintage ping` answers locally; buttons,
  modals, and the subcommand groups in `FORWARDED_GROUPS` (`/vintage poll`, `/vintage event`,
  `/vintage character`, `/vintage ask`, …) go to Convex, where `src/discord-signups.ts`,
  `discord-polls.ts`, `discord-events.ts` (plus `discord-event-form.ts` and `discord-pick-night-form.ts`), `discord-characters.ts`, and `discord-agent.ts` run them
  (shared helpers in `discord-common.ts`). Re-register after changing commands.
  A `/vintage` subcommand or click that the gateway or Convex doesn't know yet (registered before
  both deploys landed) gets a private "can't do that yet", never a timeout.
- **Autocomplete answers in time or not at all.** For groups in `AUTOCOMPLETED_GROUPS` (only
  `/vintage character`, #149) the gateway forwards type 4 to Convex, which runs it as a query
  (`internal.discord.autocomplete`: the member and their characters, two indexed reads, no
  command). The gateway waits 2 seconds, then answers type 8 with no suggestions; any failure does
  the same. Suggestions are hints: the command still checks the typed value, and nothing is
  suggested outside the guild server or to someone Random doesn't know.
- **Modals can hold select menus** inside a Label (type 18; discord-kit `label`,
  `labelledTextInput`, `modalSelections`). A modal is static: one list can't filter another, so
  the New character form lists every spec once (25, Discord's most) and `character-add` refuses
  a spec of the wrong class. At most five fields.
- **Least privilege for the bot.** It's invited with View Channels, Send Messages, Embed Links,
  Attach Files, Read Message History, Add Reactions, and Mention Everyone (permissions integer
  `248896`). Add a
  permission only when a feature needs it, and say which in the PR. Never request Administrator
  or Manage Roles. **Create Events** (`1 << 44`; with it the integer is `17592186293312`) is
  needed only for the coordinator's server events (`serverEvents`, off by default); it lets the
  bot make and edit its own events, nothing else. Granting it is a human step in the server's role
  settings or a re-invite; agents never change Portal or server settings.
  Applications (#135) keep to this (decided 2026-10-27): Accept tells the officer privately which
  role to give (the one mapped to recruit), role sync promotes the member, and only then does the
  bot send the onboarding DM.
- **Bootstrap the role map as the system caller.** The first `guild-roles-set` runs through
  `commands:runAsSystem` (internal; needs deployment access), preview then confirm. SETUP.md
  "First role map" has the steps.
- **Rate limits.** Use the discord-kit REST client (or the same pattern): honor `retry_after` on
  429, bounded retries, and never log the token. `DiscordRestError` already replaces an
  interaction token in its path and message with `:token`; keep it that way for any new route.
- **Guards against self-harm.** Role sync refuses an empty member list when members are known
  (otherwise everyone would be marked departed); `guild-roles-set` refuses a map with no officer
  role (otherwise officers lock themselves out). Keep guards like these when changing either.

## Secrets and settings

- Env names: `DISCORD_APP_ID`, `DISCORD_PUBLIC_KEY` (not secret), `DISCORD_BOT_TOKEN` (secret),
  `DISCORD_GUILD_ID` (the Vintage server), `DISCORD_DEV_GUILD_ID` (the bot test server). Locally in `apps/api/.env.local` (gitignored); deployed in Convex and Vercel
  environment variables. Never commit values or echo the token in output.
- Portal settings (Public Bot, intents, install link) change who can install the bot: a human
  officer changes them, not an agent. The bot needs the **Server Members** intent for role sync.
- **Signup buttons:** the gateway verifies, then forwards the exact raw body plus
  `X-Signature-Ed25519` and `X-Signature-Timestamp` to Convex (`convex/http.ts` → `convex/discord.ts`
  → `src/discord-signups.ts`) with `VINTAGE_GATEWAY_SECRET`. Convex re-verifies the Ed25519
  signature with `DISCORD_PUBLIC_KEY` before parsing JSON (#263).
  Custom ids: `signup:<event>:<status>`, `signup-pick:<event>:<status>`,
  `signup-note:<event>:<status>:<character>`, and the reply's menus
  `signup-char:<event>` (Switch character), `signup-spec:<event>` (Change spec) and
  `signup-role:<event>` (Role; `guess` follows the spec), whose choice is the picked value. The
  picker and Switch character end with **New character…** (value `new`), which opens the
  `signup-new:<event>:<status>` form: `character-add`, then `signup-set` in the same step.
  `/vintage character remove` confirms with `char-rm:<character>` (a fresh preview, confirmed at
  once, like the poll close button). Parse by exact segment count and allow only `[A-Za-z0-9_-]` in ids and
  values. Keep every id within 100 characters with 32-character Convex ids. A click signs up
  with `signup-suggest`'s guess. Replies are ephemeral; never edit the
  public post from an interaction (the coordinator tick does that).
- **Manage** is a link button on the card (`manageSiteLink` in `domain/card.ts`) to the website's
  `/officers/events/<event>` page, where leaders and officers change the event and its roster.
  It shows only when a site URL is set. There is no Discord-side Manage handler.
- **New event form** (`src/discord-event-form.ts`, routed before `discord-events.ts`): a bare
  `/vintage event create` opens modal `evform:new` (name, kind as a radio group, where, a date
  select of the next 25 days and a half-hour time select, both in the guild's clock; options
  typed so far prefill it, size, counts, length, open, and optional retail difficulty/keystone ride
  as `evform:new:<size>:<t>:<h>:<m>:<r>:<hours>:<open>[:<difficulty>:<keystone>]`).
  Its private preview has `evform:next` (**Set up event**), `evform:edit`, `evform:cancel`,
  `evform:hours`, and on retail raids `evform:difficulty`;
  `evform:next` / `evform:edit-kind` open `evform:kind:<kind>` (sizes for that kind as radio/select,
  none for a dungeon or Mythic raid, keystone level input for Mythic+, counts), and after it
  **Post event** is `evform:post` (raid-create, then a tick). A modal submit can't answer with
  another modal, so a button sits between the stages. A modal holds at most 5 fields. No draft
  table: the draft is base64url JSON (`v4.…`) in the preview's embed footer; treat it as untrusted,
  decode it with the strict schema, check the owner, and re-run every check each step. Bump the tag
  when the draft's shape changes, and answer the old tag with a "start again" line (`OLD_DRAFT`),
  not an error.
- **Pick-night form** (`src/discord-pick-night-form.ts`, routed after `discord-event-form.ts` and
  before `discord-events.ts`): a bare (or missing `name`/`times`) `/vintage event pick-night`
  opens modal `pnform:new` (Name, Kind as a radio group over the guild’s event kinds, Where, Voting
  stays open select 1h–7d, optional Quorum; partial slash options and readable `times:` ride in
  its custom id). Its private preview has `pnform:next` (**Set up event**), `pnform:add-times`
  (opens `pnform:times`, multi-select dates + half-hour time in the guild's clock, repeatable up
  to 10 slots), `pnform:remove-time` (multi-select to drop slots), `pnform:edit`, `pnform:access`,
  `pnform:hours`, retail raid `pnform:difficulty`, `pnform:cancel`, and after Stage 2 (`pnform:kind:<kind>`) **Post vote**
  (`pnform:post`, calling `raid-night-poll` with open-poll deduplication). Draft rides in the
  embed footer as strict base64url JSON (`p2.…`), owner-checked, leader-checked, and gated behind
  `featureOn('polls')` (`PICK_NIGHT_OFF` when off). Every step checks DST skips, past times,
  before-close times, 2–10 distinct times, and `raid-night-poll`'s input schema.
- **Modal fields:** `label()` wraps a text input, `stringSelect` (up to 25 options), or
  `radioGroup` (2-10 options; Discord types 21-23 are modal-only, announced 2026-02-12 and
  documented with no preview mark). A modal
  with one field Discord rejects fails whole, so the builders throw on what Discord would refuse.
  `modalSelections` reads a radio's single `value` as a one-item list.
- **App emoji:** class, spec, and role icons are the app's own emoji (work in any server,
  no slots). `scripts/discord-emojis.json` lists them (WoW icon names, or `file:` for our own art);
  `node --env-file=apps/api/.env.local scripts/discord-emojis.mjs` uploads missing ones and
  regenerates `modules/coordinator/src/domain/emoji-ids.ts`. Blizzard's icons are never committed.
- **Raid cards are embeds** (three role columns; Components V2 has no columns). V2 builders exist
  in discord-kit (`layout.ts`) for messages that don't need columns.
- **Embed text quirks:** custom emoji render in field names (the column headers' role icons);
  `-# ` subtext works in descriptions; repeated spaces collapse, so space inline items with an em
  space (U+2003); a zero-width space (U+200B) makes an empty line or an empty field name. Biome
  rewrites `' '` escapes into invisible literals, so build them with `String.fromCharCode`.
- **Preview a layout before shipping it:** post a throwaway embed to the ops channel with the bot
  token (`node --env-file=apps/api/.env.local`), screenshot it, then delete it.
- **Our own emoji art:** `scripts/build-emoji-art.mjs` renders Tabler outline icons (MIT) and class
  squares into `assets/emoji/`; list new ones in `scripts/discord-emojis.json` as `file:` entries.
- **The app is public** (decided 2026-10-25, so the GM can add it). Anyone can add it to their
  own server, so the bot must only act for the configured guild: role sync reads
  `DISCORD_GUILD_ID`, the coordinator posts only to configured channels, and the gateway must
  ignore interactions from any other guild (#10).
- Read-only checks are fine: `GET /users/@me` (token valid), `GET /applications/@me`
  (`bot_public`, `verify_key`, intent flags), `GET /users/@me/guilds` (servers joined).

## Two servers

The bot lives in the **Vintage** server (View Channels only; role sync reads roles and members)
and a **test server** (broader permissions; register commands there with `DISCORD_DEV_GUILD_ID`
for instant updates). Try new commands, buttons, and embeds in the test server first. Never
point role sync at the test server: its roles don't match the guild's.

## Testing

Generate an Ed25519 keypair in the test with WebCrypto and sign real request bodies; use an
injected `fetch` for REST (429 and 5xx paths). Never call the real Discord API from tests.
