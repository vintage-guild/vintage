| 63 | A party group or the overall raid roster may temporarily exceed its seat limit on the Tonight board during a swap (#410). `roster-move` allows seating beyond `event.size` and more than five in a group; the warning shows the roster and group overages, and **Approve and post** stays disabled. `roster-approve` refuses `ROSTER_OVERCOMMITTED` or `GROUP_OVER_SIZE` until the roster is within its size and every group has five or fewer. Public posts stay held; moves save as they are made, and signups can still be locked | Swapping two players between full groups needed a stop in Unassigned; leads want to move people between the raid and Standby without an intermediate limit blocking them | Artraex, 2026-12-06 |

**Status:** active (2026-11-21). Core work landed across PRs #303–#317; remaining bugs and
follow-ups are tracked in #320, #321, #322, #323, and #324. TJ's product calls and Bloodfen's
technical calls are settled (PR #302 review, 2026-11-20), except row 8 (proposed) and the #317
card-copy reconciliation below.
**Owner modules:** coordinator (card, final roster, alerts), raids (signups, seats), identity
(characters), guild-kit (tiers), apps/api (Discord), web.
Research: [oxm.md](../../../research/oxm.md), [raid-helper.md](../../../research/raid-helper.md).

TJ (guild master) reviewed today's signup card next to OXM's and decided the direction below on
2026-11-20. Bloodfen (technical SME) made the technical calls in his review of PR #302.

## What today's card gets wrong

Rendered with a realistic 32-person Molten Core night (the real `renderSignupPost` and
`renderFinalRoster`, drawn as Discord shows embeds):

1. **Most of the raid is hidden.** Each role column stops at 8 names (`COLUMN_CAP`), so the DPS
   column shows 8 of 20 and "+12 more…". No mage, warlock or hunter appears. The final roster
   stops at 15 and hides 9 people, on the post people read to see if they're in.
2. **The Missing line disagrees with the headers.** Healers reads 8/10 while Missing reads "1
   healer". The headers count people going; the comp behind Missing also counts tentative and
   standby as coming. Nothing says so.
3. **The class and spec icons we uploaded aren't used.** Every line is a class-colored square
   plus the spec as italic text ("Frostwyn *frost*"), which wraps in Discord's narrow columns.
4. **Reasons sit in the footer** as one run-on line, away from the names.
5. **Place numbers on every name** (1 to 20) add width and only matter when the raid is full.
6. **Tentative and standby people are seated at lock without being told** (`finalRoster` takes
   the comp's selection when no leader has rostered anyone).
7. **Likely bug:** with nobody benched, the final roster's "Benched" field is an empty string
   (`modules/coordinator/src/domain/card.ts`). Discord refuses an empty field value, so that
   post would fail and retry every tick. The card tests check only the description there.

OXM's signup post shows everyone: tanks and healers by role, DPS by class under class
headers, a spec icon on every name. Its final roster is laid out by raid group.

## Design

### 0. Fix first

`embed()` in discord-kit replaces an empty field value with "—", with a test, and the final
roster stops sending an empty field. Small enough to land before anything below.

### 1. The card

Decided: while signups are open, four role columns with everyone shown (TJ, 2026-11-20).
Parties come later, at T-12h (§1a).

- **Four role columns:** Tanks and Healers on the first row, Melee and Ranged on the second.
  Discord fits three inline fields per row, so each row ends with an empty inline field to keep
  it to two. The mock used 9 fields and 3,236 characters for 32 people.
- **Headers** read "Melee 7/10": the count going and the role's target when the raid has one,
  otherwise just "Melee 7" (§1b). A count past its target just reads "12/10", with no warning.
- **Within a column**, people sort by class, then name, so classes cluster and the spec icons
  show the mix.
- **Header icons:** Melee and Ranged need outline icons (`head_melee`, `head_ranged`) to match
  `head_tank` and `head_healer`. The filled `role_melee` and `role_ranged` look out of place.
- **Every name** shows its spec icon (`spec_<class>_<spec>`, falling back to the class square
  when an icon is missing) and no spec text.
- **Late** shows how late (§2) after the name.
- **Recruits** get one small mark after the name: a new emoji named `recruit`, our own art (a
  small sprout in the verdigris token), the size of the status icons. Discord shows an emoji's
  name on hover and tap, so it explains itself with no legend. It appears wherever a name does:
  the signup post, party post, Roster reply and leads alerts. The site uses the same sprout,
  labelled "Recruit" for screen readers and on hover.
- **No place numbers** anywhere. Signups aren't first-come (§3), so there's no place in line to
  show.
- **Tentative** and **Standby** (§3) are one line each under the columns.
- **Absent** replaces Decline on the answer buttons and "out" in the status line, and counts
  members an absence covers too ([absences plan](../absences/absences.plan.md) §4; TJ,
  2026-11-20).
- **No Notes field, and no footer.** Only tentative people give a reason (TJ, 2026-11-20), and
  it sits after their name on the Tentative line: "Tentative · Pip (depends on work) ·
  Cadence". Late and Standby carry no reason.
- **Missing** counts only people going, matching the headers. When tentative or Standby would
  change it, a subtext line says by how much: "-# 1 healer and 2 ranged if tentative and
  standby come" (TJ, 2026-11-20). It shows on the signup post even when every seat is filled,
  and never on the party post or final roster (TJ, 2026-11-20). `comp-solver` gets a going-only
  mode for the main line, next to today's going + tentative + standby mode for the subtext.
- **Second row of buttons:** **Raid page** always shows; **Roster** joins it when the card
  leaves anyone out or anyone is absent.
- **Limits by characters, not just names** (Bloodfen). A line can run 60 to 125 characters
  (spec emoji about 45, late and recruit emoji about 30 each, Forever first and last names), so
  a column can reach Discord's 1,024 characters per field before 20 names. Each column and the
  Tentative and Standby lines add whole lines until the next would pass the budget, then end
  with "+N more…" and rely on the Roster button. Today's `value()` cuts at 1,024 characters and
  can split an emoji mid-token; that goes. The limits test uses a 40-person raid with long
  first and last names, late and recruit marks, and a tentative reason on everyone, against
  1,024 per field, 6,000 per embed and 25 fields.

The private reply to an answer is at Discord's limit of 5 action rows: Switch character, Change
spec, Role, Can also play (§5) and On time this week (absences plan §3). Anything new there has
to replace something (Bloodfen).

### 1a. Parties at T-12h, approved by leads

Decided: the bot drafts the parties, raid leaders and officers adjust and approve them, and
only then does the party post go to the signup channel (TJ, 2026-11-20). Raids only: dungeons,
battlegrounds and other events get no party draft or approval (TJ, 2026-11-20).

- **The draft:** at the digest (T-12h, §1c), the leads channel gets the seated roster laid
  out as Group 1 to 8, with **Approve and post** and **Edit on the website** (a link to the
  quarters' Tonight tab, `/officers/events`, row 50). Empty seats show as open in their group.
  Posting it saves those groups as the board's starting point; **Redraft** and the `[Seat X]`
  buttons are gone, and every party and roster change is made on the website (row 66, #416).
- **How it drafts** (TJ, 2026-11-30, row 57; replaces the 2026-11-20 placeholder of one tank and
  one healer per group): tanks in Group 1, melee in the next groups, the healers together with
  the Shadow Priest (Dark Inspiration), then ranged. Groups a leader already set with
  `roster-move` are kept. Officer-editable party-buff priorities are the comp-rules plan's.
- **Live draft** (TJ, 2026-11-20): while it waits for approval, the leads draft is edited in
  place as leaders move people on the site or with `roster-move`, so it never looks stale.
- **Approving:** **Approve and post** on the leads draft or on the quarters' roster desk. Any
  raid leader or officer can approve; one approval is enough. `RaidEvent` records
  `rosterApprovedAt` and `rosterApprovedBy`, the line between the bot's draft and the leaders'
  roster (Bloodfen).
- **After approval:** the party post goes to the signup channel as its own message, laid out
  like OXM's (Group 1 to 8, spec icons, the late clock), with Standby under it. The signup post
  above it keeps its four role columns and answer buttons until lock. Later moves or dropouts
  edit the party post in place, showing an open seat where someone dropped.
- **At lock, one post** (TJ, 2026-11-20): the approved party post becomes the final roster,
  edited in place with the locked header and color and the Standby mentions, and keeps updating
  on leaders' changes until the raid starts. A separate final roster posts at lock only when
  nobody approved the parties; it shows the four role columns, and the leads channel is told
  once that groups weren't approved.

### 1b. Role targets: tank, healer, melee, ranged

Decided: melee and ranged get their own targets, and targets are suggestions a raid can go over
(TJ, 2026-11-20).

- **`roleTargets`** becomes `{ tank, healer, melee, ranged }` on raids and schedules, set in the
  event form, `/vintage event create`, and the quarters, with `tank + healer + melee + ranged`
  at most the size. It lives in three Convex tables (`raids` schedules and raid events,
  `coordinator` raid nights); each accepts the old and new shapes while they migrate
  (Bloodfen).
- **Default targets per size: to be solved later** (TJ, 2026-11-20; see Later). Until then the
  kind's defaults keep today's tank, healer and DPS numbers. A raid with only a DPS target
  (the defaults, and every raid saved before this change) shows plain counts ("Melee 7",
  "Ranged 13") and uses the DPS target for Missing. A raid whose leader sets melee and ranged
  targets shows them ("Melee 7/10").
- **Suggestions, not caps:** headers show "12/10" past a target; Missing lists only roles under
  their target; nobody is refused for being over. While the raid has room, nobody goes to
  Standby for being over a target either. Only when more answer than the raid holds does the
  draft use the targets to choose who sits (§3), and leaders can change that.

### 1c. Reminder timing

Decided: the last reminder and DM go out at T-24h and the digest and party draft at T-12h
(TJ, 2026-11-29, row 49). This replaces T-30h and T-24h (TJ, 2026-11-20, row 28).

| When | What | Where |
|---|---|---|
| T-24h | The reminder (the only one since row 62), and the DM to non-responders who allow DMs | Signup channel, DM |
| T-12h | Digest and party draft (§1a); from here every seat and Standby change goes to leads straight away (§4) | Leads channel |
| T-2h | Lock; the approved party post becomes the final roster (§1a) | Signup and leads channels |

- **The digest stops following the last reminder.** Today it goes out at the smallest
  `reminderHours`; it gets its own `digestHours` so the reminder can move without dragging it
  along. `digestHours` is optional in Convex and reads as 12 when missing (24 before row 49),
  and must be at least `lockHours` (Bloodfen). Officers set it per schedule on the Calendar page.
- `DEFAULT_TIMINGS.reminderHours` becomes `[72, 30]`. Schedules saved with `[72, 24]` move to
  `[72, 30]` in a one-time migration, not in the mapper; any other custom offsets stay as they
  are (Bloodfen). Row 49 moves the defaults to `[72, 24]` and a 12h digest; the same one-time
  migration, rewritten, moves schedules still on `[72, 30]` or a 24h digest. Row 50 drops the
  T-72h reminder: the default is `[24]`, and the migration moves `[72, 30]` and `[72, 24]` to `[24]`.

### 2. How late

Decided: Late means 5, 15 or 30 minutes late; more than 30 is absent (TJ, 2026-11-20).

- **Late asks only how late, no reason** (TJ, 2026-11-20). Pressing Late gets a private reply
  with three buttons, **5 min**, **15 min** and **30 min**, and the line "Later than 30
  minutes? Press Absent instead." One click signs them up. Today's late reason form goes away;
  Tentative keeps its reason form.
- The signup stores `lateMinutes: 5 | 15 | 30 | null` (`signup-set late` requires it; older
  late signups read as null and show the plain clock).
- A Flex Raider pressing Late on a guild raid picks the minutes as usual and lands on Standby
  with them, so leads see how late before seating them (TJ, 2026-11-20).
- New emoji `late_5`, `late_15`, `late_30`: the existing clock with the number, built by
  `scripts/build-emoji-art.mjs` and uploaded with `scripts/discord-emojis.mjs` (a human step
  with the app token).
- The digest reads "Late (2): Lightwarden 15m, Stormfist 5m".
- Absences' weekly late nights use the same 5/15/30 instead of an arrival time
  ([absences plan](../absences/absences.plan.md)).

### 3. Standby, and seats are the leaders' call

Decided: "Benched" becomes **Standby**, the same word as the button, so there's one name for
everyone waiting to fill a seat. Who takes an open seat, and whether empty seats get
filled at lock, is the raid leaders' and officers' decision, because it depends on the comp and
the gap (TJ, 2026-11-20).

Also decided: signups are never first-come. The raid is filled by the ideal composition (TJ,
2026-11-20).

This reverses three things built today:

- **First-come order and the place in line (J05, J14).** Answering early no longer earns a seat,
  so there's no place to keep or lose when someone changes their answer. `signedUpAt` stays as
  a record only.
- **The queue and its auto-promotion (J13).** A seat that opens no longer goes to the next person
  in line. It stays open until a leader fills it. Signups stop being marked `queued`.
- **Seating tentative and standby people at lock.** `finalRoster` stops using the comp's
  selection to fill seats. Only people seated are on the final roster.

How it works:

- **A sign-up has no cap before a leader acts** (reversed 2026-11-27, row 48; card clarified in
  row 67): raiders, recruits
  and above who answer going (in an open raid, everyone who answers going, §3a) all show as
  going on the signup post, however many there are — the role columns just read past their
  target ("12/10") as §1b already does for target overflow. The bot's draft (`comp-solver`: role
  targets, buffs, then rank) still runs continuously underneath, and leads see it at T-12h as the
  party draft and the digest's recommended sits (§1a, §4) — that draft is how leaders and
  officers review a proposed roster before anyone sits out. Capacity and roster decisions don't
  change a member's answer on the Discord signup card or its private **Roster** reply: both always
  show the member's original `Signup.status`, role, and spec. An Accept signup remains under Going
  when a leader benches that member on the website; the bench appears in party and final-roster
  posts. A new answer always stays pending until then. Recruits are
  seated like raiders and carry the recruit mark (§1) (TJ, 2026-11-20; reversed 2026-11-27).
- **Other event kinds** (dungeons, battlegrounds, other): the same comp draft underneath, but
  since they get no leader approval step (§1a), the real cutoff is lock: everyone going shows as
  going on the card up to lock. At lock the comp decides who is seated and who appears on Standby
  in the final roster; the signup card continues to show their saved answers (row 67). A 5-player
  dungeon's sixth answer shows as going until lock, not on Standby the moment they sign up.
- **Standby** is everyone else who could play: raiders and recruits the comp left out, and
  people who press Standby themselves. It's ordered by rank: Raiders, Recruits, Flex Raiders,
  Members, then Friends (TJ, 2026-11-20). Within a rank, people the comp needs most come first.
  Leaders seat whoever fits the comp.
- **Rank order:** `RANK_PRIORITY` puts Recruit above Flex Raider for seating and Standby only.
  OnO Raider (2026-12-29) sits between Raider and Recruit.
  The guild's rank list in identity (`GUILD_RANKS`) doesn't change (TJ, 2026-11-20).
- **Why am I on Standby?** (TJ, 2026-11-20): once a real decision has put them there, the private
  reply and the site's signup card tell the person why, using the reason `comp-solver` already
  writes on each bench decision ("melee slots full (10/10)", "raid full (40/40)"). Only they see
  it. Before any decision, there's no reason to give, since nobody is on Standby for capacity
  alone (row 48).
- **Who can answer depends on the kind of raid** (§3a). In a guild raid, Flex Raiders sign up in
  full, the same as Raiders and Recruits; Members and Friends still can't sign up. In an open
  raid, everyone with a character signs up in full (TJ, 2026-11-20).
- **No rank is Standby-only** (reversed 2026-11-27, row 47): a Flex Raider's Accept, Late, or
  Tentative is recorded as given, never overridden to Standby. `RANK_PRIORITY` still ranks Flex
  Raiders behind Raiders and Recruits, so the comp is more likely to leave one on Standby when
  the raid is full — but that's the comp's call, not a forced answer. Flex Raiders stay at the
  `raider` tier (Bloodfen).
- **Friends** get their own tier, `friend`, between `public` and `member`:
  `['public', 'friend', 'member', 'recruit', 'raider', 'leader', 'officer']` (Bloodfen). They
  can add characters and sign up for open raids. `signup-set` opens at the `friend` tier and
  requires `recruit` when the raid's `access` is `guild`.
- **Who sees what** (TJ, 2026-11-20): Members see guild raids but can't sign up for them.
  Friends see only open raids: guild raids are left out of `raid-list`, `raid-get` and
  `signup-list` for them.
- **A new Friend on raid night** (TJ, 2026-11-20): someone who just got the Friend role and
  presses Accept before the 15-minute role sync runs is synced right then from the roles Discord
  sends with the click, instead of hearing "I don't know you yet", like the site's
  `member-refresh`.
- **Seating:** leaders seat anyone from Standby with one click from the alert (§4), the
  quarters, or `roster-move`. They can also swap a seated person onto Standby. The bot mentions
  the person once in the signup channel: "You're in for Raid night · Molten Core."
- **At lock:** the final roster (§1a) lists who's seated, then Standby, then open seats. The
  leads channel gets the same suggestions as a dropout alert for each open seat. Everyone on
  Standby is mentioned once: "You're on standby tonight. Stay close in case a seat opens."
- **Words:** "Benched" on posts, replies, the digest and the site becomes "Standby" (TJ,
  2026-11-20). The Standby button is one way in; being left out of the comp and having a
  Standby-only rank are the others. Internal names (`status: 'bench' | 'declined'`,
  `roster: 'benched'`, `benchReason`) stay as they are, to keep the v1 `bridge-format` and the
  addon compatible and avoid a data migration (Bloodfen).

### 3a. Guild raids and open raids

Decided: a raid is either a **guild raid** (usually recurring, the guild's own nights) or an
**open raid** (off-nights, pugs welcome), and they post in different channels (TJ, 2026-11-20).

| | Guild raid | Open raid |
|---|---|---|
| Who signs up in full | Raiders, Recruits, Flex Raiders and above | Everyone with a character: Raiders, Recruits, Flex Raiders, Members, Friends |
| Flex Raiders | Full signup (ranked behind Raiders and Recruits by the comp, reversed 2026-11-27) | Full signup |
| Members | See it, can't sign up ("needs the Recruit rank") | Full signup |
| Friends | Don't see it | Full signup |
| Signup channel | The guild signup channel | A separate open-raid channel |
| Reminders and DMs | T-24h ping and DM to non-responders | None. Nobody is expected; leaders can ping a role themselves |
| Absences | Cover it (absences plan) | Don't apply |
| Seating, Standby order, parties, leads alerts | Same rules for both: comp draft, Standby ordered Raiders, Recruits, Flex Raiders, Members, Friends, T-24h party draft for leads | Same |

- **`access: 'guild' | 'open'`** on schedules, raids and raid-night polls (`RaidNight`),
  `guild` by default. The New event form and `/vintage event create` get an **Open to pugs**
  choice; the quarters' Calendar tab shows and edits it. A schedule's raids copy it, so a
  recurring open night is possible too.
- **Routing by `access`:** the signup post, party post, final roster, seat mentions and the raid
  summary all go to the raid's channel (Bloodfen).
- **The open channel** is a human step: create it, give the bot View Channel and Send Messages,
  then `coordinator-config-set openSignupChannelId`. Without it, open raids post in the guild
  signup channel.

### 4. Change alerts and the leads channel

Decided: a new channel for officers and raid leaders, and it gets everything a raid lead needs
(TJ, 2026-11-20). Once the T-12h digest is out, players' own signup changes go there straight
away, new signups included (TJ, 2026-11-20 and 2026-12-30, row 70). Raids only (TJ, 2026-11-20).

- **The channel** is a human step: create it in the Vintage server (officers and raid leaders
  only), give the bot View Channel and Send Messages, then `coordinator-config-set
  leadsChannelId`. The digest, the party draft (§1a), change alerts, seat suggestions and the
  addon import string at lock go there. `#vintage-ops` keeps errors and admin notices. Without
  a leads channel, these fall back to the ops channel.
- **What counts as a change**, made by the player, from the digest until the raid starts:
  - a new signup, whatever the answer, and whether it lands seated or on Standby
  - an answer changing (Accept, Late, Tentative, Standby, Absent), and a new How late
  - a switch of character, spec or role, and a new tentative reason
  - an absence added or removed that covers the raid (absences plan)
- **Not a change:** what a leader does to the roster, the automatic seat changes that follow
  (row 70), and moving someone between party groups (TJ, 2026-11-20). Before approval the
  live draft shows group moves (§1a); after it, the party post does.
- **How it's found** (Bloodfen): a new `announcedState` table in coordinator, keyed by
  `(guildId, eventId, memberId)` and seeded when the digest runs, holds what the leads channel
  was last told about each person. Each tick compares the signups and absences with it and posts
  the player changes. Leader and automatic changes are saved without a post. Every post is claimed
  before sending, like every other rule.
- **Who did it:** `Signup` gets `updatedBy`, and `roster-move` and `roster-bench` bump
  `updatedAt` and `updatedBy` (neither bumps `updatedAt` today) (Bloodfen).
- **Straight away, batched:** every signup change runs a tick (the Discord buttons already do;
  site answers, absence commands and quarters moves will too). Ticks from `commands:run` are
  coalesced over about 10 to 15 seconds, so a leader moving ten people on the site sends one
  post, not ten (Bloodfen). Changes from the same tick go in one message, one line each.
- **The lines** (UI copy mode):

  > **Kestrel** signed up (Friend): Holy Priest, on Standby.
  > **Gorrak** is now Late, 15 minutes.
  > **Pip** is now Tentative: depends on work.
  > **Moonglade** switched to Grovewyn (Restoration Druid, healer).
  > **Cade** marked absent Dec 3 to Dec 7.

- **A seated person dropping** gets its own post with suggestions:

  > **Aeryn** dropped out of Raid night · Molten Core (Wed 8:00 PM). Tanks 3/4 now.
  > -# family thing (an absence's reason, when there is one; leads can see it)
  > Standby who could tank: Ironhide (flex raider), Moonglade (can also tank).
  > Already seated who can tank: Thorgrim.
  > [Seat Ironhide] [Seat Moonglade]

- **Seat buttons** (Bloodfen): up to four, for people on Standby only, from the comp's view of
  who fills the gap best. Seated people who could cover the role are listed as text, so a click
  never opens a hole somewhere else. A button seats the person in the group the dropout left,
  not a new one. Someone suggested through "can also play" (§5) is seated in that role: the
  click sets their signup's role and the mention says it ("You're in for Molten Core as
  **tank**"). A button runs as the leader who clicks it; anyone below raid leader gets "needs
  the Raid Leader rank". A second click after the seat is taken says who took it.

### 5. Other roles I can play

Decided: saved on the character, changeable for one raid (TJ, 2026-11-20).

- **Characters** get `alsoRoles: Role[]`, limited to the roles the class can play (a mage has
  none to add; a druid can add all three others). Set on the Characters page and with `/random
  character add … also:`. PR #301 added `secondaryRole` on characters; it migrates into
  `alsoRoles` so there's one model (Bloodfen).
- **Signups** copy it at signup time. The private reply gets a **Can also play** menu (multi-
  select, only for classes with another role), the same pattern as the Role menu (#149). The
  site's signup card gets the same control.
- **Where it's used:** dropout alerts and lock-time seat suggestions ("Moonglade (can also
  tank)"), and the digest's gaps line ("Short 2 healers. Can also heal: Moonglade,
  Voidwhisper."). It stays off the public card so nobody feels volunteered.
- Seating someone in another role is the leader's call: a Seat button (§4), or `signup-set`
  with `role` and `spec` as a leader, as today.

## Jobs

Added to [raid-night.md](../../../jtbd/raid-night.md) when the work lands. (J50–J57 are the
absences plan's.)

- **J58 · See the whole raid on the card.** A 40-person night with long first and last names
  shows every name in four role columns (Tanks, Healers, Melee, Ranged), with spec icons,
  inside Discord's limits. Raid page shows on the second row.
- **J59 · Say how late.** Lightwarden presses Late and picks **15 min** in the private reply:
  one click, no form. The card shows the 15-minute clock; the digest says "Lightwarden 15m".
  There's no option past 30. Pip presses Tentative and still gets the reason form; "depends on
  work" shows after his name on the Tentative line.
- **J60 · Flex raiders wait on Standby.** Bram (flex raider) presses Accept with seats open: he's
  on Standby, after the raiders and recruits there, and the private reply says so and why.
  Rook seats him from the quarters; the bot mentions him once.
- **J61 · A tank drops the day of the raid.** Aeryn declines at T-10h. The leads channel gets the
  dropout post with Seat buttons for Ironhide and Moonglade and Thorgrim listed as text. Rook
  presses Seat Moonglade: she's in Aeryn's group as a tank, and her mention says "as **tank**".
  A raider pressing the button is refused. No seat goes to anyone automatically.
- **J62 · Lock with open seats.** 37 seated at lock: the approved party post becomes the final
  roster with Standby and "3 open seats". Standby people are mentioned once. Nobody tentative
  is seated without a leader.
- **J63 · A druid who can also heal.** Moonglade saves "can also heal" on her character. A healer
  gap's digest and dropout post name her; the public card doesn't.
- **J64 · Approve the parties the day of the raid.** At T-12h the leads channel gets Molten Core's
  draft in 8 groups. Rook moves Stormfist into the rogues' group in the quarters; the leads
  draft updates in place, and the move doesn't post in the change feed. Rook presses Approve
  and post on the roster desk. The party post appears in the signup channel. Aeryn drops later:
  the party post shows an open seat in her group. At lock the same post becomes the final
  roster. A raider can't approve.
- **J65 · Targets are suggestions.** A 40-person raid with seats left, set to 10 melee, has 12
  melee going. The header reads "Melee 12/10", nobody is moved to Standby for it, and Missing
  doesn't mention melee.
- **J66 · The comp decides, not who answered first.** A 10-person raid has 2 tanks, 3 healers and
  5 DPS going. Thorgrim (raider, tank) answers last: the draft seats him over the fifth DPS,
  who goes to Standby with "raid full (10/10)" in their private reply. Answering earlier
  changes nothing.
- **J67 · Flex raiders on Standby in a guild raid.** Bram (Flex Raider) presses Late, 15 min, on
  Wednesday's guild raid and is on Standby with his 15 minutes. Pip (Member) sees the raid on
  the site but presses Accept and gets "needs the Recruit rank". Kestrel (Friend) doesn't see
  the raid at all.
- **J68 · An open raid for pugs.** Rook makes Saturday's Zul'Gurub with Open to pugs. It posts in
  the open-raid channel. Pip (Member), Bram (Flex Raider) and Kestrel (Friend, Discord only,
  who adds a character first) all press Accept and count as going; the comp draft seats them.
  No reminder ping and no DMs go out. Standby, if any, reads Raiders, Recruits, Flex Raiders,
  Members, Friends.
- **J69 · Leads see players' signup changes after T-12h.** The digest is out for Wednesday's
  Molten Core. Within seconds of each, the leads channel shows "Kestrel signed up (Friend): Holy
  Priest, on Standby." and "Gorrak is now Late, 15 minutes." Rook seating ten people on the site
  posts nothing. Before the digest, none of these post.
- **J70 · A new Friend on raid night.** Wren gets the Friend role at 7:50 PM and presses Accept
  on the 8:00 PM open raid: she's synced on the spot and signed up, not told to wait.

## Decisions

TJ (guild master) decides how the feature behaves; Bloodfen (technical SME) makes the technical
calls. Dated rows are decided; "(proposed)" rows wait on their owner.

| # | Decision | Why | Owner |
|---|---|---|---|
| 1 | While signups are open, four role columns (tank, healer, melee, ranged) with spec icons and everyone shown | Today's card hides most of a 40-person raid. Replaces the DPS-by-class layout from the first mock | TJ, 2026-11-20 |
| 2 | Missing counts people going; a subtext line covers tentative and standby | Matches the headers | TJ, 2026-11-20 |
| 3 | Late is 5, 15 or 30 minutes; later than 30 is absent | Leaders plan pulls around it | TJ, 2026-11-20 |
| 4 | "Benched" becomes "Standby" everywhere members read it, the same word as the button | Softer, and one word for everyone waiting to fill a seat (first "Backup", changed to match the button) | TJ, 2026-11-20 |
| 5 | Seats that open, and empty seats at lock, are filled by leaders, not automatically | It depends on the comp and the gap. Reverses J13's auto-promotion and the lock-time fill | TJ, 2026-11-20 |
| 6 | A leads channel for officers and raid leaders gets the digest, import string, change alerts and seat suggestions | Raid leaders form the raid; #vintage-ops stays for errors | TJ, 2026-11-20 |
| 7 | Other roles live on the character and can change per raid | Same pattern as Role (#149) | TJ, 2026-11-20 |
| 8 | Other roles show to leads only, never on the public card | Nobody feels volunteered | TJ (proposed) |
| 9 | Changes after the digest are found by diffing against an `announcedState` table, claimed per change, batched per tick, with immediate ticks coalesced over 10 to 15 seconds; `Signup.updatedBy`, and `roster-move` and `roster-bench` bump `updatedAt` | Fits the claim-before-send tick; no event bus subscriber needed; catches removals | Bloodfen, 2026-11-20 |
| 10 | Seating replaces the queue's auto-promotion: a going-only comp mode, `RANK_PRIORITY` with Recruit above Flex Raider, `rosterApprovedAt` and `rosterApprovedBy` on raids, no more `queued`, and `raid-export-check` and `bridge-format` updated where they read `queued` | Biggest technical change here; the queue rules in raids `AGENTS.md` change with it | Bloodfen, 2026-11-20 |
| 11 | No Blizzard icons or screenshots of them are committed; the mock lives outside the repo | Same rule as `scripts/discord-emojis.json` | Bloodfen, 2026-11-20 |
| 12 | Flex raiders who answer going start on Standby, even when seats are open | They're the guild's fill players; leaders seat them where the comp needs them. First "listed first", changed by row 22; reversed by row 47 | TJ, 2026-11-20 |
| 13 | At T-24h the bot drafts parties for the leads channel; a raid leader or officer approves before the party post goes to the signup channel | Leaders know the comp; the bot does the first pass | TJ, 2026-11-20 |
| 14 | The bot drafts parties and leaders' moves are kept. The class and buff rules for the draft are solved later, after a look at Forever's buffs | Some Forever buffs are raid-wide now, some party-only | TJ, 2026-11-20 |
| 15 | Melee and ranged get separate targets, and every target is a suggestion a raid can go over. The default numbers per raid size are solved later | Leaders want the split, and flexibility on the night | TJ, 2026-11-20 |
| 16 | Parties not approved by lock: a separate final roster shows role columns and leads are told once | The bot never posts groups nobody approved | TJ, 2026-11-20 |
| 17 | `roleTargets` splits `dps` into `melee` and `ranged` in all three tables, with a union schema during the migration and the four targets at most the size; raids with only a DPS target show plain Melee and Ranged counts | Contract change; `breaking-contract` label if the manifest changes | Bloodfen, 2026-11-20 |
| 18 | Recruits who answer going are seated like raiders, with a small `recruit` mark after their name | Recruits need raid time to be judged; leaders still see who's on trial | TJ, 2026-11-20 |
| 19 | Signups are never first-come: the raid fills by the ideal comp, and place in line goes away | Composition wins raids, not who clicked first. Reverses J05, J13 and J14 (its live pre-approval Standby cutoff is reversed by row 48) | TJ, 2026-11-20 |
| 20 | In guild raids, Flex Raiders only go on Standby (their Accept, Late and Tentative put them there), and Members and Friends can't sign up | Discord can't hide buttons per person, so the click decides. Reversed by row 47 | TJ, 2026-11-20 |
| 21 | Friends can add characters, to sign up for open raids | Fills off-night seats with people outside the guild | TJ, 2026-11-20 |
| 22 | Standby is ordered Raiders, Recruits, Flex Raiders, Members, Friends | Rank first; leaders still seat whoever fits | TJ, 2026-11-20 |
| 23 | A new `friend` tier between `public` and `member`; `signup-set` opens at `friend` and requires `recruit` for guild raids; Flex Raiders stay `raider` (the Standby-only seating rule it names is reversed by row 47) | Keeps "gate on tier" and keeps Friends apart from signed-out users | Bloodfen, 2026-11-20 |
| 24 | Raids are guild raids or open raids (`access`), posted in separate channels | Guild nights and pug nights have different people and rules | TJ, 2026-11-20 |
| 25 | In open raids, Flex Raiders, Members and Friends sign up in full | Open raids exist to fill seats with them | TJ, 2026-11-20 |
| 26 | Open raids send no reminders or DMs, and absences don't apply to them | Nobody is expected at an open raid | TJ, 2026-11-20 |
| 27 | `access` on schedules, raids and raid-night polls, `openSignupChannelId` in coordinator config, and every raid post routed by `access` | Contract change to raids and coordinator config | Bloodfen, 2026-11-20 |
| 28 | The last reminder and DM go out at T-30h instead of T-24h; the digest and party draft stay at T-24h | Raid leaders decide after T-24h, so answers need to be in first | TJ, 2026-11-20 |
| 29 | `digestHours` (optional, 24 when missing, at least `lockHours`) separate from `reminderHours`; a one-time migration moves `[72, 24]` to `[72, 30]` | Today the digest rides on the smallest reminder offset | Bloodfen, 2026-11-20 |
| 30 | After the T-24h digest, seat and Standby changes go to the leads channel straight away: new signups, answer changes, switches, absences and leaders' seating | Leaders are deciding from T-24h and need to see each change as it happens | TJ, 2026-11-20 |
| 31 | Only Tentative asks for a reason, shown after the name on the Tentative line; no Notes field. Late asks only how late, with three buttons instead of a form | Leaders don't need to know why someone's late, only by how much | TJ, 2026-11-20 |
| 32 | Missing shows on the signup post, full or not, and never on the party post or final roster | Gaps matter while signups are open; once parties are set, leads work from the change feed | TJ, 2026-11-20 |
| 33 | Party drafts, approval and change alerts are for raids only; other kinds send overflow to Standby | Five-person groups don't need a party step | TJ, 2026-11-20 |
| 34 | Members see guild raids; Friends see only open raids | Members are in the guild; Friends aren't | TJ, 2026-11-20 |
| 35 | A Flex Raider's Late on a guild raid keeps the minutes on Standby | Leads see how late before seating them. Reversed by row 47 | TJ, 2026-11-20 |
| 36 | Moving someone between party groups isn't a change alert | Seats and Standby are what leads need to hear about | TJ, 2026-11-20 |
| 37 | Recruit above Flex Raider applies to seating and Standby only; `GUILD_RANKS` doesn't change | Rank order elsewhere stays as it is | TJ, 2026-11-20 |
| 38 | People on Standby see why, privately | Comp-based seating is new; the reason heads off "why was I benched?" | TJ, 2026-11-20 |
| 39 | The approved party post becomes the final roster at lock, edited in place | One post per raid instead of three | TJ, 2026-11-20 |
| 40 | The leads draft updates live, and the quarters' roster desk has Approve and post | Leaders can finish in one place | TJ, 2026-11-20 |
| 41 | A new Friend is synced on the spot when they press a signup button | Pugs aren't turned away minutes before the raid | TJ, 2026-11-20 |
| 42 | Columns are capped by a per-field character budget, never cut mid-emoji | Long names and emoji reach 1,024 characters before 20 names | Bloodfen, 2026-11-20 |
| 43 | Seat buttons are for Standby only, seat into the dropout's group, and set the role when seating through "can also play" | A click never opens a hole elsewhere | Bloodfen, 2026-11-20 |
| 44 | `secondaryRole` (#301) migrates into `alsoRoles`; internal status and roster names stay as they are | One model for other roles; addon and bridge-format compatibility | Bloodfen, 2026-11-20 |
| 45 | Once the leads get the party draft, Tentative signups get a DM asking if they can make it: **I can make it** answers Going, **I can't make it** answers Absent, **Still don't know** changes nothing. Officers turn it on or off on the quarters' Vintage tab (`tentativeCheck`) | Leads know who is really coming while they set the groups | TJ, 2026-11-25 |
| 46 | The check is off until an officer turns it on. One DM per raid, before lock, only to members who were Tentative when the draft went out; DM opt-outs and `dmRanks` apply as for reminder DMs. Going clears the Tentative reason; Absent keeps it | Nobody gets a DM they didn't expect, and a locked raid can't take the answer | TJ, 2026-11-25 |
| 47 | Reverses rows 12, 20, and 35: the bot never overrides a signup's answer to Standby. Flex Raiders answer and compete for seats in guild raids the same as Raiders and Recruits (full signup, not Standby-only); `RANK_PRIORITY` still ranks them behind Raiders and Recruits, so the comp is more likely to leave one on Standby when the raid is full. Separately, a new signup after the roster is approved now stays `roster: 'pending'` instead of defaulting to `'benched'` | Standby is only ever self-selected (pressing the Standby button) or an officer's explicit call when seating or approving the roster — never automatic, including for an officer who signs up after the roster fills | TJ, 2026-11-27 |
| 48 | Reverses the part of row 19 (and §3's "who's seated before any leader acts") that put overflow on Standby on its own: the signup card and private reply never put a going signup on Standby for capacity alone. The comp draft keeps running underneath and still drives the leads-only party draft, digest recommended sits, and dropout/open-seat suggestions (§1a, §4) — that's the officer reviewing the proposed roster. Standby only shows once a real decision exists: a self-selected Standby, an explicit leader bench or seat (`roster-move`), an approved roster, or (for kinds with no approval step) lock | A sign-up has no cap; the cap isn't in place until an officer reviews the proposed roster and approves it. Capacity math alone was blocking people from signing up and defaulting them to Standby, including an officer signing themselves up | TJ, 2026-11-27 |
| 49 | Reverses row 28: the last reminder and DM go out at T-24h, and the digest and party draft at T-12h. New defaults are `[72, 24]` and `digestHours` 12; officers can change both per schedule on the Calendar page | TJ moved both after the first T-30h reminder went out under the new reminder rules | TJ, 2026-11-29 |
| 50 | The party draft's **Edit in the quarters** button is renamed **Edit on the website** and its link fixed from the stale `/officers/roster` (which resolved to the Discord-roles tab) to `/officers/events` (the Tonight tab, where `roster-move` and `roster-bench` already live) | The old link predated the 2026-11-27 three-section split and never pointed at party editing | TJ, 2026-11-30 |
| 51 | The quarters' Tonight tab replaces its role-grouped signup list with a board: a full-width Unassigned pool on top, Group 1..N four across with five dashed seat slots each, and a full-width Standby pool below. Chips are single-line and class-colored, draggable onto a group (`roster-move`) or Standby (`roster-bench`), dim while dragging, and the target column highlights. A chip shows no controls by default: its group `<select>`, Bench, and Remove live behind a small "⋯" menu, kept because native HTML5 drag has no keyboard equivalent. A chip only shows status when it isn't a plain "going", and only shows its place in Unassigned when it says something the column doesn't (queued, over size). A **Buffs** card shows every requirement from `eventTemplate`, met or Missing (row 52 has the wording), grouped under **Raid buffs** / **Situational utility** sub-headings by the comp-solver's new `category`; role/size gaps keep their own **Comp** card | Modeled on raidstrats.gg's comp builder (drag specs into groups, buffs covered/missing live); situational utility like Tremor Totem reads oddly next to a standing buff like Fortitude, hence the category split; TJ flagged the first pass as cluttered and not reading as draggable, with the per-row select/buttons competing with the drag interaction | TJ, 2026-11-30 |
| 52 | `comp-solver`'s `Requirement` gains an optional `category: 'buff' \| 'utility'` (defaults to `'buff'`), and the catalog gains `tremor-totem` (Shaman, `'utility'`) as its first entry. Tremor Totem reaches the shaman's party only (30 yd, confirmed in game 2026-11-30), but the entry only checks for a shaman in the raid; per-group scope is a later change. So the Buffs card says **In raid** for a met utility item and keeps **Covered** for standing buffs, and nothing calls Tremor raid coverage | TJ asked that situational totems be represented, not just standing stat buffs; the raid team's tooltip check showed Tremor is party-wide | TJ, 2026-11-30 |
| 53 | Each Tonight chip shows a role icon: a shield for tank, a cross for healer, and a sword for DPS (melee and ranged share it, colored with the WoW group-finder colors). When the signup has `alsoRoles`, the icon is a button that opens a picker of their current role plus those roles. Picking one calls `signup-set` with `role` for this raid only, and sends `alsoRoles` with the old role swapped in, so an officer can always switch them back. No new command: leaders could already set anyone's role through `signup-set` | Lets officers flex a member into a role they said they can play while building groups, without leaving the board; the icon distinguishes only tank/healer/DPS because the spec already says melee or ranged | TJ, 2026-11-30 |
| 54 | Tonight chips drag with pointer events, not HTML5 drag-and-drop: a press past 5 px lifts the chip, the column under it highlights, and releasing drops it (`roster-move` on a group, `roster-bench` on Standby). Presses on a chip's own buttons never start a drag | FAST's event bindings cancel any event whose handler doesn't return `true`, which cancelled `dragstart`, so real mouse drags never started; pointer events also work on touch screens | TJ, 2026-11-30 |
| 55 | **Generate groups** on the Tonight board runs a new leader command, `roster-draft`: `solveEventComp`'s pick (raid buffs, role targets, then rank) laid into `groupDraft` groups. It keeps anyone a leader already placed, leaves going signups it has no seat for in Unassigned (never benched), and doesn't approve or post. Placing party-only buffs by group stays with the comp-rules feature, which changes `groupDraft` | TJ asked for a button that builds the groups from who signed up; the existing draft ran only inside approval | TJ, 2026-11-30 |
| 56 | The board shows buffs as in-game icons with no text, each counted only when a provider is seated in Group 1 to N (not when they've only signed up). The Buffs card holds raid-wide ones under Raid buffs, Debuffs, and Situational, each icon with a ✓ or ✗. Each group's header shows the party-only buffs that group has, from who's in it (Mana Spring, Mana Tide, Tremor, Devotion, Retribution, Concentration, Vampiric Embrace, Dark Inspiration, Blood Pact), so Tremor never reads as raid coverage. Hovering or focusing an icon shows its max-rank tooltip and who gives it. The list is comp-solver's `BUFFS` (31 entries, Windfury but never Flametongue); only `REQUIREMENTS` still steer the comp. Spells come from Wowhead's WoW: Forever tooltip API (`nether.wowhead.com/forever/tooltip/spell/<id>`) through `scripts/fetch-wowhead-spells.mjs`, stored in `@vintage/wow-data` `SPELLS`; icons load from Wowhead's image CDN like the class icons | TJ, 2026-11-30: "Covered" should mean the buff is in the raid; icons, not text; many buffs were missing; party buffs belong with their group. Stored rather than fetched live so the page makes no Wowhead calls beyond images. The Forever tooltips also show Gift of the Wild, Prayer of Fortitude, and Arcane Brilliance reaching "all party and raid members". Showing what a group has is not the comp-rules plan's priorities, which say what a group should have | TJ, 2026-11-30 |
| 57 | `groupDraft` (Generate groups, the `#leads` party draft, and approval) puts tanks in Group 1, then melee from the first group with room, then the healers together starting at the first empty group, then ranged. Each healer group of up to four gets a Shadow Priest playing dps while there are any; spare ones are seated as ranged. Leader-set groups stay. Replaces the placeholder of one tank and one healer per group | TJ: "we typically always put tanks in group 1, and melee in earlier groups"; healers stay together so they share the Shadow Priest's Spirit buff (Dark Inspiration). This answers the comp-rules plan's "healers together or spread?" | TJ, 2026-11-30 |
| 58 | `roster-move` takes `group: null` to take someone out of their group or Standby and back to unassigned (`roster: 'pending'`). The Tonight board drops onto Unassigned with it, and the chip menu's group picker offers **Unassigned** | TJ found the board let people be dragged into groups but never back out; no command could unseat anyone. Widening the input is additive, not a breaking contract change | TJ, 2026-11-30 |
| 59 | comp-solver entries gain an optional `slot`; every Paladin aura has `slot: 'aura'`. In a group's header, party buffs sharing a slot sit in one dashed box with "N of M": with one Paladin, "1 of 3" over Devotion, Retribution, and Concentration; with two, "2 of 3"; with three or more, plain icons, since all can run. Each aura's tooltip adds "One aura per Paladin, so 1 of these 3 can run." | TJ asked to show that one Paladin runs only one of the three auras, and how two or three Paladins look. `slot` matches the comp-rules plan's proposed field (its row 10) | TJ, 2026-11-30 |
| 60 | The Tonight board drops its **Lock the roster** / **Unlock signups** button; **Approve and post** is its main action. Before approval a **saved, not posted** pill says every move is already stored and nothing reaches the signup channel until approval. No Save button: moves save as they're made. The coordinator still locks an approved raid at its lock time, and the assistant can still lock or unlock | TJ: "We can just use Approve and post"; leads wanted to save and review before a post, which the board already did without saying so | TJ, 2026-11-30 |
| 61 | The Comp card shows "Comp · 26 / 40 seated", then a row per role with a target: seated against the target, a bar, and "+N waiting" (going signups in Unassigned who can fill it). Green at target, amber when Unassigned can fill it, red when it can't ("none waiting"). Split targets get Melee and Ranged rows, older combined ones a DPS row. Below, every class's icon with how many are seated (none dimmed), and Enchanting, Engineering, Alchemy, Herbalism, and Mining with how many seated have each, from `armory-guild-roster`'s professions matched by `characterId`. No Enchanter seated is a red warning, since nobody could disenchant; seated characters the roster has no data for are counted in a note. Replaces the role/size gap list from `comp-suggest`, which the page no longer reads | TJ found the old card "bare with little detail"; mocked up and approved 2026-11-30. Professions need no backend change: the armory already syncs them from Blizzard for the Professions page | TJ, 2026-11-30 |
| 62 | Only one reminder, at T-24h, with the DM. The T-72h reminder is gone. New default `reminderHours` is `[24]`; officers can still add more per schedule on the Calendar page | TJ asked for just the 24-hour reminder | TJ, 2026-11-29 |
| 63 | A party group may hold more than five on the Tonight board (#410). `roster-move` no longer refuses a sixth (`GROUP_FULL` is gone); the group's header reads "6/5" in red. `roster-approve` refuses with `GROUP_OVER_SIZE` ("Group 3 has 6 of 5 seats") until every group has five or fewer, and the Discord party draft titles the group "Group 3 (6/5, over)" with **Approve and post** off. After approval, the public party post and final roster hold, as for an overcommitted roster, until the group is back to five. Moves still save as they're made; locking signups isn't blocked, since it only closes signups | Swapping two players between full groups needed a stop in Unassigned; leads want to drag one in, then one out | Artraex, 2026-12-02 |
| 64 | A leader changes a player's spec for one raid's roster only (#411), never their signup. `roster-spec` stores `rosterSpec`/`rosterRole` on the row; the Tonight board's ▾ lists the class's specs for the roles they signed up for or also play ("Restoration · Healer"), replacing the role picker that rewrote the signup through `signup-set`. The party draft, party post, final roster, comp, and addon import play the roster spec; a changed player reads "🔄 Restoration healer (signed up Enhancement)". The signup card keeps what they chose. A seated player who changes their own spec is taken off the roster, and any spec or character change or dropped seat clears the leader's spec. The ⋯ menu's **Remove** becomes **Remove from roster** (back to Unassigned) | The signup is the source of truth for what a player chose; the posted roster is what goes to the raid, and a player moved to healer must see it on the roster | Artraex, 2026-12-02 |
| 65 | Leaders hear about signup changes two ways (#412). The ops channel gets one notice when a seated player's own spec change takes them off the roster: "**Isk** changed their spec from Enhancement to Elemental for **Raid night**, …, and is off the roster (was in Group 2)" (raids' `specUnseat`, the coordinator's `spec-unseat-<signup>-<at>` rule). The Tonight board shows a notice that stays until **Dismiss** when anyone but the viewer changes a signup while it's open: answer and late minutes, own spec, character, a new note, a new signup, or a removal ("Isk: Going → Tentative"); group moves and roster spec changes aren't news. The first list after a raid loads is only the starting point | Leads asked to be told, in the ops channel and on the page they're building the roster on, when a raider changes something | Artraex, 2026-12-02 |
| 66 | Every party and roster change is made on the website (#416). When the coordinator posts the T-12h party draft it first saves it with `roster-draft` as the system, so **Edit on the website** opens the Tonight board on the same groups instead of an empty board. Those seats are marked `rosterDrafted` and aren't a leader's decision (row 48 still holds: the public card gets no cap from the bot's draft) until a leader moves, benches, or Generates groups. The draft's **Redraft** button and the dropout and open-seat alerts' `[Seat X]` buttons are gone; old ones reply that changes are made on the website. **Approve and post** stays in Discord | The website link opened empty parties; leads want one place to change the roster | Artraex, 2026-12-02 |
| 67 | Supersedes row 48's card behavior: the Discord signup post and its private **Roster** reply always show each member's answer (`Signup.status`), signup role, and signup spec. Website roster decisions, including benching an Accept signup, affect party and final-roster posts only; they never change how the member answered in the original signup listing. `visibleRoster` remains for leader roster views, while signup-card composition gaps are calculated from signup answers | The Discord signup is the source of truth for what each member registered as; a leader's website roster edit must not silently make it look as though the member chose Standby (#481) | Artraex, 2026-12-06 |
| 68 | Refines row 64: the ▾ reads the roles on the character's roster entry now (its role and also plays), not only the copy the signup took, and `roster-spec` checks the same. Each spec plays its own role, so their own spec fixes a role it doesn't play: a Restoration Shaman signed up as DPS gets **Restoration · Healer**, and the chip notes "🔄 signed up Restoration Melee DPS". Specs that play the role their own spec already covers stay out (Holy gets no Discipline) | Officers set roles on the roster page and expect the board to follow; a hand-picked role that no longer fits the spec left them with no way to fix it on the board | TJ, 2026-12-20 |
| 69 | A raid's approved roster posts to its own channel, `rosterChannelId` (`#raid-discussion`), set on the Bot tab; empty means the signup channel. Signup posts, reminders, raid summaries, and dungeon rosters stay in the signup channel, and an open raid with its own signup channel keeps its roster there | TJ wants the roster in `#raid-discussion`, not `#raid-signups` | TJ, 2026-12-29 |
| 70 | Leader roster changes (seating, Standby, answers, specs, adding, removing) and the automatic seat changes that follow don't post in the leads channel, and a leader's edit is never a dropout alert. Players' own changes still post. Raid size and role target edits still post | Leaders managing the roster filled the channel with posts about their own work | TJ, 2026-12-30 |

## Open questions

For TJ:

1. **Row 8:** keep "can also play" off the public signup post, visible to leads only? Proposed
   so nobody feels volunteered.
2. **#317 card policy change (reconcile Decision 31 & absences Decision 7):** PR #317 moved
   Tentative reasons off the public signup card and Roster reply (leader-only in the digest and
   quarters) and added plain **Absent** names below Missing on the card. Confirm this is the
   settled behavior so both Decisions tables can be updated to match `main`.

Group composition and default role targets are under Later.

For Bloodfen:

1. **Rename the bot to Vintage:** Decided and shipped in PR #314 (`/vintage`).

Remaining post-implementation bugs & follow-ups from #303–#317: #320 (`tick.ts` `siteUrl` and
`TICK_TRIGGERS`), #321 (`discord-absences.ts` runtime bugs and pickers), #322 (`/raids/<id>` open
raid access and `vintage-signup-card` v2 controls), #323 (split melee/ranged and `access` in
calendar/event forms), #324 (lock open-seat suggestions, pre-approval comp Standby, stale queue
cleanup).

## Later

- **Group composition and Forever's buffs** (TJ, 2026-11-20). Some buffs are raid-wide in WoW
  Forever and some are still party-only, so which classes belong together in a party needs its
  own look before the party draft gets real rules (§1a). The same look covers the raid buffs the
  card's Missing line checks today (Mark of the Wild, Fortitude, Intellect, from comp-solver's
  catalog), which may be out of date for Forever too.
- **Default role targets per raid size** (TJ, 2026-11-20). How many tanks, healers, melee and
  ranged a 10-, 20- and 40-person raid should aim for by default. A first pass for the raid
  leaders to start from: 10-person 2, 3, 2, 3; 20-person 3, 5, 5, 7; 40-person 4, 10, 10, 16 (the
  tank and healer numbers are today's). Until then, see §1b.

## Tasks

- [x] **Fix first** (discord-kit, coordinator): no empty field values; final roster test with
  nobody benched.
- [x] **The card** (coordinator, scripts): §1 four-column layout, the outline Melee and Ranged
  icons, the `recruit` mark (emoji art and the site badge), tentative reasons on the Tentative
  line (no Notes field or footer), Missing with the going-only comp mode and its subtext, Raid
  page always on the second row, columns capped by character budget, the 40-person limits test
  with long names.
- [x] **Parties and the final roster** (comp-solver, coordinator, raids, apps/api, web):
  `groupDraft` (first with a placeholder rule; since row 57, tanks first, then melee, healers
  together with the Shadow Priest, then ranged), the live T-24h leads draft with Approve and post, Redraft and the quarters
  link, Approve and post on the roster desk, `rosterApprovedAt` and `rosterApprovedBy`, the
  party post and its edits, the party post turning into the final roster at lock, raids only.
- [x] **Role targets** (raids, coordinator, comp-solver, apps/api, web): `roleTargets` with melee
  and ranged in schedules, raid events and raid nights, a union schema while migrating, the sum
  check, the event form and quarters fields, targets as suggestions.
- [x] **How late** (raids, apps/api, coordinator, web, scripts): `lateMinutes`, the 5, 15 and
  30 minute buttons in place of the late reason form, Flex Raiders keeping their minutes on
  Standby, the three emoji, digest wording.
- [x] **Standby and seats** (raids, comp-solver, coordinator, apps/api, web, libs): the seating
  model (row 10) with comp-based seating and no place in line, `RANK_PRIORITY`, no more
  `queued` (including `raid-export-check`'s `expectedSignups` and `bridge-format`'s
  `benchReason`), the private "why" on Standby, Standby wording, seat mentions, lock-time
  Standby mentions, quarters Seat control, other kinds' overflow. J05, J13 and J14 in
  `raid-night.md` change with it.
- [x] **Guild and open raids, and the friend tier** (guild-kit, identity, raids, coordinator,
  apps/api, web): the `friend` tier, `access` on schedules, raids and raid nights, Open to pugs
  in the event form and quarters, the open-raid channel and routing of every raid post, no
  reminders for open raids, who can sign up and who sees what by `access`, Friends adding
  characters, the on-the-spot sync for new Friends. Human step: create the open-raid channel.
- [x] **Reminder timing** (raids, coordinator): `digestHours` (optional, at least `lockHours`),
  the last reminder and DM at T-30h, `DEFAULT_TIMINGS` and the one-time schedule migration, J03
  and J04 in `raid-night.md`.
- [x] **Leads channel and change alerts** (coordinator, raids, apps/api, web):
  `leadsChannelId`, routing, the `announcedState` table, `Signup.updatedBy` and the
  `roster-move` and `roster-bench` bumps, the change feed from T-24h with group moves left out,
  coalesced immediate ticks from site answers, absence commands and quarters moves, the dropout
  post with Seat buttons (§4). Human step: create the channel.
- [x] **Other roles** (identity, raids, apps/api, web): `alsoRoles` on characters and signups,
  migrating #301's `secondaryRole`, the Can also play menu and site control, the leads'
  suggestions.
- [x] **Jobs** J58–J70 in `raid-night.md` and the scenario test.
- [x] **Tentative check** (coordinator, apps/api, ui-kit): rows 45 and 46, the `tentative-check`
  rule and DM, its buttons (`apps/api/src/discord-tentative.ts`), and the checkbox on the quarters' coordinator tab (now Bot). Each answer is logged as
  `tentative-answer` for the Bot tab's log (TJ, 2026-11-27).
- [x] **No automatic Standby** (raids, apps/api, web, ui-kit): row 47, reversing rows 12/20/35.
  `signup.ts` no longer overrides a Flex Raider's answer to `bench`, and a new signup after
  roster approval stays `roster: 'pending'` instead of defaulting to `'benched'`. Updated the
  private reply (`discord-signups.ts`), the site's signup card and pages (dropped
  `flex-standby-only`), and jobs J60/J67 in `raid-night.md` (TJ, 2026-11-27).
- [x] **A sign-up has no cap** (raids, coordinator, apps/api): row 48, reversing row 19's
  pre-approval Standby cutoff for members. Added `hasRosterDecision` (raids `domain/comp.ts`) and
  `visibleRoster` (coordinator `domain/render.ts`), used by the signup card's `partitionSignups`
  and the private reply's `compBenchReason` so nobody sits on Standby for capacity alone before a
  leader or officer decides. `finalRoster` and the leads-only party draft, digest, and dropout
  tooling are unchanged (TJ, 2026-11-27).
