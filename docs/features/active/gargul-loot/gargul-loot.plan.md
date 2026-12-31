# Gargul loot: one BIS win per slot

Status: the website is live and officers import real raids into it. The addon's version is
`0.1.0-beta.4`, the first with the BIS alert and checks, but it had no release tag on 2026-12-28.
No test of either in the live game is recorded here yet.

## Why

The guild rolls for loot in Gargul: `/roll 101` is BIS, `/roll 100` mainspec, `/roll 99` offspec.
A raider may win one item per gear slot with a BIS roll in a raid tier. Nothing in Gargul knows
that rule, so a second BIS win for a slot is easy to miss. Gargul's license doesn't allow a changed copy,
so Vintage extends it from outside.

## How it works

| Where | What |
|---|---|
| **Loot** (`/loot`, raiders and up) | In the header's raiders area with Gear. Opens on the **Loot log**: every award and its rolls, by raid, with filters for the winner, roll type and item slot; each raid's heading counts its loot and folds it. **BIS slots** there shows which slots each raider has used, with the item and when it was won, in any tier. Only raiders and flex raiders with loot in the tier are listed, with recruits and pugs who won loot in a collapsed table below; links to your own list on Gear. Officers also paste Gargul's Detailed (JSON) export here, correct, add, remove, and restore awards, see what needs a look, and start raid tiers. **Loot** under Events links here |
| **Loot log** (`/loot/<character name>`, raiders and up) | Everything one character won, by tier. Names on `/loot` link here |
| **Gear** (`/gear`, `/gear/<character id>`) | A best-in-slot list per character, picked by hand or copied from a Wowhead gear planner link; used slots are marked. Replaces `/wishlist`, which redirects |
| The addon | Says when someone rolls BIS for a used slot, and when an award is a repeat. With **BIS checks when I run loot** on, whoever awards loot in Gargul also answers those rolls in raid chat, sees them last in Gargul's list, is asked before awarding one, and answers `bis-rolls` whispers |

- **The export.** Only Detailed (JSON) carries the rolls. The range decides the roll type, not
  Gargul's label or its `winningRollType`, which can be stale. Awards are matched by Gargul's
  checksum, so importing again adds nothing twice.
- **Duplicates.** Gargul records another award, with its own checksum, each time a trade is retried.
  One with the same item, winner, and rolls (to the second) as another is removed on import and can
  be restored; importing a raid again cleans up one imported before this. Two awards that each have
  a different item id are two drops. When one of the two has no rolls to compare, it shows under
  Needs a look. The addon counts a retried trade once.
- **Slots.** `libs/loot-core`'s `bisConflict` holds the rule, and `Core/BisSlots.lua` is its twin.
  Two rings, two trinkets, one main hand, and one off hand; a two-hander takes both hands, and a
  one-hander whichever is free. A tier token uses its set piece's slot.
- **Corrections.** An award keeps what the export said, so a correction survives the next import
  and can be undone. Each one has a reason and who made it.
- **Who is a raider.** Someone at flex raider or up in Discord, or whose character has that rank in
  game (the synced guild roster), so a raider who hasn't registered the character is listed too. A
  winner with neither, such as a recruit or a pug, is in the collapsed table.
- **Names join everything.** Gargul knows a winner only by the full name ("First Last"), so awards,
  BIS slots, and loot logs match characters by name, not by id. A character registered by first name
  gets the surname from its armory link. A renamed character's older awards stay under the old name.
- **Tiers.** A tier starts on a raid night (nights run 6 am to 6 am in the guild's zone). The first
  tier always exists. Starting another archives the one before it and clears nothing.
- **The addon import** carries `bis`: everyone's wins this tier, signed up or not, and the awards
  officers corrected. The addon adds what Gargul has recorded since the tier started. In Discord the
  string is a text file, always whole. Without the bot's Attach Files permission it is posted as text,
  and the wins are left out when they don't fit.
- **BIS checks in Gargul.** Only whoever runs the loot has Gargul; raiders type `/roll 101`. So the
  checks live on that one client, and raiders hear about them in chat, from that player. An award
  is asked about, never refused. The addon's record is the last import plus Gargul's own awards: it
  isn't live.
- **Items.** `libs/loot-table` is written by `scripts/write-loot-table.mjs` from Blizzard's Forever
  item API, plus Wowhead's Forever tooltips for the 1,156 raid, tier, and dungeon drops that API
  leaves out. It is one snapshot of uncommon and better gear, so it has no recipes, boss shards, or
  quest items, nor gear first looted after it was written (Forever's sources list a raid drop only
  once someone has looted it).
- **Items the table doesn't have** are looked up by the ids in the loot log (`apps/api/convex/lootItems.ts`):
  after an import or a correction, and hourly. Blizzard's item API first, then Wowhead's Forever
  tooltip, on the server and once per item. Name, quality, slot, tooltip, and icon address are kept
  in the loot module's `items` table. One nobody knows, or without an icon, is asked about again
  after 6 hours, the rest after 30 days. A slot found this way counts for BIS like any other. An
  item still unknown says so in its tooltip and in the deployment's log.

## Gargul settings

Every character that awards loot needs these under Roll Tracking. Gargul ignores a roll whose range
isn't set up unless "Track all rolls" is on, so without the first row BIS rolls are lost.

| Identifier | Min | Max | Priority | OS |
|---|---|---|---|---|
| BIS | 1 | 101 | 1 | off |
| MS | 1 | 100 | 2 | off |
| OS | 1 | 99 | 3 | on |

- The export is `/gl export` with the Detailed (JSON) format, from the character that awarded the
  loot: other raiders' copies have the rolls but no `winningRollType`.
- Awards stay in Gargul until someone clears them, so a past raid can be exported again.

## Decisions

| Date | Decision |
|---|---|
| 2026-12-22 | Only officers import and correct loot. Flex raiders, raiders, and officers see BIS slots (TJ) |
| 2026-12-22 | BIS starts over each tier. Past tiers are archived and stay readable (TJ) |
| 2026-12-22 | A repeat BIS win must not happen: corrections that would make one are refused, and the addon warns before the award (TJ) |
| 2026-12-22 | A BIS win uses the slot. Losing a BIS roll doesn't, nor does a mainspec or offspec win (TJ) |
| 2026-12-22 | BIS slots list only raiders and flex raiders who received loot (TJ) |
| 2026-12-23 | Loot and Gear go in a raiders area of the header, and Loot opens on the log (TJ) |
| 2026-12-23 | Recruits and pugs who won loot go in a separate collapsed table (TJ) |
| 2026-12-23 | The loot master can still award a repeat BIS win: the addon warns, it doesn't refuse |
| 2026-12-23 | Discord gets the import string as a `.txt` file, so it is never trimmed |
| 2026-12-23 | An import carries everyone's BIS wins this tier, since a sub may come from the bench or the guild |
| 2026-12-23 | Chat only answers a mistaken BIS roll; nothing is said when a roll starts. Raiders can whisper `bis-rolls` |
| 2026-12-25 | Items the table lacks are looked up while running, on the server, once each. This replaces #420's rule that nothing comes from Wowhead at runtime |
| 2026-12-28 | Rolls are the loot policy. Officers can loot council specific items, especially legendaries, and anything to help balance loot distribution (TJ) |
| 2026-12-28 | A BIS list isn't required to roll BIS: raiders decide when the item drops (TJ) |
| 2026-12-28 | Trials can't roll BIS until their trial is complete. Flex raiders need to have raided 2 of the last 4 weeks with the guild (TJ) |
| 2026-12-23 | Item icons have a border in their rarity color (TJ) |
| 2026-12-22 | Removed awards stay listed for officers, crossed out. Raiders don't see them (TJ) |
| 2026-12-31 | Loot has one page for everyone, `/loot`. Officers get their controls there, and the Events tab links to it (TJ) |
| 2026-12-22 | Loot opens on the whole tier, with each raid a choice (TJ) |
| 2026-12-22 | Labels must not look like buttons. What an item was won with is an outlined pill, Disenchanted included (TJ) |
| 2026-12-22 | Gear lists copy from a Wowhead gear planner link, one way (TJ) |

## Not verified or not built

- [x] `/roll 101` recorded as BIS in a real raid's export (2026-12-22)
- [ ] The `addon-v0.1.0-beta.4` release
- [ ] The BIS alert on a live client
- [ ] BIS checks when I run loot, on a live client: the raid chat line, the award question, and the whisper
- [ ] Looking items up on the live backend: whether Wowhead answers Convex's servers, and Blizzard's icon addresses for Forever items
- [ ] Gear missing from the item table shows in the loot log, but can't be picked for a Gear list yet
- [ ] Class colors on the Loot screens in the parchment theme: priests are white on cream
- [ ] Showing raiders' lists inside Gargul (below)
- [ ] Who may roll BIS (trials, and flex raiders who haven't raided enough) is policy only. Neither
  the website nor the addon checks it

The About page shows the profile officers last saved, so changing the starter text in
`modules/site/src/contract.ts` doesn't change the live policy.

### Raiders' lists inside Gargul

Researched from Gargul's source, not tried in game. Its `/gl tmb` import takes this on one line:

```json
{"wishlists":{"278615":["bram ble|1|2"]},"notes":{"278615":"BIS head already used: Mina Vale"}}
```

An entry is `name|order|type` with the full lower-case name; type 2 is a wishlist entry. Gargul then
shows who listed the item on its tooltip, and `Wish [1]` beside them in the roll window. Leaving out
raiders who used BIS for the slot would make a BIS roll without that mark not eligible.

- The list is fixed at import, so a slot used earlier the same night still shows as free. The addon
  covers that.
- A new import replaces the lists but keeps old notes, so write a note for every item, blank if none.
- "Sort rolls by TMB wishlist status" and "Sort rolls by TMB/DFT prio status" must be off. With them
  on, a listed raider sorts above everyone else whatever they rolled.
