# raids module

Recurring raid schedules, the raid events they create, signups, and rosters (PLAN §3.3,
§3.11). The coordinator (#16) drives these commands on a timer; people and agents call them
directly. Maturity: **core**.

## Shape

| Path | Holds |
|---|---|
| `src/contract.ts` | Public types (`Schedule`, `RaidEvent`, `Signup`), command names, events. The only import other modules may use |
| `src/domain/recurrence.ts` | Pure: a weekly recurrence in an IANA zone → start times (DST-safe) |
| `src/domain/clock.ts` | Pure: `resolveGuildClock` (the first schedule with no end date's zone and start time, else the first schedule's, else Chicago / 20:00) |
| `src/domain/comp.ts` | Pure: `RANK_PRIORITY`, `solveEventComp` (shared by `comp-suggest`, `roster-approve`, coordinator cards/lock, and Discord signup replies), `draftRoster` and `draftEventGroups` (Generate groups with needs, #421), and `hasRosterDecision` (true once a leader/officer decision applies, so capacity alone never sits anyone before that) |
| `src/domain/absence.ts` | Pure: `absenceCovers`, `resolveAbsenceCoverage` (`away` beats `late`), `excusedAtLock`, calendar date validation |
| `src/domain/raid-types.ts` | Pure: the built-in launch raid types (from progress's `LAUNCH_RAIDS`), `mergeRaidTypes`, `findRaidType`, `raidTypeKey` (#418) |
| `src/domain/sub-raids.ts` | Pure: splitting a raid's party groups into sub-raids (#418) — `SUB_RAID_COUNTS`, `groupsPerSubRaid`, `localGroupOf`, `signupsInSubRaid`, `subRaidGroupRange`, `subRaidOfGroup`, `subRaidSplitInvalid` |
| `src/domain/raid-groups.ts` | Pure: which raid group ran a raid, or each half of a split one. `groupRuns`: an officer's pick wins, then the schedule's groups, told apart by which group's regular tanks and healers (`coreMemberIds`) attended; a tie or nobody's regulars is null, for an officer to pick |
| `src/domain/export-check.ts` | Pure: an addon export (`@vintage/bridge-format` `raid-export`) matched to a raid's signups by name, with or without the realm |
| `src/domain/export-record.ts` | Pure: the attendance, drops, kills (matched to progress bosses), and boss tally `raid-export-record` stores from a checked export |
| `src/store.ts` | `RaidsStore` port, `RaidsMembers` (what raids reads from identity), `RaidsEventSink`, `RaidsLoot` (where recorded drops go: the loot module), `RaidsProgress` (where kills go: progress's `kill-record`), `RaidsArmory` (optional: professions by character from armory's `armory-guild-roster`), `RaidsDeps`, `command` |
| `src/commands/` | `schedule-*`, `raid-*`, `signup-*`, `roster-*`, `comp-suggest`, `raid-group-list` (leader), `raid-group-set`/`-delete`/`-pick` (officer), `raid-split`, `raid-subraid-leader` (#418), `raid-export-check` (read-only: an addon export matched to its raid), `raid-export-record`, `attendance-list` (#29), `absence-*`, and `raid-type-*` (#418) |
| `src/testing.ts` | Memory store, members, and a recording event sink, same behavior as the component |
| `convex/` | The `raids` Convex component: `schedules`, `raidEvents`, `signups`, `raidRecords`, `attendance`, `absences`, `raidTypes`, `raidGroups` tables |

## Rules

- **Event kinds** (#151): every schedule and event has a `kind`: `raid` (10/20/40), `dungeon`
  (5), `battleground` (10/15/40), or `other` (1–40). Rows from before kinds read as `raid` (the
  component's mapper fills it; the field is optional in the schema). `raid-create`,
  `schedule-create`/`-update` check the size per kind (`SIZE_NOT_ALLOWED`) and that roleTargets
  fit (`ROLE_TARGETS_TOO_BIG`). `roleTargets: null` means the kind's default: comp-solver's by
  size for raids, 1/1/3 for dungeons, healers and dps (no tank) for battlegrounds, none for
  `other`. Raid buffs count as gaps only for raids (`eventTemplate`). The rules live in
  `@vintage/comp-solver` (`kinds.ts`) so the card and the site share them; the contract
  re-exports them.
- **Retail** (second-guild plan B4, `deps.gameFlavor`): `mythic-plus` is a fifth kind (5
  players, a `keystoneLevel` 2–40), refused on Forever (`KIND_NOT_IN_GAME`). Events and schedules
  take an optional `difficulty`; a raid's size is 10–30, or 20 on Mythic (`raidSizesFor`).
  Forever refuses a difficulty (`DIFFICULTY_NOT_ALLOWED`), and a keystone fits only Mythic+
  (`KEYSTONE_NOT_ALLOWED`). Both are stored only when set, so Forever rows keep their shape.
  Surfaces name the place with comp-solver's `instanceLabel` ("The Voidspire (Mythic)",
  "Halls +12"). Raid-night polls (`raid-night-poll`) also follow the deployment's flavor
  (`mythic-plus`, `difficulty`, and `keystoneLevel` on retail; Forever keeps its four kinds).
- **Retail comps** (B5): `comp-suggest`, `roster-draft`, and roster approval pass
  `flavorOf(deps)` to `solveEventComp` / `draftRoster` / `draftEventGroups`, so a retail raid
  plays to retail's default targets (Mythic 20 is 2 tanks, 4 healers, 14 dps; flex raids scale
  healers), seats retail's raid buffs, Bloodlust, and a battle res, and places groups by role
  only (no party priorities). `rolesNeeded` takes the flavor too.
- **`characterRealm`** on signups and attendance rows is optional: `signup-set` and
  `signup-implicit-sync` fill it from the character's `realm` (omitting it on Forever / realm-less
  characters, clearing to `null` if switching from a realmed character to a realm-less one);
  `signupMatcher` matches `Name-Realm` against `characterRealm` directly before falling back to
  loose realm-less matching; attendance takes it from an export's `Name-Realm` (on Forever too,
  for cross-realm members), else the signup's. `raid-update`/`schedule-update` skip a `null`
  difficulty or keystone for a row that never had one (`withoutNoopClears`).
- **`other` is the catch-all** (a levelling group anyone can join): `size` and `instance` are
  optional. No size (`null`) means open: no cap, so `comp-suggest` and `solveEventComp` play
  everyone going (`compSize`). No instance is stored as `''`. Zod is the
  source of truth on create (`kindRules` in `commands/shared.ts`: every other kind needs both);
  `schedule-update` checks the merged schedule (`SIZE_NOT_ALLOWED`, `INSTANCE_REQUIRED`).
- **Times are UTC epoch ms**, computed from the schedule's local time and zone. Never store
  local times on events; Discord and the website render them per viewer.
- **Materializing is idempotent.** `schedule-materialize` skips any night (the schedule's local
  date) that already has one of its raids, including a cancelled one, and any date in
  `Recurrence.skipDates`, so cancelling a night or rescheduling its raid sticks. A raid holds
  only the date it currently starts on, so when `raid-update` reschedules a recurring raid to
  another day, it adds the date it left to `skipDates` unless another raid of the same schedule
  holds that date. The raid still exists on its new day.
  Call it rescheduled, never skipped. Keep it that way: the coordinator runs it on a cron.
- **Raids are made 90 days ahead; Discord sees them at `leadDays`** (TJ, 2026-12-04).
  `schedule-materialize` creates each schedule's raids `SCHEDULE_AHEAD_DAYS` (90,
  comp-solver) ahead so the calendar shows them. Discord must not change: `onDiscord` (contract)
  is true for a one-off, and for a recurring event's raid only from its `leadDays` before it
  starts. apps/api's tick source (and the web fixture's) and Discord's **My signups** reply filter
  by it, so the coordinator posts, reminds, and lists exactly what it did when raids were made
  `leadDays` ahead. A raid nobody has seen yet (after `leadDays`, no signups, no `updatedAt`) is
  made again from the schedule by `schedule-update`, and removed outright
  by `schedule-delete`, which cancels only the remaining upcoming raids.
- **No pausing** (TJ, 2026-12-05): a schedule is stopped with an `endDate` or deleted, and one
  night with `raid-cancel`. The component's `active` field is legacy and optional: the
  coordinator's `materialize` runs `schedules.endPaused` first, which ends a schedule still paused
  the day before (clamping `startDate` so the range stays valid) and clears the flag on every row.
  Remove both once production has no row with `active`.
- **A recurrence can have a start and end date** (like a calendar event): `Recurrence.startDate`/
  `endDate` are guild-clock `YYYY-MM-DD`, inclusive; `occurrences()` skips any day outside them.
  Both are optional (absent or null reads as unbounded, for rows from before this existed).
  `schedule-create` defaults `startDate` to today in the schedule's own zone and `endDate` to
  `null`; `schedule-update` can change either, and `endDate: null` reopens an ended series. Raids
  nobody has seen yet outside new dates are removed with the rest of the unseen ones. A raid
  people can see (posted, signed up for, or edited) is never left running outside them:
  `schedule-update` refuses new dates that would (`RAIDS_OUTSIDE_DATES`, naming them) unless
  `cancelOutside: true`, which cancels them with signups kept, and the calendar asks first.
- **Deleting a schedule vs. one raid** (leader, destructive): `raid-cancel` deletes a single
  occurrence (cancels it; signups stay for history; `schedule-materialize` never recreates it).
  `schedule-delete` removes the schedule and cancels only its open or locked raids that haven't
  started. The preview names those raids in `willCancel` and the unseen ones it removes in
  `willRemove`. Running raids stay open or locked so officers can finish them. By default, raids
  already completed, cancelled, or ended without being marked done, and their records, stay for history and keep the now-gone
  `scheduleId` (same as a one-off raid's `scheduleId: null`, which every reader already
  handles). `deletePastRaids: true` also hard-deletes those past raids themselves
  (`deps.raids.deleteEvent`) and their signups (`deleteSignup`), for an officer who wants no
  trace left; it never touches `raidRecords`/attendance or anything in loot or progress, which
  stay keyed to the now-gone `eventId` (raids doesn't reach into another module's tables,
  invariant 3) — a known gap if full cleanup is ever needed.
- **Deleting a cancelled raid** (`raid-delete`, leader, destructive; the calendar's trash
  button): hard-deletes one raid and its signups. Only a cancelled raid (`RAID_NOT_CANCELLED`),
  and not within `DELETE_AFTER_CANCEL_MS` (10 minutes) of its `cancelledAt`
  (`RAID_JUST_CANCELLED`, retryable): the coordinator's next tick redraws the Discord card as
  cancelled and cancels the server event, which it can't do once the raid is gone. `raid-cancel`
  and `schedule-delete` set `cancelledAt`; rows cancelled before it existed have none and delete
  at once. A recurring night's guild-clock date goes in its schedule's `Recurrence.skipDates`,
  which `occurrences()` skips and `schedule-update` keeps, so materializing never makes it
  again. Records and attendance stay, as with `deletePastRaids`.
- **Implicit signups (opt-out attendance).** `signup-implicit-sync` (system only; the coordinator
  runs it each tick) gives each expected member with no signup and no `away`
  absence an `implicit: true` signup for a guild raid (`takesImplicit`): accepted, or late on a
  weekly late night, on their main or only character, `updatedBy: null`. It deletes implicit
  signups whose member is no longer expected or is now away, and never touches a signup without
  the flag. Any `signup-set` clears the flag; roster commands keep it. `absence-add`'s
  `stillSignedUp` skips implicit signups.
- **Removed by a leader (#508).** `roster-remove` on a guild raid (`takesImplicit`), implicit or
  not, also records `{ memberId, by, at }` in `event.removedMembers`, and the sync leaves those
  members out (`held` in its result) so the removal sticks. The member's next `signup-set` (or a
  leader's for them) clears their mark, and so does `roster-restore` (leader). Other events
  record no mark. Raids doesn't know the attendance mode, so a signup guild's guild raids get
  the mark too; the coordinator reads it only for an opt-out guild.
- **One signup per member per raid.** `signedUpAt` is when the member first answered, kept as
  a record through every later change (character, status, spec). Seating is comp-based, so it
  only orders `signup-list` within a status. Swapping characters or declining drops the roster
  spot.
- **Comp-based seating and Standby** (`domain/comp.ts`): first-come auto-queuing is retired
  (`queued` stays `false`, `promotedAt` stays `null`, and `signup-list`'s legacy `queuePosition`
  is always `null`). Before approval, `solveEventComp` drafts the ideal comp from going signups
  by comp requirements, role targets, and rank priority (`RANK_PRIORITY`: raiders/leaders/officers
  > OnO raiders > recruits > flex raiders > members > friends), and the draft's overflow is what leaders review
  (the T-24h party draft, digest recommended sits) — it never sits a member on Standby by itself.
  `hasRosterDecision` is false until a leader or officer actually decides (rosters or approves); until then, a sign-up has no cap, so the
  signup card and private reply show everyone going as going, and Standby is only self-selected
  (`status: 'bench'`) or an explicit leader bench (2026-11-27, row 48). A signup's own answer is
  never overridden to Standby either way: Flex Raiders answer and compete for seats like anyone
  else, and the comp's rank priority (not a forced status) is what tends to leave them short of a
  seat (2026-11-27, reversing signup-improvements rows 12/20/35). `roster-approve` refuses
  overcommitted rosters (`ROSTER_OVERCOMMITTED` when explicitly seated players exceed
  `event.size`, #345) and otherwise materializes the drafted comp and `groupDraft` party groups
  onto `signups` (`roster: 'rostered'` + `group` for seated players, `roster: 'benched'` +
  `group: null` for Standby/overflow); after approval, a new signup stays `roster: 'pending'`
  until a leader explicitly seats or benches it — standby is never assigned automatically, only
  self-selected (`status: 'bench'`) or an officer's call. `roster-move` allows temporary overall
  roster overage and party overage during swaps (#410: a sixth is allowed mid-swap); the Tonight
  board warns for either and disables approval until both limits are met. `roster-approve` refuses
  `ROSTER_OVERCOMMITTED` or `GROUP_OVER_SIZE`; `overSizeGroups` names overfull parties.
  `group: null` takes someone out of their group or Standby, back to
  `pending`. The coordinator also runs `roster-draft` as the system when it posts the party
  draft (#416): those seats carry `rosterDrafted: true`, which `hasRosterDecision` ignores, until
  a leader moves, benches, or Generates groups over them (`roster-move`, `roster-bench`, and a
  leader's `roster-draft` clear it). `roster-draft` (leader, the Tonight board's **Generate
  groups**) seats `solveEventComp`'s pick into `groupDraft` groups without approving or posting: anyone a
  leader already placed keeps their group, and going signups the comp leaves out stay `pending`,
  never benched. `groupDraft` places tanks in Group 1, then melee, then the healers together, then
  ranged, and moves party-buff providers where comp-solver's `DEFAULT_PARTY_PRIORITIES` want them
  (Shadow Priest and Shamans with the healers, a Paladin with the tanks); `missing` in its result
  lists what nobody covers. Officer-editable and per-boss rules are the comp-rules plan's; until
  they're stored, `draftRoster` takes boss needs only from callers and tests. Professions for
  profession needs come from `RaidsArmory`: apps/api runs `armory-guild-roster` (the roster the
  site keeps, synced every 30 minutes) as the caller. `roster-draft` reads it once, and only when
  a need can be covered by a profession (`holdingsFor`); Blizzard's names become need ids
  (`professionId`: "First Aid" is `first-aid`).
- **Standby pull, a deliberate exception** (#421, TJ 2026-12-04): `draftRoster` (roster-draft)
  may seat a signup who picked Standby (`status: 'bench'`) when a boss need (`seats: true`) has
  no going provider. Never a leader's bench (`roster: 'benched'`), tentative, or declined, and
  never for standing raid buffs. Approval and `comp-suggest` don't pull. Their own answer stays
  `bench`; only `roster` and `group` change.
- **Locking and the roster due time** (raid-scheduling decision 33, TJ 2026-12-05): nothing
  locks on a timer. `roster-approve` never locks a raid (2026-12-06): signups stay open after approval, and the signup post never shows a lock.
  `locksAt` (`domain/timings.ts`) is when the roster is due: start minus the schedule's
  `lockHours`, or `DEFAULT_TIMINGS` for a one-off. The coordinator stops reminders then and
  tells the leads once if the raid isn't approved. `raid-list` rows and `raid-get` carry it;
  the field keeps its old name.
  `raid-list` rows also carry `postsAt` (`domain/timings.ts`: `leadDays` before a recurring
  raid, null for a one-off) and `posted` (`onDiscord`), so the website lists the same raids the
  bot has posted. Home requests `postedOnly: true` to skip signup reads for unposted raids.
  Omit it to include the full window.
- **Short site links** (`domain/short-code.ts`): every new raid gets a 6-character lowercase
  `shortCode` from the unambiguous alphabet `23456789abcdefghjkmnpqrstuvwxyz` (no `0/o/1/l/i`),
  unique per guild with collision retry on insert (`by_guild_short_code` index; optional in Convex
  until backfilled via `coordinator:backfillRaidShortCodes`). `raid-get` accepts `eventId` or
  case-insensitive `shortCode` and enforces the same `access` / `friend`-tier visibility check.
- **Raid notes and post-creation edits** ("what to bring", J19, J78, J72, J83): `notes` on events
  and schedules, at most `RAID_NOTES_MAX` (500) characters, trimmed, blank or null for none
  (`notesSchema`). Set by `raid-create`, changed by `raid-update` (`name`, `startsAt`, `notes`, `instance`,
  `size`, `roleTargets`; at least one; allowed open or locked, including after start; only
  completed or cancelled raids refuse; records `updatedAt`/`updatedBy`, which also keeps the raid
  as it is when its schedule changes; moving a raid opens it and clears its approval (TJ,
  2026-12-05), keeping seats and groups, so a leader approves it again, which locks it),
  and a schedule's `notes`
  are the default `schedule-materialize` copies to each new raid. `instance` empty is refused
  unless the kind allows it (`eventProblem`, same rule as create); omitting it leaves the raid's
  instance as is (`instanceUpdateSchema` carries no `.default()`, unlike create's
  `optionalInstanceSchema`, so "not given" and "given empty" stay distinct). Editing a raid's
  instance, size, or comp leaves its schedule untouched; before approval, shrinking clears manual
  `group > Math.ceil(size / 5)` to `null`; after approval, shrinking never unseats anyone. Editing
  a schedule leaves raids already on Discord alone, and makes the ones nobody has seen yet again
  (see "Raids are made 90 days ahead"). Rows from before notes read as null (the field is
  optional in the schema; the mappers fill it). Surfaces split paragraphs on blank lines.
- **Identity is read through `RaidsMembers`** (`getCharacter`, `listCharacters`, `getMember`, `getMembers`),
  never its tables. Signups snapshot the character's name, class, spec, and role at signup time.
- **A spec for one raid** (#148): `signup-set`'s optional `spec` must be one of the character's
  class's specs (`INVALID_SPEC`); the role follows it. It changes the signup's copy only, never
  the saved character. Without `spec`, the same character keeps the signup's spec and role
  (changing status keeps a chosen spec); a different character starts from its saved spec
  (switching clears it). A spec change alone is a change: `signup-changed` goes out.
- **A role for one raid** (#149): `signup-set`'s optional `role` plays the signup as tank,
  healer, melee or ranged (stored with `rolePicked`); `null` follows the spec again. A spec
  change re-guesses the role unless one was picked for the signup; switching character clears
  both. The guessed role for a character's saved spec is its saved role (which may be picked).
  The card, the queue and the "needed" hints read the signup's `role`; comp reads the roster's.
- **A spec for the roster only** (#411): the signup is what the player chose, and roster
  commands never rewrite its `spec`, `role`, or `alsoRoles`. `roster-spec` (leader) sets
  `rosterSpec` and `rosterRole` on the row: a spec of their class, playing the role that spec
  plays, which must be their signed-up role, their signed-up spec's role, one of the signup's
  `alsoRoles`, or one their character's roster entry lists now (its role and `alsoRoles`, read
  through `getCharacter`) (`INVALID_SPEC`, `ROLE_NOT_OFFERED`). Null, or their own spec in its
  own role, clears both; their own spec signed up in a role it doesn't play (Restoration as DPS)
  sets it to the spec's role. `rosterSpecOf`, `rosterRoleOf`, `rosterChanged`, and `asRostered` (contract) are what
  roster surfaces read: `solveEventComp`, `groupDraft` inputs, the party draft and post, the final
  roster, and the addon import. The signup card, Roster reply, and digest keep the signup's own.
  In `signup-set`, a seated player changing their own spec is taken off the roster (`pending`,
  no group), like swapping characters or declining; a spec or character change, or any dropped
  seat, also clears `rosterSpec` and `rosterRole`. That spec-change unseat also writes
  `specUnseat` (`at`, `from`, `to`, the group left), which the coordinator turns into one
  ops-channel notice per `at` (#412). The Tonight board's chip ▾ lists every spec
  of their class whose role `roster-spec` accepts (the officers page passes each character's
  roster roles in as `rosterRoles`), shows whenever one differs from what they play, and calls
  `roster-spec`; its ⋯ **Remove
  from roster** is `roster-move` with no group, and `roster-remove` (deleting the signup) is left
  to the assistant.
- **`signup-suggest`** (friend, read-only) guesses the character in `domain/guess.ts`: this
  raid's signup, then the main, then (only with no main) the one brought most in the member's
  last `SERIES_WINDOW` (5) raids for the same schedule (one-offs: the same instance; recorded
  attendance from `listAttendanceByMember` overrides and ranks above signed-up-only nights, #185;
  declines without attendance don't count; a tie goes to the most recent raid), then the only
  character; else null. The main beats history because members set it on purpose (Bloodfen,
  2026-10-27, #149), and history isn't read when there's a main. `reason` is shown to members,
  so keep it short and plain. It reads `listSignupsByMember` and `listAttendanceByMember` (both
  using `by_guild_member` indexes, newest first). `rolesNeeded` (contract) is what the surfaces'
  "needed" hints use.
- **`raid-export-check`** (leader, read-only, #29) matches an addon export to a raid: the
  caller's `eventId`, else the export's own when it's this guild's. Who was expected is
  `expectedSignups`: the roster once anyone is rostered (as `raid-complete` counts), else
  everyone going who isn't queued or benched. A declined signup who was seen is
  `declinedButSeen`, not unknown. A `Name-Realm` falls back to a signup for `Name` only when the
  export has no plain `Name` and no second realm's, and is flagged `matchedWithoutRealm`.
  `warnings` (OTHER_GUILD, OTHER_RAID, TIMES_APART: no snapshot from 2 hours before the start to
  10 after) are plain sentences every surface shows as they are. `standby` lists the export's
  bench people who stood by (#222).
  `bosses` groups the export's boss attempts by boss (#221): attempts, kills, wipes, seconds, and
  the first kill.
- **`raid-export-record`** (officer, destructive, #29) stores what `raid-export-check` matched:
  everyone in any snapshot attended, and so did everyone the leader confirmed stood by (full
  credit, decided 2026-10-30): a `stoodBy` row with 0 snapshots, matched to their signup by
  character, unless a snapshot has them already (`attendance`, with snapshot count, labels, first and last
  seen), the record (`raidRecords`, one per raid, `exportKey` = exporter@exportedAt), and the
  drops through `RaidsLoot` to the loot module, under the raid's `lootMethodId`. The same export
  again changes nothing; a different one replaces the record, its attendance and drops. It
  completes a live raid. Refuses no raid (`RAID_NOT_MATCHED`), cancelled, not started, and an
  export with no snapshots (`EXPORT_EMPTY`). Standby counts as attended once the export carries
  it (#222). `attendance-list` (recruit) reads it back. Decisions:
  [post-raid-record](../../docs/features/active/post-raid-record/post-raid-record.plan.md).
- **Loot council awards from the export** ([loot-council](../../docs/features/active/loot-council/loot-council.plan.md)
  Part A): `raid-export-check` lists the export's `awards` (RCLootCouncil's) with each winner
  matched through the attendee they were (`winnerMatcher`): the attendee of that exact name, else
  the one same-name attendee with or without a realm (never another realm), else for a Forever
  `First Last` winner the one single-word attendee with that first name, else a signup of that
  name. Winners never take part in matching attendees, so an award can't change attendance.
  `raid-export-record` hands them to loot through `RaidsLoot.replaceImportedAwards`, unverified
  ones too (LC8), replaced per raid and sub-raid like the drops. An export without awards clears
  what an earlier export of the raid brought in.
- **An outside run** (loot-council LC9): `raid-create` lets an officer give an open event
  (`access: open`) a start that has passed, so a run the guild didn't schedule can be recorded
  against it. Everyone else, and a guild event, still gets `RAID_IN_PAST`. It gets no signup
  post, and members can't sign up (its start has passed), though a leader still can until it's
  recorded, which is how the guildmates who went get matched; once recorded it gets the usual
  raid summary.
- **Boss kills from the export** (#221): for a `raid` (not a dungeon or other kind), each boss
  killed is matched to a boss of `raidsFor(flavor)` with progress's `findBoss` (by name until the encounter
  ids are filled in after the Forever spike) and sent through `RaidsProgress.recordKill`, which
  apps/api runs as `kill-record` for the officer recording, at the night's first kill time,
  with the event's `difficulty` when it has one.
  The preview lists `kills` (`bossId: null` for no match); the result's `ledger` says what
  happened to each: `first`, `again`, `duplicate` (kill-record already had that boss at that
  time, so a later export of the night adds nothing), `unmatched`, or `refused` (e.g. before
  the raids open). The reasoning names unmatched and refused kills. A refused kill never fails the
  record. The record keeps `bosses` (`RecordBosses`: bosses killed out of the matched raid's
  total, wipes, first pull and last attempt end) for the coordinator's summary; null without
  attempts, and for rows from before #221 (optional in the schema, the mapper fills it).
- **Raid types** (#418, [raid-types](../../docs/features/active/raid-types/raid-types.plan.md)):
  a name, seats (`RAID_TYPE_SIZES`: 10/20/40), and a boss count. The launch raids are built in
  from progress's `LAUNCH_RAIDS` and never stored; `raidTypes` holds only what leaders add.
  `raid-type-list` (member) returns built-ins first, then the guild's, each by seats then name;
  `raid-type-add` (leader) refuses other sizes (`SIZE_NOT_ALLOWED`), a name that matches any type
  ignoring case, spacing, and apostrophe style (`RAID_TYPE_EXISTS`), and more than 50
  (`RAID_TYPE_LIMIT`). `raid-create`, `raid-update`, `schedule-create`, and `schedule-update` take
  an optional `raidTypeId` (`lookupRaidType` in `commands/shared.ts`) that fills `instance` and
  `size` from the type, overriding either given, and is skipped by `kindRules`
  (`kindRulesOrRaidType`) so the handler's own `eventProblem` checks the resolved
  values instead. The event or schedule keeps the id (`raidTypeId`); `raid-update` also records
  `raidTypeChange` (`at`, `by`, `raidTypeId`, `name`, `size`, `raidsCount`) for the coordinator's
  `raid-type-changed` notice. Changing the instance by hand to a different name without a type
  or parts clears the raid or schedule's type and any pending raid type notice (#703). A size,
  notes, or time edit alone keeps the type. `raid-convert` (leader) is the Tonight-board op: picks a new type for
  one raid, moves anyone whose `rostered` group exceeds the new size's group count to `benched`
  (`benchOutOfRangeGroups`), and refuses once the roster is approved and posted (`ROSTER_APPROVED`,
  shared by split, PR3) or when the raid's own `roleTargets` no longer fit the new size
  (`ROLE_TARGETS_TOO_BIG`; `raid-update` instead leaves overflowing groups `pending`, not
  `benched`, matching its existing shrink behavior for a size change with no type).
- **Splitting into sub-raids** (#418, PR3/PR4): a sub-raid is never its own stored entity — it's
  a derived, contiguous slice of the event's own party groups. `event.subRaidCount` (2 or 4, or
  `null`) and `event.subRaidLeaders` (`{subRaid, memberId}[]`) are the only new fields;
  `domain/sub-raids.ts`'s pure helpers (`groupsPerSubRaid`, `localGroupOf`, `signupsInSubRaid`,
  `subRaidGroupRange`, `subRaidOfGroup`) derive everything else from `event.size` and existing
  `Signup.group` values, and are re-exported through `contract.ts` for the coordinator and
  ui-kit to share. `raid-split` (leader) sets or clears `subRaidCount`; like `raid-convert`, it's
  refused once the roster is approved and posted (`ROSTER_APPROVED`). `raid-subraid-leader`
  (leader) sets or clears one sub-raid's leader in `subRaidLeaders`; `memberId: null` clears it.
  Each sub-raid gets its own addon import string (coordinator's `buildImportString`/
  `renderImportString`, groups renumbered 1-based locally) and its own export record/attendance:
  `raid-export-check`/`raid-export-record` take an optional `subRaid`, `putRecord` (store and
  `testing.ts`) scopes records and attendance by `(guildId, eventId, subRaid ?? null)` so
  recording one sub-raid never replaces another's, and the raid only completes once every
  sub-raid is recorded (`othersRecorded` in `commands/export.ts`). Drops follow the same rule
  (#430): `RaidsLoot.replaceDrops` takes the sub-raid, and the loot module replaces only that
  sub-raid's drops (`subRaid` on its `drops` rows; none for an unsplit raid).
- **Several raids in one night** ([raid-types](../../docs/features/active/raid-types/raid-types.plan.md)
  decisions 13–18): `raid-create`, `raid-update`, `schedule-create`, and `schedule-update` take
  `parts` (raid type and groups 1/2/4 each, at most `RAID_PARTS_MAX`) instead of `raidTypeId`;
  giving both is refused. `resolveParts` and `resolveTyped` in `commands/shared.ts` read them
  against the guild's raid types (`RAID_TYPE_NOT_FOUND`, `PARTS_RAID_ONLY` for another kind,
  `PARTS_INVALID` from comp-solver's `partsInvalid`) and set `instance` to the label
  (`partsLabel`), `size` to the seats (`partsSeats`), `raidTypeId` to the first raid, and
  `subRaidCount` to the split (`partsSplit`). One raid in one group stores no `parts`. A
  schedule keeps `parts`, and `schedule-materialize` copies them and their split onto each raid.
  On `raid-update`, new parts keep `subRaidLeaders` only when the split is unchanged, record
  `raidTypeChange` with the label and `raidsCount: 1`, and are refused after approval
  (`ROSTER_APPROVED`). A `raidTypeId`, `instance`, or `size` without parts, and `raid-convert`,
  clear `parts`, `subRaidCount`, and `subRaidLeaders`, also for a split made with `raid-split`
  (#620). `schedule-update` to a kind other than raid drops `parts`. `raid-split` refuses a night
  with parts (`SPLIT_BY_PARTS`).
- **Leaders override** (tier `leader`): signing up anyone's character, changing locked raids,
  and every `roster-*` command. `raid-cancel` and `roster-remove` are destructive (confirm flow).
- **Events:** `signup-changed` on every real change (not on a no-op re-answer) and on removal
  (`to: null`); `roster-approved` when a leader approves the party roster; `raid-completed` with
  attendance from `raid-complete`, or from `raid-export-record` when it completes the raid;
  `raid-recorded` on every record (`replaced` when it replaced one); `absence-changed` on
  advance absence or weekly rule changes.
- **Comp priority comes from guild rank** (`RANK_PRIORITY` in `domain/comp.ts`): raiders and
  above, then OnO raiders, then recruits, then flex raiders, then members, then friends. Gate on tier; rank only
  orders.
- Nullable fields use `null`, not `undefined`, so Convex patches can clear them.
