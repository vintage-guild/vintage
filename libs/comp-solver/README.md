# @vintage/comp-solver

Pure raid-composition scoring (PLAN §3.3, §6). Given signups, a raid size, and a template,
`solveComp` returns the selected roster, the bench, and the gaps, each with a short English
reason. No I/O; the `comp-suggest` command in `modules/raids` maps its signups onto
`CompSignup` and calls it.

```ts
import { defaultTemplate, solveComp } from '@vintage/comp-solver';

const result = solveComp({ raidSize: 10, template: defaultTemplate(10), signups });
result.gaps.map((g) => g.reason); // ['need 1 healer', 'no Mark of the Wild']
```

`raidSize` is any group from 1 to 40 (`groupSizeSchema` from `@vintage/comp-solver/schemas`). `RaidSize` (10, 20, 40) and
`raidSizeSchema` stay for raids. Zod schemas live on `@vintage/comp-solver/schemas`, and lightweight
helpers without the solver live on `@vintage/comp-solver/types`, `@vintage/comp-solver/kinds`, and
`@vintage/comp-solver/parts`.

Two catalogs. `REQUIREMENTS` is what every raid template asks for (Mark of the Wild, Fortitude,
Arcane Intellect, Tremor Totem): `solveComp` seats a provider for each and reports a gap without
one. `BUFFS` is everything the quarters show (raid buffs, debuffs, resistance auras and totems,
and party auras and totems), from the research the raid team checked in game on 2026-11-30. It
includes the requirements; the rest are shown, not required. Windfury is in, Flametongue never
is (a test holds that).

Each entry has a `category` (`'buff'`, `'debuff'`, or `'utility'` for situational) and a `scope`
(`'raid'`, or `'party'` for the provider's group of five). Both are descriptive: `solveComp`
counts any requirement as met by a provider anywhere in the raid. The Tonight board reads them:
raid-scope entries on its Buffs card, party-scope ones in each group's header. So a met
`tremor-totem` requirement means a shaman is in the raid, not that every group has one.

A `slot` marks entries that compete for the same provider: a Paladin runs one aura at a time, so
every Paladin aura has `slot: 'aura'`. Surfaces read it; the Tonight board boxes a group's auras
as "1 of 3" when it has fewer Paladins than auras. (The comp-rules plan uses the same field for
Shaman totem elements.)

`spellId` names the entry's max-rank spell in `@vintage/wow-data`'s `SPELLS`, generated from
Wowhead's WoW: Forever tooltip API by `scripts/fetch-wowhead-spells.mjs`: the raid-wide cast
where there is one (Gift of the Wild, not Mark), and Forever's own version where it made one.
Surfaces use it for the in-game icon and tooltip. Adding an entry means adding its spell to that
script and running it; a test fails until the spell is there.

## Retail (second-guild plan B5)

Every helper that reads buffs, targets, or spec roles takes the deployment's `GameFlavor` and
defaults to `forever`, so Forever's output never changes. On retail:

- **Buffs** come from `@vintage/wow-data`'s `RETAIL_RAID_BUFFS`, as `RETAIL_BUFFS`
  (`buffsFor('retail')`): Arcane Intellect, Power Word: Fortitude, Battle Shout, Mark of the
  Wild, Skyfury, and Blessing of the Bronze; the debuffs Mystic Touch, Chaos Brand, and Hunter's
  Mark; and Bloodlust (shaman, mage, evoker) and a battle res (druid, death knight, warlock,
  paladin). All reach the whole raid. `RETAIL_REQUIREMENTS` (`requirementsFor('retail')`) seats
  the six buffs, Bloodlust, and the battle res; the debuffs are shown, not required. Spells are
  retail's ids, with tooltips in `RETAIL_SPELLS` (`fetch-wowhead-spells.mjs --retail`).
- **Role targets** (`retailRoleTargets(size, difficulty)`): Mythic 20 plays 2 tanks, 4 healers,
  14 dps; flex raids (10–30) 2 tanks and a healer per 5 players, at least 2 (10 → 2/2/6,
  25 → 2/5/18, 30 → 2/6/22). `raidTemplate(size, flavor, difficulty)` gives the template, or
  null for a size the flavor lacks; `defaultRoleTargets`, `targetsOf`, `eventTemplate`, and
  `compSize` read the event's `difficulty` and take the flavor.
- **Party priorities** are none (`partyPrioritiesFor('retail')`): groups are placed by role.
  `groupDraft` takes `flavor` for its default needs and catalog.
- **Roles**: `solveComp`'s `flavor` reads a signup without a role from retail's specs (a
  Survival Hunter is melee).

## Needs and party groups

A `Need` (`needs.ts`, #421 and the comp-rules plan) names ranked sources and the groups that
want it. A source is a buff in `BUFFS`, a profession, or an item; the first one a group can get
wins, since they don't stack (fire resistance: a Paladin's aura, then a Shaman's totem). `groups`
is `'raid'` (anyone seated covers everyone), `'every'` (each group with players needs its own),
or roles in order (`['tank']`; `['healer', 'ranged']` is healer groups first). Profession and
item needs are raid-wide only.

A source whose buff has raid scope in `BUFFS` (the resistance auras and totems, Strength of
Earth, Grace of Air, Windfury) reaches every group from wherever its provider sits. So one
provider covers an `'every'` need on that source, and nobody moves for it. A Paladin's Fire
Resistance Aura covers the whole raid; Tremor, a party totem, still needs a Shaman in each group.

`DEFAULT_PARTY_PRIORITIES` are the guild's defaults, in priority order: Mana Spring, Mana Tide,
Vampiric Embrace, and Dark Inspiration with the healers; Retribution (else Devotion) with the
tanks; Concentration with the healers, then ranged. Tremor, Grounding, and Blood Pact stay off
until a boss needs them. `needsFor(bossNeeds)` puts a boss's needs ahead of the defaults.

Defaults only move people between groups. A boss need with `seats: true` also seats providers:
`needRequirements` turns it into a requirement for `solveComp` (one provider per group for
`'every'` unless every source reaches the raid, else `count`), marked `fromStandby`. With
`goingOnly` and `pullStandby`, a requirement marked `fromStandby` that nobody going covers
seats someone who picked Standby, never one a leader benched (`benchedByLeader`). Standing raid
buffs never pull.

`groupDraft` places in passes:

1. Leader-set groups stay, even past `groupSize` (`overSize`).
2. Everyone else by role: tanks from Group 1, melee next, healers together from the first group
   with no tank, melee, or leader pick, ranged in the seats left. That healer start holds for
   the rest of the draft.
3. For the first need, in priority order, that a wanting group lacks, a provider moves in: one
   covering nothing first, else one whose own cover matters less. Leader picks never move. A
   group at `groupSize` takes no one. Everyone else is seated again around the moves, and it
   repeats until nothing changes. Role groups are ordered by how many of that role they hold,
   so a lone spilled healer's group comes last.
4. `coverage` lists every need per group (or raid-wide): who covers it with which source, or
   that it's missing. A member covers their own group, or every group with a raid-scope buff
   (`raidWide`), and fills each slot once (one aura per Paladin). Shaman totem elements have no
   slot yet.

`libs/comp-solver/src/scenarios.test.ts` holds the cases checked against layouts a raid leader
would build: a full 40 on defaults, a Protection Paladin covering the tanks, one and two Paladins,
Tremor in every group, fire resistance from one Paladin or Shaman, a tank-only need, Standby
pulls, an Engineer, fire resistance gear, leader picks, an overfilled group, and a 10 with scarce
providers.

## Event kinds

`kinds.ts` holds the rules for raids, dungeons, battlegrounds, and other events (#151), shared by
the raids commands, the coordinator card, and the site's forms:

| Kind | Sizes | Default targets | Buffs count |
|---|---|---|---|
| `raid` | 10, 20, 40 (retail: 10–30, Mythic 20) | `raidTemplate(size, flavor, difficulty)` | yes |
| `dungeon`, `mythic-plus` | 5 | 1 tank, 1 healer, 3 dps | no |
| `battleground` | 10, 15, 40 | no tank; 2, 3 or 8 healers; the rest dps | no |
| `other` | 1–40, or none (open: no cap, no queue) | none (anyone fills any slot) | no |

`sizeFits(kind, size, flavor)`, `defaultRoleTargets(kind, size, flavor, difficulty)`,
`compSize(event, going, flavor)` (an open event solves with everyone going), and
`eventTemplate(event, flavor)` (the template to solve with: the event's targets or the kind's,
the flavor's raid buffs only for raids).

## How it picks

Signups are ranked by status (accepted, late, tentative, bench), then `priority` (higher
first), then `signedUpAt` (earlier first), then name, then id. Declined signups and specs that
don't belong to the class go to `excluded`. Then, best-ranked first:

1. **Requirements**, in template order: a provider (e.g. a druid for Mark of the Wild) is picked
   only while their role is under target, so a requirement never overfills a role. Otherwise
   it stays a gap.
2. **Role targets**: tank, healer, dps (melee + ranged) up to their targets.
3. **Open slots** up to the raid size, from whoever's left. Only here can a role go over target,
   which means nobody signed up for the roles still short.

Everyone else is benched, best-ranked first. Gaps are role shortfalls, unmet requirements, and
open slots the role gaps don't already explain.

## Guarantees (property-tested)

- Never more than the raid size; requirement and role picks never exceed a role target.
- A role goes over target only when no benched signup could fill a short role.
- Selected + bench = eligible signups, each exactly once.
- The same signups in any order give the same result.

`solveComp` throws a `RangeError` when role targets exceed the raid size or signup ids repeat;
parse with `compInputSchema` first to get those as input errors.
