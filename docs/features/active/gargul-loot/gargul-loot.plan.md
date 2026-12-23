# Gargul loot: one BIS win per slot

Status: the website is live and officers import real raids into it. The addon alert is merged but not
in a release yet (the latest, `0.1.0-beta.3`, is older), and it hasn't been tried in the live game.

## Why

The guild rolls for loot in Gargul: `/roll 101` is BIS, `/roll 100` mainspec, `/roll 99` offspec.
A raider may win one item per gear slot with a BIS roll in a raid tier. Nothing in Gargul knows
that rule, so a second BIS win for a slot is easy to miss. Gargul itself can't be changed.

## How it works

| Where | What |
|---|---|
| **Loot** tab under Events (officers) | Paste Gargul's Detailed (JSON) export; every award in the tier by raid, or one raid, with its rolls; correct, add, remove, and restore awards; what needs a look; raid tiers |
| **Loot** (`/loot`, raiders and up) | In the header's raiders area with Gear. Opens on the **Loot log**: every award and its rolls, by raid. **BIS slots** there shows which slots each raider has used, with the item and when it was won, in any tier. Only raiders and flex raiders with loot in the tier are listed, with recruits and pugs who won loot in a collapsed table below; links to your own list on Gear. Importing and correcting stay with officers |
| **Loot log** (`/loot/<character name>`, raiders and up) | Everything one character won, by tier. Names on both Loot screens link here |
| **Gear** (`/gear`, `/gear/<character id>`) | A best-in-slot list per character, picked by hand or copied from a Wowhead gear planner link; used slots are marked. Replaces `/wishlist`, which redirects |
| The addon | Says when someone rolls BIS for a used slot, and when an award is a repeat |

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
- **The addon import** carries `bis`: the wins of the raid's characters this tier, and the awards
  officers corrected. The addon adds what Gargul has recorded since the tier started. In Discord it
  is left out when the message would be too long; the website's import string always has it.
- **Items.** `libs/loot-table` is written by `scripts/write-loot-table.mjs` from Blizzard's Forever
  item API, plus Wowhead's Forever tooltips for the 1,156 raid, tier, and dungeon drops that API
  leaves out. The site never calls Wowhead while running.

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
| 2026-12-23 | Item icons have a border in their rarity color (TJ) |
| 2026-12-22 | Removed awards stay in the officers' tab, crossed out. Raiders don't see them (TJ) |
| 2026-12-22 | The Loot tab opens on the whole tier, with each raid a choice (TJ) |
| 2026-12-22 | Labels must not look like buttons. What an item was won with is an outlined pill, Disenchanted included (TJ) |
| 2026-12-22 | Gear lists copy from a Wowhead gear planner link, one way (TJ) |

## Not verified or not built

- [x] `/roll 101` recorded as BIS in a real raid's export (2026-12-22)
- [ ] An addon release with the BIS alert
- [ ] The alert on a live client
- [ ] Some quest, crafted, and reputation items are missing from the item table
- [ ] Class colors on the Loot screens in the parchment theme: priests are white on cream
- [ ] Showing raiders' lists inside Gargul (below)

**Open question for TJ:** do Gargul rolls replace loot council? The default loot policy text in
`modules/site/src/contract.ts` still says RCLootCouncil.

### Raiders' lists inside Gargul

Researched from Gargul's source, not tried in game. Its `/gl tmb` import takes this on one line:

```json
{"wishlists":{"278615":["bram ble|1|2"]},"notes":{"278615":"BIS head already used: Mina Vale"}}
```

An entry is `name|order|type` with the full lower-case name; type 2 is a wishlist entry. Gargul then
shows who listed the item on its tooltip, and `Wish [1]` beside them in the roll window. Leaving out
raiders who used BIS for the slot would make a BIS roll without that mark not eligible.

- The list is fixed at import, so a slot used earlier the same night still shows as free. The addon
  alert covers that.
- A new import replaces the lists but keeps old notes, so write a note for every item, blank if none.
- "Sort rolls by TMB wishlist status" and "Sort rolls by TMB/DFT prio status" must be off. With them
  on, a listed raider sorts above everyone else whatever they rolled.
