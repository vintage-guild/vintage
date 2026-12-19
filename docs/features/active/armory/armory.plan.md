# Armory

Status: first slice built and tested (`libs/forever-api`, `modules/armory`, the fetch action and
cron in `apps/api`), and J49 run live on the local backend against Blizzard US
([run](../../../jtbd/runs/2026-11-07.md)). Production has the `BLIZZARD_*` credentials (checked
2026-12-05); an armory fetch there is not yet checked live.
The website's characters page is Battle.net first: "Add your characters" (Battle.net sign-in and
one-click add) comes first, then one card per character with the portrait, level, race, class,
spec, guild, item level, and gear, Find / Refresh / Unlink, a Verified or Unverified badge, and
the character's raid setup (main, raid spec, roles, Edit details, Remove); "Add one by hand" is
a folded fallback (built and tested in happy-dom and the dev fixtures; not checked in a visible
browser). No Discord surface yet.

Battle.net sign-in (verifying a link, not just claiming it) is also built and tested: the "Add
your characters" section at the top of the characters page, the OAuth round trip through `apps/api`, and the
`Verified` badge on a matching armory card. Deployed and checked live on vintageguild.gg
(2026-12-05, [#423](https://github.com/vintage-guild/vintage/issues/423)): a sign-in confirmed 6
characters and listed the 4 not registered yet. After #460 and #462, a sign-in through the claim
flow confirmed the same 6, with only the two under level 10 left, each marked "Add at level 10".

## Why

The WoW: Forever armory went live with launch (Nov 4, 2026), and Blizzard's profile API answers
for Forever characters under `profile-forever-{region}`, undocumented. Vintage can read what
members otherwise type by hand, and keep it current: level, item level, gear, portrait. PLAN.md
listed "Battle.net / Armory sync if Blizzard exposes Forever profile data" under Later.

## Job

[J49](../../../jtbd/armory.md): a member links a registered character by giving its surname, and
the guild sees its level, item level, and gear.

## How it works

1. `armory-link { characterId, surname }` saves a link (`{name}-{surname}` lowercased: Forever
   has no realms) and schedules `armory:refresh`.
2. The action asks Blizzard for the profile, equipment, and media (`@vintage/forever-api`, client
   credentials), maps them (`fetchArmory`), and records the result through the system-only
   `armory-record`. Gear and media failing don't stop the profile.
3. An hourly cron runs `armory-sweep`: up to 25 links not checked in 12 hours, never-checked
   first; it drops links whose character was removed.
4. `armory-get` / `armory-list` read it back with the character's current owner from identity,
   and whether Battle.net has confirmed it (`verified`, read-time against `BattleNetLink`).
5. `armory-battlenet-connect-start` hands back Battle.net's own sign-in link (`wow.profile`
   scope, a signed, 10-minute `state`). The member leaves the site, signs in at Blizzard, and
   Blizzard redirects to `apps/api`'s `/armory/battlenet/callback`, which exchanges the code,
   reads `/profile/user/wow`, and holds every Forever character on the account under a random,
   single-use claim id (`armory-battlenet-hold`, 10 minutes). It redirects to
   `/characters?bnet=<claimId>`, and the signed-in page claims it (`armory-battlenet-claim`),
   which saves it only for the member who started the sign-in (#454). One Battle.net account
   verifies one member: an account already on another member is refused until an officer
   releases it (`armory-battlenet-release`). The refusal keeps the account id on the claimant for
   72 hours, so an officer can find who holds it (`armory-battlenet-holder-get`, read-only, #461).
   One sign-in per member; a later one replaces it outright (Blizzard gives no refresh token, so a
   new alt only shows up once the member signs in again).
   The callback also reads each character's class and talent spec (`readBattleNetDetails`).
6. `armory-battlenet-get` answers each confirmed character matched server-side: registered
   (`characterId`), a first-name-only character to link (`linkTo`), or neither, with the class
   and spec to suggest. On the characters page, "Not registered yet" shows Link or Add per
   character; `armory-battlenet-add` links, or registers through identity's `character-add` and
   links, in one step ([J86](../../../jtbd/armory.md)). The talents' spec only seeds the raid
   spec: Add shows it picked, with a hint to change it, and nothing updates it after. Add never
   asks for the class: a character Blizzard gave none for (under about level 10, or a sign-in
   from before classes were read) shows why instead, and "Sign in again" re-reads the account.

Config (Convex env): `BLIZZARD_CLIENT_ID`, `BLIZZARD_CLIENT_SECRET`, `BLIZZARD_REGION` (default
`us`). Without credentials, links save and each fetch records an error saying so. Battle.net
sign-in additionally needs `VINTAGE_BNET_STATE_SECRET` and the callback registered as the
client's redirect URI; without it, connecting answers that sign-in isn't configured yet.

## Not in this slice (follow-ups)

- **Production:** confirm an armory fetch works live (`BLIZZARD_CLIENT_ID` and
  `BLIZZARD_CLIENT_SECRET` are set, and Battle.net sign-in's token exchange works with them;
  `BLIZZARD_REGION` defaults to `us`). Names with accents work: the lowercased slug, URL-encoded
  (checked live 2026-11-19).
- **Website:** item level on rosters and the raid roster. Discord: an `/vintage character armory`
  view.
- **Surname in identity:** the reconcile branch's live check covers first/last names from the
  game client; once identity stores a surname, `armory-link` can default to it.
- **Require Verified where it matters:** once most members have connected, officers could ask
  for verified characters for loot or the roster (a product decision; see #454 first).
- **Guild roster from the API** (`guildRoster`, already in the client): compare with the addon's
  export in reconciliation.
- **Raid encounters** (`/encounters/raids`) to cross-check the progress ledger, and **item
  media** for loot icons, once confirmed live.

## Decisions

| Date | Decision |
|---|---|
| 2026-11-07 | Armory is its own labs module that reads identity's characters through a port; identity is unchanged. |
| 2026-11-07 | Our own small client with Zod-checked responses, not `@pinta365/blizzard_api`: the API is undocumented and moving, and we need four endpoints. |
| 2026-11-07 | A link is a member's claim, not proof of ownership; ownership waits for Battle.net sign-in. |
| 2026-11-07 | Found replaces the stored profile; not-found and errors keep the last good one. |
| 2026-11-07 | The characters page polls `armory-list` every 3 s (10 times) after a change instead of a reactive read, since the fetch lands after the command; portraits load from `render.worldofwarcraft.com`, added to the site's CSP `img-src`. |
| 2026-11-07 | The guild plays on US; the active spec comes from `/specializations` (the tree with the most points), since Forever's profile has none. |
| 2026-11-30 | Battle.net sign-in's OAuth `state` is its own signed ticket (`VINTAGE_BNET_STATE_SECRET`), not guild-kit's confirm-token secret: different purpose (OAuth CSRF across a redirect to Blizzard, not confirming a destructive command), so a change to one never widens the other. |
| 2026-12-05 | Adding from Battle.net registers through identity's own `character-add`, run as the member through a port apps/api wires to the registry (like raids → `kill-record`), so identity keeps its checks and armory never writes its tables. |
| 2026-12-05 | Class and talent spec are read in the OAuth callback and stored on the sign-in, not at add time, so `armory-battlenet-add` stays a mutation with no Blizzard call. |
| 2026-12-05 | Adding by hand stays, folded under "Add one by hand", rather than going away: members who won't connect Battle.net, a Blizzard outage, and a new alt before signing in again still need it. Hand-added characters show Unverified until a sign-in confirms them. |
| 2026-12-05 | Adding from Battle.net takes no class from the member: Blizzard's or nothing. A character Blizzard can't say the class of (its armory starts at about level 10) waits, or is added by hand; a raid guild doesn't need level 1s added from Battle.net. |
| 2026-12-05 | The OAuth callback holds a sign-in for the member who started it to claim from the signed-in site, instead of recording it (#454): OAuth wants `state` bound to the user's session (RFC 6749 §10.12), and the site's session is a bearer token the callback can't see. Claims are single-use and expire in 10 minutes; one Battle.net account verifies one member, refused rather than moved when taken. |
| 2026-12-16 | Officers find who holds a refused Battle.net account with a read-only lookup (`armory-battlenet-holder-get`, #461), not by moving it: the claimant's refusal keeps only the account id, for 72 hours, then it's deleted; the lookup names only the holder's member id, read at lookup time. Moving an account stays `armory-battlenet-release` with its preview and confirm; nothing transfers automatically. |
| 2026-12-05 | The talents' spec only seeds the registered (raid) spec; members often play an off-spec outside raids, so armory fetches never change it. |
| 2026-11-30 | `verified` is computed at read time against `BattleNetLink`, not stored on `ArmoryLink`, matching "owners come from identity at read time": connecting or disconnecting Battle.net needs no backfill. |
