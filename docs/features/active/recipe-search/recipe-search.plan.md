# Recipe search

## Why

Officers and members ask in Discord who can craft a potion, a bag, or an enchant. Blizzard's
armory already lists every recipe each character knows (`/professions` → `tiers[].known_recipes`),
and the guild roster sync already fetches that endpoint.

## How it works

- `libs/forever-api` keeps `known_recipes` (id and name) on each profession tier.
- The roster sync stores each character's recipes in `rosterRecipes`, one row per roster entry.
  The roster listing reads `rosterEntries`. A failed `/professions` request keeps the stored
  recipes.
- `armory-recipe-search` (public) matches recipe names by substring, optionally in one profession,
  and answers each recipe with everyone who knows it and their skill, best first, or none. At
  most 50.
- **The recipe catalog** (2026-11-20): every recipe each crafting profession has, from Blizzard's
  game data (`static-forever-{region}`: `/data/wow/profession/index`, `/profession/{id}`,
  `/profession/{id}/skill-tier/{tierId}`), in `professionCatalog`, one row per profession, synced
  daily. Recipe ids match a character's known recipes. Fishing, Herbalism, and Skinning were
  skipped at first because Blizzard lists their skill ranks as recipes. They came back
  2026-11-20 once those ranks were filtered out: Forever gives each a few crafts.
  `armory-profession-list` and `armory-profession-get` read it with the roster's knowledge, and
  the search covers it, so recipes nobody knows show as "No one yet".
- `/professions` on the website, linked from the header next to Roster: a card per crafting
  profession (crafters, recipes known of the catalog, the best three) and the recipe search.
  `/professions/<name>`: every recipe in Blizzard's categories with who knows it, a name filter,
  and an All recipes / Known in the guild toggle.
- **Recipe details** (2026-11-20): the same daily sync fetches `/data/wow/recipe/{id}` (the
  crafted item and reagents) and `/data/wow/item/{id}` (the item's display strings) for catalog
  recipes that have none yet, up to 2,500 a run, into `recipeDetails`. The first run took about 2
  minutes for 2,484 recipes. `armory-recipe-get` answers one for the website's tooltip, and every
  recipe list carries the item's quality, which colors the recipe's name.
- **Icons and effects** (2026-12-31): the sync also keeps each recipe's icon, item level, and a
  one-line summary of what it does or makes. Enchants and tinkers make no item, so theirs come from
  the recipe's `description` and `/data/wow/media/recipe/{id}`. The website draws them like the loot
  pages do (`apps/web/src/gear/item-view.ts`). Until a recipe syncs it shows its profession's icon.
- **Where a recipe is learned** isn't in Blizzard's API (trainer, vendor, drop). Each recipe name
  links to its crafted item on Wowhead's Forever section (`wowhead.com/forever/item=<id>`; the
  ids match), or a Wowhead search when the item isn't synced. We link rather than scrape.
- **A character's crafting**: `armory-character-recipes` answers, per crafting profession, what a
  roster character knows and which catalog recipes it's missing. The website's
  `/professions/character/<slug>`, reached from the Character search on `/professions`.
- **Discord recipe finder (`/<slash> recipe-finder`, #491)**: `armory-recipe-find` (member tier,
  read-only) and `apps/api/src/discord-recipes.ts` let guild members choose a profession from the
  deployment's flavor dropdown (12 professions on Forever, 14 on retail) and enter one or more
  comma-separated recipe names in one autocomplete-enabled `recipes` field.
  - Autocomplete (`suggestRecipes`) is scoped to the selected profession and guild, completes the
    current comma-delimited segment with canonical names, preserves prior selections in
    `choice.value`, omits already-selected recipes, escapes commas inside recipe names as `\,`,
    caps at Discord's 25 choices, and omits any candidate whose combined value would exceed
    Discord's 100-character choice limit rather than truncating mid-recipe.
  - Submissions accept up to 10 distinct recipes (`RECIPE_FINDER_MAX_RECIPES`) and 400 characters
    (`RECIPE_FINDER_MAX_INPUT_LENGTH`), normalize whitespace, deduplicate repeated recipes and
    multi-alt makers, validate against the guild's stored catalog and known roster recipes, and
    post a public channel reply grouped by recipe with member mentions (`allowed_mentions` scoped
    strictly to verified maker Discord IDs), requester attribution, explicit no-maker/unknown
    handling, and an inline usage hint within Discord's 2,000-character limit.
  - Built and tested offline with fixtures; live Discord slash-command registration and channel
    posting remain out of scope until deployment.

Checked live 2026-11-19: 113 characters synced with recipes; "sharpening" found 5 Blacksmithing
recipes, "bandage" 10 First Aid recipes. Forever has recipes Classic doesn't (healing potions under
First Aid, "Discolored Healing Potion"). Catalog checked live 2026-11-20: 9 crafting professions
recorded; Blacksmithing 507 recipes in 33 categories (115 known in the guild), Leatherworking 592,
Tailoring 471.

## Next: raid kills

Each character's `/encounters/raids` answers boss kills once the raids open (Dec 9). Use it to
record guild progression automatically, in place of entering kills by hand on the Progress tab.
