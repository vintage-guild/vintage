# Changelog

All notable changes to the Vintage addon. The version is the `## Version` line in
`Vintage.toc`; releases are tagged `addon-vX.Y.Z` (a beta `addon-vX.Y.Z-beta.N`).

## [Unreleased]

- `/vintage export` opens the Export tab with the string ready to copy.
- The Export tab and `/vintage export` now warn when the 100-snapshot limit prevents
  adding the current group. The export still includes all saved snapshots.

## [0.1.0-beta.4] - 2026-12-23

### Added

- **BIS alert:** when loot is rolled in **Gargul**, Vintage says when someone rolls BIS (`/roll 101`)
  for a slot they already won with BIS, on screen and in chat, with the item they won and when.
  Whoever awards the loot, the raid leader and assistants, and the roller see it. Rings and trinkets
  allow two wins each, and a trade Gargul recorded more than once counts once. If the item is awarded with BIS anyway, it says so. The raid import
  brings the website's BIS wins and corrections for the tier. It also says when Gargul isn't set up
  to track BIS rolls. Turn it off in Settings → BIS alert.
- **BIS checks when I run loot** (Settings, off by default), for whoever awards loot in Gargul. Nobody
  else needs an addon:
  - A BIS roll on a used slot gets one line in raid chat, from you, starting with `[Vintage]`: who, the
    item they won and when, and what they can roll instead. Nothing is said when a roll starts.
  - Gargul's roll list puts that roll last, marked "BIS used".
  - Awarding it asks first, in a window that names the earlier win. **Award anyway** goes on; Cancel,
    Escape, or closing it doesn't award. It also asks from Gargul's award window, when the person
    rolled BIS on that item, and when you change who won.
  - Raiders in the group can whisper you `bis-rolls` (also `!bis`, `bis slots`, `my bis`) and get the
    slots they can and can't roll BIS on. The leader, assistants, and the master looter answer.
  - It says when the raid import has no BIS wins, or when a Gargul update means it can't ask.

### Fixed

- The export and import boxes have space between their text and the border.
- Another addon that bundles the same FenUI library, or a newer one, no longer resets Vintage's
  window theme when it loads. One that bundles a FenUI older than 3.1.0 still can, so Vintage
  keeps registering its theme again before it opens a window.

## [0.1.0-beta.3] - 2026-12-16

### Changed

- When a bench person is in the raid and a rostered person of the same role is missing, the Groups
  tab lists the bench person in the first missing same-role person's planned group (in roster
  order, taken once), and **Arrange groups** moves them there.

### Fixed

- **Invite missing** invites an offline person once per press and shows them as Offline, instead
  of inviting them over and over (a wall of "Cannot find player" in chat). Pressing it again tries
  them once more.

## [0.1.0-beta.2] - 2026-12-11

### Added

- The export string carries the loot council's awards from **RCLootCouncil** when it runs the
  loot: who got each item, their answer, the votes, and the note, for the raid's window and the
  people in it. Each award says whether the game also saw the item drop. Nothing changes
  without RCLootCouncil, and Vintage never writes to it.

- `/vintage names` (not in `/vintage help`): prints which form of your name each game API
  returns, and sends one test message to the guild to show the name it arrives from. It answers
  a question the coming raid sync depends on; paste its output to the officers.

- An **About** tab in the settings: what Vintage does before, during, and after a raid, which
  tab or button does each thing, and whether you need to be raid leader, assistant, or master
  looter. Open it with `/vintage about` or **What Vintage does** on the Roster tab before a
  raid is imported.

### Changed

- The guild's emblem, the gold V on its chained tag, is the addon's icon: on the minimap
  button, in the addon compartment, and in the addon list.

## [0.1.0-beta.1] - 2026-11-08

The first build on CurseForge, as a beta: it has not yet been run in a raid on the Forever
client. Please report problems in the guild Discord.

### Added

- The addon scaffold for WoW: Forever (1.60.1, interface 16001).
- `/vintage` opens the raid window with Roster, Groups, Loot, and Export tabs.
- **Import**, on every tab: paste the guild's string to see the roster by role, the planned
  groups, who is in your group, and the loot plan. Importing over a raid asks first.
- **Invite missing** on the Roster tab invites the roster, tanks and healers first, and makes a
  raid as soon as two are in; **Arrange groups** on the Groups tab moves everyone into their
  planned group. Each row shows whether someone is in, invited, declined, offline, or in another group,
  and offers **Invite** and **Whisper** on hover.
- A **Standby** section on the Roster tab: the import's bench, each with why they're on it
  (standby, queued, benched), and **Invite** on hover. Once the raid's start time has passed,
  the header says what's short ("Short 1 healer") and the bench of those roles comes first.
- Every boss attempt in a raid is recorded, kill or wipe, with when it started and ended. The
  Export tab and the header count kills and wipes, and the export carries them.
- **Stood by** on the Export tab: everyone on the bench is ticked as having stood by; click a
  row to untick someone. The export carries who stood by, leaving out anyone who came in.
- **Take a snapshot** and **Make export string** on the Export tab: record who is in the group
  and copy the string into the website's Check an export.
- The night records itself in a raid: a snapshot at the first pull (or when Arrange groups
  finishes), one at each boss kill (named after the boss), and one at the end when you make the
  export string.
- Drops are recorded from loot messages: who got which item, from which boss, at or above the
  loot threshold. The Loot tab lists them in their quality color, and the export carries the
  drops with the items' names, quality, and item level.
- A loot popup for the master looter, beside the loot window: who the guild's priority list
  says gets each item and why, and **Give**, which always asks to confirm first. Items without
  a list show from epic (or the import's threshold); both are in the settings.
- **Set loot method** on the Loot tab sets master loot (you) and the import's threshold, after
  a confirm.
- `/vintage status`, `/vintage clear`, `/vintage settings`, `/vintage debug`, and `/vintage help`.
- A minimap button, an addon compartment entry, and a settings page with profiles.
- The raid session is saved per character and survives `/reload`.
- Mechanic integration: in-game tests, a tools panel, and debug logging, when Mechanic is
  installed.
- Reads and writes the website's `!VIN:1!` strings (import and export, schema version 1), with
  the website's error codes and limits. The one difference: the addon checks the inflated-size
  cap after inflating, where the website stops at it.
