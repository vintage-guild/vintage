# armory module

Registered characters linked to their WoW: Forever armory entries: what Blizzard's profile API
says about each (level, class, guild, item level, gear, portrait), refreshed in the background
([feature doc](../../docs/features/active/armory/armory.plan.md)). Maturity: **labs**:
Blizzard hasn't documented the Forever API, so its shapes may change under us.

## Shape

| Path | Holds |
|---|---|
| `src/contract.ts` | `ArmoryLink`, `ArmoryEntry` (a link with its owner now), `ArmoryProfile`, `ArmoryItem`, `ArmoryFetchResult`, `RosterEntry`, `RosterMember`, `RosterFetchResult`, the timing constants. The only import other modules may use |
| `src/domain/fetch.ts` | `fetchArmory`: one character's profile, equipment, and media through `@vintage/forever-api`, mapped to a result; never throws |
| `src/domain/roster.ts` | `fetchRosterEntry`: one guild-roster character's class, race, spec, professions, known recipes, portrait, and armory page; never throws |
| `src/store.ts` | `ArmoryStore` and `RosterStore` ports, `ArmoryCharacters` and `ArmoryMembers` (identity's characters and members, adapted by apps/api), `ArmoryEffects` (the fetch) and `RosterEffects` (the roster sync), both scheduled by apps/api, `command` |
| `src/commands/` | `armory-link`, `armory-unlink` (destructive), `armory-refresh`, `armory-get`, `armory-list`, `armory-guild-roster`, `roster-rank-audit` (officer, read-only), `armory-recipe-search`, `armory-recipe-find` (member, read-only), `armory-profession-list`, `armory-profession-get`, `armory-recipe-get`, `armory-character-recipes`, `armory-battlenet-connect-start`, `armory-battlenet-get`, `armory-battlenet-add`, `armory-battlenet-claim`, `armory-battlenet-disconnect` (destructive), `armory-battlenet-release` (officer, destructive), `armory-battlenet-holder-get` (officer, read-only); system only: `armory-sweep`, `armory-record`, `armory-guild-roster-sync`, `armory-guild-roster-record`, `armory-catalog-sync`, `armory-catalog-record`, `armory-recipe-detail-record`, `armory-battlenet-hold`, `armory-battlenet-record` |
| `src/testing.ts` | Memory stores and deps; deps record the fetches and roster syncs asked for |
| `src/domain/catalog.ts`, `src/domain/recipe.ts`, `src/domain/recipe-finder.ts` | `fetchCatalog` (one profession's categories and recipes); `fetchRecipeDetail` (a recipe and its crafted item, as icon, one-line summary, tooltip lines and reagents; throws when a request fails); `findRecipeMakers` & `suggestRecipes` (profession-filtered multi-recipe lookup, comma escaping, and 100-char autocomplete) |
| `convex/` | The `armory` Convex component: the `links`, `rosterEntries`, `rosterRecipes`, `professionCatalog`, `recipeDetails`, `battleNetLinks`, `battleNetPending`, and `battleNetRefusals` tables |

## Rules

- **A character is `{first}-{surname}`.** Forever has no realms; Blizzard finds a character by
  its slug, lowercased (`characterSlug` in forever-api). Identity's names are "First" or
  "First Last" (`armoryName`): a registered last name is the surname, otherwise the member gives
  one. One slug links to at most one registered character per guild.
- **On retail a character is `{name}-{realm}`** (second-guild B2/B3). `deps.gameFlavor` is
  `retail` and `deps.guildRealm` is the guild's home realm slug (`BLIZZARD_GUILD_REALM`, read by
  apps/api; modules never read env). Rows store `surname: ''` plus `realm` (a realm slug,
  `area-52`); the slug is `characterRefSlug` in forever-api. A registered character's realm is
  identity's `realm`, else the guild's (`registeredSlug` in `src/domain/names.ts`), and labels
  read "Name-Realm" (`characterLabel`). Forever rows have no `realm` and never get one: every
  realm field is optional, and a missing realm means Forever, so no backfill is needed. On retail,
  `toProfile` records the profile's reported `realm` (falling back to the link's realm when
  omitted), `armory-record` updates a retail link's `realm` and `slug` to match when no other
  link holds that slug, and `fetchRosterEntry`'s `profileUrl` follows the profile's realm.
- **Retail professions keep the current expansion only.** Retail lists one skill tier per
  expansion; `currentTiers` / `currentProfessionTiers` keep the highest tier id (the newest).
  Forever keeps every tier. The newest-id rule hasn't been checked live.
- **A link is a claim, not proof.** Anyone can link any armory character whose name matches a
  character they registered. Never use a link for permissions or ownership decisions; `verified`
  (below) is how ownership gets confirmed, from Battle.net sign-in.
- **Commands never call Blizzard.** They save the link and ask `ArmoryEffects.fetch`; apps/api's
  `armory:refresh` action fetches and records each result through `armory-record` (system only).
  A result for a slug the link no longer has is dropped, so a surname change mid-fetch is safe.
- **Keep the last successful answer for each request.** `found` updates the profile. A failed
  gear, portrait, or spec request omits its field and preserves the saved value. A successful
  empty answer clears it. A spec reported by the profile takes precedence over talent trees.
  `not-found` and `error` only set the status and `checkedAt`, keeping the last good data
  (Blizzard 404s new characters until level 10 and a logout, and EU 404s were seen at launch).
- **The sweep paces Blizzard.** Hourly, up to `ARMORY_SWEEP_BATCH` (25) links whose last check is
  older than `ARMORY_STALE_MS` (12 h), never-checked first. A link asked for in the last
  `ARMORY_REFRESH_COOLDOWN_MS` (10 min) is in flight and skipped; members get the same cooldown
  on `armory-refresh`. The sweep also deletes links whose character was removed.
- **The slug is fixed at link time.** Renaming the registered character (`character-update`)
  keeps the old `name` and slug here; link again to follow the rename.
- **Owners come from identity at read time** (`ArmoryEntry.memberId`), so a character moved to
  another member by roster reconciliation follows without a write here.
- **Only `https:` portraits** are stored; the record command refuses anything else.
- **`guildId` on every link**, queried through the guild-scoped indexes.

## Command behavior

- `armory-link` answers the link (pending). The same surname again changes nothing; a new one
  resets the link and fetches again, unless the link was asked for within the refresh cooldown:
  then it saves the surname and leaves the fetch to the sweep, so switching surnames can't get
  around the cooldown. Unlinking and linking again still fetches at once; the confirm step is
  what slows that down. The cooldown is per character, so a member's budget grows with their
  characters. Errors: `CHARACTER_NOT_FOUND` (not yours, or no such id),
  `ARMORY_ALREADY_LINKED` (another character has that slug), `ARMORY_SURNAME_NEEDED` (no
  registered last name and none given), `ARMORY_SURNAME_MISMATCH` (one given that differs from
  the registered last name), `VALIDATION_ERROR` (a surname that isn't 1–12 letters). A `realm`
  on Forever is `ARMORY_REALM_NOT_USED`. On retail `realm` defaults to the character's, else the
  guild's: `ARMORY_SURNAME_NOT_USED` (a surname given), `ARMORY_REALM_MISMATCH` (one that differs
  from the registered realm), `ARMORY_REALM_NEEDED` (no realm anywhere).
- `armory-get` answers `{ link }`, null when unlinked; another member's character needs recruit
  and is otherwise answered `CHARACTER_NOT_FOUND`. `armory-list` is yours by default; another
  member's or `allGuild` needs recruit (as `character-list`).
- `armory-refresh` errors `ARMORY_REFRESH_TOO_SOON` (retryable, with the wait) and
  `ARMORY_NOT_LINKED`.
- `classMismatch` is true when the armory's class differs from the registered one: usually the
  wrong surname.

## Battle.net sign-in

Confirms which Forever characters a member actually owns, instead of the member just claiming a
surname ([feature doc](../../docs/features/active/armory/armory.plan.md)).

- **One sign-in per member, replaced outright.** Blizzard gives no refresh token, so a later
  sign-in overwrites the whole character list rather than merging it.
- **The member who started a sign-in finishes it (#454).** The OAuth callback can't see who's
  signed in to the site (the session is a bearer token in the site's storage, not a cookie on
  the API's domain), so it never records a sign-in. It holds what it found
  (`armory-battlenet-hold`, system only) under a random, single-use claim id for
  `BNET_CLAIM_TTL_MS` (10 min) and redirects to `/characters?bnet=<claimId>`; the signed-in page
  calls `armory-battlenet-claim`, which saves it only when the caller started it. Anyone else's
  claim throws it away (`ARMORY_BNET_CLAIM_NOT_YOURS`): a connect link someone sends you can't
  put your characters on their sign-in. `armory-battlenet-record` (system only) still writes
  directly, for seeding and repair.
- **One Battle.net account per member.** Saving a sign-in whose account is already another
  member's is refused (`ARMORY_BNET_ACCOUNT_TAKEN`, without naming them), never moved: a shared
  or second account can't verify two people. An officer frees it with
  `armory-battlenet-release` (destructive); the member's characters stay linked, just unverified.
- **Officers can find who holds a refused account (#461).** A refused `armory-battlenet-claim`
  keeps the account id on the claimant (`battleNetRefusals`: account id and times only, never the
  characters or the holder) for `BNET_REFUSAL_TTL_MS` (72 h); a later refusal replaces it and a
  saved sign-in forgets it. `armory-battlenet-holder-get { memberId }` (officer, read-only)
  answers `{ refusal: { memberId, refusedAt, expiresAt, holderMemberIds } }` or `{ refusal: null }`:
  the holder is read at lookup time (empty once released), and the account id is never answered.
  It moves nothing: freeing the account is still `armory-battlenet-release`'s preview and confirm.
  Expiry is enforced three ways: reads ignore an expired row, each refusal drops the guild's
  expired rows, and the component purges each row on schedule at its expiry.
  `armory-battlenet-record` (system) keeps no refusal.
- **No command talks to Blizzard.** `armory-battlenet-connect-start` only returns the auth port's
  URL. The OAuth exchange and `/profile/user/wow` read happen in `apps/api`'s callback
  (`convex/battlenet.ts`), which then holds what it found for the claim.
- **`verified` is computed at read time**, the same principle as `ArmoryEntry.memberId`:
  `armory-get` / `armory-list` check the link's slug against the caller's `BattleNetLink`, so
  connecting or disconnecting Battle.net needs no backfill of stored links.
- **Class and spec are read at sign-in, not at add.** The callback runs `readBattleNetDetails`
  (profile and talents, app credentials, never throws) and records `className` / `activeSpec` on
  each confirmed character, so `armory-battlenet-add` stays a plain mutation. It reads at most
  `MAX_DETAIL_READS` (20) characters, and a sign-in within `BNET_DETAILS_FRESH_MS` (10 min) of
  the last reuses its reads: repeated round trips can't spend the guild's shared Blizzard quota.
- **Adding goes through identity's own `character-add`.** `armory-battlenet-add` calls the
  optional `armoryCharacterAdd` port, which apps/api wires to the registry as the caller (like
  raids' `kill-record`), so identity's checks hold; armory never writes identity's tables. A
  first-name-only, unlinked character with the same first name is linked instead of adding a
  duplicate. The class is Blizzard's or nothing: the command takes none, and one Blizzard gave
  no class for (under about level 10, when the armory doesn't list it yet, or a sign-in from
  before classes were read) is refused with `ARMORY_BNET_CLASS_UNKNOWN`. Adding by hand
  (`character-add`) still takes a class.
- **The talents' spec is only a seed for the raid spec.** It's what `armory-battlenet-get` offers
  as `suggestedSpec` and what adding uses when no `spec` is given; after that the registered
  spec is the member's, and armory fetches never change it (`activeSpec` stays display only).
- `armory-battlenet-get` answers `{ link }`, null until the member connects. Each confirmed
  character carries the server's match: `characterId` (registered, by armory link slug or full
  registered name), `linkTo`, `suggestedClass`, and `suggestedSpec`; surfaces don't match
  themselves.
  `armory-battlenet-disconnect` is destructive (preview, then confirm) and only forgets the
  sign-in: the member's links and registered characters are untouched, they just stop verifying.
  Errors: `ARMORY_BNET_NO_MEMBER`, `ARMORY_BNET_NOT_CONFIGURED` (no Blizzard client set up),
  `ARMORY_BNET_NOT_LINKED`; claiming: `ARMORY_BNET_CLAIM_EXPIRED` (expired, used, or no such
  id), `ARMORY_BNET_CLAIM_NOT_YOURS`, `ARMORY_BNET_ACCOUNT_TAKEN`; adding:
  `ARMORY_BNET_NOT_CONFIRMED`, `ARMORY_BNET_DETAILS_NEEDED`, `ARMORY_BNET_CLASS_UNKNOWN`,
  `ARMORY_ALREADY_LINKED`, `ARMORY_BNET_ADD_UNAVAILABLE`, and
  identity's own `character-add` errors passed through.

## Guild roster

Every character in the Forever guild's in-game roster, independent of links
([feature doc](../../docs/features/active/guild-roster/guild-roster.plan.md)).

- **Blizzard's roster is the membership.** Every 30 minutes apps/api's `armory:rosterSync` reads
  `guildRoster(BLIZZARD_GUILD_SLUG)` (default `vintage`; retail adds `BLIZZARD_GUILD_REALM` and
  errors without it) and hands the full member list to
  `armory-guild-roster-record`, which inserts new characters as `pending`, updates level and
  rank, and deletes characters no longer in the guild with their recipes. Rows match by
  Blizzard's character id (`blizzardId`) only: a rename keeps its row (its armory link is
  cleared and it's re-enriched next sync), and a newcomer on a freed slug gets a new row. A
  repeated id or slug in Blizzard's list is ignored (the first wins). An empty member
  list is refused (`ARMORY_ROSTER_EMPTY`) while the table has rows: that's Blizzard failing, not
  the guild emptying.
- **Enrichment is paced.** Each sync also enriches up to `ROSTER_SYNC_BATCH` (60) characters,
  4 at a time, whose last check is older than `ROSTER_STALE_MS` (24 h), never-checked first.
  `found` replaces class, race, spec, professions, known recipes, portrait, and armory link;
  `error` keeps them.
  A request that failed (a 429 or 5xx on `/professions`, say) leaves its fields out of `found`,
  and the record keeps the stored ones rather than blanking them for a day.
- **One bad answer never stalls the sync.** The record checks each enrichment on its own; one
  that doesn't fit the bounds is stored as that character's `error`, and the rest of the batch
  and the membership changes still land. The sync action splits the enrichments over several
  record calls under `ROSTER_RECORD_BYTES` (`chunkBySize`), each with the full member list, so a
  batch heavy with recipes can't outgrow Convex's argument limit.
- **Recipes live in their own table** (`rosterRecipes`, one row per entry, keyed by entry id),
  so the roster listing and staleness check read only roster entries. Recipe search reads the
  recipes for the guild and uses the roster entries to look up the crafters.
- **`guildRank` is Blizzard's index** (0 = Guild Master); the API has no rank names, so the
  website names them (`RANK_NAMES` in apps/web's roster page).
- `armory-guild-roster` is public (Blizzard's armory is) and answers entries sorted by rank, then
  name, each with `preferredRole` and `alsoRoles` (from the matched registered character,
  else officer-assigned on the roster entry, else null and `[]`), plus `memberId` and `characterId`
  (the member/character who linked it, else the registered character matching its full
  "First Last" name, else null; below recruit both are always null: who plays what is the
  guild's to know, like `member-list`).
- `armory-guild-roster-role-set` (officer) sets or clears `preferredRole` and `alsoRoles`
  directly on an unlinked roster entry (preserved across Blizzard syncs; clearing `preferredRole`
  also clears `alsoRoles`; an omitted `alsoRoles` keeps the list without the new main role).
  `alsoRoles` takes only roles the entry's class can play (`INVALID_ROLE` otherwise), and any
  role while the class is unknown (not yet enriched). Rows set before it carry the legacy
  `secondaryRole`, read as `alsoRoles` until next set. Linked characters keep their roles in
  `identity` (`character-update`).
- `armory-recipe-search` is public too: recipes whose name contains the query (2+ letters, any
  case), optionally in one profession, from the catalog (below) plus any the roster knows that the
  catalog lacks, each with every roster character who knows it and their skill, best first, or
  none. At most `RECIPE_SEARCH_LIMIT` (50) recipes, with `truncated` when more matched. It scans
  `rosterRecipes` and the catalog, fine at guild size.
- `armory-recipe-find` (member, read-only, #491) backs Discord's `/vintage recipe-finder`: takes a
  supported profession and a comma-separated `recipes` string (up to `RECIPE_FINDER_MAX_RECIPES`
  = 10 distinct recipes and `RECIPE_FINDER_MAX_INPUT_LENGTH` = 400 characters), normalizes
  whitespace, deduplicates repeated recipes, escapes literal commas in recipe names as `\,` (and
  coalesces unescaped comma names against the catalog), validates against the guild's catalog and
  known recipes, and groups makers under each recipe with Discord member attribution (deduplicated
  across a member's alts; departed members are not mentioned). Autocomplete (`suggestRecipes`)
  preserves prior selections in `choice.value`, omits already-selected recipes, and skips
  candidates whose combined value would exceed Discord's 100-character choice limit rather than
  truncating mid-recipe. Errors: `PROFESSION_NOT_FOUND`, `NO_RECIPES`, `TOO_MANY_RECIPES`.

## Recipe catalog

Every recipe each crafting profession has, from Blizzard's game data (the static namespace:
`static-forever-{region}`, or `static-{region}` on retail),
so the website can show recipes nobody in the guild knows
([feature doc](../../docs/features/active/recipe-search/recipe-search.plan.md)).

- **One row per profession** in `professionCatalog`: Blizzard's categories and their recipes (id
  and name; ids match a character's known recipes). Daily, apps/api's `armory:catalogSync` reads
  the profession index, each profession's skill tiers, and each tier's categories, and records
  one profession per `armory-catalog-record` call, replacing the row. A profession that fails
  keeps its last catalog. The "SEASON OF DISCOVERY"
  category is left out: those recipes aren't in Forever. Only "Test Profession" is skipped: Forever gives Fishing, Herbalism,
  and Skinning a few crafts each (Fish Bowl, Incense Candle, Camp Chair).
- **Skill ranks aren't recipes.** Blizzard lists a profession's skill among a character's known
  recipes, once per rank ("Fishing", "Mining"). `isSkillRank` (contract) drops any recipe named
  after its profession, in the catalog fetch and wherever known recipes are read
  (`knownRecipes`, `armory-character-recipes`), so the stored rows keep them and no list shows
  them.
- `armory-profession-list` (public): each profession's catalog size (null before the
  first sync), how many of those someone knows, how many roster characters level 10 and up have
  it, and the best three by skill.
- `armory-profession-get` (public): one profession's catalog in its categories, each recipe with
  everyone who knows it, best first, or none; recipes the roster knows that the catalog lacks go
  under "Other". Takes the name in any case, with spaces or hyphens (`first-aid`). Errors:
  `PROFESSION_NOT_FOUND`. Each recipe carries `itemId`, the item it makes, which the website
  links to Wowhead, the item's `quality`, which colors the name, its `iconUrl`, and a one-line
  `summary` of what it does or makes. All are null until the recipe's details sync. The search and `armory-character-recipes` carry them too.
- **Order.** Each category, the search, and a character's lists go by item level, then rarity, then
  name (`src/domain/recipe-order.ts`). Blizzard gives no skill requirement, and an enchant has no
  item level, so it goes by its best enchanting material. Unknown levels come last.
- **Recipe details** (`recipeDetails`, one row per recipe): after the catalog, the sync fetches
  each recipe without details (Blizzard's recipe, then its crafted item and icon), up to
  `RECIPE_DETAIL_SYNC_LIMIT` (2,500) a run, 6 at a time and at least 250 ms apart (Blizzard allows
  100 requests a second), and records them in batches of `RECIPE_DETAIL_BATCH` (50) through
  `armory-recipe-detail-record`. Details aren't refetched, except once for a row from before
  2026-12-31, which has no `iconUrl`. An enchant or a tinker makes no item, so its lines and
  `summary` are the recipe's own `description` and its icon the recipe's; a recipe that fails
  twice is tried again the next day. `toRecipeDetail` trims to the record's bounds, and the record
  checks each detail on its own, answering `refused` (recipe id and the first issue) for any that
  don't fit, so one odd item never costs its batch.
- Blizzard has no source for a recipe (trainer, vendor, drop); the website links to Wowhead.
- `armory-recipe-get` (public): one recipe's `detail` (the item's name, quality, quantity,
  Blizzard's tooltip lines, the reagents), null until synced.
- `armory-character-recipes` (public): one roster character by slug, any case, with each
  crafting profession it has, its skill, the recipes it knows, and the catalog's recipes it
  doesn't, by name. Errors: `CHARACTER_NOT_FOUND`.
