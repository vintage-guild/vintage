# Armory

A member links a registered character to its WoW: Forever armory entry, and the guild sees what
the armory says about it ([feature doc](../features/active/armory/armory.plan.md)). Automated in
`apps/api/tests/jtbd/armory.jtbd.test.ts`, with Blizzard as a fake fetch behind the real client.

**Cast:** Ana (Officer), Aeryn (Raider), Pip (Member), whose mage is Pipwick Thornbury.

## Live setup

1. The local backend is running (`pnpm --filter @vintage/api dev:local:watch`) with
   `BLIZZARD_CLIENT_ID`, `BLIZZARD_CLIENT_SECRET`, and `BLIZZARD_REGION` set (SETUP.md).
2. Use a real Forever character at level 10 or above that has logged out since, in that region.
3. Run commands as the system caller (`npx convex run commands:runAsSystem '{…}'` in `apps/api`),
   or as a member with `commands:run --identity` (SETUP.md).

## Jobs

### J49 · Link a character to the armory and see its gear
**When** I've registered my character, **I want** to link it to the Forever armory, **so I can**
show the guild my level, item level, and gear without typing them, and keep them current.
- [ ] `character-add` Pipwick (mage), then `armory-link` with a wrong surname: the link is pending,
  and a moment later `armory-get` shows `not-found` with no profile.
- [ ] `armory-link` with the right surname right away saves it without a fetch (the answer says
  it waits for the cooldown); 10 minutes later `npx convex run armory:sweep` fetches it.
- [ ] Then `armory-get` shows `found`, the level, class, guild,
  equipped item level, each equipped item with its quality and item level, and an `https` portrait;
  `classMismatch` is false.
- [ ] A raider's `armory-list allGuild:true` shows the link; a member's is refused (`FORBIDDEN`),
  and another member's `armory-get` on Pipwick answers `CHARACTER_NOT_FOUND`.
- [ ] Aeryn can't link Pip's character (`CHARACTER_NOT_FOUND`).
- [ ] `armory-refresh` right away answers `ARMORY_REFRESH_TOO_SOON` with the wait; after 10 minutes
  it fetches again and `checkedAt` moves.
- [ ] `npx convex run armory:sweep` 12 hours after a check asks again; after `character-remove`,
  the next sweep drops the link.
- [ ] On the site, `/characters` as Pip: "Yours" has a card for Pipwick with the
  portrait, "Level … Gnome Mage · Frost · <Vintage>", the item level, and the gear (quality
  colors). A character registered as "First Last" shows Find on the armory without a surname
  field; one without a last name asks for it. A wrong surname corrected within 10 minutes says
  "Saved as …" with the minutes until Refresh (not "Looking up"), and Refresh then looks it up.
  "Refresh" too soon reads "… was looked up on the armory N minutes ago. Try again in M minutes."
- [ ] Ana's `armory-unlink` previews the slug, and after confirming `armory-get` shows no link
  while `character-list` still has Pipwick.

### J86 · Add my characters from Battle.net
**When** I've connected Battle.net, **I want** to add the Forever characters it confirmed with a
click, **so I can** have every character I play registered, linked, and verified without typing
names, classes, or surnames.
- [ ] After "Connect Battle.net", `armory-battlenet-get` lists each confirmed character with
  `characterId` (registered already) or null, the class and talent spec Blizzard gave
  (`suggestedClass`, `suggestedSpec`), and, for a first-name-only character of mine with no
  link, `linkTo`.
- [ ] `armory-battlenet-add` on an unregistered one registers it under its full name with
  Blizzard's class and the talents' spec, links its armory, and fetches it; `character-list`
  has it and `armory-get` shows it verified.
- [ ] Giving `spec` registers that as the raid spec instead (a Fury warrior who tanks raids adds
  as Protection); a later armory fetch never changes it.
- [ ] A level 1 with no talents answers `ARMORY_BNET_DETAILS_NEEDED` until a spec is given. One
  Blizzard gave no class for answers `ARMORY_BNET_CLASS_UNKNOWN` (under about level 10, or a
  sign-in from before classes were read): adding from Battle.net never takes a class from me.
- [ ] For my first-name-only "Pipsy", adding "Pipsy Thornbury" links Pipsy instead of
  registering a second character; adding it again answers `already`.
- [ ] Another member's `armory-battlenet-add` on my slug answers `ARMORY_BNET_NOT_CONFIRMED`.
- [ ] Coming back from Battle.net, the page claims the sign-in (`?bnet=<claimId>`,
  `armory-battlenet-claim`) and drops it from the address. If Ana sends me her connect link and I
  finish it signed in as myself, nothing is saved for either of us
  (`ARMORY_BNET_CLAIM_NOT_YOURS`), and the claim can't be used again.
- [ ] Connecting with a Battle.net account already on another member answers
  `ARMORY_BNET_ACCOUNT_TAKEN` without naming them. For 72 hours an officer's
  `armory-battlenet-holder-get` on me names the member who holds it (and nothing else about the
  account); after an officer's `armory-battlenet-release` on that member, connecting again works.
- [ ] On the site, `/characters`: "Not registered yet" shows Link for Pipsy and Add for the rest.
  Add opens a small form with the class from Battle.net and the raid spec picked from talents
  ("From your talents. Change it if you raid as another spec."). One with no class from Blizzard
  shows why instead of Add ("Add at level 10", "Sign in again to add"), and **Sign in again**
  re-reads the account. After adding, the character appears as a card in "Yours", Verified; one added by
  hand ("Add one by hand", folded below) shows Unverified.
