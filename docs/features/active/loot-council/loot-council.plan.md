# Loot council in the Vintage addon, and RCLootCouncil import

> Status: active (2026-12-08): PR 1 (this plan and the Forever tier-token table) merged (#492);
> PR 2 (the RCLC import, addon side) merged (#493); PR 3 (its site side) built · Owner:
> Bloodfen · Area: addon, loot
> Related: [the Vintage addon](../vintage-addon/vintage-addon.plan.md),
> [the addon for everyone](../addon-for-members/addon-for-members.plan.md) (the sync and trust
> model this builds on), [post-raid record](../post-raid-record/post-raid-record.plan.md),
> PLAN §5 and §9 Q5

**The ask.** Bring loot council data into the guild's database and site in the one export
string, and run loot council in the Vintage addon itself, using RCLootCouncil (RCLC) as a
reference. Every raider runs Vintage, and what each person sees follows their guild rank. The
guild runs loot council in RCLC until the Vintage council is verified, so Vintage's council sits
behind an on/off setting. Vintage also reads RCLC for good, since runs outside the guild may use
it.

**Done when:**

1. **RCLC import:** after a raid run in RCLC, the officer's export carries each award (item,
   winner, response, votes, note), and the site records them as awards beside the drops.
2. **Vintage council:** with the setting on, a boss's drops go to a council round in the game.
   Raiders answer, the council votes, and the master looter awards through the loot popup's
   confirm step. The export carries the same award data as an RCLC import. It has been verified
   in a live raid before the guild switches.

## Why in Vintage (decided 2026-12-07)

The choice was between RCLC with Vintage reading it, and the council built into Vintage. What
decided it:

- **Trust.** Reading RCLC 3.26.1-forever showed it checks little about who sent a message. Any
  client in the group or guild can write or delete loot history (`history` and
  `delete_history` take any sender). On the master looter's client every sender counts as
  council, and vote values aren't checked. Vote rules and anonymity exist only in its window,
  since votes and notes go out on RAID. Vintage's rule, that a modified addon can only fool
  itself (addon-for-members, Trust), carries over to the council.
- **One addon, one rank list.** The council follows the same shipped rank lists as the rest of
  the addon, and the site's view of each candidate (attendance, recent wins) sits in the same
  window.
- **The guild's loot changes over time.** Forever hides an item's data until someone on the
  server discovers it (PLAN "Item data"), so priority lists can't be set before a raid while
  content is new. Loot is decided on the night. As items become known, the site's wishlists
  start to count, and one window that joins them with live answers is what the guild will want.

RCLC is a reference for what a council round must handle and for the pitfalls below. Its code is
LGPL-3.0, so data and small pieces can come into the GPL-3.0 addon with credit. Its architecture
does not.

## Forever facts this relies on

| Fact | Consequence |
|---|---|
| Item data is hidden until discovered on the server | No priority list per item before a raid; the council decides on the night. The site's input is per person (attendance, wins tonight and recently, class and role), and per item once the item is known |
| Loot exists only after the boss dies | A round starts after `ENCOUNTER_END`, so the client's limit on addon messages during encounters rarely matters. Messages sent while the next boss is pulled wait for it to end |
| Addon messages work as on retail; other Forever addons send them (the maintainer, 2026-12-02) | Members can send answers and votes. Addon-for-members Q5 (trial accounts, and messages during encounters) stays open |
| Names are "First Last", without a realm | RCLC keys history by that form on Forever. Matching follows addon-for-members' full-name rule (its Q6) |
| Master loot exists (`GiveMasterLoot`) | Vintage's council awards through master loot and the loot popup's confirm. RCLC's Forever default instead loots everything to the leader's bags and trades it, so the game's loot message names the leader, not the winner |

## Part A: RCLootCouncil import (first)

The guild needs this now, and runs outside the guild will need it later.

- **Reading.** `Bridge/RCLootCouncil.lua` reads `RCLootCouncil:GetHistoryDB()` when it exists
  (`## OptionalDeps: RCLootCouncil` so it loads first). Nothing happens without RCLC. Every field
  is type-checked and bounded, and RCLC's history is another addon's data, so the shape is
  guarded against its known versions (dates `YYYY/MM/DD` since 3.15.4, `responseID` a number or a
  string such as `"PL"`, optional `note`, `owner`, `typeCode`).
- **Which awards.** Entries whose `id` time (`"<server time>-<n>"`) falls in the raid's window
  (first snapshot to export), for winners in the raid. A pure Core function selects, bounds, and
  shapes them.
- **Checked against the game.** Because any client can write RCLC history, an award is marked
  verified only when the game also reported that item dropping in the raid (a recorded drop with
  the same item id in the window). Others are kept but marked unverified (LC8). Under RCLC's
  trade flow the drop's looter is the leader, so the match is on item and time, not winner.
- **The export.** `raid-export` gains an optional `awards` list: item id, winner, time,
  response text and id, votes, note, boss, award reason, source (`rclc` or `vintage`), and the
  source's id for de-duplication. Whether it bumps `v` follows `libs/bridge-format`'s rule, as
  `standby` and `encounters` did.
- **The site.** `raid-export-record` passes the awards to the loot module through the
  `RaidsLoot` port. They replace that raid's imported awards, as drops are replaced, so
  pasting an export twice doesn't double them. Imported awards have their own table, apart
  from the method ledger (LC10): no method validates them and they don't count toward any
  method's standings. `loot-history` returns them as `imported`, and the raid page lists them
  under **Loot council**, with unverified ones marked.

## Part B: the Vintage council (behind a setting)

**The setting.** `profile.lootCouncil` (Settings → Loot), **off by default** until the council
has been verified in a live raid. Off: Vintage opens no rounds and answers none, so RCLC runs
the loot undisturbed, and the RCLC import still works. On: Vintage runs the round, and an
officer who also has RCLC enabled is told the two will both react to the loot window.

**A round.**

1. The master looter opens a corpse. The loot popup offers **Start council** for items at or
   above the threshold (epic by default, Q4). Tier tokens show the slot they fill
   (`Core/Tokens.lua`).
2. `ROUND` goes to the raid: the items, and the round's id.
3. Each raider's window shows the items with their own equipped item in that slot, and the
   answer buttons (Mainspec, Offspec, Pass; LC7) with an optional note (64 characters). The
   answer goes **by whisper to the master looter**, who holds the round.
4. Council members (`COUNCIL_RANKS`, LC6) get the answers and the site's view of each candidate
   by whisper from the master looter, and vote by whisper back. Votes and notes never go on
   RAID.
5. The master looter awards from the council view through the loot popup's two-step Give
   (plan D6), and `AWARDED` goes to the raid. The award lands in the session and the export,
   with the same fields as Part A and `source = vintage`.

**Trust (each rule gets a spec).** The rules are addon-for-members' Trust, extended to the
council, and RCLC's gaps are the cases they cover:

| A modified addon tries to… | Rule |
|---|---|
| Answer for someone else | The sender's name comes from the game server, never the message. An answer counts only for its sender, and only from a member of the raid |
| Vote without being on the council, or vote twice | The master looter accepts a vote only from a sender whose rank, in the master looter's own guild roster, is a council rank. It keeps one vote per voter per item and applies the self-vote rule itself |
| Change its own row (votes, awarded) | Answers carry only an answer id and a note; anything else is dropped. Counts and awards are the master looter's alone |
| Start a round or announce an award | `ROUND` and `AWARDED` count only from the raid's current master looter, as the game reports it |
| Read votes it shouldn't | Votes and the tally go by whisper to council members only |
| Flood the master looter | Per sender limits; everything is size-checked before decoding, as in `Core/Sync` |

**Reloads.** The master looter keeps the round in saved data (`char.session`), so a `/reload`
resumes it. A raider or council member who reloads asks again, and the master looter sends back
the round with their own answer, or the tally for council. RCLC loses answers and votes here.

**Layers.** Round logic, the wire format, and every trust decision are pure Lua in `Core/`
(tested with several clients on an in-memory bus, as `Core/Sync` is). `Bridge/` sends and
receives through the comms layer addon-for-members builds (its PR 3b) and reads the loot window
and guild roster. The raider window and council view are FenUI in `View/`. What each person sees
follows rank: raiders the answer window, council the council view, the master looter the award
step.

## Tier tokens (PR 1, built)

`libs/loot-table` `FOREVER_TIER_TOKENS` and its addon twin `Core/Tokens.lua`: the 18 "Corrupted
… of the Warden / Sentinel / Harbinger" tokens (item ids 279024 to 279042) and the slot each
fills (head, shoulder, chest, hands, legs, feet). It is the `-- Forever` block of RCLC 3.26.1's
`Utils/tokenData.lua`; the Classic Era and retail tokens in the same table are left out. **Item
279027 is missing** from RCLC's table and is not guessed. Which classes each family serves isn't
known yet. A test keeps the TS and Lua copies the same.

## Pitfalls from RCLC to design against

1. Trust nothing in a message that the server doesn't vouch for: names come from the sender,
   ranks from the receiver's roster.
2. The master looter is the source of truth for answers, votes, and awards.
3. Private votes need whispers, not RAID.
4. A rank-based council is re-read from the roster each round, not copied once.
5. Reloads of the master looter, a raider, or a council member must all recover.
6. A message that can't be sent during an encounter waits and is sent intact afterwards.
7. Loot history is written only from what the master looter decided, never from any sender.

## Decisions

| # | Decision | Why |
|---|---|---|
| LC1 | **The loot council runs in the Vintage addon** (2026-12-07). RCLC is a reference, LGPL-3.0, credited where data is reused | Trust, one addon and rank list, and the guild's move from discovery to known items (Why in Vintage) |
| LC2 | **The council is behind `profile.lootCouncil`, off by default,** until verified in a live raid; the guild uses RCLC until then | The guild's published policy is council in RCLC (#422, #480); switching waits for a council that has worked on a real night |
| LC3 | **Vintage reads RCLC's history for good,** not only during the switch | Runs outside the guild may use RCLC; their awards still belong on the site |
| LC4 | **Only the `-- Forever` block of RCLC's token table** is reused; 279027 is reported missing, never invented | The rest is other game versions' data; a guessed item id would mislead the council |
| LC5 | **Loot method logic moves partly into the addon:** the round, answers, and votes are in Lua; the site's input stays per person, from the site | Revisits the addon plan's "Out: any loot method logic in Lua" and PLAN §5.3's precomputed candidates, which assumed items were known before the raid |
| LC6 | **The council is a separate rank list,** `COUNCIL_RANKS` in `Config.lua`, starting as `{ "Officer" }`, checked against the master looter's guild roster each round (2026-12-07, Q1) | Council membership can differ from the officers who run imports, and a list re-read each round never goes stale |
| LC7 | **Raiders answer Mainspec, Offspec, or Pass, with an optional note.** Disenchant and Bank stay the master looter's award reasons; Transmog is added only if Forever has it (2026-12-07, Q2) | Matches the loot module's intents, without asking raiders for reasons only the master looter decides |
| LC8 | **An RCLC award with no matching game drop is kept and marked unverified** on the site (2026-12-07, Q8) | A traded item never shows as a game drop to its winner; dropping the award would lose it |
| LC9 | **An outside run's export is recorded by an officer against an event made for it** (2026-12-07, Q6). Settled in PR 3 (2026-12-08): an officer may create an **open** event (`access: open`) with a start that has passed, then records the export against it with `eventId`, as usual (attendance, drops, kills, awards). Leaders and guild events still refuse a past start | `raid-export-record` stays tied to an event, and an officer vouches for a run the guild didn't schedule. An open event expects nobody and sends no reminders, and one whose start has passed gets no signup post and members can't sign up (a leader still can, until it's recorded, to match the guildmates who went). Once recorded it is a completed raid like any other: Random posts its raid summary (who came, what dropped), and, when the guild has post-raid surveys on (off by default), opens a feedback survey for it (LC11) |
| LC10 | **Imported awards get their own table** in the loot module, not the method ledger (2026-12-08) | They record decisions made elsewhere, some unverified or with no matched character; kept apart, they can't skew a method's standings, and counting them later stays possible |
| LC11 | **A recorded outside run keeps Random's raid summary, and post-raid surveys stay off by default** (2026-12-08) | Wanted for outside runs as for guild nights. A post-raid survey goes to every raider whether or not they were on the run, so the setting stays off unless the guild turns it on; no code change was needed for either |

## Open questions

| # | Question | Recommended default |
|---|---|---|
| Q1 | ~~Who is on the council?~~ | **Decided (LC6)** |
| Q2 | ~~Which answers can raiders give?~~ | **Decided (LC7)** |
| Q3 | Do council members see who voted for whom, or only counts? | Names, to the council only |
| Q4 | From which quality does a round start? | Epic, the loot popup's threshold, unless the import says otherwise |
| Q5 | How long do raiders have to answer? | 60 seconds, then "no answer"; the master looter can award before |
| Q6 | ~~How does an outside run's export land on the site when there's no guild event?~~ | **Decided (LC9)** |
| Q7 | ~~When does the About page's loot policy (from TJ) change?~~ | **Decided** (TJ, 2026-12-28): the policy is rolls, with council for specific items ([gargul-loot](../gargul-loot/gargul-loot.plan.md)) |
| Q8 | ~~An RCLC award with no matching game drop: keep or drop?~~ | **Decided (LC8)** |

## Work breakdown

| PR | Contents | Done when |
|---|---|---|
| **1 Plan and tier tokens** | This plan; `FOREVER_TIER_TOKENS` in `libs/loot-table`, `Core/Tokens.lua` in the addon, and the parity test | **Built 2026-12-07.** The TS tests pass, and the parity test was watched failing on a changed slot. The busted spec didn't run locally (no Lua 5.1 or busted here); the same checks passed on a Lua 5.4 stand-in, and CI's addon lane is the spec's first run |
| **2 RCLC import, addon side** | `Bridge/RCLootCouncil.lua`, the Core selection and checks, the export's `awards` on both sides of `libs/bridge-format` with fixtures | An export made with RCLC history in the fake client carries the raid's awards and drops others; a fixture from a real `RCLootCouncilLootDB` after a raid. **Built 2026-12-07:** `Core/Awards.lua` (`FromRCLootCouncil`: the raid's window from its first snapshot or pull, less 10 minutes for the server's clock, to its last snapshot, pull or drop plus 30 minutes, so an export made the next day leaves out the runs in between; winners matched to the snapshots, and a Forever "First Last" winner to a one-word snapshot name while Q6 of addon-for-members is open; one recorded drop verifies one award; capped at 1000 awards and 20,000 entries read; RCLC's history is writable by any group or guild client, so a winner, id or text field that isn't valid UTF-8, or an item or response id past 2^31−1, is dropped rather than exported), `raid-export` exports without the awards (and says so) if one still fails the schema, `Bridge/RCLootCouncil.lua` (a guarded `GetHistoryDB` call), `## OptionalDeps: RCLootCouncil`, the export's `awards` on both sides with the `raid-export-awards.v1` fixture, and an About line. **Not yet:** a fixture from a real `RCLootCouncilLootDB` (none recorded yet; the shape is from RCLC 3.26.1's source). The busted specs ran on a Lua 5.4 stand-in only; the Lua-made string came from the same stand-in, which reproduces all 12 committed Lua 5.1 strings byte for byte |
| **3 RCLC import, site side** | `raid-export-record` records awards (source, response, votes, note, verified, optional character), `loot-history` shows them, the manifest | A JTBD case: an export with awards records them, and a second paste replaces them. **Built 2026-12-08:** the loot module's `importedAwards` table (LC10) with `listImportedAwards` and `replaceImportedAwards` (per raid and sub-raid, like drops); `raid-export-check` lists the awards with each winner matched through the attendee they were: that exact name, else the one same-name attendee with or without a realm (never another realm), else a Forever "First Last" winner's first name, else a signup of that name; winners never change attendance, and `raid-export-record` records them, unverified ones too; `loot-history` returns them as `imported`; the raid page's **Loot council** card marks unverified ones; officers may create a past open event for an outside run (LC9). JTBD J87 (awards recorded, a later export replaces them) and J88 (an outside run) |
| **4 Council logic** | `Core/Council.lua`: the round, wire format, and trust rules in pure Lua; several clients on an in-memory bus | Every Trust row has a passing spec, including reloads. Needs addon-for-members PR 3b for the game side |
| **5 Council in the game** | The setting, the Bridge comms, the raider window, the council view, the award through the loot popup, About tab lines | Lifecycle specs for a raider, a council member, and the master looter; tried in the game with two characters |
| **6 Live verification** | A raid run with the setting on | The officers agree it worked; then Q7 |
