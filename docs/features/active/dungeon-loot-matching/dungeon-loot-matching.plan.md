# Dungeon loot matching

Status: PR 1 of 7 (`libs/loot-table`: types, search index, and `scripts/fetch-wowhead-loot.mjs`)
built and tested, with no dungeon data curated yet. Nothing else from this feature is built.

## Why

Members running dungeons want to find guildmates who need loot from the same place, so they can
run it together. Later the same data serves raids and per-boss composition. Idea from Saws, a
raider (#420).

## Job

A member looking at a dungeon wants to see which guildmates need loot there, item by item, so
they can group up instead of running it solo or with people who don't need anything from it.

## How it works (planned; see #420 for the full 20-decision spec)

1. A curated loot table (this PR): instance, boss, slot, quality, and item id, built from
   Wowhead's Forever tooltip API via `scripts/fetch-wowhead-loot.mjs`, cross-checked against
   Blizzard's item lookup when `BLIZZARD_CLIENT_ID`/`BLIZZARD_CLIENT_SECRET` are set.
2. Wishlist model changes: the four tags (Best in slot, Upgrade, Side-grade, Off-spec),
   `wishlist-set` at `member` tier instead of `recruit`, and the one-per-slot/Best-in-slot rule
   for raid items.
3. A matching command grouping guild members' dungeon wishlists by instance, flagging when two
   members want the same item.
4. The Gear page (`apps/web`): type-to-search item picker, the wishlist editor, the matching
   section, `/wishlist` redirect, and Roster page links.
5. Freshness: the armory sweep marks an item acquired once it's equipped; nudge DMs for
   unconfirmed dungeon items; leader settings in a new officers' quarters Bot tab.
6. Discord: a private slash command and the weekly Looking for Group post.
7. Addon and `libs/bridge-format`: the four-way tag at drop time and the "already acquired" mark.

## Not in this slice (follow-ups)

- **Curating dungeon data.** `libs/loot-table`'s data file is empty. Populating it (level 50 and
  up dungeons only, decision 21) means listing each dungeon's bosses and item ids in
  `scripts/fetch-wowhead-loot.mjs`'s `INSTANCES` array and running it — ideally with Blizzard
  credentials available to also satisfy decision 1's cross-check.
- Everything in PRs 2-7 above.

## Decisions

See [issue #420](https://github.com/vintage-guild/vintage/issues/420) for decisions 1-20. Locally
relevant ones recorded here too:

| Date | Decision |
|---|---|
| 2026-12-03 | Only dungeons level 50 and up are in scope for the curated loot table (Sunken Temple, Blackrock Depths, and up); lower-level dungeons like Razorfen Downs (37-46) are out, so leveling groups aren't the target use case (#420 decision 21, TJ). |
| 2026-12-03 | The curated table's slot/quality/instance data comes from Wowhead's public Forever tooltip API (`nether.wowhead.com/forever/tooltip/item/<id>`), the same source already used for spell tooltips (`scripts/fetch-wowhead-spells.mjs`), not from browsing Wowhead's rendered pages by hand. |
