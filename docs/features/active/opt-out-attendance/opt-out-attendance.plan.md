# Opt-out attendance: everyone's in unless they're out

**Status:** active (2026-12-09). Built and tested (unit, scenario, JTBD J89–J90); not deployed,
and no guild runs it yet. **Owner modules:** coordinator (the setting, the tick, the card,
the digest), raids (implicit signups), apps/api (Discord replies), web (the signup card).
**Context:** the second-guild plan's workstream D (Mistakes Were Made, a retail Mythic guild
running a copy of this code). Vintage stays on `signup` and its behavior doesn't change.

Vintage's coordinator is sign-up first: it posts answer buttons, pings non-responders at T-72h,
DMs them at T-24h, and lists "Not answered" for the officers. Some guilds dropped per-raid
sign-ups on purpose: everyone of the raiding ranks is expected at every raid and only says when
they're **out**. Run as is, the bot would nag their raiders every week.

## The setting

`coordinator-config-set attendance: 'signup' | 'opt-out'` (default `signup`, an optional field
in the component, so existing rows read as `signup`). `coordinator-attendance-get` (friend) reads
it, so the site can word the raid card.

Switching back to `signup` clears the implicit signups on upcoming raids at the next tick (the
sync runs with no members for any raid that still has one), so absences and roster removals work
again and the usual chasing resumes. A signup guild never has implicit signups, so Vintage's tick
never makes that call.

Opt-out applies to **guild raids** (`takesImplicit` in raids' contract: kind `raid`, access
`guild`). Dungeons, battlegrounds, other events, and open raids stay opt-in: people answer them,
and an opt-out guild still sends no reminders for them.

## How it works

| # | What | Where |
|---|---|---|
| D1 | The expected ranks (`expectedRanks`) are **in** for every upcoming guild raid, on their main (or only) character, unless an absence covers the raid or they answered. A weekly late night makes them in, late. Every reader sees it: the card, the Tonight board, `signup-list`, comp, the party draft, the addon import, `raid-export-check` | raids `signup-implicit-sync` (officer; the coordinator runs it as the system on every tick before planning, and plans from a fresh read when it changed anything) |
| D2 | No T-72h or T-24h reminders, no reminder DMs, no "Not answered" in the digest (it lists only who the bot couldn't count in: no main character), and `coordinator-remind-now` is refused (`OPT_OUT_ATTENDANCE`). The raid post reads "Everyone's in unless they're out", counts **in** and **out**, lists **Out** (declined and absences), and its buttons are **I'm in**, **Late**, **Tentative**, **I'm out** (the same `signup:` ids, so Discord's handler is unchanged) | coordinator `plan.ts` (`nonResponders`, `notCountedIn`, `optOutFor`), `card.ts`, `render.ts` |
| D3 | Absences are the main input, including a single date. One added after someone was counted in takes them out on the next tick (absence commands start one, so within seconds) | unchanged absences feature, plus the sync |
| D4 | Officers set the night's group and bench with the Tonight board and `roster-*`, as today. An implicit signup a leader seats or benches stays implicit, so a later absence still takes it out (a seated dropout reaches the leads as usual). `roster-remove` refuses an implicit signup (`SIGNUP_IMPLICIT`), since the next tick would only re-add it: a leader sets the member out (`signup-set` declined) or adds an absence instead. The same goes
for a member's own answer in an opt-out guild: `roster-remove` deletes it, and the next tick
counts them back in, so set them out instead (follow-up: refuse or tombstone it). `signup-implicit-sync` is system only, since it trusts the member list it's given. The bench is credited as full attendance from the export (`stoodBy`, decision 2026-10-30) | unchanged raids roster and export record |
| D5 | Weekly plan post | **Follow-up**, below |

Copy in opt-out: the Discord reply says **In** / **Out** and offers **Out more days**; the site's
signup card says "You're in unless you say you're out", labels In and Out, drops Standby (the
officers' call), and its due line reads "out? say so by …".

## Decisions

| # | Decision | Why | Who |
|---|---|---|---|
| 1 | **Materialize implicit signups, reconciled on every tick**, rather than computing "in" at read time | Every reader already works on real signup rows: the Tonight board's seat and bench moves (`roster-move`, `roster-bench`, `roster-spec`) and `roster-approve` write to them, and the addon import, export check, and attendance read them. Computing at read time would mean synthetic ids in ~10 raids read paths, materializing on every roster write anyway, and new cross-module ports from raids to coordinator config and identity's member list. The reason to prefer read time (late absences still apply) holds here too: the sync runs on every tick and right after any absence change, and it removes an implicit signup as soon as an absence covers it, even after the roster is set | Agent, 2026-12-09; review in the PR |
| 2 | An implicit signup is the bot's, not the member's: `implicit: true`, `updatedBy: null`. Any `signup-set` clears the flag, and the sync never touches a signup without it | A member's own answer always wins; the bot only manages what it made | Agent, 2026-12-09 |
| 3 | An implicit signup that's no longer wanted is **deleted**, not declined | The member then reads exactly as an un-answered member under the absences feature (absent by absence, with its reason in the digest), and it's re-added if the absence goes. It only ever removes rows the bot itself made, so it isn't a destructive command | Agent, 2026-12-09 |
| 4 | Only guild raids take implicit signups | A whole raiding roster "in" for a 5-player dungeon makes no sense; open raids expect nobody | Agent, 2026-12-09 |
| 5 | Only raids the bot has posted (`onDiscord`, from `leadDays` before) are synced | The tick source reads only those. Raids further out on the calendar show nobody in until then | Agent, 2026-12-09 |
| 6 | Members with several characters and no main aren't counted in; the digest names them | Guessing a character for someone would put the wrong class on the roster | Agent, 2026-12-09 |

## Follow-ups

- **D5, the weekly plan post** (not built): one post on a set weekday (MWM posts Wednesdays) with
  the officers' plan text and who's out for the coming raids. Needs a plan-text field and a day
  in the coordinator config, a rule like `week-post` keyed per week, and a render. The existing
  `weekPost` ("Upcoming raids", My signups) is the closest; its copy still says "signups" and
  should say "My raids" in an opt-out guild.
- The site's Tonight board still says "Waiting on 0" in an opt-out guild; it could hide the
  card. The quarters' Bot tab has no control for `attendance` yet (the command sets it).
