# progress module

Raid progression: the launch raids and their bosses as data, the guild's kills as records, and
the first-kill ledger the website's home page shows
([home page plan](../../docs/features/completed/home-page/home-page.plan.md), section 4).
Maturity: **official**.

## Shape

| Path | Holds |
|---|---|
| `src/contract.ts` | `LAUNCH_RAIDS` (Barrow Deeps 10/8, Hyjal Summit 20/13, Onyxia's Lair 40/1), `RETAIL_RAIDS`, `raidsFor(flavor)`, `raidsOpenFor(flavor)`, `findBoss`, `RAIDS_OPEN_AT`, `Kill`, `KillRecorded`, the `Progress` view, item qualities. The only import other modules may use |
| `src/domain/ledger.ts` | Pure: kills → first kill per boss (and per boss and difficulty, `ledgerKey`) → `Progress` (per-raid rows, per-difficulty tallies, next target, totals, latest first kill) |
| `src/store.ts` | `ProgressStore` port (`listKills`, `getKill`, `insertKill`, `deleteKill`), `ProgressDeps`, `command` |
| `src/commands/` | `kill-record` (leader), `kill-list` (leader), `kill-remove` (officer, `destructive: true`), and `progress-get` (public) |
| `src/testing.ts` | Memory store, same behavior as the component |
| `convex/` | The `progress` Convex component: the `kills` table |

## Rules

- **Raids and bosses are data, not rows.** They live in `contract.ts` and change by PR. Boss
  ids are stable kebab-case slugs; kills reference them, so never rename an id once a kill
  could exist (rename the display name instead).
- **One deployment, one game's raids** (second-guild plan B4). `raidsFor(deps.gameFlavor)` is
  Forever's launch raids or retail's, which come from `RETAIL_RAID_CATALOG` in
  `@vintage/wow-data`, generated from Blizzard's journal by `pnpm raids:retail`
  (`scripts/fetch-retail-raids.mjs`, needs `BLIZZARD_CLIENT_ID`/`BLIZZARD_CLIENT_SECRET`). The
  generator keeps ids by journal id, so a renamed boss keeps its slug. A hand-seeded catalog
  (`needsRefresh: true`) has raid names only; never guess boss names into it. Retail raids are
  open from the start (`raidsOpenFor`), size 20 as a label (flex 10–30 lives in comp-solver).
- **Difficulty is retail's.** A kill's optional `difficulty` (`lfr | normal | heroic | mythic`)
  must be one the raid has (`DIFFICULTY_NOT_ALLOWED`); Forever refuses any. The main ledger
  fields count a boss down on any difficulty, so Forever's ledger is unchanged; `firstKills`
  and `difficulties` break it down per difficulty, and a Mythic first after Heroic is news.
- **Datamined names are flagged.** Barrow Deeps and Hyjal Summit bosses come from beta-client
  datamining (wowforeverbuilds.com, build 1.60.1.70532) and carry `datamined: true`. Every
  surface that shows such a name says so. When Blizzard publishes the real list, update the
  names, keep the ids where the boss is the same, and clear the flag.
- **The ledger shows first kills; the store keeps every kill.** `progress-get` derives the first
  kill per boss as the earliest `killedAt`, so recording a kill with an earlier time than the
  one on record moves the ledger entry. Later kills stay in the log for attendance and loot
  history later.
- **Game encounters match bosses through `findBoss`** (raids uses it for an addon export's kills,
  #221). Each boss has an `encounterId`, null for every boss until the Forever spike (Nov 4–6)
  reads them; then fill them in here. When both sides have an id the id decides; otherwise the
  name does, ignoring case and punctuation, so keep boss names unique across the launch raids
  (a test checks).
- **Times are UTC epoch ms.** `kill-record` refuses a time in the future or before
  `RAIDS_OPEN_AT` (`INVALID_TIME`); the website renders per viewer.
- **`guildId` on every kill**, queried through the guild-scoped indexes.
- No events yet. A `boss-killed` event for the coordinator to post in Discord is the obvious
  next step; add it to the contract and a `progressEvents` sink here, not in the coordinator.

## Command behavior

- `kill-record` answers `{ kill, first, duplicate }`: `first` is true when this kill is now the
  ledger entry. The same raid, boss, and time again changes nothing and answers the kill on
  record with `duplicate: true`, so a re-recorded export never doubles the log. Error codes:
  `RAID_NOT_FOUND` (`raidId` is a string now, so an unknown one is refused here, not by Zod),
  `BOSS_NOT_FOUND` (ids from `progress-get`), `DIFFICULTY_NOT_ALLOWED`, `INVALID_TIME`.
- `kill-list` (leader) returns every recorded kill (filtered by optional `raidId` / `bossId` /
  `difficulty`), newest first, with `raidName`, `bossName`, `difficulty`, `recordedBy`, `loot`,
  `note`, and `first` (first on its difficulty).
- `kill-remove` (officer, `destructive: true`) previews the boss, raid, time, and whether the
  ledger's first kill moves to the next-earliest remaining kill (or returns to unkilled), then
  deletes the kill on confirm. On retail, `wasFirstKill`, `nextFirstKillAt`, and kill-record's
  `first` count on the kill's own difficulty, and the reasoning names it. Error codes:
  `KILL_NOT_FOUND`.
- `progress-get` is `public` tier (#340) so signed-out visitors see the guild's progression ledger
  on the home page; it exposes only raid/boss first-kill dates and first-kill loot (never
  `recordedBy`, `recordedAt`, or `note`).
