# Dungeon loot matching

Status: the item table (`libs/loot-table`) is built and filled, and the Gear page has a
best-in-slot list per character ([gargul-loot](../gargul-loot/gargul-loot.plan.md)). The tags,
matching, reminders, and Discord parts aren't built.

## Why

Members running dungeons want to find guildmates who need loot from the same place, so they can
run it together. Later the same data serves raids and per-boss composition. Idea from Saws, a
raider (#420).

## Job

A member looking at a dungeon wants to see which guildmates need loot there, item by item, so
they can group up instead of running it solo or with people who don't need anything from it.

## How it works (planned; see #420 for the full 20-decision spec)

1. A loot table (built): instance, boss, slot, quality, and item id, written by
   `scripts/write-loot-table.mjs` from Blizzard's Forever item API and Wowhead's Forever tooltips.
2. Wishlist model changes: the four tags (Best in slot, Upgrade, Side-grade, Off-spec),
   `wishlist-set` at `member` tier instead of `recruit`, and the one-per-slot/Best-in-slot rule
   for raid items.
3. A matching command grouping guild members' dungeon wishlists by instance, flagging when two
   members want the same item.
4. The Gear page (`apps/web`): type-to-search item picker, `/wishlist` redirect, and Roster page
   links (built); the matching section.
5. Freshness: the armory sweep marks an item acquired once it's equipped; nudge DMs for
   unconfirmed dungeon items; leader settings in a new officers' quarters Bot tab.
6. Discord: a private slash command and the weekly Looking for Group post.
7. Addon and `libs/bridge-format`: the four-way tag at drop time and the "already acquired" mark.

## Not in this slice (follow-ups)

- Items 2, 3, 5, 6, and 7 above, and the matching section of 4.

## Decisions

See [issue #420](https://github.com/vintage-guild/vintage/issues/420) for decisions 1-20. Locally
relevant ones recorded here too:

| Date | Decision |
|---|---|
| 2026-12-03 | Only dungeons level 50 and up are in scope for the curated loot table (Sunken Temple, Blackrock Depths, and up); lower-level dungeons like Razorfen Downs (37-46) are out, so leveling groups aren't the target use case (#420 decision 21, TJ). |
| 2026-12-03 | The curated table's slot/quality/instance data comes from Wowhead's public Forever tooltip API (`nether.wowhead.com/forever/tooltip/item/<id>`), the same source already used for spell tooltips (`scripts/fetch-wowhead-spells.mjs`), not from browsing Wowhead's rendered pages by hand. |
| 2026-12-22 | Items come from Blizzard's Forever item API first, with Wowhead's tooltips for the drops it leaves out. `scripts/fetch-wowhead-loot.mjs`, whose list of dungeons was never filled, is replaced by `scripts/write-loot-table.mjs`. |
