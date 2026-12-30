# Raid scheduling: edit a raid's comp and size, schedules from Discord, a short site link

**Status:** active (2026-11-23). Prerequisites (#322, #323, #324, #325), Phase 1 (edit comp
and size, #343), and Phase 2 (schedules from Discord) landed. All of Bloodfen's technical calls
and all of TJ's product calls are settled (2026-11-22, row 16 on 2026-11-23). **Owner modules:**
raids (commands), comp-solver (`groupDraft`), apps/api (Discord), web (quarters, short links),
coordinator (signup post, party post, leads feed).

Three asks from TJ (guild master) on 2026-11-22:

1. Officers can change a raid's time and notes after it exists, but not its comp targets or
   size. A raid made for 3 healers stays at 3 even when the night needs 4.
2. Recurring raids on more than one night (raid 1 on Mondays, raid 2 on Wednesdays, the same
   raiders) can only be set up on the site.
3. Every Discord signup post should carry a short link to that raid's signup on the website.

## Today

| Piece | Where | State |
|---|---|---|
| Edit a raid after it exists | raids `raid-reschedule` (leader), the quarters' raid form | ✅ time and notes only (`TICK_TRIGGERS` fixed for `raid-reschedule` and `schedule-materialize` in #325) |
| Comp targets and size | `raid-create`, `schedule-create`, `schedule-update` | ✅ at creation and on schedules in commands; quarters form (`calendar-forms.ts`) and Discord event form still expose single `dps` only and no `access` toggle (#323) |
| A schedule's targets reaching its raids | `schedule-materialize` | ✅ copied when each raid is made; raids already made keep theirs |
| Several schedules at once | `schedule-create`, `schedule-list`, `schedule-materialize` (every schedule), the quarters' Calendar tab (**Recurring Events** section, **New**, an Edit per schedule) | ✅ |
| Schedules from Discord | `/vintage event` has `create`, `pick-night`, `check-export` | ❌ none |
| Split targets and roster approval | comp-solver `roleTargetsSchema` (melee and ranged, or the older single DPS), raids `rosterApprovedAt` | 🚧 schema and commands ready; lock open-seat suggestions, pre-approval comp Standby, and persisting approved seats are tracked in #324 |
| A link from the signup post to the site | coordinator `card.ts`: a **Raid page** link button to `<site>/raids/<id>`, where the raid's signup card is | 🚧 `tick.ts` now passes `siteUrl` (#325) and `/raids/<id>` lets signed-in Friends and Members view/answer open raids (#325); link is still a long 32-char id button only, and `vintage-signup-card` v2 controls remain in #322 |
| A start and end date for a schedule's recurrence | raids `schedule-create`/`schedule-update`, the quarters' schedule form | ✅ `startDate` defaults to today, `endDate` defaults to none (indefinite); Discord's schedule commands don't expose either yet |

Parallel raids for the same raiders already work: each night is its own schedule. What's
missing is setting them up from Discord.

## Design

### 1. Change a raid's comp and size after it exists

Decided: officers can change a raid's comp targets (tanks, healers, melee, ranged) and its size
after it's made, on the site only (TJ, 2026-11-22). The kind (raid, dungeon, battleground,
other) stays as created.

- **The command:** rename `raid-reschedule` to `raid-update` (`breaking-contract` label; Bloodfen,
  2026-11-22) to match `schedule-update` / `character-update` and keep AFD command discovery clear
  before `/mcp` ships. Takes optional `startsAt`, `notes`, `instance` (empty only for `kind:
  'other'`, added 2026-11-29 so a single occurrence can run a different instance than its
  schedule, J83), `size` (nullable for `kind: 'other'`), and `roleTargets` (nullable to reset back
  to the kind's default); at least one of the five is required. Update `TICK_TRIGGERS` in
  `apps/api/convex/commands.ts` from `'raid-reschedule'` to `'raid-update'` (plus `ui-kit`
  `@command('vintage.raid-update')`, `commands.manifest.json`, and `modules/raids/AGENTS.md`).
- **Checks:** the same as `raid-create`: the size must fit the kind (`SIZE_NOT_ALLOWED`) and the
  targets must fit the size (`ROLE_TARGETS_TOO_BIG`). Allowed locked or not, as leaders can
  change locked raids today, and after the raid starts too: time, notes, size and comp can all
  still change (TJ, 2026-11-22). A newly supplied `startsAt` must still be in the future
  (`RAID_IN_PAST`); only a completed or cancelled raid refuses.
- **This raid only.** The raid's schedule doesn't change; editing the schedule still changes
  only the raids it makes later, as today.
- **Before leaders approve the roster** (signup improvements §1a): the bot's draft re-seats
  with the new size and targets (depends on #324 for pre-approval comp Standby). A bigger raid
  seats more of the raiders and recruits who answered; a smaller one moves overflow people to
  Standby with their private reason ("raid full (20/20)"), and clears any manual `group` above
  the new `groupCount(event)` (`Math.ceil(size / 5)`) back to `null` (Bloodfen, 2026-11-22).
- **After approval, seats are the leaders'.** A bigger raid opens seats and the leads channel
  gets the open-seat suggestions with Seat buttons (uses the shared rule from #324). A smaller
  raid is allowed even with more people seated than it now holds (TJ, 2026-11-22). Leaders pick
  who stays in the group and who moves to Standby, the same as any raid with more signups than
  seats. The bot never unseats anyone. The leads channel gets one line, "Molten Core is now 20
  people with 24 seated. Move 4 to Standby.", and the leads draft and quarters roster desk show
  the overflow and anyone in a party group past the new group count (Group 6 after 40 → 20) for
  leaders to move.
- **Over-full / out-of-range mechanics after approval (Bloodfen, 2026-11-22, row 11):**
  - `roster-approve` (#324, #345) rejects approval (`ROSTER_OVERCOMMITTED`) when explicitly seated
    players exceed `event.size`; otherwise it persists drafted seats/groups as `roster: 'rostered'`,
    and once `rosterApprovedAt !== null`, `finalRoster()` always returns every non-declined
    `rostered` signup without falling back to `solveComp` (so shrinking never silently unseats
    anyone).
  - `groupDraft()` (`libs/comp-solver/src/groups.ts`) preserves leader-assigned groups past
    `groupCount` in `outOfRange: PartyGroup[]` and returns any extra seated players past capacity
    in `overflow: string[]` instead of dropping them. The `#leads` party draft (`card.ts`) and the
    quarters roster desk render `Group N (over size)` and `Over size (move to Standby)` until
    leaders move or bench them, while public `party-post` / `final-roster` updates are held so an
    overcommitted roster (`seated > event.size`) is never posted or finalized publicly (#345).
  - `roster-move` keeps restricting *target* groups to `1..groupCount(event)` and blocks seating
    a new player past `event.size` (`ROSTER_FULL`), so leaders can only move already-seated people
    into valid groups (e.g., Group 6 → Group 1–4) or onto Standby via `roster-bench`.
- **What updates:** the signup post (headers like "Healers 3/4", Missing, the size line) and the
  party post refresh on the next tick, and so does the Discord server event's description when
  server events are on. Note: `tick-source.ts` / `planEvent()` stop loading a raid once
  `now >= startsAt`, so post-start edits update the database and website immediately while
  Discord posts remain as locked at pull time.
- **Leads feed tracking (Bloodfen, 2026-11-22):** `RaidEvent` records `updatedAt` and `updatedBy`
  (optional in Convex for older rows), and `coordinator`'s `announcedState` stores the raid's
  last-announced `size` and `roleTargets` at T-24h digest so subsequent ticks can diff and post:
  "**Rook** set Molten Core to 25 people, Healers 6."
- **On the site:** the quarters' raid Edit form (`vintage-raid-form` / `KindedForm`, building on
  #323) shows Size and the four target counts, filled in with the raid's own, next to the time
  and notes it has today. Raids with only a DPS target show their melee and ranged split as blank
  until set, as signup improvements §1b describes.
- **Discord:** no raid edit command for now (TJ, 2026-11-22).

### 2. Recurring raids from Discord

Decided: recurring raids can be set up from Discord as well as the site (TJ, 2026-11-22).

A new `/vintage schedule` group for raid leaders, forwarded to Convex like `event` (wired in
`FORWARDED_GROUPS`, `AUTOCOMPLETED_GROUPS`, `GROUP_HELP`, and `apps/api/src/help-topics.ts`).
Every reply is private.

| Subcommand | Runs | Notes |
|---|---|---|
| `schedule create` | `schedule-create` | Form-only (row 16), reusing `discord-event-form.ts` pieces. **Stage 1 modal (5/5):** Name, Kind, Where, Nights (weekday `stringSelect`, `max_values: 7`), Time (half hours in the guild clock). **Preview (2 of 5 action rows):** Row 1 has primary action, Edit details, Edit size and comp (after stage 2), **Open to pugs** toggle, and Cancel; Row 2 has a **Length** `stringSelect` (0.5h–8h in half-hour steps, 16 options, default 3h; row 15). **Stage 2 modal (5/5 for raid/other, 4/5 for dungeon/BG):** Size (omitted for dungeon), Tanks (omitted for BG), Healers, Melee, Ranged (TJ, 2026-11-22, row 14) |
| `schedule list` | `schedule-list` | Every schedule, with its nights, time and next raid. `schedule-list` (or a raids contract helper) provides `nextStartsAt` so Discord stays thin |
| `schedule edit [schedule]` | `schedule-update` | Autocomplete from the guild's schedules; opens straight to the filled-in preview (at `step: 2` with **Save schedule**, Edit details, Edit size and comp, Open to pugs, Cancel, and Length select) so quick tweaks don't force both modals. Sends only changed fields so unshown schedule settings (`timeZone`, `timings`, `notes`, `lootMethodId`) are preserved (Bloodfen, 2026-11-22). A saved combined DPS count is kept until the kind, size or counts change (#617). Changes reach raids made from now on; raids already made keep theirs |
| `schedule delete [schedule] [delete_past_raids]` | `schedule-delete` | Names the upcoming open/locked raids it will cancel, with their dates, counts the later nights not on Discord yet that it removes (first and last date), and counts its past raids, then a **Yes, delete it** / **Keep it** confirm, like the Manage button's Cancel event. `delete_past_raids` (optional, off by default) also deletes those past raids and their signups instead of keeping them for history; `schedule-materialize` makes nothing for a deleted schedule either way |

- **A raid per night:** a schedule can hold several weekdays, and a guild can run several
  schedules. Raid 1 on Mondays and raid 2 on Wednesdays can be two schedules (different names,
  instances or comps) or one schedule on both nights (the same raid twice a week).
- **After Create schedule**, the bot runs `schedule-materialize` (scoped to `{ scheduleId }`)
  and `afterChange()` straight away, so the week's signup posts go up within seconds, as
  `/vintage event create` does for one raid (`schedule-materialize` is already in `TICK_TRIGGERS`
  since #325, so the tick follows). The site's Calendar tab does the same on save
  (`calendar-desk`'s `openRaids`); before that, a recurring event added on the site waited for
  the coordinator's next tick, and never appeared while the coordinator was paused or had no
  signup channel.
- **Tiers:** create, edit, and delete need raid leader, as their commands do; list
  is open to members. Anyone below gets "needs the Raid Leader rank".
- **Delete vs. end date:** `raid-cancel` already removes a single occurrence; `endDate` only
  tapers a schedule (pausing was removed, row 31). `schedule-delete` removes the schedule
  itself for good, cancelling its own upcoming open/locked raids first (signups stay for
  history) — the website's Calendar tab gets the same Delete button and confirm.
- **Keeping past raids, by default:** deleting a schedule only ever cancels its upcoming raids;
  past ones (completed, cancelled, or ended without being marked done) stay on the calendar for history, same as today.
  An officer who wants a full cleanup instead can set `deletePastRaids` (`schedule-delete`'s
  input), `delete_past_raids` (`/vintage schedule delete`'s option), or check "Also delete its
  past raids" in the website's confirm dialog: it also deletes those past raids and their
  signups. It never touches `raidRecords`, attendance, loot, or progress kills already recorded
  for them — those stay, keyed to the now-gone raid, same as any other orphaned `eventId`.

Copy (UI copy mode):

- Created: "Made **Raid night** (Molten Core, 40-person raid) on Mondays and Wednesdays at 8:00
  PM. This week's raids are posting now."
- Edited: "Saved **Raid night**. Raids already posted keep their old details; change those one
  at a time on the site."
- No schedules: "No schedules yet. Use `/vintage schedule create` to add one."
- Deleted: "Deleted **Raid night**." / "Deleted **Raid night** and 3 past raids."

### 3. A short link to the site on every signup post

Decided: each Discord signup post carries a short link to that raid's signup on the website
(TJ, 2026-11-22).

- **The link and data model (Bloodfen, 2026-11-22):** `vintageguild.gg/r/<code>`, where `shortCode`
  is a six-character lowercase code using an unambiguous alphabet (`23456789abcdefghjkmnpqrstuvwxyz`,
  excluding `0`, `o`, `1`, `l`, `i`), unique per guild, generated on insert with collision retry
  (optional in Convex schema until a one-time backfill populates older raids). Indexed via
  `by_guild_short_code` on `raidEvents` (`['guildId', 'shortCode']`).
- **Command contract (AFD):** `raid-get` accepts `{ eventId?: string, shortCode?: string }`
  (requiring at least one, case-insensitive on `shortCode`) so the site's `/r/<code>` route
  resolves through the command registry and automatically enforces `access` / `friend`-tier
  visibility (`RAID_NOT_FOUND` for Friends probing a guild raid's code).
- **Web landing experience:** `/r/<code>` opens the raid page (open-raid access for Friends and
  Members shipped in #325; remaining `vintage-signup-card` v2 controls are in #322). Preserve the
  return path when a signed-out visitor clicks `/r/<code>` and signs in with Discord.
- **On the post:** at the end of the subtext line, rendered as a masked markdown link so Discord
  embeds reliably make it clickable:
  `-# Signups open · lock 2h before · 40-person raid · [vintageguild.gg/r/k3m9qz](https://vintageguild.gg/r/k3m9qz)`.
  The **Raid page** button on the second row stays and uses the same short link.
- **Elsewhere:** the party post (`renderPartyPost`), the final roster (`renderFinalRoster`), and
  the Discord server event's description (`renderServerEvent`) use the same short link, so every
  place a raid shows has one way to the site (`tick.ts` already passes `siteUrl` to
  `renderSignupPost` and `renderPartyDraft` since #325; extend `renderPartyPost` and
  `renderFinalRoster` to take `CardOptions` too).
- **Reminder DMs keep the Discord link** (TJ, 2026-11-22): they jump to the signup post, where
  the answer buttons are. The server event moves off `signupLink()` to the short link.
- **Setup:** links need `VINTAGE_SITE_URL` in the Convex environment. Without it, the post shows
  no link and no button. Verify `VINTAGE_SITE_URL` is set in production Convex (human step).

### 4. A start and end date for a schedule's recurrence

Decided: a schedule's recurrence has a start date, and an end date that's empty by default and
can be set (or cleared) later (TJ, 2026-11-30, like a recurring event on a calendar).

- **The model (`raids` contract):** `Recurrence` gains `startDate` and `endDate`, both guild-clock
  `YYYY-MM-DD`, inclusive. `occurrences()` (`domain/recurrence.ts`) skips any day outside them.
  Both are optional on the type and in the Convex schema; a row from before this landed reads as
  unbounded on both ends, same as today.
- **`schedule-create`:** `startDate` defaults to today in the schedule's own time zone when left
  out; `endDate` defaults to `null` (runs indefinitely). **`schedule-update`:** either can be
  changed; sending `endDate: null` reopens a series that had an end date.
- **Materializing only, same as every other schedule edit:** a new end date stops
  `schedule-materialize` making raids past it; raids already made keep their status. There's no
  retroactive cleanup of raids that were skipped while a since-cleared end date was in effect —
  materializing only looks forward from the lead window.
- **On the site:** the quarters' schedule form (`calendar-forms.ts`) adds **Starts** (defaults to
  today) and a **No end date** toggle that reveals an **Ends** date when off, next to the raid
  nights it already picks.
- **Discord:** `/vintage schedule create`/`edit` don't expose either field yet (TJ, 2026-11-22's
  5-field modal limit, decision 15); a schedule made from Discord just gets today's `startDate`
  and no `endDate`, same as before this landed.

## Jobs

Added to [raid-night.md](../../../jtbd/raid-night.md) when the work lands.

- **J78 · Add a healer to a raid that's already up.** Wednesday's Molten Core was made for 10
  healers. Rook opens it in the quarters, sets Healers to 11, and saves. The signup post reads
  "Healers 9/11" within a tick; the schedule's next raid still asks for 10. A raider calling
  `raid-update` with `roleTargets` gets `COMMAND_NOT_FOUND`.
- **J83 · Swap this week's instance without touching the schedule.** Wednesday's raid usually
  runs Molten Core, but demand says Blackwing Lair this week. Rook opens it in the quarters, sets
  Instance to Blackwing Lair, and saves. The signup post's title reads Blackwing Lair within a
  tick; next Wednesday's raid still materializes as Molten Core.
  Clearing the instance on a raid refuses (`INSTANCE_REQUIRED`); kind `other` may leave it blank.
- **J72 · Grow a raid from 20 to 40.** Before the roster is approved, Rook changes Zul'Gurub's
  size to 40: raiders the draft had on Standby for size are seated, and the post shows the new
  counts. After approval, Rook shrinks it back to 20 with 24 seated: the change saves, nobody
  is unseated, the leads channel says to move 4 to Standby, and any overflow or out-of-range
  group shows for leaders to move.
- **J73 · Two raid nights from Discord.** Rook runs `/vintage schedule create` for Monday's
  Molten Core and again for Wednesday's Blackwing Lair. Both weeks' signup posts go up within
  seconds. `/vintage schedule list` shows both; deleting Monday's cancels its upcoming raids and
  leaves Wednesday's running.
- **J74 · Sign up on the site from the Discord post.** Wednesday's signup post ends its subtext
  line with `vintageguild.gg/r/k3m9qz`. Aeryn clicks it, lands on the raid's page and answers
  on the signup card; the Discord post shows her answer within a tick. The Raid page button and
  the Discord server event use the same link; a Friend probing a guild raid's code gets not-found.
- **J84 · Give a recurring schedule an end date, then reopen it.** Rook's Molten Core nights
  should stop after the season ends. He opens the schedule in the quarters, turns off **No end
  date**, and picks the date; `schedule-materialize` makes no more raids past it, and the
  schedule's next-raid line goes blank once it's over. Clearing the end date later starts the
  series again.

## Decisions

TJ decides how it behaves; Bloodfen makes the technical calls. Dated rows are decided;
"(proposed)" rows wait on their owner.

| # | Decision | Why | Owner |
|---|---|---|---|
| 1 | Officers can change a raid's comp targets and size after it exists; the kind stays | Nights change after a raid is posted | TJ, 2026-11-22 |
| 2 | That edit is on the site only for now | The quarters already edit raids | TJ, 2026-11-22 |
| 3 | Recurring raids can be set up from Discord too: create, list, edit, pause, resume | Leaders work from Discord | TJ, 2026-11-22 |
| 4 | Rename `raid-reschedule` to `raid-update` (`breaking-contract`), with optional `size` (nullable for `other`) and `roleTargets` (nullable to reset defaults) | Matches `schedule-update` / `character-update` and keeps AFD discovery clear before `/mcp` ships | Bloodfen, 2026-11-22 |
| 5 | After roster approval, a smaller size is allowed with more people seated than it holds; leaders pick who moves to Standby, as with any raid that has more signups than seats; the bot never unseats | Seats are the leaders' call (signup improvements §3) | TJ, 2026-11-22 |
| 6 | The New schedule form reuses `discord-event-form.ts` pieces within Discord's 5-field modal limit (Stage 1: weekday multi-select; Preview: `Open to pugs` toggle + `Length` select; `schedule edit` opens straight to preview and preserves unshown fields) | One way to make events and schedules without hitting Discord's 5-component modal ceiling | Bloodfen, 2026-11-22 |
| 7 | Every signup post carries a short link to the raid's signup on the site | Members who'd rather answer on the site get there in one click | TJ, 2026-11-22 |
| 8 | The link is visible text at the end of the subtext line, and the party post, final roster and server event use it too | A button can't be copied or shared; one link everywhere | TJ, 2026-11-22 |
| 9 | A six-character `shortCode` (excluding `0/o/1/l/i`) on raids with `by_guild_short_code` index, `raid-get` accepting `shortCode`, `/r/<code>` route, masked markdown link in Discord embeds, and a backfill | Short to read and type, indexed, and keeps access checks inside the AFD command | Bloodfen, 2026-11-22 |
| 10 | Track `updatedAt` / `updatedBy` on `RaidEvent` and raid-level metadata in `announcedState` for `#leads` edit lines | `announcedState` currently only diffs member signups/absences | Bloodfen, 2026-11-22 |
| 11 | Shrinking a raid: before approval, clear out-of-range groups (`group > Math.ceil(size / 5)`) to `null`; after approval, `roster-approve` rejects overcommitted rosters (`ROSTER_OVERCOMMITTED`) and otherwise persists seats, `finalRoster()` keeps all `rostered` players, `groupDraft()` returns `outOfRange: PartyGroup[]` and `overflow: string[]` (never silently dropping anyone) shown in the `#leads` draft and quarters desk while public `party-post`/`final-roster` posts stay held until `seated <= size` (#345), and `roster-move` keeps destination bounds `1..groupCount(event)` and blocks seating new players past `size` | Prevents silent player drops, auto-unseating, or posting an overcommitted roster publicly while guiding leaders to move overflow into valid groups or Standby | Bloodfen, 2026-11-22 (updated 2026-11-23, #345) |
| 12 | Reminder DMs keep linking to the Discord signup post; the server event uses the short link | The DM's job is getting an answer, and the buttons are on the post | TJ, 2026-11-22 |
| 13 | `raid-update` allows every edit after the raid starts (time, notes, size, comp); only completed and cancelled raids refuse | Nights change mid-raid too | TJ, 2026-11-22 |
| 14 | Discord forms keep melee and ranged apart, for schedules and for `/vintage event create` (#323) | Same targets as the site | TJ, 2026-11-22 |
| 15 | Length lives as a `stringSelect` (0.5h–8h in half-hour steps, default 3h) on the preview message alongside the `Open to pugs` toggle, freeing Stage 2 for Size, Tanks, Healers, Melee, and Ranged (shared by events #323 and schedules) | Avoids a 3rd modal step and fits in 2 of Discord's 5 message action rows | Bloodfen, 2026-11-22 |
| 17 | A raid never locks or posts its final roster until a raid leader or officer approves it in the leads channel (the party draft's **Approve and post**, `roster-approve`). At its lock time an unapproved raid stays open and the leads get one notice (`approval-hold`, with the recommended sits or the over-size count); the next check after approval locks it and posts. A leader can still lock it by hand. Dungeons, battlegrounds, and other events keep locking on their own | Nobody should be sat, or have the roster posted, without someone choosing it | TJ, 2026-11-27 |
| 16 | `/vintage schedule create` is form-only, like the event form, with no inline slash options | One way in, and the form checks every field | TJ, 2026-11-23 |
| 18 | `raid-update` also takes `instance` (empty only for `kind: 'other'`), so one occurrence of a recurring schedule can run a different instance without changing the schedule or any other night it makes; the quarters' raid Edit form gains an Instance box to match | A schedule's weekly time can move for one night (`startsAt` already did this); the instance needs the same per-occurrence override for comp/demand-driven swaps | TJ, 2026-11-29 |
| 19 | The signup channel can keep one "This week's raids" post (`weekPost`, off until an officer turns it on): the next 7 days of raids with counts and card links, cancelled ones crossed out, edited in place, and moved back below each new signup card. Its only button is **My signups**, a private list of the clicker's own answers. Discord server events stay off | Members see the week at a glance without the "Interested" button on server events, which people would read as a signup. It has to be the newest post to be seen, and moving only after cards keeps it from churning on chat | TJ, 2026-11-30 |
| 20 | A schedule's recurrence has a `startDate` (defaults to today) and an `endDate` (defaults to none, settable or clearable later via `schedule-update`), like a recurring event on a calendar; Discord's schedule commands don't expose either yet | Raid nights have a season; officers need to say when one stops without deleting the schedule | TJ, 2026-11-30 |
| 21 | The quarters' Calendar tab calls the section **Recurring Events** (was Schedules) with a **New** button (was New schedule); the site's other schedule-related copy (empty states, status messages, the agent panel's command labels) follows. The command names, `Schedule`/`CalendarSchedule` types, and Discord's `/vintage schedule` commands keep their names | "Schedule" reads as a chore (a calendar hold), not the recurring raid night it is on the site | TJ, 2026-12-04 |
| 22 | A new `schedule-delete` command (leader, destructive) removes a recurring schedule for good, cancelling its own upcoming open/locked raids first; `/vintage schedule delete` and a Delete button on the Calendar tab both preview the raid count before confirming | `raid-cancel` only deletes one occurrence, and `active: false`/`endDate` only pause or taper a schedule — nothing removed the schedule itself | TJ, 2026-12-04 |
| 23 | `schedule-delete` keeps past raids for history by default (unchanged); a `deletePastRaids` input, `/vintage schedule delete`'s `delete_past_raids` option, and a checkbox in the Calendar tab's confirm dialog let an officer also delete those past raids and their signups | Deleting a schedule should only cancel it moving forward unless an officer explicitly asks for a full cleanup | TJ, 2026-12-04 |
| 24 | A recurring event's raids are created 90 days ahead (`SCHEDULE_AHEAD_DAYS`), and the Calendar tab and home calendar read that far, so they show on the calendar | A recurring event made on the site showed nothing until 7 days before its first night | TJ, 2026-12-04 |
| 25 | Discord doesn't change: the coordinator and **My signups** see a recurring event's raid only from its `leadDays` (raids' `onDiscord`), so posts, reminders, server events, and the week post go out when they did before | "This should not impact Discord at all" | TJ, 2026-12-04 |
| 26 | A raid nobody has seen yet (not on Discord, no signups, not edited) is made again when its recurring event changes, removed when it's paused, and removed rather than cancelled when it's deleted; the rest keep their details, as before | 90 days of raids would otherwise keep an old time, and fill the calendar with cancelled nights | Claude, 2026-12-04 |
| 27 | Each day in the Calendar tab's month view, from today on, has a + in its top right for leaders and officers; it opens the one-off event form with that date filled in (`vintage-raid-month` `add-from`, `day-add`) | Adding an event starts from the day it's on | TJ, 2026-12-04 |
| 28 | A cancelled raid has a red trash button in the Calendar tab's month view (and Delete on its card) for leaders and officers. `raid-delete` removes it and its signups for good; a recurring night goes in its schedule's `skipDates` so it isn't made again. Not in the 10 minutes after the cancel (`RAID_JUST_CANCELLED`, from `cancelledAt`), while the coordinator redraws the Discord card | Officers clear cancelled nights off the calendar; the coordinator can't redraw a card for a raid that's gone | TJ, 2026-12-05 |
| 29 | A raid's name can be changed from its edit form (`raid-update` `name`, 1 to 60 characters, trimmed). The signup card and server event pick it up on the next check, since they redraw when what they show changes | A name set at creation was otherwise fixed | TJ, 2026-12-05 |
| 30 | A recurring raid rescheduled to another day is still the same raid. Its original date goes in the schedule's `skipDates`, so the schedule doesn't make a second raid on that night. Call it rescheduled, never skipped | Rescheduled raids' original nights came back within 5 minutes, and deleting a rescheduled raid held its new date instead | TJ, 2026-12-05 |
| 31 | Pausing a recurring event is removed everywhere: `schedule-update`'s `active`, `schedule-list`'s `includeInactive`, `/vintage schedule pause` and `resume`, and the Calendar tab's Pause/Resume. A schedule already paused ends the day before the first tick after the change (`raids` `schedules.endPaused`, run before materializing), so it makes no new raids; `active` stays an optional legacy field until no row has it | Recurring events can each be deleted, ended with an end date, or have single nights cancelled, so pausing only added a second way to stop one | TJ, 2026-12-05 |
| 32 | New start or end dates never leave a raid people can see running outside them. `schedule-update` names those raids (`RAIDS_OUTSIDE_DATES`) and cancels them only with `cancelOutside: true`; the calendar asks "Cancel the raids outside the new dates?" first. Signups stay for history | Ending a series left raids with signups open, and the bot kept posting and chasing them (calendar bug hunt, bug 2) | TJ, 2026-12-05 |
| 33 | Nothing locks on a timer. A raid locks when a raid leader or officer approves its roster and parties (`roster-approve`), and only raids lock: dungeons, battlegrounds, and other events are informal and stay open. Moving an approved raid unlocks it and clears the approval, keeping seats and groups, so a leader approves it again. `lockHours` becomes the roster due time: reminders stop, and the leads are told once if it isn't approved yet. The site says "sign up by" that time; the Discord card no longer gives one. Replaces the timed lock in row 17 | Leaders decide when the roster is set, not the clock. A raid moved to another day has new availability to account for | TJ, 2026-12-05 |
| 34 | Discord checks the schedule’s `configVersion` before saving an edit. If it changed, the leader must reopen `/vintage schedule edit` and redo the edit, even if the changes affect different fields. Moving or deleting a single night leaves the version unchanged. | Protect another leader’s changes from an older form | Staff, #653 |

## Open questions

For TJ: none (row 16 confirmed 2026-11-23).

For Bloodfen: none (all technical calls settled). Remaining prerequisites are tracked in #322
(`vintage-signup-card` v2 controls), #323 (split melee/ranged + `access` in calendar & Discord
event forms), and #324 (lock open-seat suggestions, pre-approval comp Standby, and persisting
approved seats).

## Tasks

- [x] **Prerequisites** (#322, #323, #324): `vintage-signup-card` v2 controls (#332), split melee/ranged
  targets + `access` in `calendar-forms.ts` and `discord-event-form.ts` (#328), lock/open-seat
  suggestions, pre-approval comp Standby, and `roster-approve` persisting seats (#339). *(Also
  completed in #325: #320 `tick.ts` `siteUrl` + `TICK_TRIGGERS`, and `/raids/<id>` open-raid
  access.)*
- [x] **Edit comp and size** (raids, comp-solver, coordinator, web): rename `raid-reschedule` →
  `raid-update` (`breaking-contract`) with `size` and `roleTargets`, `updatedAt`/`updatedBy` on
  `RaidEvent`, create checks + completed/cancelled refusal, draft re-seating & out-of-range group
  clearing before approval, `groupDraft()` `outOfRange`/`overflow` + `finalRoster()` keeping
  approved seats + over-full `#leads` line & draft/quarters display after approval, raid-level
  `announcedState` diff for the leads feed line, quarters raid Edit form fields, manifest. Jobs
  J78 and J72.
- [x] **Schedules from Discord** (gateway, apps/api, raids): `/vintage schedule` group (`create`,
  `list`, `edit`, `delete`, `help`; `pause` and `resume` were removed with pausing, row 31), `FORWARDED_GROUPS` / `AUTOCOMPLETED_GROUPS` /
  `help-topics.ts`, New schedule form (Stage 1 weekday multi-select; Preview `Open to pugs`
  toggle + `Length` select; Stage 2 Size, Tanks, Healers, Melee, Ranged; `schedule edit` opens
  to preview and preserves unshown fields), schedule autocomplete, `nextStartsAt` on
  `schedule-list`, immediate `schedule-materialize` + `afterChange()` on create. Job J73.
- [x] **Short site links** (raids, web, coordinator): `shortCode` on raids with
  `by_guild_short_code` index, collision retry, and backfill (`coordinator:backfillRaidShortCodes`);
  `raid-get` accepting `shortCode`; `/r/<code>` route with post-sign-in return; masked link on the
  signup post's subtext line, Raid page button, party post (`renderPartyPost`), final roster
  (`renderFinalRoster`), and server event (`renderServerEvent`, leaving reminder DMs on
  `signupLink()`). Job J74.
- [x] **Instance per occurrence** (raids, ui-kit): `raid-update` takes `instance` (`instanceUpdateSchema`,
  distinct from create's defaulted `optionalInstanceSchema` so "omitted" and "cleared" don't
  collide), checked by `eventProblem`; quarters raid Edit form gets an Instance
  box (`VintageRaidForm.editProblem()`), `@command('vintage.raid-update')` parameters updated.
  Job J83.
- [x] **Start and end dates** (raids, ui-kit): `Recurrence.startDate`/`endDate` (optional, unbounded
  when absent), `occurrences()` clamps to them, `schedule-create` defaults `startDate` to today
  and `endDate` to `null`, `schedule-update` can change either and clear `endDate` back to `null`;
  the quarters' schedule form gets Starts and a No end date toggle. Job J84.
- [x] **Delete a schedule for good** (raids, apps/api, gateway, ui-kit): `schedule-delete`
  (leader, destructive) cancels the schedule's own upcoming open/locked raids (`isLive`), then
  deletes the schedule row; past raids and their records keep their now-gone `scheduleId`.
  `/vintage schedule delete` (ask/confirm, like Manage's Cancel event) and a Delete button +
  confirm dialog on the quarters' Calendar tab. Job J73 extended; J24 bullet added.
- [x] **Optionally delete past raids too** (raids, apps/api, gateway, ui-kit): `schedule-delete`'s
  `deletePastRaids` hard-deletes the schedule's past raids and their signups instead of keeping
  them; `/vintage schedule delete`'s `delete_past_raids` boolean option and a checkbox in the
  Calendar tab's confirm dialog (off by default, so the existing history-preserving behavior is
  unchanged unless an officer opts in). Never touches `raidRecords`, attendance, loot, or
  progress (raids doesn't reach into another module's tables).
- [ ] **Production setup (human step):** verify `VINTAGE_SITE_URL` is set in production Convex and
  run `npx convex run coordinator:backfillRaidShortCodes` once to assign codes to existing raids.
