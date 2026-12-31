# @vintage/ui-kit

Vintage's web composites on FAST-AF (`@lushly-dev/fast-element`) and `@lushly-dev/violet-elements`,
both vendored in [`vendor/`](../../vendor/VENDORED.md). Primitives come from Violet; this package
holds the guild-specific pieces (PLAN §3.9).

| Element | What it is |
|---|---|
| `vintage-logo-header` | Sticky site header: the logo (slot), nav, a section context block with its action, the signed-in member (slot), actions, and a scroll-progress line. A `span.nav-divider` between nav links draws a thin rule, and its `data-label` names the links after it (the site sets the officers' links apart with it) |
| `vintage-tonight` | The officers' Tonight tab: the raid, counts, comp gaps, non-responders, and signups by role, with lock and unlock, group, bench, remove (preview, then confirm), copy the addon import, check an export (`raid-export-check`), and (with `can-record`) record an export (`raid-export-record`, preview then confirm), each an `@command` |
| `vintage-raid-post` | A raid's signups laid out like the Discord signup post, for the home page's next-raid card: the status counts (going, late, tentative, standby, absent), who is going in Tanks / Healers / Melee / Ranged columns against the role targets with the bot's spec icons (`SPEC_ICONS` in `@vintage/wow-data`, Wowhead's CDN), late minutes, then Standby (with the queue) and Tentative names, what the comp is missing, and who is absent. Names only; the viewer's own is marked (`me`). One Going column when `targets` is null. Collapsed by default to the status counts, with a Show signups toggle (`open`) |
| `vintage-raid-roster` | One raid for members, read-only: the counts by answer (`raid-get`), the comp and its gaps (`comp-suggest`), who is coming by role with their answer and note and, once locked, their group or the bench (`signup-list`), the queue in its own list, numbered and ordered by `queuePosition` (the `queued` flag in list order from an older server), and who can't make it; the signed-in member's row marked (`me`). `signups-note` and `comp-note` say why in place of what the member's rank can't read |
| `vintage-officer-strip` | Leaders' and officers' glance at the next raid: who hasn't answered (`coordinator-status` → `waiting`), comp gaps (`comp-suggest`), the coordinator's state, and a link to the quarters once it exists |
| `vintage-character-list` | The member's characters, main first (a picked role marked "picked"), with Edit (emits `character-edit` for the page's form), Make main (`character-update`) and Remove (`character-remove`, the server's preview, then confirm) |
| `vintage-member-prefs` | The member's main character, time zone, and reminder DMs (`character-update`, `member-prefs-set`); emits `prefs-changed` |
| `vintage-member-menu` | The signed-in member: round avatar (Discord's, or the initial), name, rank, and a menu with Profile and Characters, plus anything slotted (the app adds Sign out) |
| `vintage-roster-wall` | Every member grouped by rank, each as their main's name in its class color with spec and role; the signed-in member's row marked. Fed from `member-list` |
| `vintage-roster-desk` | The role map and last sync; with `roles-only` (the quarters' Discord roles tab, how the site uses it) just those. Without it, also recruits longest on trial first (from `rankSince`, flagged `due for review` at or past 14 days, "before tracking began" without one), who has no character yet, everyone by rank with the date they got it, when Discord last synced (flagged once it's an hour old), and the Discord role → rank map. `vintage.guild-roles-review` (`can-configure`) asks the server for the preview; the confirm box then saves with its token |
| `vintage-poll-card` | A poll: pick one votes on a click; pick any and ranked collect a draft, then vote. Shares only when the server shows the tally (`results-hidden`), the winner once closed. `vintage.vote-cast` / `vintage.vote-retract` → server `vote-cast` / `vote-retract` |
| `vintage-recruiting-desk` | The officers’ Recruiting tab: the band’s headline, pitch, and a need and specs for each class. `vintage.recruiting-save` runs `recruiting-set`; read-only without `can-edit` |
| `vintage-weekly-plan` | The Bot tab's Weekly plan, in the desk's `plan` slot: this or next week from `coordinator-plan-preview` (when the post goes out, whether it's up or why it won't go, each guild raid with who's out) and the plan text. `vintage.weekly-plan-save` runs `coordinator-plan-set` with the week's date (`can-edit`, officers; an empty box clears it); read-only without it. Emits `plan-week-changed` and `plan-changed` for the page to read again |
| `vintage-discord-message` | A preview of a bot post made of Discord layout components: cards, art, thumbnails, tags, custom emoji, link buttons |
| `vintage-raid-recap` | The Bot tab's Raid recap, in the desk's `plan` slot: the next or last recap from `coordinator-recap-preview` as Discord gets it, what it's waiting for, the raids missing an addon export or Gargul loot, and a raid group to pick where the recap couldn't tell. `vintage.raid-recap-approve` runs `coordinator-recap-approve`; a pick runs `raid-group-pick` (`can-edit`, officers). Emits `recap-week-changed` and `recap-changed` |
| `vintage-raid-groups` | The Bot tab's Raid groups: each group's recurring raids and its regular tanks and healers. `vintage.raid-group-save` runs `raid-group-set`; deleting runs `raid-group-delete` with its confirm token (`can-edit`, officers). Emits `raid-groups-changed` |
| `vintage-coordinator-desk` | The officers' Bot tab: whether the coordinator is running, paused, or not set up; its settings (channels, attendance `signup` / `opt-out`, the ranks, DMs, the week post, the weekly plan post's and the raid recap's day, time, zone, and channel, and whether a recap waits for approval); the `plan` slot; then Random's log with the reason for each entry and who each DM went to. `vintage.coordinator-pause`, `vintage.coordinator-resume`, `vintage.coordinator-run` (`can-act`), `vintage.coordinator-config-save` (`can-configure`) |
| `vintage-progress-desk` | The officers' Progress tab: the boss ledger with a form beside it to record a kill (raid, boss defaulting to the next target, date and time in the viewer's zone, up to 12 drops with quality, a note), a summary of what will be recorded and whether it becomes the ledger entry, and the form closed until the raids unlock. `vintage.kill-record` (`can-record`) |
| `vintage-calendar-desk` | The officers' Calendar tab: raids as a month (choosing one opens its card) or an agenda by day, the last month under Earlier, and the schedules. Times in the viewer's zone with the guild's clock beside them, overlap and clock-change notes. Given `bot` (`coordinator-status` → `upcoming`), each raid coming up shows what Random did, what is due, and who hasn't answered. `vintage.raid-create`, `vintage.raid-update`, `vintage.raid-complete`, `vintage.raid-cancel` (preview, then confirm), `vintage.schedule-materialize`, `vintage.schedule-active`, `vintage.coordinator-repost`; read-only without `can-edit`. `raid-href` (`/raids/{id}`) links each raid's name to its page, `hide-schedules` leaves Recurring Events off, and a raid with `posted: false` is marked "Not on Discord yet" with its `postsAt`; raises `month-changed` from the month (the members' `/calendar`) |
| `vintage-raid-month` | A month of raids as a plain table, placed by the viewer's zone; raids are buttons that raise `raid-selected`, dots under 32rem |
| `vintage-schedule-form`, `vintage-raid-form` | The calendar's forms: a schedule (only what changed on edit, its default notes included) and a one-off or edited raid (new time, notes, or both), read in a chosen zone; raise `form-submit` with the command and input |
| `vintage-polls-desk` | The officers’ Polls tab: open polls with the live tally, closed ones with the result. `vintage.poll-open`, `vintage.poll-close` and `vintage.poll-cancel` (preview, then confirm), `vintage.poll-sweep` |
| `vintage-hero` | The home page opener: full-bleed art under a dark fade (an `after` slot puts more of the page on the art, which then keeps its own shape at the top), with slots for eyebrow pills, the heading, a standfirst, actions, and figures; `compact` makes it a band for signed-in members (heading and figures only), `art-phone-src` a portrait for phones |
| `vintage-figure` | One big tabular number with a unit and caption; rows of them sit in the hero |
| `vintage-class-badge` / `vintage-role-badge` | Class (and spec) or raid role with its color token, from `@vintage/wow-data` |
| `vintage-character-form` | Name, class, spec, role ("Guess from spec (Tank)" or a pick), main; submits through the `vintage.character-add` command, or with `character` set edits it through `vintage.character-update` (only the changed fields; `role: null` guesses again) |
| `vintage-boss-ledger` | The progression ledger: one row per raid, one slot per boss. Killed slots are gold with a check and the first-kill date, closed rows say "unlocks Dec 9"; boss names show on hover/focus; a "first kill" card above names the latest kill with its loot in `--color-quality-*`. Fed from `progress-get` |
| `vintage-signup-card` | One raid: its counts (statuses from `raid-list`, roles from `signup-list`) and the member's own answer. Going / Late (5, 15, or 30 min picker) / Tentative (optional reason) / Standby / Absent run `vintage.signup-set` → server `signup-set` (Flex Raiders on guild raids start on Standby with a private explanation). Switch character, Change spec, Role (`play-role`), and Can also play (`alsoRoles`, hybrid classes) change the signup for this raid; active absence and weekly-late coverage show a banner (with "On time this week" for weekly-late nights) |
| `vintage-sign-in-card` | What member pages show when signed out; with `available`, its button raises `sign-in-requested` and the app starts Discord sign-in (ui-kit never sees the auth client) |
| `vintage-theme-switch` | Dark / parchment switch (`data-theme` on `<html>`), also the `vintage.theme-toggle` command. Shown in the `/ui` gallery; the site header no longer carries it |

Times: `src/zoned.ts` (also `@vintage/ui-kit/zoned`, which registers no elements) has the DST-safe
wall-clock helpers (`zonedInstant`, `dayKey`, `offsetMinutes`, `instantFromInputs`); the website's
schedule wording uses them too. They follow the server's rule in `@vintage/guild-kit/zoned`: a time
the clock skips lands after the jump, and one that happens twice is the first. Months count from 0
here and from 1 there; `wallClock` and `zonedInstant` convert.

## Rules

- **Tokens only.** Styles read `var(--…)` from `@vintage/design-tokens`; no literal colors, fonts,
  or spacing. Load `src/violet-bridge.css` after the token CSS so Violet's primitives follow the
  theme.
- **Data changes are `@command`s.** A component action that changes data is a FAST-AF `@command`
  (`vintage.<server-command>`) that calls the server command through `getCommandClient()` and
  returns its result. Reactive availability is a `<method>CanExecute` getter. Elements repeated
  per card (such as `vintage-armory-card` and `vintage-raid-setup`) expose plain methods and let
  their page register one `@command` keyed by id instead, since FAST-AF's `CommandRegistry` is
  global (#458).
- **The client is a port.** `CommandClient` (`read` → `commands.read`, `watch` → live
  `commands.read` via Convex `onUpdate`, `run` → `commands.run`) is stubbed with
  `createStubClient()` (every call answers `NOT_CONNECTED`) until `@vintage/web-session` installs
  the Convex client; `watchCommand()` subscribes when `watch` is available and falls back to a
  single `read` otherwise. Tests swap it with `setCommandClient`.
- **Every element is in the Custom Elements Manifest.** Give the class a `@tagname` JSDoc tag.
  `pnpm --filter @vintage/ui-kit build` writes `dist/custom-elements.json` (with each element's
  `commands`) and `scripts/check-cem.mjs` fails on a missing element or command. CI runs it.
- **Import elements by subpath.** Each element is exported at `@vintage/ui-kit/elements/<name>`
  and non-element helpers at `@vintage/ui-kit/client`, `/brand`, `/flavor`, `/labels`, `/markdown`,
  `/result`, `/theme`, and `/zoned`. App pages import only the elements they render so the entry
  bundle stays lean; `@vintage/ui-kit` (the root barrel) is for tests and the dev-only gallery.
- **Violet primitives live in one folder** (`src/primitives/`, one file per Violet element):
  violet-elements has no per-component exports, so every deep import into its `dist/` stays in
  `src/primitives/` for future FAST-AF re-syncs, and each `ui-kit` element imports only the
  primitives it renders.
- **Branching getters are `@volatile`.** FAST records what a getter reads on its first run. A
  getter that returns early or short-circuits (`if (!this.raid) return`, `a && this.b`) must be
  `@volatile`, or a property it reads only on a later branch never updates the view. The Tonight
  count stuck at "0 / 40" when the signups arrived after the raid. Test the late-arrival order.

## Tests

Vitest with happy-dom. happy-dom has no `ElementInternals`, so `src/test-setup.ts` stubs the parts
Violet's form fields call. `src/test-helpers.ts` mounts an element and waits for FAST's updates.
