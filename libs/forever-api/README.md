# @vintage/forever-api

A small client for Blizzard's WoW profile API, platform-free (`fetch` is injected). Built for
**WoW: Forever**; a retail guild passes `flavor: 'retail'`. Used by the armory module through
`apps/api/convex/armory.ts`.

```ts
const api = createForeverApi({ region: 'us', clientId, clientSecret });
const ref = { name: 'Judgement', surname: 'Judy' }; // a CharacterRef
await api.characterProfile(ref); // null when the armory has no such character
await api.characterEquipment(ref);
await api.characterMedia(ref);
await api.characterProfessions(ref);
await api.guildRoster('vintage');
armoryProfileUrl('us', ref); // the public armory page, not an API call

// Retail: characters and guilds live on a realm.
const retail = createForeverApi({ region: 'us', flavor: 'retail', clientId, clientSecret });
await retail.characterProfile({ name: 'Example', realm: 'area-52' });
await retail.guildRoster('example-guild', 'area-52');
armoryProfileUrl('us', { name: 'Example', realm: 'area-52' }, 'retail');
```

A `CharacterRef` has a surname (Forever: the slug is `{name}-{surname}`) or a realm (retail: the
path is `/profile/wow/character/{realm}/{name}`). `characterRefSlug(ref)` is the slug Vintage
stores: `{name}-{surname}` or `{name}-{realm}`. `namespaces(region, flavor)` gives the profile,
static and dynamic namespaces: `profile-forever-us` and so on for Forever, `profile-us` for retail.
`userCharacters` (Battle.net sign-in) keeps the deployment's characters: Forever ones by their
surname, retail ones by their realm.

## What it does

- Takes a client-credentials token from `https://oauth.battle.net/token` and keeps it until a
  minute before it expires; a 401 takes a new one, once.
- Sends the flavor's namespace (`profile-forever-{region}` on Forever, `profile-{region}` on
  retail) and the region's locale, so names are strings.
- Answers `null` for a 404. Everything else that isn't a 2xx, a dropped connection, or a body that
  doesn't parse is a `ForeverApiError` with `kind` (`http`, `auth`, `network`, `shape`) and
  `retryable` (429, 5xx, network). Messages never carry the credentials.
- Parses each body with Zod, keeping only the fields Vintage reads and making most optional, so
  a new or missing field never breaks a fetch.

## What's known about the Forever API (Nov 2026)

The retail paths follow Blizzard's documented retail API. `apps/api/scripts/armory-probe.ts`
supports both Forever (the default) and retail (`--retail`), plus an `--offline` fixture mode
that checks namespaces, realm paths, guild rosters, and retail profession tier selection without
credentials or external API calls. Live retail runs of the probe still wait on a retail guild's
Battle.net client credentials.

Blizzard hasn't documented it. These come from community probes in the first days after launch;
treat each as unverified until a live call here confirms it.

| Fact | Source |
|---|---|
| Characters have no realm; the slug is `{name}-{surname}`, lowercased; unique per region | [forum 60334](https://us.forums.blizzard.com/en/blizzard/t/wow-forever-api-what-works-so-far-plus-a-ts-client/60334) |
| Namespaces: `profile-forever-{region}`, `dynamic-forever-{region}`, `static-1.60.1_70399-forever-{region}` (plain `static-forever` 403'd early on) | [forum 59774](https://us.forums.blizzard.com/en/blizzard/t/world-of-warcraft-forever-api-namespace/59774) |
| Characters appear from level 10, after a logout; media lags by hours | forum 60334 |
| Profile has `surname` and `ruleset` instead of `realm`; `active_spec` is absent for now | forum 60334 |
| Guilds have no realm: `/data/wow/guild/{slug}/roster` in the profile namespace; members carry `surname` | forum 60334, [Pinta365/blizzard_api](https://github.com/Pinta365/blizzard_api) |
| US equipment works with client credentials; EU character endpoints 404'd for one developer on Nov 6 | [forum 60355](https://us.forums.blizzard.com/en/blizzard/t/wow-forever-eu-all-character-profile-endpoints-return-404/60355) |

When a live call disagrees, fix the schema here and note it in the table.

## Checked live (US, 2026-11-07)

`apps/api/scripts/armory-probe.ts` against a level 20 character in the guild, with the Vintage
Guild client's credentials:

| Endpoint (profile namespace) | Result |
|---|---|
| `/token` (client credentials) | ✅ |
| `/profile/wow/character/{name}-{surname}` | ✅ 200; `surname`, `ruleset`, `guild.slug`; no `realm`, no `active_spec` |
| `…/equipment` | ✅ 200; `equipped_items[]` with `slot.type`, `quality.type`, `name`, `level.value` |
| `…/character-media` | ✅ 200; assets `main-raw`, `main-sd-raw`, `avatar`, `avatar-sd` on `render.worldofwarcraft.com/forever-us/…` |
| `…/specializations` | ✅ 200; talent trees: the active group lists trees with `specialization.name` and `spent_points` |
| `…/professions` | ✅ 200 (body checked 2026-11-19, 6 characters): `primaries[]`/`secondaries[]` with `profession` and one `tiers[]` entry holding `skill_points`, `max_skill_points` (the current cap: 75, 150, 225, 300), and `known_recipes`; no top-level skill points |
| `…/statistics`, `…/status` | ✅ 200 |
| `…/encounters/raids` | ✅ 200, empty before the raids open (Dec 9) |
| `/data/wow/guild/{slug}/roster` | ✅ 200; members with `name`, `surname`, `slug`, `level`, `playable_class.id`, `rank` |
| An unknown `{name}-{surname}` | 404 on every endpoint (so is a level 2 guild member: Blizzard hides low-level characters) |
| A name with a non-ASCII letter | ✅ the lowercased slug, URL-encoded: `Krøhns Disease` → `kr%C3%B8hns-disease` (2026-11-19) |
| Public armory page | `https://worldofwarcraft.blizzard.com/en-us/forever/{region}/armory/character/{slug}` (confirmed live, 2026-11-19) |

`characterProfessionsSchema` defaults missing lists to `[]` and every skill field is optional,
so a shape change would parse as "no professions" or level 0 rather than failing. The probe's
**professions shape** check reads the raw keys and **profession levels** checks the mapped
result, so run the probe after Blizzard changes anything.

Run it again with:

- Forever (live): `BLIZZARD_CLIENT_ID=… BLIZZARD_CLIENT_SECRET=… pnpm --filter @vintage/api exec tsx scripts/armory-probe.ts <Name> <Surname> [region] [--raw]`
- Retail (live): `BLIZZARD_CLIENT_ID=… BLIZZARD_CLIENT_SECRET=… pnpm --filter @vintage/api exec tsx scripts/armory-probe.ts --retail <Name> <Realm> [region] [--raw]`
- Offline fixtures (no credentials or network calls): `pnpm --filter @vintage/api exec tsx scripts/armory-probe.ts --retail --offline` (or `--offline` for Forever)

Any develop.battle.net client works for live runs (client credentials: no sign-in, no redirect URL).
It ends with a PASS/FAIL line per check (profile, professions shape and schema, profession levels,
the roster entry from `fetchRosterEntry`, and the guild roster through `toRosterMembers` — plus
character and `static-{region}` profession tier selection in retail mode; the guild is
`BLIZZARD_GUILD_SLUG`, else the character's, and on retail the guild realm is `BLIZZARD_GUILD_REALM`,
else the guild's or character's realm) and exits 1 if any fails.
